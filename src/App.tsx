/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import type { User } from 'firebase/auth';
import * as XLSX from 'xlsx';
import {
  CampusId,
  DiaryEntry,
  LBGItem,
  PPCTLesson,
  RoomConfig,
  SchoolAuthSession,
  SchoolMember,
  SchoolWorkspaceState,
  TeacherProfile,
} from './types';
import {
  CAMPUS_CONFIGS,
  buildWeekDateHints,
  filterEntriesByCampus,
  getCampusForClass,
} from './utils/campus';
import {
  loadPPCT,
  savePPCT,
  clearPPCT,
  loadRoomConfig,
  saveRoomConfig,
  loadDiaryEntries,
  saveDiaryEntries,
  loadTeacherProfile,
  saveTeacherProfile,
  clearTeacherProfile,
  loadTeacherRoster,
  saveTeacherRoster,
  createSchoolBackup,
  restoreSchoolBackup,
  defaultRoomConfig,
  emptyRoomConfig,
  emptyTeacherProfile,
  clearLocalWorkspaceCache,
  saveManualEntryOverride,
  applyManualOverrides,
  compressImageBase64,
  saveArchiveRecord,
  saveLastSchoolMeta,
  loadLastSchoolMeta,
  clearLastSchoolMeta,
  mirrorWorkspaceStateToLocal,
} from './utils/storage';
import { parseLBGExcel, parsePPCTExcel, isTinHocSubject } from './utils/excelParser';
import { extractTextFromPDF, parseLBGFromPDFText } from './utils/pdfParser';
import { generateDiaryEntries } from './utils/diaryGenerator';
import { exportDiaryToPDF, normalizeDayNumber } from './utils/pdfExport';
import { analyzeDiaryWithAI } from './utils/aiAnalyzer';
import { 
  sampleLBGItems, 
  sampleLBGItemsGV2, 
  samplePPCTLessons, 
  sampleSignatureGV1, 
  sampleSignatureGV2 
} from './utils/sampleData';
import { Header } from './components/Header';
import { UploadSection } from './components/UploadSection';
import { DiaryTable } from './components/DiaryTable';
import { ConfigModal } from './components/ConfigModal';
import { ArchiveManagerModal } from './components/ArchiveManagerModal';
import { AuthSchoolModal } from './components/AuthSchoolModal';
import { SchoolPersonnelModal } from './components/SchoolPersonnelModal';
import {
  PendingFirebaseMigration,
  ensureFirebaseConnected,
  fetchSchoolWorkspaceState,
  logoutSchoolWorkspace,
  pushSchoolWorkspaceState,
  restoreSchoolSession,
  subscribeToFirebaseAuth,
} from './utils/workspaceApi';
import { Users, CalendarCheck, Building2, Shield, UserCheck, FolderArchive, Lock, LogIn } from 'lucide-react';

export default function App() {
  // Navigation Tab State: 'teachers' = Tab 1, 'planner' = Tab 2, 'archive' = Tab 3 (Kho lưu trữ)
  const [activeTab, setActiveTab] = useState<'teachers' | 'planner' | 'archive'>('teachers');

  // State (always starts completely clean & empty until a school/teacher account logs in)
  const [roomConfig, setRoomConfig] = useState<RoomConfig>(emptyRoomConfig);
  const [isConfigOpen, setIsConfigOpen] = useState<boolean>(false);
  const [isArchiveModalOpen, setIsArchiveModalOpen] = useState<boolean>(false);
  
  const [ppctList, setPpctList] = useState<PPCTLesson[]>([]);
  const [ppctFileName, setPpctFileName] = useState<string | null>(null);
  
  const [gv1Profile, setGv1Profile] = useState<TeacherProfile>(() => emptyTeacherProfile('gv1'));
  const [gv2Profile, setGv2Profile] = useState<TeacherProfile>(() => emptyTeacherProfile('gv2'));

  const [teachersRoster, setTeachersRoster] = useState<TeacherProfile[]>([]);

  // Selected teacher IDs in Tab 2 for generating logbook
  const [selectedTeacherIds, setSelectedTeacherIds] = useState<string[]>([]);
  
  const [diaryEntries, setDiaryEntries] = useState<DiaryEntry[]>([]);
  const [selectedWeek, setSelectedWeek] = useState<number | 'ALL'>('ALL');
  const [selectedTeacherFilter, setSelectedTeacherFilter] = useState<string>('ALL');
  const [activeCampus, setActiveCampus] = useState<CampusId>('tan_loan');
  
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [isAIAnalyzing, setIsAIAnalyzing] = useState<boolean>(false);
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'info' | 'error' } | null>(null);

  const [startWeek, setStartWeek] = useState<number>(1);
  const [endWeek, setEndWeek] = useState<number>(20);

  // School Workspace & RBAC (Firebase Auth + Firestore)
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [schoolSession, setSchoolSession] = useState<SchoolAuthSession | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState<boolean>(false);
  const [pendingFirebaseMigration, setPendingFirebaseMigration] = useState<PendingFirebaseMigration | null>(null);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const manualAuthActionRef = useRef<boolean>(false);
  const latestVersionRef = useRef<number>(0);
  const isMutatingRef = useRef<boolean>(false);

  const isAdmin = Boolean(schoolSession && schoolSession.member.role === 'admin');
  const currentTeacherId = schoolSession?.member.linkedTeacherId;
  const linkedRosterTeacher = teachersRoster.find((t) => t.id === currentTeacherId);
  const currentTeacherName = linkedRosterTeacher?.name || schoolSession?.member.displayName;

  const canModifyTeacher = (teacherId: string): boolean => {
    if (isAdmin) return true;
    const t = teachersRoster.find((item) => item.id === teacherId);
    if (currentTeacherId && teacherId === currentTeacherId) return true;
    if (currentTeacherName && t?.name?.trim().toLowerCase() === currentTeacherName.trim().toLowerCase()) {
      return true;
    }
    return false;
  };

  const isOwnedByCurrentUser = (entry: DiaryEntry): boolean => {
    if (isAdmin) return true;
    if (currentTeacherId && entry.teacherId === currentTeacherId) return true;
    const entryTeacher = (entry.teacherName || '').trim().toLowerCase();
    const myNames = [
      (linkedRosterTeacher?.name || '').trim().toLowerCase(),
      (schoolSession?.member.displayName || '').trim().toLowerCase(),
    ].filter(Boolean);
    return Boolean(entryTeacher && myNames.includes(entryTeacher));
  };

  // Helper to combine LBG items from selected teachers
  const getCombinedLBGItems = (
    rosterOrP1?: TeacherProfile[] | TeacherProfile,
    selectedIdsOrP2?: string[] | TeacherProfile
  ): LBGItem[] => {
    let roster: TeacherProfile[] = teachersRoster;
    let selectedIds = selectedTeacherIds;

    if (Array.isArray(rosterOrP1)) {
      roster = rosterOrP1;
      if (Array.isArray(selectedIdsOrP2)) {
        selectedIds = selectedIdsOrP2;
      }
    } else if (rosterOrP1 && selectedIdsOrP2 && !Array.isArray(selectedIdsOrP2)) {
      roster = [rosterOrP1, selectedIdsOrP2];
      selectedIds = roster.map((t) => t.id);
    }

    const selectedProfiles = roster.filter(
      (t) => selectedIds.length === 0 || selectedIds.includes(t.id)
    );
    const combined: LBGItem[] = [];
    selectedProfiles.forEach((t) => {
      (t.lbgItems || []).forEach((item) => {
        combined.push({
          ...item,
          teacherId: t.id,
          teacherName: item.teacherName || t.name,
        });
      });
    });
    return combined;
  };

  // Helper signatures map for all teachers in roster
  const getSignaturesMap = (rosterOrP1?: TeacherProfile[] | TeacherProfile, p2?: TeacherProfile): Record<string, string | null | undefined> => {
    const map: Record<string, string | null | undefined> = {};
    let roster: TeacherProfile[] = teachersRoster;

    if (Array.isArray(rosterOrP1)) {
      roster = rosterOrP1;
    } else if (rosterOrP1 && p2) {
      roster = [rosterOrP1, p2];
    }

    roster.forEach((t) => {
      if (t.id) map[t.id] = t.signatureUrl;
      if (t.name) map[t.name.toLowerCase()] = t.signatureUrl;
    });

    return map;
  };

  // Helper to sanitize diary entries (strictly remove non-Tin, Múa dân gian & pure theory items)
  const cleanDiaryList = (entries: DiaryEntry[]): DiaryEntry[] => {
    return entries.filter((e) => {
      const l = (e.lessonName || '').toLowerCase();
      const s = (e.subject || '').toLowerCase();
      if (
        l.includes('múa') || 
        l.includes('dân gian') || 
        l.includes('tuyên quang') || 
        l.includes('nghệ thuật') ||
        l.includes('công nghệ') ||
        s.includes('công nghệ') ||
        l.includes('mạng điện') ||
        l.includes('thiết kế mạng điện')
      ) {
        return false;
      }
      if (
        l.includes('thông tin trong môi trường số') ||
        l.includes('thông tin trong máy tính') ||
        l.includes('thế giới kỹ thuật số') ||
        l.includes('tiết 1 - lt') ||
        l.includes('(tiết 1 - lt)') ||
        (l.includes('lý thuyết') && !l.includes('thực hành'))
      ) {
        return false;
      }
      if (!isTinHocSubject(s, l, undefined, `${s} ${l}`)) {
        return false;
      }
      return true;
    });
  };

  const isFakeSampleSignature = (sig?: string | null): boolean =>
    Boolean(sig && (sig === sampleSignatureGV1 || sig === sampleSignatureGV2));

  const initLocalWorkspace = useCallback(() => {
    const savedConfig = loadRoomConfig();
    setRoomConfig(savedConfig);
    if (savedConfig.startWeek) setStartWeek(savedConfig.startWeek);
    if (savedConfig.endWeek) setEndWeek(savedConfig.endWeek);

    let p1 = loadTeacherProfile('gv1', savedConfig.teacherInCharge);
    let p2 = loadTeacherProfile('gv2', savedConfig.secondTeacherName);

    // Never auto-inject fake sample signatures or fake sample LBG files over real user data.
    // Also clean out any stale built-in fake SVG sample signatures previously auto-injected.
    if (isFakeSampleSignature(p1.signatureUrl)) {
      p1 = { ...p1, signatureUrl: null };
      saveTeacherProfile(p1);
    }
    if (isFakeSampleSignature(p2.signatureUrl)) {
      p2 = { ...p2, signatureUrl: null };
      saveTeacherProfile(p2);
    }
    setGv1Profile(p1);
    setGv2Profile(p2);

    const loadedRoster = loadTeacherRoster(savedConfig, p1, p2);
    let rosterCleaned = false;
    const syncedRoster = loadedRoster.map((t) => {
      let nextSig = t.signatureUrl;
      if (isFakeSampleSignature(nextSig)) {
        nextSig = null;
        rosterCleaned = true;
      }
      if (t.id === 'gv1' && !nextSig && p1.signatureUrl && !isFakeSampleSignature(p1.signatureUrl)) {
        nextSig = p1.signatureUrl;
      }
      if (t.id === 'gv2' && !nextSig && p2.signatureUrl && !isFakeSampleSignature(p2.signatureUrl)) {
        nextSig = p2.signatureUrl;
      }
      return {
        ...t,
        signatureUrl: nextSig || null,
      };
    });
    setTeachersRoster(syncedRoster);
    if (rosterCleaned) {
      saveTeacherRoster(syncedRoster);
    }
    const allRosterIds = syncedRoster.map((t) => t.id);
    setSelectedTeacherIds(allRosterIds);

    const savedPPCT = loadPPCT();
    let currentPPCT: PPCTLesson[] = samplePPCTLessons;
    if (savedPPCT && savedPPCT.lessons && savedPPCT.lessons.length > 0) {
      let cleaned = savedPPCT.lessons;
      if (cleaned.length > 140) {
        const seen = new Set<string>();
        cleaned = cleaned.filter((l) => {
          const num = Number(l.lessonNumber);
          if (num < 1 || num > 35) return false;
          const key = `${l.grade || '6'}_${num}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        savePPCT(cleaned, savedPPCT.fileName);
      }
      currentPPCT = cleaned;
      setPpctList(cleaned);
      setPpctFileName(savedPPCT.fileName);
    } else {
      setPpctList(samplePPCTLessons);
      setPpctFileName('Phan_phoi_chuong_trinh_Chuan.xlsx');
      savePPCT(samplePPCTLessons, 'Phan_phoi_chuong_trinh_Chuan.xlsx');
    }

    const savedDiary = loadDiaryEntries();
    if (savedDiary && Array.isArray(savedDiary.entries) && savedDiary.entries.length > 0) {
      const sigMap = getSignaturesMap(syncedRoster);
      const restoredWithSig = savedDiary.entries.map((entry) => {
        const matchedSig =
          (entry.teacherId && sigMap[entry.teacherId]) ||
          (entry.teacherName && sigMap[entry.teacherName.trim().toLowerCase()]) ||
          (isFakeSampleSignature(entry.teacherSignature) ? undefined : entry.teacherSignature) ||
          undefined;
        return { ...entry, teacherSignature: matchedSig };
      });
      const cleaned = cleanDiaryList(restoredWithSig);
      setDiaryEntries(cleaned);
    } else {
      const combined = getCombinedLBGItems(syncedRoster, allRosterIds);
      if (combined.length > 0) {
        const freshGenerated = generateDiaryEntries(
          combined,
          currentPPCT,
          savedConfig,
          null,
          getSignaturesMap(syncedRoster)
        );
        const withOverrides = applyManualOverrides(freshGenerated);
        const cleaned = cleanDiaryList(withOverrides);
        setDiaryEntries(cleaned);
        saveDiaryEntries(cleaned);
      } else {
        setDiaryEntries([]);
      }
    }
  }, []);

  const showNotification = (message: string, type: 'success' | 'info' | 'error' = 'success') => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 4000);
  };

  const applyWorkspaceState = useCallback((state: SchoolWorkspaceState, selectAll = false) => {
    if (state.roomConfig) {
      setRoomConfig(state.roomConfig);
      if (state.roomConfig.startWeek) setStartWeek(state.roomConfig.startWeek);
      if (state.roomConfig.endWeek) setEndWeek(state.roomConfig.endWeek);
    }
    if (Array.isArray(state.ppctList)) {
      setPpctList(state.ppctList);
    }
    if (state.ppctFileName !== undefined) {
      setPpctFileName(state.ppctFileName);
    }
    if (Array.isArray(state.teachersRoster)) {
      setTeachersRoster(state.teachersRoster);
      const rosterIds = state.teachersRoster.map((t) => t.id);
      setSelectedTeacherIds((prev) => {
        if (selectAll || prev.length === 0) return rosterIds;
        const kept = prev.filter((id) => rosterIds.includes(id));
        const newlyAdded = rosterIds.filter((id) => !prev.includes(id));
        return [...kept, ...newlyAdded];
      });
      const p1 = state.teachersRoster.find((t) => t.id === 'gv1') || state.teachersRoster[0];
      const p2 = state.teachersRoster.find((t) => t.id === 'gv2') || state.teachersRoster[1];
      if (p1) setGv1Profile(p1);
      if (p2) setGv2Profile(p2);
    }
    if (Array.isArray(state.diaryEntries)) {
      const rosterForSig = Array.isArray(state.teachersRoster) ? state.teachersRoster : [];
      const sigMap = getSignaturesMap(rosterForSig);
      const hydrated = state.diaryEntries.map((entry) => {
        const sig =
          (entry.teacherId && sigMap[entry.teacherId]) ||
          (entry.teacherName && sigMap[entry.teacherName.trim().toLowerCase()]) ||
          (isFakeSampleSignature(entry.teacherSignature) ? undefined : entry.teacherSignature) ||
          undefined;
        return { ...entry, teacherSignature: sig };
      });
      setDiaryEntries(hydrated);
    }
    // Always mirror Firestore state into localStorage so offline reloads preserve the latest snapshot
    mirrorWorkspaceStateToLocal(state);
  }, []);

  const resetToEmptyWorkspace = useCallback(() => {
    setRoomConfig(emptyRoomConfig);
    setPpctList([]);
    setPpctFileName(null);
    setGv1Profile(emptyTeacherProfile('gv1'));
    setGv2Profile(emptyTeacherProfile('gv2'));
    setTeachersRoster([]);
    setSelectedTeacherIds([]);
    setDiaryEntries([]);
    setSelectedWeek('ALL');
    setSelectedTeacherFilter('ALL');
    setStartWeek(1);
    setEndWeek(20);
    setIsConfigOpen(false);
    setIsArchiveModalOpen(false);
  }, []);

  // Subscribe to Firebase Auth for persistent cloud school restore (keep workspace cleanly empty while logged out)
  useEffect(() => {
    let cancelled = false;

    const unsubscribe = subscribeToFirebaseAuth((user) => {
      if (cancelled) return;
      setFirebaseUser(user);

      if (!user) {
        manualAuthActionRef.current = false;
        setSchoolSession(null);
        resetToEmptyWorkspace();
        return;
      }

      if ((!user.emailVerified && !user.isAnonymous) || manualAuthActionRef.current) return;

      restoreSchoolSession(user)
        .then((restored) => {
          if (cancelled || manualAuthActionRef.current) return;
          if (restored) {
            latestVersionRef.current = restored.session.version || 0;
            saveLastSchoolMeta({
              schoolId: restored.session.schoolId,
              schoolName: restored.session.schoolName,
              username: restored.session.member.email || restored.session.member.username,
            });
            setSchoolSession(restored.session);
            applyWorkspaceState(restored.state, true);
          } else {
            setSchoolSession(null);
            resetToEmptyWorkspace();
          }
        })
        .catch((err) => {
          console.warn('Could not restore Firebase school session:', err);
          setSchoolSession(null);
          resetToEmptyWorkspace();
        });
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [resetToEmptyWorkspace, applyWorkspaceState]);

  const syncStateToSchool = async (overrides?: Partial<SchoolWorkspaceState>) => {
    if (!schoolSession) return null;
    const payload: SchoolWorkspaceState = {
      roomConfig: overrides?.roomConfig ?? roomConfig,
      ppctList: overrides?.ppctList ?? ppctList,
      ppctFileName: overrides?.ppctFileName !== undefined ? overrides.ppctFileName : ppctFileName,
      teachersRoster: overrides?.teachersRoster ?? teachersRoster,
      diaryEntries: overrides?.diaryEntries ?? diaryEntries,
    };
    // Always mirror immediately into localStorage before network request
    mirrorWorkspaceStateToLocal(payload);
    isMutatingRef.current = true;
    setIsSyncing(true);
    try {
      const res = await pushSchoolWorkspaceState(schoolSession.schoolId, payload);
      latestVersionRef.current = Math.max(latestVersionRef.current, res.version || 0);
      const nextSchoolName = res.schoolName || res.state.roomConfig.schoolName || schoolSession.schoolName;
      saveLastSchoolMeta({
        schoolId: schoolSession.schoolId,
        schoolName: nextSchoolName,
        username: schoolSession.member.username || schoolSession.member.email || '',
      });
      setSchoolSession((prev) =>
        prev
          ? {
              ...prev,
              schoolName: nextSchoolName,
              version: res.version,
              updatedAt: res.updatedAt,
            }
          : null
      );
      applyWorkspaceState(res.state);
      return res.state;
    } catch (err: any) {
      showNotification(err.message || 'Không thể đồng bộ dữ liệu lên Firebase (đã lưu dự phòng trên máy).', 'error');
      return null;
    } finally {
      isMutatingRef.current = false;
      setIsSyncing(false);
    }
  };

  const handleSyncNow = useCallback(async (silent = false) => {
    if (!schoolSession) return;
    if (silent && isMutatingRef.current) return;
    if (!silent) setIsSyncing(true);
    try {
      const { sessionUpdate, state } = await fetchSchoolWorkspaceState(schoolSession.schoolId);
      if (silent && isMutatingRef.current) return;
      const serverVersion = sessionUpdate.version ?? 0;
      const shouldApply = !silent || serverVersion > latestVersionRef.current;

      if (serverVersion >= latestVersionRef.current) {
        latestVersionRef.current = serverVersion;
        setSchoolSession((prev) =>
          prev
            ? {
                ...prev,
                schoolName: sessionUpdate.schoolName ?? prev.schoolName,
                member: sessionUpdate.member ?? prev.member,
                members: sessionUpdate.members ?? prev.members,
                joinCode: sessionUpdate.joinCode ?? prev.joinCode,
                version: sessionUpdate.version ?? prev.version,
                updatedAt: sessionUpdate.updatedAt ?? prev.updatedAt,
              }
            : null
        );
      }

      if (shouldApply && serverVersion >= latestVersionRef.current) {
        applyWorkspaceState(state);
      }
      if (!silent) {
        showNotification(`Đã đồng bộ dữ liệu mới nhất từ Firebase cho trường "${sessionUpdate.schoolName || schoolSession.schoolName}"!`);
      }
    } catch (err: any) {
      if (!silent) {
        showNotification(err.message || 'Không thể tải dữ liệu đồng bộ từ Firebase.', 'error');
      }
    } finally {
      if (!silent) setIsSyncing(false);
    }
  }, [schoolSession, applyWorkspaceState]);

  const handleAuthSuccess = (nextSession: SchoolAuthSession, nextState: SchoolWorkspaceState) => {
    manualAuthActionRef.current = true;
    latestVersionRef.current = nextSession.version || 0;
    saveLastSchoolMeta({
      schoolId: nextSession.schoolId,
      schoolName: nextSession.schoolName,
      username: nextSession.member.username,
    });
    setSchoolSession(nextSession);
    applyWorkspaceState(nextState, true);
  };

  const handleUpdateSchoolMembers = (members: SchoolMember[], newJoinCode?: string) => {
    setSchoolSession((prev) =>
      prev
        ? {
            ...prev,
            members,
            ...(newJoinCode ? { joinCode: newJoinCode } : {}),
          }
        : null
    );
  };

  const handleMembersAndStateUpdated = (payload: {
    members?: SchoolMember[];
    activeMember?: SchoolMember;
    state?: SchoolWorkspaceState;
    version?: number;
    updatedAt?: string;
  }) => {
    if (typeof payload.version === 'number') {
      latestVersionRef.current = Math.max(latestVersionRef.current, payload.version);
    }
    setSchoolSession((prev) =>
      prev
        ? {
            ...prev,
            ...(payload.activeMember ? { member: payload.activeMember } : {}),
            ...(payload.members ? { members: payload.members } : {}),
            ...(typeof payload.version === 'number' ? { version: payload.version } : {}),
            ...(payload.updatedAt ? { updatedAt: payload.updatedAt } : {}),
          }
        : null
    );
    if (payload.state) {
      applyWorkspaceState(payload.state);
    }
  };

  const handleOpenPersonnelModal = () => {
    setActiveTab('teachers');
  };

  const handleConnectFirebase = async () => {
    try {
      const user = await ensureFirebaseConnected();
      const restored = await restoreSchoolSession(user);
      if (restored) {
        handleAuthSuccess(restored.session, restored.state);
        showNotification(
          `Đã kết nối Firebase và khôi phục "${restored.session.schoolName}" (${restored.session.member.displayName}).`
        );
      } else {
        setIsAuthModalOpen(true);
        showNotification('Đã kết nối mặc định Firebase Cloud! Hãy đăng nhập tài khoản trường hoặc giáo viên.', 'info');
      }
    } catch (err: any) {
      showNotification(err?.message || 'Không thể kết nối Firebase Cloud.', 'error');
    }
  };

  const handleLogoutSchool = async () => {
    manualAuthActionRef.current = true;
    latestVersionRef.current = 0;
    setPendingFirebaseMigration(null);
    clearLastSchoolMeta();
    clearLocalWorkspaceCache();
    await logoutSchoolWorkspace();
    setSchoolSession(null);
    resetToEmptyWorkspace();
    showNotification('Đã đăng xuất tài khoản trường/giáo viên và làm sạch dữ liệu hiển thị.', 'info');
  };

  const handleChangeWeekRange = (start: number, end: number) => {
    if (!isAdmin) {
      showNotification('Chỉ Quản trị viên trường mới có quyền thay đổi phạm vi tuần tạo sổ.', 'error');
      return;
    }
    setStartWeek(start);
    setEndWeek(end);
    const updated = { ...roomConfig, startWeek: start, endWeek: end };
    setRoomConfig(updated);
    saveRoomConfig(updated);
    syncStateToSchool({ roomConfig: updated });
    showNotification(`Đã thiết lập phạm vi tạo sổ từ Tuần ${start} đến Tuần ${end}.`);
  };

  // Change Teacher Name
  const handleChangeTeacherName = (teacherId: string, newName: string) => {
    if (!newName.trim()) return;
    const trimmed = newName.trim();
    if (teacherId === 'gv1') {
      const updatedP1: TeacherProfile = { ...gv1Profile, name: trimmed };
      setGv1Profile(updatedP1);
      saveTeacherProfile(updatedP1);
      const updatedCfg: RoomConfig = { ...roomConfig, teacherInCharge: trimmed };
      setRoomConfig(updatedCfg);
      saveRoomConfig(updatedCfg);

      // Refresh diary
      const combined = getCombinedLBGItems(updatedP1, gv2Profile);
      if (combined.length > 0) {
        const generated = generateDiaryEntries(combined, ppctList, updatedCfg, null, getSignaturesMap(updatedP1, gv2Profile));
        const withOverrides = applyManualOverrides(generated);
        setDiaryEntries(withOverrides);
        saveDiaryEntries(withOverrides);
      }
      showNotification(`Đã cập nhật tên GV 1: ${trimmed}`);
    } else {
      const updatedP2: TeacherProfile = { ...gv2Profile, name: trimmed };
      setGv2Profile(updatedP2);
      saveTeacherProfile(updatedP2);
      const updatedCfg: RoomConfig = { ...roomConfig, secondTeacherName: trimmed };
      setRoomConfig(updatedCfg);
      saveRoomConfig(updatedCfg);

      // Refresh diary
      const combined = getCombinedLBGItems(gv1Profile, updatedP2);
      if (combined.length > 0) {
        const generated = generateDiaryEntries(combined, ppctList, updatedCfg, null, getSignaturesMap(gv1Profile, updatedP2));
        const withOverrides = applyManualOverrides(generated);
        setDiaryEntries(withOverrides);
        saveDiaryEntries(withOverrides);
      }
      showNotification(`Đã cập nhật tên GV 2: ${trimmed}`);
    }
  };

  // Toggle teacher selection in Tab 2
  const handleToggleSelectTeacher = (teacherId: string) => {
    setSelectedTeacherIds((prev) => {
      let next: string[];
      if (prev.includes(teacherId)) {
        next = prev.filter((id) => id !== teacherId);
      } else {
        next = [...prev, teacherId];
      }

      if (isAdmin) {
        const combined = getCombinedLBGItems(teachersRoster, next);
        const generated = generateDiaryEntries(
          combined,
          ppctList,
          roomConfig,
          null,
          getSignaturesMap(teachersRoster)
        );
        const withOverrides = schoolSession ? generated : applyManualOverrides(generated);
        const cleaned = cleanDiaryList(withOverrides);
        setDiaryEntries(cleaned);
        if (!schoolSession) saveDiaryEntries(cleaned);
      }

      return next;
    });
  };

  // Select / Deselect all teachers in Tab 2
  const handleSelectAllTeachers = (select: boolean) => {
    const next = select ? teachersRoster.map((t) => t.id) : [];
    setSelectedTeacherIds(next);

    if (isAdmin) {
      const combined = getCombinedLBGItems(teachersRoster, next);
      const generated = generateDiaryEntries(
        combined,
        ppctList,
        roomConfig,
        null,
        getSignaturesMap(teachersRoster)
      );
      const withOverrides = schoolSession ? generated : applyManualOverrides(generated);
      const cleaned = cleanDiaryList(withOverrides);
      setDiaryEntries(cleaned);
      if (!schoolSession) saveDiaryEntries(cleaned);
    }
  };

  // Upload Lịch Báo Giảng cho Giáo viên (Hỗ trợ tất cả Giáo viên trong Danh sách Tab 1)
  const handleUploadLBGForTeacher = async (teacherId: string, file: File) => {
    if (!canModifyTeacher(teacherId)) {
      showNotification('Bạn chỉ được phép tải Lịch báo giảng cho hồ sơ của chính mình.', 'error');
      return;
    }
    setIsProcessing(true);
    try {
      const fileName = file.name;
      const isPdf = fileName.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
      
      let items: LBGItem[] = [];
      const targetTeacher = teachersRoster.find((t) => t.id === teacherId);
      let extractedTeacher = targetTeacher ? targetTeacher.name : '';
      let sheetCountText = '';

      if (isPdf) {
        // PDF Processing
        try {
          const { pagesText, fullText } = await extractTextFromPDF(file);
          
          try {
            const aiRes = await fetch('/api/ai/parse-lbg-pdf', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ fullText, pagesText }),
            });
            if (aiRes.ok) {
              const aiData = await aiRes.json();
              if (aiData.items && aiData.items.length > 0) {
                items = aiData.items;
                if (aiData.teacherName) extractedTeacher = aiData.teacherName;
              }
            }
          } catch (aiErr) {
            console.warn('PDF AI parse error, using local fallback:', aiErr);
          }

          if (items.length === 0) {
            const localParsed = parseLBGFromPDFText(pagesText);
            items = localParsed.items;
            if (localParsed.teacherName) extractedTeacher = localParsed.teacherName;
          }

          sheetCountText = `${pagesText.length} trang PDF`;
        } catch (pdfErr) {
          console.error('Lỗi phân tích PDF:', pdfErr);
          showNotification('Không thể giải mã tệp PDF LBG. Vui lòng kiểm tra lại.', 'error');
          setIsProcessing(false);
          return;
        }
      } else {
        // Excel Processing
        const data = await file.arrayBuffer();
        const workbook = XLSX.read(data, { type: 'array' });
        const parseResult = parseLBGExcel(workbook);
        items = parseResult.items;
        if (parseResult.teacherName) extractedTeacher = parseResult.teacherName;
        sheetCountText = `${workbook.SheetNames.length} sheet tuần`;
      }
      
      if (items.length === 0) {
        showNotification('Không tìm thấy dữ liệu tiết dạy hợp lệ trong tệp Lịch báo giảng.', 'error');
        setIsProcessing(false);
        return;
      }

      // Tag items with this teacher's identity
      const teacherName = !isAdmin
        ? (targetTeacher?.name || currentTeacherName || 'Giáo viên')
        : (extractedTeacher || targetTeacher?.name || 'Giáo viên');
      const taggedItems: LBGItem[] = items.map((i) => ({
        ...i,
        teacherId,
        teacherName: !isAdmin ? teacherName : (i.teacherName || teacherName),
      }));

      // Update the teacher profile in roster
      const updatedRoster = teachersRoster.map((t) => {
        if (t.id === teacherId) {
          return {
            ...t,
            name: teacherName,
            lbgFileName: fileName,
            lbgItems: taggedItems,
          };
        }
        return t;
      });

      setTeachersRoster(updatedRoster);
      saveTeacherRoster(updatedRoster);

      // Auto ensure teacher is included in selectedTeacherIds
      let nextSelected = selectedTeacherIds;
      if (!selectedTeacherIds.includes(teacherId)) {
        nextSelected = [...selectedTeacherIds, teacherId];
        setSelectedTeacherIds(nextSelected);
      }

      // Sync primary/secondary profile for backward compatibility
      if (teacherId === 'gv1') {
        const nextP1 = { ...gv1Profile, name: teacherName, lbgFileName: fileName, lbgItems: taggedItems };
        setGv1Profile(nextP1);
        saveTeacherProfile(nextP1);
      } else if (teacherId === 'gv2') {
        const nextP2 = { ...gv2Profile, name: teacherName, lbgFileName: fileName, lbgItems: taggedItems };
        setGv2Profile(nextP2);
        saveTeacherProfile(nextP2);
      }

      let finalEntries: DiaryEntry[];
      if (isAdmin) {
        const parsedWeeks = taggedItems.map((i) => i.week).filter((w) => w > 0);
        if (parsedWeeks.length > 0) {
          const maxParsed = Math.max(...parsedWeeks);
          if (maxParsed > endWeek) {
            setEndWeek(maxParsed);
            saveRoomConfig({ ...roomConfig, endWeek: maxParsed });
          }
        }
        const combined = getCombinedLBGItems(updatedRoster, nextSelected);
        const generated = generateDiaryEntries(
          combined,
          ppctList,
          roomConfig,
          null,
          getSignaturesMap(updatedRoster)
        );
        finalEntries = cleanDiaryList(schoolSession ? generated : applyManualOverrides(generated));
      } else {
        // Teacher only regenerates their own diary rows while preserving colleagues' entries
        const otherEntries = diaryEntries.filter((e) => !isOwnedByCurrentUser(e));
        const myGenerated = generateDiaryEntries(
          taggedItems,
          ppctList,
          roomConfig,
          null,
          getSignaturesMap(updatedRoster)
        );
        finalEntries = cleanDiaryList([...otherEntries, ...myGenerated]);
      }

      setDiaryEntries(finalEntries);
      saveDiaryEntries(finalEntries, fileName);
      await syncStateToSchool({ teachersRoster: updatedRoster, diaryEntries: finalEntries });

      showNotification(`Đã nạp LBG cho Giáo viên ${teacherName} (${sheetCountText}, ${taggedItems.length} tiết).`);
    } catch (err: any) {
      console.error('Lỗi khi đọc file LBG:', err);
      showNotification('Không thể đọc file LBG. Vui lòng kiểm tra định dạng tệp.', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  // Clear LBG for Teacher
  const handleClearLBGForTeacher = async (teacherId: string) => {
    if (!canModifyTeacher(teacherId)) {
      showNotification('Bạn chỉ được phép xóa Lịch báo giảng của chính mình.', 'error');
      return;
    }

    const updatedRoster = teachersRoster.map((t) => {
      if (t.id === teacherId) {
        return { ...t, lbgFileName: null, lbgItems: [] };
      }
      return t;
    });

    setTeachersRoster(updatedRoster);
    saveTeacherRoster(updatedRoster);

    let finalEntries: DiaryEntry[];
    if (isAdmin) {
      const combined = getCombinedLBGItems(updatedRoster, selectedTeacherIds);
      const generated = generateDiaryEntries(
        combined,
        ppctList,
        roomConfig,
        null,
        getSignaturesMap(updatedRoster)
      );
      finalEntries = cleanDiaryList(schoolSession ? generated : applyManualOverrides(generated));
    } else {
      finalEntries = diaryEntries.filter((e) => !isOwnedByCurrentUser(e));
    }

    setDiaryEntries(finalEntries);
    saveDiaryEntries(finalEntries);
    await syncStateToSchool({ teachersRoster: updatedRoster, diaryEntries: finalEntries });
    showNotification('Đã xóa Lịch báo giảng của Giáo viên.');
  };

  // Upload Chữ Ký cho Teacher
  const handleUploadSignatureForTeacher = (teacherId: string, file: File) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      const rawBase64 = e.target?.result as string;
      if (rawBase64) {
        const base64 = await compressImageBase64(rawBase64, 320, 120);
        const nextRoster = teachersRoster.map((t) =>
          t.id === teacherId ? { ...t, signatureUrl: base64 } : t
        );
        setTeachersRoster(nextRoster);
        saveTeacherRoster(nextRoster);

        let nextGv1 = gv1Profile;
        let nextGv2 = gv2Profile;
        if (teacherId === 'gv1') {
          nextGv1 = { ...gv1Profile, signatureUrl: base64 };
          setGv1Profile(nextGv1);
          saveTeacherProfile(nextGv1);
        } else if (teacherId === 'gv2') {
          nextGv2 = { ...gv2Profile, signatureUrl: base64 };
          setGv2Profile(nextGv2);
          saveTeacherProfile(nextGv2);
        }

        const targetTeacher = nextRoster.find((t) => t.id === teacherId);
        const updated = diaryEntries.map((entry) => {
          const isThisGV =
            entry.teacherId === teacherId ||
            (targetTeacher && entry.teacherName?.toLowerCase() === targetTeacher.name.toLowerCase());
          return isThisGV ? { ...entry, teacherSignature: base64 } : entry;
        });

        setDiaryEntries(updated);
        saveDiaryEntries(updated);
        await syncStateToSchool({ teachersRoster: nextRoster, diaryEntries: updated });

        showNotification(`Đã lưu vĩnh viễn chữ ký của ${targetTeacher?.name || teacherId}.`);
      }
    };
    reader.readAsDataURL(file);
  };

  // Clear Chữ Ký cho Teacher
  const handleClearSignatureForTeacher = async (teacherId: string) => {
    const nextRoster = teachersRoster.map((t) =>
      t.id === teacherId ? { ...t, signatureUrl: null } : t
    );
    setTeachersRoster(nextRoster);
    saveTeacherRoster(nextRoster);

    if (teacherId === 'gv1') {
      const nextGv1 = { ...gv1Profile, signatureUrl: null };
      setGv1Profile(nextGv1);
      saveTeacherProfile(nextGv1);
    } else if (teacherId === 'gv2') {
      const nextGv2 = { ...gv2Profile, signatureUrl: null };
      setGv2Profile(nextGv2);
      saveTeacherProfile(nextGv2);
    }

    const targetTeacher = nextRoster.find((t) => t.id === teacherId);
    const updated = diaryEntries.map((entry) => {
      const isThisGV =
        entry.teacherId === teacherId ||
        (targetTeacher && entry.teacherName?.toLowerCase() === targetTeacher.name.toLowerCase());
      return isThisGV ? { ...entry, teacherSignature: undefined } : entry;
    });

    setDiaryEntries(updated);
    saveDiaryEntries(updated);
    await syncStateToSchool({ teachersRoster: nextRoster, diaryEntries: updated });
    showNotification(`Đã xóa chữ ký của ${targetTeacher?.name || teacherId}.`);
  };

  // Upload Phân phối chương trình (Phụ lục 3) - Saved permanently
  const handleUploadPPCT = async (file: File) => {
    if (!isAdmin) {
      showNotification('Chỉ Quản trị viên trường mới có quyền tải hoặc thay đổi PPCT dùng chung.', 'error');
      return;
    }
    setIsProcessing(true);
    try {
      const fileName = file.name;
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array' });
      
      const parseResult = parsePPCTExcel(workbook);
      const lessons = parseResult.lessons;
      
      if (lessons.length === 0) {
        showNotification('Không tìm thấy dữ liệu trong tệp Phân phối chương trình.', 'error');
        setIsProcessing(false);
        return;
      }

      let currentConfig = { ...roomConfig };
      if (parseResult.schoolName) currentConfig.schoolName = parseResult.schoolName;
      if (parseResult.deptName) currentConfig.deptName = parseResult.deptName;
      if (parseResult.academicYear) currentConfig.academicYear = parseResult.academicYear;
      
      setRoomConfig(currentConfig);
      saveRoomConfig(currentConfig);

      setPpctList(lessons);
      setPpctFileName(fileName);
      savePPCT(lessons, fileName);

      // Re-generate diary with updated PPCT
      let finalEntries = diaryEntries;
      const combined = getCombinedLBGItems(teachersRoster, selectedTeacherIds);
      if (combined.length > 0) {
        const updatedEntries = generateDiaryEntries(
          combined,
          lessons,
          currentConfig,
          null,
          getSignaturesMap(teachersRoster)
        );
        finalEntries = cleanDiaryList(schoolSession ? updatedEntries : applyManualOverrides(updatedEntries));
        setDiaryEntries(finalEntries);
        saveDiaryEntries(finalEntries);
      }

      await syncStateToSchool({
        roomConfig: currentConfig,
        ppctList: lessons,
        ppctFileName: fileName,
        diaryEntries: finalEntries,
      });

      const practicals = lessons.filter((l) => l.isPractical).length;
      showNotification(`Đã lưu Phân phối chương trình (${lessons.length} tiết, ${practicals} tiết phòng máy, Trường: ${currentConfig.schoolName}).`);
    } catch (err: any) {
      console.error('Lỗi khi đọc file PPCT:', err);
      showNotification('Không thể đọc file PPCT. Vui lòng kiểm tra định dạng.', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  // AI Analysis Action - Evaluates LBG data and rebuilds diary entries
  const handleAnalyzeAI = async () => {
    const currentConfig = schoolSession ? roomConfig : loadRoomConfig();
    const effectiveSelectedIds = isAdmin
      ? selectedTeacherIds
      : teachersRoster.filter((t) => canModifyTeacher(t.id)).map((t) => t.id);

    const combined = getCombinedLBGItems(teachersRoster, effectiveSelectedIds);
    const scopedEntries = isAdmin ? diaryEntries : diaryEntries.filter((e) => isOwnedByCurrentUser(e));

    if (combined.length === 0 && scopedEntries.length === 0) {
      showNotification(
        isAdmin
          ? 'Vui lòng chọn Giáo viên và tải tệp Lịch báo giảng (Excel hoặc PDF) trước khi phân tích AI.'
          : 'Vui lòng tải tệp Lịch báo giảng (Excel hoặc PDF) của bạn trước khi phân tích AI.',
        'error'
      );
      return;
    }

    setIsAIAnalyzing(true);
    showNotification('Đang làm mới dữ liệu và phân tích AI đối soát Lịch báo giảng với PPCT...', 'info');

    const activeItems = combined.length > 0 ? combined : scopedEntries.map((e, idx) => ({
      id: `recon_${e.id || idx}`,
      week: e.week,
      dayOfWeek: e.dayOfWeek,
      date: e.date,
      period: typeof e.period === 'number' ? e.period : 1,
      session: e.session,
      className: e.className,
      subject: e.subject || 'Tin học',
      ppctPeriod: typeof e.ppctPeriod === 'number' ? e.ppctPeriod : undefined,
      lessonName: e.lessonName,
      teacherName: e.teacherName,
      teacherId: e.teacherId,
      notes: e.notes,
    }));

    const sigMap = getSignaturesMap(teachersRoster);

    const applyAnalyzedEntries = async (analyzedOwn: DiaryEntry[]) => {
      const merged = isAdmin
        ? analyzedOwn
        : [...diaryEntries.filter((e) => !isOwnedByCurrentUser(e)), ...analyzedOwn];

      if (isAdmin) {
        const parsedWeeks = merged.map((e) => e.week).filter((w) => w > 0);
        if (parsedWeeks.length > 0) {
          const maxParsed = Math.max(...parsedWeeks);
          if (maxParsed > endWeek) {
            setEndWeek(maxParsed);
          }
        }
      }

      setDiaryEntries(merged);
      if (!schoolSession) saveDiaryEntries(merged);
      await syncStateToSchool({ diaryEntries: merged });
    };

    try {
      const result = await analyzeDiaryWithAI(activeItems, ppctList, currentConfig, null);
      let finalEntries: DiaryEntry[] = [];

      if (result.success && result.entries.length > 0) {
        const enriched = result.entries.map((entry) => {
          const sig = (entry.teacherId && sigMap[entry.teacherId]) || 
                      (entry.teacherName && sigMap[entry.teacherName.trim().toLowerCase()]) || 
                      undefined;
          return {
            ...entry,
            teacherSignature: sig,
          };
        });
        finalEntries = cleanDiaryList(enriched);
      } else {
        const fallback = generateDiaryEntries(
          activeItems, 
          ppctList, 
          currentConfig, 
          null, 
          sigMap
        );
        finalEntries = cleanDiaryList(fallback);
      }

      await applyAnalyzedEntries(finalEntries);

      const count = finalEntries.filter((e) => e.className && !e.notes?.includes('Không có tiết')).length;
      showNotification(`Đã làm mới dữ liệu & phân tích AI thành công (${count} tiết thực hành phòng máy)!`);
    } catch (e: any) {
      console.error('Lỗi phân tích AI:', e);
      const fallback = generateDiaryEntries(
        activeItems, 
        ppctList, 
        currentConfig, 
        null, 
        sigMap
      );
      const cleanedFallback = cleanDiaryList(fallback);
      await applyAnalyzedEntries(cleanedFallback);
      showNotification('Đã làm mới và phân tích đối soát nhật ký thành công.');
    } finally {
      setIsAIAnalyzing(false);
    }
  };

  // Export PDF (Tân Loan, Việt Thành, or Both as 2 separate PDF files)
  const handleExportPDF = async (
    fromW?: number,
    toW?: number,
    teacherFilter: string = 'ALL',
    campusScope: CampusId | 'BOTH' = activeCampus
  ) => {
    setIsProcessing(true);
    const from = fromW !== undefined ? fromW : startWeek;
    const to = toW !== undefined ? toW : endWeek;
    
    let filterDesc = 'Tất cả GV được chọn';
    if (teacherFilter !== 'ALL') {
      const match = teachersRoster.find((t) => t.id === teacherFilter);
      if (match) {
        filterDesc = `GV: ${match.name}`;
      }
    }

    const campusLabel =
      campusScope === 'BOTH'
        ? 'Cả 2 quyển sổ (Tân Loan & Việt Thành)'
        : (CAMPUS_CONFIGS[campusScope]?.name || campusScope);

    showNotification(`Đang tạo tệp PDF ${campusLabel} (${filterDesc}, Tuần ${from} - ${to})...`, 'info');
    try {
      // Filter entries if teacher filter active
      const exportEntries = teacherFilter === 'ALL'
        ? diaryEntries
        : diaryEntries.filter((e) => {
            const match = teachersRoster.find((t) => t.id === teacherFilter);
            if (match) {
              return e.teacherId === match.id || (match.name && e.teacherName?.toLowerCase() === match.name.toLowerCase());
            }
            return true;
          });

      const sigMap = getSignaturesMap(teachersRoster);
      const dateHints = buildWeekDateHints(diaryEntries, getCombinedLBGItems(teachersRoster, selectedTeacherIds));

      if (campusScope === 'BOTH') {
        await exportDiaryToPDF(
          exportEntries,
          roomConfig,
          null,
          undefined,
          from,
          to,
          sigMap,
          'tan_loan',
          dateHints
        );
        await new Promise((resolve) => setTimeout(resolve, 350));
        await exportDiaryToPDF(
          exportEntries,
          roomConfig,
          null,
          undefined,
          from,
          to,
          sigMap,
          'viet_thanh',
          dateHints
        );
        showNotification(`Đã tải xuống 2 quyển sổ PDF riêng (Điểm chính Tân Loan & Điểm Việt Thành, Tuần ${from} - ${to})!`);
      } else {
        await exportDiaryToPDF(
          exportEntries,
          roomConfig,
          null,
          undefined,
          from,
          to,
          sigMap,
          campusScope,
          dateHints
        );
        showNotification(`Đã tải file PDF ${CAMPUS_CONFIGS[campusScope]?.name || campusScope} (${filterDesc}, Tuần ${from} - ${to}) thành công.`);
      }
    } catch (err: any) {
      console.error('Lỗi khi xuất PDF:', err);
      showNotification('Không thể xuất tệp PDF. Vui lòng thử lại.', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  // Sample data loader for testing: Prepares BOTH teachers with distinct schedules & signatures across both campuses
  const handleLoadSample = () => {
    // 1. PPCT
    setPpctList(samplePPCTLessons);
    setPpctFileName('Mau_PPCT_Tin_Hoc_6_7_10.xlsx');
    savePPCT(samplePPCTLessons, 'Mau_PPCT_Tin_Hoc_6_7_10.xlsx');

    // 2. GV 1: Thầy Hoàng Văn Đình Khoa
    const taggedGV1: LBGItem[] = sampleLBGItems.map((i) => ({
      ...i,
      teacherId: 'gv1' as const,
      teacherName: 'Hoàng Văn Đình Khoa',
    }));
    const nextGv1: TeacherProfile = {
      id: 'gv1',
      name: 'Hoàng Văn Đình Khoa',
      role: 'Giáo viên phụ trách phòng',
      subject: 'Tin học',
      lbgFileName: 'Mau_LBG_Thay_Khoa_Khoi_7_8_9.xlsx',
      lbgItems: taggedGV1,
      signatureUrl: sampleSignatureGV1,
    };
    setGv1Profile(nextGv1);
    saveTeacherProfile(nextGv1);

    // 3. GV 2: Cô Nguyễn Thị Mai
    const taggedGV2: LBGItem[] = sampleLBGItemsGV2.map((i) => ({
      ...i,
      teacherId: 'gv2' as const,
      teacherName: 'Nguyễn Thị Mai',
    }));
    const nextGv2: TeacherProfile = {
      id: 'gv2',
      name: 'Nguyễn Thị Mai',
      role: 'Giáo viên bộ môn',
      subject: 'Tin học',
      lbgFileName: 'Mau_LBG_Co_Mai_Khoi_6_8.xlsx',
      lbgItems: taggedGV2,
      signatureUrl: sampleSignatureGV2,
    };
    setGv2Profile(nextGv2);
    saveTeacherProfile(nextGv2);

    const nextRoster = [nextGv1, nextGv2];
    setTeachersRoster(nextRoster);
    saveTeacherRoster(nextRoster);
    setSelectedTeacherIds(['gv1', 'gv2']);

    // 4. Update room config with both teacher names
    const nextConfig: RoomConfig = {
      ...roomConfig,
      teacherInCharge: 'Hoàng Văn Đình Khoa',
      secondTeacherName: 'Nguyễn Thị Mai',
      startWeek: 1,
      endWeek: 7,
    };
    setRoomConfig(nextConfig);
    saveRoomConfig(nextConfig);
    setStartWeek(1);
    setEndWeek(7);

    // 5. Generate combined Diary
    const combined = [...taggedGV1, ...taggedGV2];
    const generated = generateDiaryEntries(
      combined,
      samplePPCTLessons,
      nextConfig,
      sampleSignatureGV1,
      { gv1: sampleSignatureGV1, gv2: sampleSignatureGV2 }
    );
    setDiaryEntries(generated);
    saveDiaryEntries(generated, 'Mau_LBG_2_Giao_Vien_Tin_Hoc.xlsx');
    syncStateToSchool({
      roomConfig: nextConfig,
      ppctList: samplePPCTLessons,
      ppctFileName: 'Phan_phoi_chuong_trinh_Chuan.xlsx',
      teachersRoster: nextRoster,
      diaryEntries: generated,
    });

    showNotification('Đã nạp thành công dữ liệu mẫu chuẩn của cả 2 Giáo viên Tin học (LBG và Chữ ký mẫu)!');
  };

  // Update single row with campus-aware slot-matching and permanent overrides persistence
  const handleUpdateEntry = (updated: DiaryEntry) => {
    if (!isAdmin && updated.className && !isOwnedByCurrentUser(updated)) {
      showNotification('Bạn chỉ có quyền chỉnh sửa tiết dạy của chính mình.', 'error');
      return;
    }

    const updatedDayNum = normalizeDayNumber(updated.dayOfWeek);
    const updatedCampus = getCampusForClass(updated.className, updated.campus);
    const existingSlot = diaryEntries.find((e) => {
      const eDayNum = normalizeDayNumber(e.dayOfWeek);
      const eCampus = getCampusForClass(e.className, e.campus);
      const isSameId = Boolean(e.id && updated.id && e.id === updated.id);
      const isSameSlot =
        e.week === updated.week &&
        e.session === updated.session &&
        Number(e.period) === Number(updated.period) &&
        eDayNum === updatedDayNum &&
        eCampus === updatedCampus;
      return isSameId || isSameSlot;
    });

    if (!isAdmin && existingSlot && existingSlot.className && !isOwnedByCurrentUser(existingSlot)) {
      showNotification('Không thể sửa hoặc xóa tiết dạy của giáo viên khác.', 'error');
      return;
    }

    if (!schoolSession) {
      saveManualEntryOverride(updated);
    }

    let matched = false;
    const next = diaryEntries.map((e) => {
      const eDayNum = normalizeDayNumber(e.dayOfWeek);
      const eCampus = getCampusForClass(e.className, e.campus);
      const isSameId = Boolean(e.id && updated.id && e.id === updated.id);
      const isSameSlot = e.week === updated.week && 
        e.session === updated.session && 
        Number(e.period) === Number(updated.period) &&
        eDayNum === updatedDayNum &&
        eCampus === updatedCampus;

      if (isSameId || isSameSlot) {
        matched = true;
        return {
          ...e,
          ...updated,
          campus: updatedCampus,
          id: e.id || updated.id,
        };
      }
      return e;
    });

    const finalEntries = matched ? next : [...next, { ...updated, campus: updatedCampus }];
    setDiaryEntries(finalEntries);
    saveDiaryEntries(finalEntries);
    syncStateToSchool({ diaryEntries: finalEntries });
    showNotification(`Đã lưu thay đổi vào sổ ${CAMPUS_CONFIGS[updatedCampus]?.shortName || 'Phòng Tin học'} (Tuần ${updated.week} - ${updated.dayOfWeek} - Tiết ${updated.period}).`);
  };

  // Khôi phục dữ liệu từ kho lưu trữ (theo tuần / theo tháng / cả năm)
  const handleRestoreFromArchive = (restoredEntries: DiaryEntry[], noteMessage: string) => {
    if (!isAdmin) {
      showNotification('Chỉ Quản trị viên trường mới có quyền khôi phục dữ liệu toàn sổ.', 'error');
      return;
    }
    const withOverrides = schoolSession ? restoredEntries : applyManualOverrides(restoredEntries);
    setDiaryEntries(withOverrides);
    saveDiaryEntries(withOverrides);
    syncStateToSchool({ diaryEntries: withOverrides });
    showNotification(noteMessage);
  };

  // Save room config
  const handleSaveConfig = async (newConfig: RoomConfig) => {
    if (!isAdmin) {
      showNotification('Chỉ Quản trị viên trường mới có quyền thay đổi cấu hình phòng máy.', 'error');
      return;
    }
    setRoomConfig(newConfig);
    saveRoomConfig(newConfig);
    if (newConfig.startWeek) setStartWeek(newConfig.startWeek);
    if (newConfig.endWeek) setEndWeek(newConfig.endWeek);

    // Sync teacher names with profiles and roster
    let updatedGv1 = gv1Profile;
    let updatedGv2 = gv2Profile;
    if (newConfig.teacherInCharge && newConfig.teacherInCharge !== gv1Profile.name) {
      updatedGv1 = { ...gv1Profile, name: newConfig.teacherInCharge };
      setGv1Profile(updatedGv1);
      saveTeacherProfile(updatedGv1);
    }
    if (newConfig.secondTeacherName && newConfig.secondTeacherName !== gv2Profile.name) {
      updatedGv2 = { ...gv2Profile, name: newConfig.secondTeacherName };
      setGv2Profile(updatedGv2);
      saveTeacherProfile(updatedGv2);
    }

    const updatedRoster = teachersRoster.map((t) => {
      if (t.id === 'gv1' && newConfig.teacherInCharge) return { ...t, name: newConfig.teacherInCharge };
      if (t.id === 'gv2' && newConfig.secondTeacherName) return { ...t, name: newConfig.secondTeacherName };
      return t;
    });
    setTeachersRoster(updatedRoster);
    saveTeacherRoster(updatedRoster);
    
    // Refresh diary entries
    let finalEntries = diaryEntries;
    const combined = getCombinedLBGItems(updatedRoster, selectedTeacherIds);
    if (combined.length > 0) {
      const generated = generateDiaryEntries(
        combined, 
        ppctList, 
        newConfig, 
        null, 
        getSignaturesMap(updatedRoster)
      );
      finalEntries = cleanDiaryList(schoolSession ? generated : applyManualOverrides(generated));
      setDiaryEntries(finalEntries);
      saveDiaryEntries(finalEntries);
    }

    if (schoolSession) {
      const synced = await syncStateToSchool({
        roomConfig: newConfig,
        teachersRoster: updatedRoster,
        diaryEntries: finalEntries,
      });
      if (synced) {
        const syncedSchoolName = synced.roomConfig.schoolName || newConfig.schoolName || schoolSession.schoolName;
        showNotification(`Đã lưu và đồng bộ cấu hình Năm học ${newConfig.academicYear} lên Firebase trường "${syncedSchoolName}"!`);
      }
    } else {
      showNotification(`Đã lưu cấu hình phòng Tin học (Năm học ${newConfig.academicYear}).`);
    }
  };

  // 1. Sao lưu hồ sơ ra file JSON lưu trữ nhiều năm
  const handleBackupData = () => {
    try {
      const backup = createSchoolBackup(
        roomConfig,
        gv1Profile,
        gv2Profile,
        ppctList,
        ppctFileName,
        diaryEntries
      );
      const jsonStr = JSON.stringify(backup, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const safeYear = (roomConfig.academicYear || '2025_2026').replace(/[^a-zA-Z0-9]/g, '_');
      link.href = url;
      link.download = `Sao_Luu_Nhat_Ky_Phong_Tin_${safeYear}.json`;
      link.click();
      URL.revokeObjectURL(url);
      showNotification('Đã tải về tệp sao lưu hồ sơ JSON thành công! Có thể dùng để lưu trữ và kiểm tra qua nhiều năm.');
    } catch (e) {
      console.error('Lỗi sao lưu hồ sơ:', e);
      showNotification('Không thể tạo tệp sao lưu. Vui lòng thử lại.', 'error');
    }
  };

  // 2. Khôi phục hồ sơ từ file JSON
  const handleRestoreData = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const ok = restoreSchoolBackup(parsed);
      if (ok) {
        if (parsed.roomConfig) {
          setRoomConfig(parsed.roomConfig);
          if (parsed.roomConfig.startWeek) setStartWeek(parsed.roomConfig.startWeek);
          if (parsed.roomConfig.endWeek) setEndWeek(parsed.roomConfig.endWeek);
        }
        if (parsed.teacher1) setGv1Profile(parsed.teacher1);
        if (parsed.teacher2) setGv2Profile(parsed.teacher2);
        if (parsed.ppctList) setPpctList(parsed.ppctList);
        if (parsed.ppctFileName) setPpctFileName(parsed.ppctFileName);
        if (parsed.diaryEntries) setDiaryEntries(parsed.diaryEntries);
        syncStateToSchool({
          roomConfig: parsed.roomConfig,
          ppctList: parsed.ppctList,
          ppctFileName: parsed.ppctFileName,
          diaryEntries: parsed.diaryEntries,
        });
        showNotification('Đã khôi phục hoàn chỉnh dữ liệu sổ nhật ký từ tệp sao lưu!');
      } else {
        showNotification('Tệp sao lưu không hợp lệ hoặc cấu trúc không đúng.', 'error');
      }
    } catch (e) {
      console.error('Lỗi khi khôi phục hồ sơ:', e);
      showNotification('Không thể đọc tệp sao lưu JSON.', 'error');
    }
  };

  // 3. Lưu trữ hồ sơ ngay vào bộ nhớ máy tính hoặc đồng bộ trường
  const handleManualSave = async () => {
    try {
      saveRoomConfig(roomConfig);
      saveTeacherProfile(gv1Profile);
      saveTeacherProfile(gv2Profile);
      saveTeacherRoster(teachersRoster);
      saveDiaryEntries(diaryEntries);
      if (ppctList.length > 0) savePPCT(ppctList, ppctFileName || 'Phan_phoi_chuong_trinh.xlsx');

      if (schoolSession) {
        const synced = await syncStateToSchool();
        if (synced) {
          showNotification(`Đã đồng bộ và lưu hồ sơ trường "${schoolSession.schoolName}" lên Firebase!`);
        }
        return;
      }

      // Tạo thêm 1 mốc snapshot an toàn trong bộ nhớ máy
      const year = roomConfig.academicYear || '2025 - 2026';
      const cleanEntries = diaryEntries.map(({ teacherSignature, ...rest }) => rest);
      saveArchiveRecord({
        id: `archive_quick_save_${Date.now()}`,
        title: `Hồ sơ Nhật ký phòng Tin học - Lưu lúc ${new Date().toLocaleTimeString('vi-VN')} (${new Date().toLocaleDateString('vi-VN')})`,
        createdAt: new Date().toISOString(),
        academicYear: year,
        semester: roomConfig.semester || 'Học kỳ I',
        targetWeek: selectedWeek === 'ALL' ? undefined : selectedWeek,
        archiveType: 'year',
        entriesCount: cleanEntries.filter((e) => e.className && e.className !== 'Tuần học lý thuyết').length,
        practicalCount: cleanEntries.filter((e) => e.className && e.className !== 'Tuần học lý thuyết').length,
        roomConfig,
        teacher1: gv1Profile,
        teacher2: gv2Profile,
        entries: cleanEntries,
        note: 'Đã lưu hồ sơ an toàn qua nút Lưu hồ sơ',
      });

      showNotification('Đã lưu toàn bộ hồ sơ sổ nhật ký vào bộ nhớ máy thành công!');
    } catch (e: any) {
      console.error('Lỗi khi lưu hồ sơ:', e);
      showNotification('Không thể lưu hồ sơ. Vui lòng thử lại.', 'error');
    }
  };

  // Handler when updating teachers roster in Tab 1
  const handleUpdateTeachersRoster = (updatedList: TeacherProfile[]) => {
    let nextRoster = updatedList;
    if (!isAdmin) {
      // Teacher can only update their own profile in the roster
      nextRoster = teachersRoster.map((existing) => {
        if (!canModifyTeacher(existing.id)) return existing;
        const incomingMine = updatedList.find((u) => u.id === existing.id);
        return incomingMine ? { ...existing, ...incomingMine, id: existing.id, name: existing.name, role: existing.role } : existing;
      });
    }

    setTeachersRoster(nextRoster);
    saveTeacherRoster(nextRoster);

    // Sync primary & secondary profile if they exist in roster
    const primary = nextRoster.find((t) => t.id === 'gv1' || t.name === roomConfig.teacherInCharge) || nextRoster[0];
    const secondary = nextRoster.find((t) => t.id === 'gv2' || t.name === roomConfig.secondTeacherName) || nextRoster[1];

    if (primary) {
      const p1: TeacherProfile = { ...gv1Profile, ...primary, id: 'gv1' };
      setGv1Profile(p1);
      saveTeacherProfile(p1);
    }
    if (secondary) {
      const p2: TeacherProfile = { ...gv2Profile, ...secondary, id: 'gv2' };
      setGv2Profile(p2);
      saveTeacherProfile(p2);
    }

    // Attach updated signatures onto diary entries in real time
    let nextEntries = diaryEntries;
    if (diaryEntries.length > 0) {
      nextEntries = diaryEntries.map((entry) => {
        const teacherMatch = nextRoster.find(
          (t) => t.id === entry.teacherId || t.name?.toLowerCase() === entry.teacherName?.toLowerCase()
        );
        if (teacherMatch) {
          return { ...entry, teacherSignature: teacherMatch.signatureUrl || undefined };
        }
        return entry;
      });
      setDiaryEntries(nextEntries);
      saveDiaryEntries(nextEntries);
    }

    syncStateToSchool({ teachersRoster: nextRoster, diaryEntries: nextEntries });
  };

  return (
    <div className="min-h-screen bg-slate-100/70 flex flex-col font-sans w-full">
      {/* Sticky Top Chrome: App Header + Main Tab Navigation Bar */}
      <div className="sticky top-0 z-30 w-full bg-white shadow-2xs print:static print:shadow-none">
        {/* Top Header */}
        <Header 
          config={roomConfig} 
          onOpenConfig={() => setIsConfigOpen(true)}
          firebaseUser={firebaseUser}
          onConnectFirebase={handleConnectFirebase}
          session={schoolSession}
          onOpenAuthModal={() => setIsAuthModalOpen(true)}
        />

        {/* Main Tab Navigation Bar */}
        <div className="bg-white border-b border-slate-200 px-3 sm:px-6 py-2 md:h-[52px] flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setActiveTab('teachers')}
              className={`px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition cursor-pointer ${
                activeTab === 'teachers'
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Users className="w-4 h-4" />
              <span>
                {schoolSession
                  ? `Tab 1: Quản lý Nhân sự & Cấp TK (${teachersRoster.length})`
                  : 'Tab 1: Quản lý Nhân sự & Cấp TK'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('planner')}
              className={`px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition cursor-pointer ${
                activeTab === 'planner'
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <CalendarCheck className="w-4 h-4" />
              <span>
                {schoolSession
                  ? `Tab 2: Tạo kế hoạch & Sổ nhật ký (${diaryEntries.length} tiết)`
                  : 'Tab 2: Tạo kế hoạch & Sổ nhật ký'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('archive')}
              className={`px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition cursor-pointer ${
                activeTab === 'archive'
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <FolderArchive className="w-4 h-4" />
              <span>Kho lưu trữ</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Container */}
      <main className="flex-1 w-full px-1 sm:px-3 py-3 space-y-4">
        
        {/* Notification Toast */}
        {notification && (
          <div
            className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl shadow-xl text-xs font-medium flex items-center gap-2 border transition-all animate-bounce ${
              notification.type === 'error'
                ? 'bg-red-900 text-white border-red-700'
                : notification.type === 'info'
                ? 'bg-blue-900 text-white border-blue-700'
                : 'bg-slate-900 text-white border-slate-800'
            }`}
          >
            <span>{notification.message}</span>
          </div>
        )}

        {/* Logged-out Clean Empty State (Zero data across Tab 1, Tab 2, and Archive) */}
        {!schoolSession ? (
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xs min-h-[calc(100vh-160px)] flex flex-col items-center justify-center p-8 text-center">
            <div className="w-16 h-16 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 mb-4">
              <Lock className="w-7 h-7" />
            </div>
            <h2 className="text-lg font-bold text-slate-900 mb-1.5">
              Chưa có dữ liệu — Vui lòng đăng nhập
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 max-w-md mb-6 leading-relaxed">
              Đăng nhập bằng <strong>Tài khoản Quản trị nhà trường</strong> hoặc{' '}
              <strong>Tài khoản Giáo viên</strong> để tải dữ liệu{' '}
              {activeTab === 'teachers'
                ? 'Nhân sự & Cấp tài khoản (Tab 1)'
                : activeTab === 'planner'
                ? 'Kế hoạch & Sổ Nhật ký phòng Tin học (Tab 2)'
                : 'Kho lưu trữ sổ nhật ký'}.
            </p>
            <button
              type="button"
              onClick={() => setIsAuthModalOpen(true)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold shadow-sm transition cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>Đăng nhập TK Trường / GV</span>
            </button>
          </div>
        ) : (
          <>
            {/* TAB 1: Quản lý Nhân sự, Cấp TK, LBG & Chữ ký số */}
            {activeTab === 'teachers' && (
              <SchoolPersonnelModal
                isOpen={true}
                inline={true}
                session={schoolSession}
                schoolName={roomConfig.schoolName}
                isAdmin={isAdmin}
                currentTeacherId={currentTeacherId}
                currentTeacherName={currentTeacherName}
                teachersRoster={teachersRoster}
                academicYear={roomConfig.academicYear || '2025 - 2026'}
                defaultDeptName={roomConfig.deptName || 'Tổ Toán - Tin học'}
                onMembersAndStateUpdated={handleMembersAndStateUpdated}
                onUpdateTeachersRoster={handleUpdateTeachersRoster}
                onUploadLBGForTeacher={handleUploadLBGForTeacher}
                onClearLBGForTeacher={handleClearLBGForTeacher}
                onOpenAuthModal={() => setIsAuthModalOpen(true)}
                onOpenConfig={() => setIsConfigOpen(true)}
                onSwitchToPlannerTab={() => setActiveTab('planner')}
                showNotification={showNotification}
              />
            )}

            {/* TAB 2: Tạo kế hoạch & Sổ nhật ký */}
            {activeTab === 'planner' && (() => {
              const combinedItemsForHints = getCombinedLBGItems(teachersRoster, selectedTeacherIds);
              const weekDateHints = buildWeekDateHints(diaryEntries, combinedItemsForHints);

              return (
                <div className="grid grid-cols-1 md:grid-cols-[290px_minmax(0,1fr)] lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[350px_minmax(0,1fr)] gap-3 sm:gap-4 items-start">
                  {/* Left Column: Xuất file PDF Sổ Nhật Ký & Phạm vi tuần */}
                  <div className="md:sticky md:top-[122px] space-y-3 min-w-0">
                    <UploadSection
                      teachersRoster={teachersRoster}
                      roomConfig={roomConfig}
                      diaryEntries={diaryEntries}
                      ppctFileName={ppctFileName}
                      ppctList={ppctList}
                      activeCampus={activeCampus}
                      onChangeCampus={setActiveCampus}
                      isProcessing={isProcessing}
                      isAIAnalyzing={isAIAnalyzing}
                      onAnalyzeAI={handleAnalyzeAI}
                      onExportPDF={handleExportPDF}
                      startWeek={startWeek}
                      endWeek={endWeek}
                      onChangeWeekRange={handleChangeWeekRange}
                      onSwitchToTeachersTab={() => setActiveTab('teachers')}
                      isAdmin={isAdmin}
                    />
                  </div>

                  {/* Right Column: Chọn Quyển Sổ Nhật Ký Theo Điểm Trường & Hiển thị nhật ký */}
                  <div className="min-w-0">
                    <DiaryTable
                      entries={diaryEntries}
                      roomConfig={roomConfig}
                      signatureUrl={null}
                      signaturesMap={getSignaturesMap()}
                      teachersList={teachersRoster}
                      onUpdateEntry={handleUpdateEntry}
                      selectedWeek={selectedWeek}
                      onSelectWeek={setSelectedWeek}
                      startWeek={startWeek}
                      endWeek={endWeek}
                      selectedTeacherFilter={selectedTeacherFilter}
                      onSelectTeacherFilter={setSelectedTeacherFilter}
                      onOpenArchiveModal={() => setIsArchiveModalOpen(true)}
                      activeCampus={activeCampus}
                      onChangeCampus={setActiveCampus}
                      weekDateHints={weekDateHints}
                      isAdmin={isAdmin}
                      currentTeacherId={currentTeacherId}
                      currentTeacherName={currentTeacherName}
                    />
                  </div>
                </div>
              );
            })()}

            {/* TAB 3: Kho lưu trữ dữ liệu */}
            {activeTab === 'archive' && (
              <ArchiveManagerModal
                isOpen={true}
                inline={true}
                onClose={() => setActiveTab('planner')}
                roomConfig={roomConfig}
                teacher1={gv1Profile}
                teacher2={gv2Profile}
                ppctList={ppctList}
                ppctFileName={ppctFileName}
                diaryEntries={diaryEntries}
                currentWeek={selectedWeek === 'ALL' ? (startWeek || 1) : selectedWeek}
                onRestoreEntries={handleRestoreFromArchive}
              />
            )}
          </>
        )}
      </main>

      {/* Room Configuration Modal */}
      {schoolSession && (
        <ConfigModal
          isOpen={isConfigOpen}
          onClose={() => setIsConfigOpen(false)}
          config={roomConfig}
          onSave={handleSaveConfig}
        />
      )}

      {/* Multi-Year & Periodic Archive Modal */}
      {schoolSession && (
        <ArchiveManagerModal
          isOpen={isArchiveModalOpen}
          onClose={() => setIsArchiveModalOpen(false)}
          roomConfig={roomConfig}
          teacher1={gv1Profile}
          teacher2={gv2Profile}
          ppctList={ppctList}
          ppctFileName={ppctFileName}
          diaryEntries={diaryEntries}
          currentWeek={selectedWeek === 'ALL' ? (startWeek || 1) : selectedWeek}
          onRestoreEntries={handleRestoreFromArchive}
        />
      )}

      {/* School Workspace Auth & Role Management Modal */}
      <AuthSchoolModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        firebaseUser={firebaseUser}
        session={schoolSession}
        teachersRoster={teachersRoster}
        currentLocalState={{
          roomConfig,
          ppctList,
          ppctFileName,
          teachersRoster,
          diaryEntries,
        }}
        onAuthSuccess={handleAuthSuccess}
        onUpdateMembers={handleUpdateSchoolMembers}
        onMembersAndStateUpdated={handleMembersAndStateUpdated}
        onBeginFirebaseSwitch={() => {
          manualAuthActionRef.current = true;
        }}
        pendingMigration={pendingFirebaseMigration}
        onSetPendingMigration={setPendingFirebaseMigration}
        onSyncNow={() => handleSyncNow(false)}
        onLogout={handleLogoutSchool}
        onOpenPersonnelModal={handleOpenPersonnelModal}
        showNotification={showNotification}
      />
    </div>
  );
}

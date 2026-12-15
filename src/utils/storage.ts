import { PPCTLesson, RoomConfig, DiaryEntry, LBGItem, TeacherProfile, DiaryArchiveRecord, CampusId } from '../types';
import { normalizeDayNumber } from './pdfExport';
import { getCampusForClass } from './campus';

const STORAGE_KEYS = {
  PPCT_DATA: 'tin_hoc_ppct_data_v1',
  PPCT_FILE_NAME: 'tin_hoc_ppct_filename_v1',
  TEACHER_SIGNATURE: 'tin_hoc_signature_v1',
  ROOM_CONFIG: 'tin_hoc_room_config_v1',
  DIARY_ENTRIES: 'tin_hoc_diary_entries_v1',
  LBG_FILE_NAME: 'tin_hoc_lbg_filename_v1',
  LBG_ITEMS: 'tin_hoc_lbg_items_v1',
  GV1_PROFILE: 'tin_hoc_gv1_profile_v2',
  GV2_PROFILE: 'tin_hoc_gv2_profile_v2',
  MANUAL_OVERRIDES: 'tin_hoc_manual_overrides_v1',
  ARCHIVES_LIST: 'tin_hoc_archives_multi_year_v1',
};

export const emptyRoomConfig: RoomConfig = {
  schoolName: '',
  deptName: '',
  roomName: '',
  academicYear: '2025 - 2026',
  semester: 'Học kỳ I',
  totalComputers: 0,
  teacherInCharge: '',
  secondTeacherName: '',
  startWeek: 1,
  endWeek: 20,
  hasMultipleCampuses: false,
  campuses: [],
};

export function emptyTeacherProfile(id: 'gv1' | 'gv2'): TeacherProfile {
  return {
    id,
    name: '',
    lbgFileName: null,
    lbgItems: [],
    signatureUrl: null,
  };
}

export const defaultRoomConfig: RoomConfig = {
  schoolName: 'TRƯỜNG THCS & THPT NGUYỄN TẤT THÀNH',
  deptName: 'TỔ TOÁN - TIN HỌC',
  roomName: 'PHÒNG BỘ MÔN TIN HỌC 1',
  academicYear: '2025 - 2026',
  semester: 'Học kỳ I',
  totalComputers: 25,
  teacherInCharge: 'Hoàng Văn Đình Khoa',
  secondTeacherName: 'Nguyễn Thị Mai',
  startWeek: 1,
  endWeek: 20,
  hasMultipleCampuses: false,
  campuses: [],
};

// PPCT storage
export function savePPCT(lessons: PPCTLesson[], fileName: string): void {
  try {
    localStorage.setItem(STORAGE_KEYS.PPCT_DATA, JSON.stringify(lessons));
    localStorage.setItem(STORAGE_KEYS.PPCT_FILE_NAME, fileName);
  } catch (e) {
    console.error('Error saving PPCT to localStorage', e);
  }
}

export function loadPPCT(): { lessons: PPCTLesson[]; fileName: string } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PPCT_DATA);
    const fileName = localStorage.getItem(STORAGE_KEYS.PPCT_FILE_NAME) || 'Phan_phoi_chuong_trinh.xlsx';
    if (raw) {
      return { lessons: JSON.parse(raw), fileName };
    }
  } catch (e) {
    console.error('Error loading PPCT', e);
  }
  return null;
}

export function clearPPCT(): void {
  localStorage.removeItem(STORAGE_KEYS.PPCT_DATA);
  localStorage.removeItem(STORAGE_KEYS.PPCT_FILE_NAME);
}

// Teacher Signature storage
export function saveTeacherSignature(base64Data: string): void {
  try {
    localStorage.setItem(STORAGE_KEYS.TEACHER_SIGNATURE, base64Data);
  } catch (e) {
    console.error('Error saving signature', e);
  }
}

export function loadTeacherSignature(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEYS.TEACHER_SIGNATURE);
  } catch (e) {
    console.error('Error loading signature', e);
    return null;
  }
}

export function clearTeacherSignature(): void {
  localStorage.removeItem(STORAGE_KEYS.TEACHER_SIGNATURE);
}

// Room Config storage
export function saveRoomConfig(config: RoomConfig): void {
  try {
    localStorage.setItem(STORAGE_KEYS.ROOM_CONFIG, JSON.stringify(config));
  } catch (e) {
    console.error('Error saving room config', e);
  }
}

export function loadRoomConfig(): RoomConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ROOM_CONFIG);
    if (raw) {
      return { ...defaultRoomConfig, ...JSON.parse(raw) };
    }
  } catch (e) {
    console.error('Error loading room config', e);
  }
  return defaultRoomConfig;
}

// LBG Items storage
export function saveLBGItems(items: LBGItem[], fileName: string): void {
  try {
    localStorage.setItem(STORAGE_KEYS.LBG_ITEMS, JSON.stringify(items));
    localStorage.setItem(STORAGE_KEYS.LBG_FILE_NAME, fileName);
  } catch (e) {
    console.error('Error saving LBG items', e);
  }
}

export function loadLBGItems(): { items: LBGItem[]; fileName: string | null } {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.LBG_ITEMS);
    const fileName = localStorage.getItem(STORAGE_KEYS.LBG_FILE_NAME);
    if (raw) {
      return { items: JSON.parse(raw), fileName };
    }
  } catch (e) {
    console.error('Error loading LBG items', e);
  }
  return { items: [], fileName: null };
}

export function clearLBGItems(): void {
  localStorage.removeItem(STORAGE_KEYS.LBG_ITEMS);
  localStorage.removeItem(STORAGE_KEYS.LBG_FILE_NAME);
}

// Helper: Compress signature data URL using HTML canvas to prevent quota exceeded errors (~10KB max)
export async function compressImageBase64(dataUrl: string, maxWidth = 300, maxHeight = 120): Promise<string> {
  if (typeof window === 'undefined' || !dataUrl.startsWith('data:image')) {
    return dataUrl;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let width = img.width;
      let height = img.height;
      if (width > maxWidth) {
        height = Math.round((height * maxWidth) / width);
        width = maxWidth;
      }
      if (height > maxHeight) {
        width = Math.round((width * maxHeight) / height);
        height = maxHeight;
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

// Helper: Center-crop and compress avatar image to lightweight square JPEG (~6-12KB) for Firestore storage
export async function compressAvatarImage(dataUrl: string, size = 160): Promise<string> {
  if (typeof window === 'undefined' || !dataUrl.startsWith('data:image')) {
    return dataUrl;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.width, img.height);
      const sx = Math.max(0, Math.floor((img.width - side) / 2));
      const sy = Math.max(0, Math.floor((img.height - side) / 2));
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
      resolve(canvas.toDataURL('image/jpeg', 0.78));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

// Helper: Strip large duplicate base64 signatures from individual entry rows to fit in localStorage safely
export function sanitizeEntriesForStorage(entries: DiaryEntry[]): DiaryEntry[] {
  return entries.map((e) => {
    if (e.teacherSignature && e.teacherSignature.length > 500) {
      const { teacherSignature, ...rest } = e;
      return rest;
    }
    return e;
  });
}

// Diary Entries storage
export function saveDiaryEntries(entries: DiaryEntry[], lbgFileName?: string): boolean {
  try {
    const sanitized = sanitizeEntriesForStorage(entries);
    localStorage.setItem(STORAGE_KEYS.DIARY_ENTRIES, JSON.stringify(sanitized));
    if (lbgFileName) {
      localStorage.setItem(STORAGE_KEYS.LBG_FILE_NAME, lbgFileName);
    }
    return true;
  } catch (e) {
    console.error('Error saving diary entries to localStorage:', e);
    // If quota exceeded, clean up old temp keys and retry
    try {
      localStorage.removeItem(STORAGE_KEYS.LBG_ITEMS);
      const sanitized = sanitizeEntriesForStorage(entries);
      localStorage.setItem(STORAGE_KEYS.DIARY_ENTRIES, JSON.stringify(sanitized));
      return true;
    } catch (retryErr) {
      console.error('Retry save failed:', retryErr);
      return false;
    }
  }
}

export function loadDiaryEntries(): { entries: DiaryEntry[]; lbgFileName: string | null } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.DIARY_ENTRIES);
    const lbgFileName = localStorage.getItem(STORAGE_KEYS.LBG_FILE_NAME);
    if (raw) {
      return { entries: JSON.parse(raw), lbgFileName };
    }
  } catch (e) {
    console.error('Error loading diary entries', e);
  }
  return null;
}

const TEACHER_ROSTER_KEY = 'tin_hoc_teachers_roster_v2';

export function loadTeacherRoster(defaultConfig: RoomConfig, gv1Fallback: TeacherProfile, gv2Fallback: TeacherProfile): TeacherProfile[] {
  try {
    const raw = localStorage.getItem(TEACHER_ROSTER_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (e) {
    console.error('Error loading teacher roster', e);
  }
  return [
    {
      ...gv1Fallback,
      id: 'gv1',
      name: gv1Fallback.name || defaultConfig.teacherInCharge || 'Hoàng Văn Đình Khoa',
      role: 'Giáo viên phụ trách phòng',
      subject: 'Tin học',
    },
    {
      ...gv2Fallback,
      id: 'gv2',
      name: gv2Fallback.name || defaultConfig.secondTeacherName || 'Nguyễn Thị Mai',
      role: 'Giáo viên bộ môn',
      subject: 'Tin học',
    },
  ];
}

export function saveTeacherRoster(teachers: TeacherProfile[]): void {
  try {
    localStorage.setItem(TEACHER_ROSTER_KEY, JSON.stringify(teachers));
  } catch (e) {
    console.error('Error saving teacher roster', e);
  }
}

// Multi-Teacher Profiles (GV 1 & GV 2)
export function loadTeacherProfile(id: 'gv1' | 'gv2', fallbackName?: string): TeacherProfile {
  try {
    const key = id === 'gv1' ? STORAGE_KEYS.GV1_PROFILE : STORAGE_KEYS.GV2_PROFILE;
    const raw = localStorage.getItem(key);
    if (raw) {
      return JSON.parse(raw);
    }
    // Backward compatibility migration for GV1 from v1 keys
    if (id === 'gv1') {
      const v1Sig = localStorage.getItem(STORAGE_KEYS.TEACHER_SIGNATURE);
      const v1LbgName = localStorage.getItem(STORAGE_KEYS.LBG_FILE_NAME);
      const v1ItemsRaw = localStorage.getItem(STORAGE_KEYS.LBG_ITEMS);
      const v1Items: LBGItem[] = v1ItemsRaw ? JSON.parse(v1ItemsRaw) : [];
      return {
        id: 'gv1',
        name: fallbackName || 'Hoàng Văn Đình Khoa',
        lbgFileName: v1LbgName,
        lbgItems: v1Items,
        signatureUrl: v1Sig,
      };
    }
  } catch (e) {
    console.error(`Error loading teacher profile ${id}:`, e);
  }
  return {
    id,
    name: fallbackName || (id === 'gv1' ? 'Hoàng Văn Đình Khoa' : 'Nguyễn Thị Mai'),
    lbgFileName: null,
    lbgItems: [],
    signatureUrl: null,
  };
}

export function saveTeacherProfile(profile: TeacherProfile): void {
  try {
    const key = profile.id === 'gv1' ? STORAGE_KEYS.GV1_PROFILE : STORAGE_KEYS.GV2_PROFILE;
    localStorage.setItem(key, JSON.stringify(profile));
    // Keep v1 keys in sync for GV1 for backward compatibility
    if (profile.id === 'gv1') {
      if (profile.signatureUrl) {
        localStorage.setItem(STORAGE_KEYS.TEACHER_SIGNATURE, profile.signatureUrl);
      } else {
        localStorage.removeItem(STORAGE_KEYS.TEACHER_SIGNATURE);
      }
      if (profile.lbgFileName) {
        localStorage.setItem(STORAGE_KEYS.LBG_FILE_NAME, profile.lbgFileName);
      } else {
        localStorage.removeItem(STORAGE_KEYS.LBG_FILE_NAME);
      }
      localStorage.setItem(STORAGE_KEYS.LBG_ITEMS, JSON.stringify(profile.lbgItems || []));
    }
  } catch (e) {
    console.error(`Error saving teacher profile ${profile.id}:`, e);
  }
}

export function clearTeacherProfile(id: 'gv1' | 'gv2'): void {
  try {
    const key = id === 'gv1' ? STORAGE_KEYS.GV1_PROFILE : STORAGE_KEYS.GV2_PROFILE;
    localStorage.removeItem(key);
    if (id === 'gv1') {
      localStorage.removeItem(STORAGE_KEYS.TEACHER_SIGNATURE);
      localStorage.removeItem(STORAGE_KEYS.LBG_FILE_NAME);
      localStorage.removeItem(STORAGE_KEYS.LBG_ITEMS);
    }
  } catch (e) {
    console.error(`Error clearing teacher profile ${id}:`, e);
  }
}

// Complete School Diary Backup & Multi-Year Archiving
export interface SchoolDiaryBackup {
  version: string;
  backupDate: string;
  roomConfig: RoomConfig;
  teacher1: TeacherProfile;
  teacher2: TeacherProfile;
  ppctList: PPCTLesson[];
  ppctFileName: string | null;
  diaryEntries: DiaryEntry[];
}

export function createSchoolBackup(
  roomConfig: RoomConfig,
  teacher1: TeacherProfile,
  teacher2: TeacherProfile,
  ppctList: PPCTLesson[],
  ppctFileName: string | null,
  diaryEntries: DiaryEntry[]
): SchoolDiaryBackup {
  return {
    version: '2.0',
    backupDate: new Date().toISOString(),
    roomConfig,
    teacher1,
    teacher2,
    ppctList,
    ppctFileName,
    diaryEntries,
  };
}

export function restoreSchoolBackup(backup: SchoolDiaryBackup): boolean {
  try {
    if (!backup || !backup.roomConfig) return false;
    saveRoomConfig(backup.roomConfig);
    if (backup.teacher1) saveTeacherProfile(backup.teacher1);
    if (backup.teacher2) saveTeacherProfile(backup.teacher2);
    if (backup.ppctList) savePPCT(backup.ppctList, backup.ppctFileName || 'PPCT.xlsx');
    if (backup.diaryEntries) saveDiaryEntries(backup.diaryEntries);
    return true;
  } catch (e) {
    console.error('Lỗi khôi phục hồ sơ:', e);
    return false;
  }
}

// Slot key for a diary entry (scoped by campus so Tân Loan & Việt Thành never collide)
export function getDiarySlotKey(
  week: number,
  dayOfWeek: string,
  session: string,
  period: number | string,
  campus?: CampusId
): string {
  const dayNum = normalizeDayNumber(dayOfWeek);
  const base = `w${week}_d${dayNum}_${session}_p${period}`;
  return campus ? `${base}_${campus}` : base;
}

// Manual user edits storage (Cơ chế lưu trữ sửa đổi bằng hình cái bút không bao giờ bị mất)
export function saveManualEntryOverride(entry: DiaryEntry): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.MANUAL_OVERRIDES);
    const overrides: { [slotKey: string]: DiaryEntry } = raw ? JSON.parse(raw) : {};
    const resolvedCampus = entry.campus || (entry.className ? getCampusForClass(entry.className) : 'tan_loan');
    const key = getDiarySlotKey(entry.week, entry.dayOfWeek, entry.session, entry.period, resolvedCampus);
    // Sanitize to avoid duplicate base64
    const cleanEntry: DiaryEntry = { ...entry, campus: resolvedCampus };
    if (cleanEntry.teacherSignature && cleanEntry.teacherSignature.length > 500) {
      delete cleanEntry.teacherSignature;
    }
    overrides[key] = cleanEntry;
    localStorage.setItem(STORAGE_KEYS.MANUAL_OVERRIDES, JSON.stringify(overrides));
  } catch (e) {
    console.error('Error saving manual override', e);
  }
}

export function loadManualEntryOverrides(): { [slotKey: string]: DiaryEntry } {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.MANUAL_OVERRIDES);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    console.error('Error loading manual overrides', e);
  }
  return {};
}

export function clearManualEntryOverrides(): void {
  localStorage.removeItem(STORAGE_KEYS.MANUAL_OVERRIDES);
}

// Apply manual edits on top of any generated diary entries
export function applyManualOverrides(entries: DiaryEntry[]): DiaryEntry[] {
  const overrides = loadManualEntryOverrides();
  const keys = Object.keys(overrides);
  if (keys.length === 0) return entries;

  const appliedSlots = new Set<string>();
  const updatedList = entries.map((e) => {
    const entryCampus = getCampusForClass(e.className, e.campus);
    const campusSlotKey = getDiarySlotKey(e.week, e.dayOfWeek, e.session, e.period, entryCampus);
    const legacySlotKey = getDiarySlotKey(e.week, e.dayOfWeek, e.session, e.period);

    const matchedKey = overrides[campusSlotKey] ? campusSlotKey : overrides[legacySlotKey] ? legacySlotKey : null;
    if (matchedKey) {
      appliedSlots.add(matchedKey);
      return {
        ...e,
        ...overrides[matchedKey],
        id: e.id || overrides[matchedKey].id,
      };
    }
    return e;
  });

  // Append any overrides that were manually created for slots that didn't have entries
  keys.forEach((k) => {
    if (!appliedSlots.has(k)) {
      updatedList.push(overrides[k]);
    }
  });

  return updatedList;
}

// Multi-Year & Periodic Archive Records (Lưu trữ và khôi phục theo Tuần / Tháng / Năm học)
export function saveArchiveRecord(record: DiaryArchiveRecord): void {
  try {
    const existing = loadArchiveRecords();
    const filtered = existing.filter((r) => r.id !== record.id);
    filtered.unshift(record);
    localStorage.setItem(STORAGE_KEYS.ARCHIVES_LIST, JSON.stringify(filtered));
  } catch (e) {
    console.error('Error saving archive record', e);
  }
}

export function loadArchiveRecords(): DiaryArchiveRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ARCHIVES_LIST);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    console.error('Error loading archive records', e);
  }
  return [];
}

export function deleteArchiveRecord(id: string): void {
  try {
    const existing = loadArchiveRecords();
    const updated = existing.filter((r) => r.id !== id);
    localStorage.setItem(STORAGE_KEYS.ARCHIVES_LIST, JSON.stringify(updated));
  } catch (e) {
    console.error('Error deleting archive record', e);
  }
}

const LAST_SCHOOL_META_KEY = 'tin_hoc_last_school_meta_v1';

export interface LastSchoolMeta {
  schoolId: string;
  schoolName: string;
  username: string;
}

export function saveLastSchoolMeta(meta: LastSchoolMeta): void {
  try {
    localStorage.setItem(LAST_SCHOOL_META_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage errors
  }
}

export function loadLastSchoolMeta(): LastSchoolMeta | null {
  try {
    const raw = localStorage.getItem(LAST_SCHOOL_META_KEY);
    return raw ? (JSON.parse(raw) as LastSchoolMeta) : null;
  } catch {
    return null;
  }
}

export function clearLastSchoolMeta(): void {
  try {
    localStorage.removeItem(LAST_SCHOOL_META_KEY);
  } catch {
    // Ignore storage errors
  }
}

const REMEMBERED_LOGIN_KEY = 'tin_hoc_remembered_login_v1';

export interface RememberedLoginPrefs {
  rememberMe: boolean;
  username: string;
  schoolCode: string;
}

export function saveRememberedLoginPrefs(prefs: RememberedLoginPrefs): void {
  try {
    localStorage.setItem(REMEMBERED_LOGIN_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}

export function loadRememberedLoginPrefs(): RememberedLoginPrefs {
  try {
    const raw = localStorage.getItem(REMEMBERED_LOGIN_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        rememberMe: parsed?.rememberMe !== false,
        username: String(parsed?.username || ''),
        schoolCode: String(parsed?.schoolCode || ''),
      };
    }
  } catch {
    // Ignore storage errors
  }
  return { rememberMe: true, username: '', schoolCode: '' };
}

export function clearRememberedLoginPrefs(): void {
  try {
    localStorage.removeItem(REMEMBERED_LOGIN_KEY);
  } catch {
    // Ignore storage errors
  }
}

// Mirror current school/local workspace state into localStorage so reloads or AI Studio rebuilds never revert saved edits
export function mirrorWorkspaceStateToLocal(state: {
  roomConfig?: RoomConfig;
  ppctList?: PPCTLesson[];
  ppctFileName?: string | null;
  teachersRoster?: TeacherProfile[];
  diaryEntries?: DiaryEntry[];
}): void {
  try {
    if (state.roomConfig) {
      saveRoomConfig(state.roomConfig);
    }
    if (Array.isArray(state.ppctList)) {
      if (state.ppctList.length > 0) {
        savePPCT(state.ppctList, state.ppctFileName || 'Phan_phoi_chuong_trinh.xlsx');
      } else if (state.ppctFileName === null) {
        clearPPCT();
      }
    }
    if (Array.isArray(state.teachersRoster) && state.teachersRoster.length > 0) {
      saveTeacherRoster(state.teachersRoster);
      const p1 = state.teachersRoster.find((t) => t.id === 'gv1') || state.teachersRoster[0];
      const p2 = state.teachersRoster.find((t) => t.id === 'gv2') || state.teachersRoster[1];
      if (p1) saveTeacherProfile({ ...p1, id: 'gv1' });
      if (p2) saveTeacherProfile({ ...p2, id: 'gv2' });
    }
    if (Array.isArray(state.diaryEntries)) {
      saveDiaryEntries(state.diaryEntries);
    }
  } catch (e) {
    console.error('Error mirroring workspace state to localStorage:', e);
  }
}

export function clearLocalWorkspaceCache(): void {
  try {
    localStorage.removeItem(STORAGE_KEYS.PPCT_DATA);
    localStorage.removeItem(STORAGE_KEYS.PPCT_FILE_NAME);
    localStorage.removeItem(STORAGE_KEYS.TEACHER_SIGNATURE);
    localStorage.removeItem(STORAGE_KEYS.ROOM_CONFIG);
    localStorage.removeItem(STORAGE_KEYS.DIARY_ENTRIES);
    localStorage.removeItem(STORAGE_KEYS.LBG_FILE_NAME);
    localStorage.removeItem(STORAGE_KEYS.LBG_ITEMS);
    localStorage.removeItem(STORAGE_KEYS.GV1_PROFILE);
    localStorage.removeItem(STORAGE_KEYS.GV2_PROFILE);
    localStorage.removeItem(STORAGE_KEYS.MANUAL_OVERRIDES);
    localStorage.removeItem(TEACHER_ROSTER_KEY);
    localStorage.removeItem(LAST_SCHOOL_META_KEY);
  } catch (e) {
    console.error('Error clearing local workspace cache:', e);
  }
}

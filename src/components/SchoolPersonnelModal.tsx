import React, { useMemo, useState, useEffect } from 'react';
import * as XLSX from 'xlsx';
import {
  SchoolAuthSession,
  SchoolMember,
  SchoolWorkspaceState,
  TeacherEmploymentStatus,
  TeacherProfile,
  WorkspaceRole,
} from '../types';
import {
  bulkCreateSchoolMembers,
  createSchoolMember,
  removeSchoolMember,
  resetSchoolMemberPassword,
  updateAccountAvatar,
  updateOwnTeacherProfile,
  updateSchoolMember,
} from '../utils/workspaceApi';
import { compressAvatarImage, compressImageBase64 } from '../utils/storage';
import { makeSignatureBold } from '../utils/pdfExport';
import {
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  PenTool,
  PlusCircle,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Upload,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Wand2,
  X,
  AlertTriangle,
} from 'lucide-react';

interface SchoolPersonnelModalProps {
  isOpen: boolean;
  inline?: boolean;
  onClose?: () => void;
  session: SchoolAuthSession | null;
  schoolName?: string;
  isAdmin?: boolean;
  currentTeacherId?: string;
  currentTeacherName?: string;
  teachersRoster: TeacherProfile[];
  academicYear: string;
  defaultDeptName: string;
  onMembersAndStateUpdated: (payload: {
    members?: SchoolMember[];
    activeMember?: SchoolMember;
    state?: SchoolWorkspaceState;
    version?: number;
    updatedAt?: string;
  }) => void;
  onUpdateTeachersRoster: (updatedTeachers: TeacherProfile[]) => void;
  onUploadLBGForTeacher: (teacherId: string, file: File) => void;
  onClearLBGForTeacher: (teacherId: string) => void;
  onOpenAuthModal?: () => void;
  onOpenConfig?: () => void;
  onSwitchToPlannerTab?: () => void;
  showNotification: (message: string, type?: 'success' | 'info' | 'error') => void;
}

interface PersonnelRow {
  rowKey: string;
  displayName: string;
  username: string | null;
  role: WorkspaceRole;
  department: string;
  subject: string;
  phone: string;
  email: string;
  status: TeacherEmploymentStatus;
  member: SchoolMember | null;
  teacherProfile: TeacherProfile | null;
}

interface BulkDraftRow {
  id: string;
  displayName: string;
  username: string;
  password: string;
  department: string;
  subject: string;
  role: WorkspaceRole;
  createAccount: boolean;
  selected: boolean;
}

interface IssuedCredentialRow {
  displayName: string;
  username: string;
  password: string;
  role: WorkspaceRole;
}

const STATUS_LABELS: Record<TeacherEmploymentStatus, string> = {
  active: 'Đang làm việc',
  transferred: 'Chuyển trường',
  resigned: 'Nghỉ việc',
  retired: 'Nghỉ hưu',
};

const DEFAULT_DEPARTMENTS = [
  'Tổ Toán - Tin học',
  'Tổ Khoa học tự nhiên',
  'Tổ Khoa học xã hội',
  'Tổ Văn - Sử - Địa',
  'Tổ Ngoại ngữ - Năng khiếu',
  'Ban Giám hiệu',
];

function stripVietnameseAccents(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function suggestVneduUsername(fullName: string, schoolId: string, usedSet?: Set<string>): string {
  const cleanName = stripVietnameseAccents(fullName)
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim();
  const parts = cleanName.split(/\s+/).filter(Boolean);
  const shortName =
    parts.length === 0
      ? 'giaovien'
      : parts.length === 1
      ? parts[0]
      : parts.slice(0, -1).map((p) => p[0]).join('') + parts[parts.length - 1];

  const schoolSuffix = stripVietnameseAccents(schoolId)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 14);

  const base = schoolSuffix ? `${shortName}.${schoolSuffix}` : shortName;
  if (!usedSet || !usedSet.has(base)) return base;

  let counter = 2;
  while (usedSet.has(`${shortName}${counter}.${schoolSuffix || 'gv'}`)) {
    counter += 1;
  }
  return schoolSuffix ? `${shortName}${counter}.${schoolSuffix}` : `${shortName}${counter}`;
}

function generateRandomPassword(length = 8): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export const SchoolPersonnelModal: React.FC<SchoolPersonnelModalProps> = ({
  isOpen,
  inline = false,
  onClose,
  session,
  schoolName,
  isAdmin,
  currentTeacherId,
  currentTeacherName,
  teachersRoster,
  academicYear,
  defaultDeptName,
  onMembersAndStateUpdated,
  onUpdateTeachersRoster,
  onUploadLBGForTeacher,
  onClearLBGForTeacher,
  onOpenAuthModal,
  onOpenConfig,
  onSwitchToPlannerTab,
  showNotification,
}) => {
  const members = session?.members || [];
  const resolvedSchoolId = session?.schoolId || 'local';
  const resolvedSchoolName = schoolName || session?.schoolName || 'Phòng Tin học';
  const effectiveIsAdmin = isAdmin ?? (!session || session.member.role === 'admin');

  // Left-pane filters
  const [searchQuery, setSearchQuery] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState<string>('ALL');

  // Selected row & right-pane tab
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'profile' | 'lbg' | 'signature'>('profile');

  // Editable right-pane form state
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editRole, setEditRole] = useState<WorkspaceRole>('teacher');
  const [editDepartment, setEditDepartment] = useState('');
  const [editSubject, setEditSubject] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editStatus, setEditStatus] = useState<TeacherEmploymentStatus>('active');
  const [editLinkedTeacherId, setEditLinkedTeacherId] = useState('');

  const [isBusy, setIsBusy] = useState(false);
  const [showStatusDropdown, setShowStatusDropdown] = useState(false);

  // Sub-modal: Add Single Teacher / Provision Account
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [addLinkTeacherId, setAddLinkTeacherId] = useState<string>('');
  const [addDisplayName, setAddDisplayName] = useState('');
  const [addUsername, setAddUsername] = useState('');
  const [addPassword, setAddPassword] = useState('');
  const [addShowPassword, setAddShowPassword] = useState(true);
  const [addRole, setAddRole] = useState<WorkspaceRole>('teacher');
  const [addDepartment, setAddDepartment] = useState(defaultDeptName || 'Tổ Toán - Tin học');
  const [addSubject, setAddSubject] = useState('Tin học');
  const [addPhone, setAddPhone] = useState('');
  const [addEmail, setAddEmail] = useState('');
  const [lastIssuedSingle, setLastIssuedSingle] = useState<IssuedCredentialRow | null>(null);

  // Sub-modal: Bulk Import & Provision
  const [isBulkOpen, setIsBulkOpen] = useState(false);
  const [bulkRawText, setBulkRawText] = useState('');
  const [bulkDefaultPassword, setBulkDefaultPassword] = useState('123456');
  const [bulkPasswordMode, setBulkPasswordMode] = useState<'shared' | 'random'>('shared');
  const [bulkDefaultDept, setBulkDefaultDept] = useState(defaultDeptName || 'Tổ Toán - Tin học');
  const [bulkDefaultSubject, setBulkDefaultSubject] = useState('Tin học');
  const [bulkRows, setBulkRows] = useState<BulkDraftRow[]>([]);
  const [bulkIssuedResult, setBulkIssuedResult] = useState<{
    created: IssuedCredentialRow[];
    skipped: Array<{ displayName: string; reason: string }>;
  } | null>(null);

  // Sub-modal: Reset Password / Change Username
  const [isResetPassOpen, setIsResetPassOpen] = useState(false);
  const [resetUsernameValue, setResetUsernameValue] = useState('');
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [resetShowPassword, setResetShowPassword] = useState(true);
  const [resetDoneCreds, setResetDoneCreds] = useState<IssuedCredentialRow | null>(null);

  // Sub-modal: Confirm Delete
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deleteProfileToo, setDeleteProfileToo] = useState(false);

  // Build unified Personnel list from SchoolMembers + unlinked TeacherProfiles
  const personnelRows: PersonnelRow[] = useMemo(() => {
    const rows: PersonnelRow[] = [];
    const linkedTeacherIds = new Set<string>();
    const seenUsernames = new Set<string>();
    const rosterById = new Map<string, TeacherProfile>();
    teachersRoster.forEach((t) => rosterById.set(t.id, t));

    const orderedMembers = [...members].sort((a, b) => {
      const aAcc = a.id.startsWith('acc_') ? 0 : 1;
      const bAcc = b.id.startsWith('acc_') ? 0 : 1;
      return aAcc - bAcc;
    });

    orderedMembers.forEach((m) => {
      const unameKey = stripVietnameseAccents(m.username || '').trim().toLowerCase();
      if (unameKey && seenUsernames.has(unameKey)) return;
      if (unameKey) seenUsernames.add(unameKey);

      let linked = m.linkedTeacherId ? rosterById.get(m.linkedTeacherId) || null : null;
      if (!linked && m.displayName) {
        const lower = m.displayName.trim().toLowerCase();
        linked =
          teachersRoster.find(
            (t) => !linkedTeacherIds.has(t.id) && t.name.trim().toLowerCase() === lower
          ) || null;
      }
      if (linked) linkedTeacherIds.add(linked.id);
      rows.push({
        rowKey: `member:${m.id}`,
        displayName: m.displayName || linked?.name || m.username,
        username: m.username,
        role: m.role,
        department: m.department || linked?.department || defaultDeptName || 'Tổ Toán - Tin học',
        subject: m.subject || linked?.subject || 'Tin học',
        phone: m.phone || linked?.phone || '',
        email: m.email || linked?.email || '',
        status: m.status || linked?.status || 'active',
        member: m,
        teacherProfile: linked,
      });
    });

    teachersRoster.forEach((t) => {
      if (linkedTeacherIds.has(t.id)) return;
      rows.push({
        rowKey: `teacher:${t.id}`,
        displayName: t.name,
        username: null,
        role: 'teacher',
        department: t.department || defaultDeptName || 'Tổ Toán - Tin học',
        subject: t.subject || 'Tin học',
        phone: t.phone || '',
        email: t.email || '',
        status: t.status || 'active',
        member: null,
        teacherProfile: t,
      });
    });

    return rows;
  }, [members, teachersRoster, defaultDeptName]);

  const availableDepartments = useMemo(() => {
    const set = new Set<string>(DEFAULT_DEPARTMENTS);
    if (defaultDeptName) set.add(defaultDeptName);
    personnelRows.forEach((r) => {
      if (r.department) set.add(r.department);
    });
    return Array.from(set);
  }, [personnelRows, defaultDeptName]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return personnelRows.filter((row) => {
      if (departmentFilter !== 'ALL' && row.department !== departmentFilter) return false;
      if (q) {
        const hay = `${row.displayName} ${row.username || ''} ${row.department} ${row.subject}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [personnelRows, searchQuery, departmentFilter]);

  const selectedRow = useMemo(() => {
    if (selectedKey) {
      const exact = personnelRows.find((r) => r.rowKey === selectedKey);
      if (exact) return exact;
    }
    return filteredRows[0] || personnelRows[0] || null;
  }, [selectedKey, personnelRows, filteredRows]);

  // Populate right-pane edit fields whenever selectedRow changes
  useEffect(() => {
    if (!selectedRow) return;
    setEditDisplayName(selectedRow.displayName);
    setEditUsername(selectedRow.username || '');
    setEditRole(selectedRow.role);
    setEditDepartment(selectedRow.department);
    setEditSubject(selectedRow.subject);
    setEditPhone(selectedRow.phone);
    setEditEmail(selectedRow.email);
    setEditStatus(selectedRow.status);
    setEditLinkedTeacherId(selectedRow.teacherProfile?.id || '');
    setShowStatusDropdown(false);
  }, [selectedRow]);

  useEffect(() => {
    if (isOpen && !selectedKey && personnelRows.length > 0) {
      if (!effectiveIsAdmin) {
        const ownRow = personnelRows.find(
          (r) =>
            (session?.member?.id && r.member?.id === session.member.id) ||
            (currentTeacherId && r.teacherProfile?.id === currentTeacherId)
        );
        if (ownRow) {
          setSelectedKey(ownRow.rowKey);
          return;
        }
      }
      setSelectedKey(personnelRows[0].rowKey);
    }
  }, [isOpen, selectedKey, personnelRows, effectiveIsAdmin, session, currentTeacherId]);

  if (!isOpen) return null;

  const usedUsernamesSet = new Set(members.map((m) => m.username.toLowerCase()));

  const copyText = async (text: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showNotification(successMessage);
    } catch {
      showNotification('Không thể tự sao chép, vui lòng bôi đen và copy thủ công.', 'info');
    }
  };

  const openAddSingleModal = (linkTeacher?: TeacherProfile | null) => {
    const preName = linkTeacher?.name || '';
    setAddLinkTeacherId(linkTeacher?.id || '');
    setAddDisplayName(preName);
    setAddUsername(preName ? suggestVneduUsername(preName, resolvedSchoolId, usedUsernamesSet) : '');
    setAddPassword(generateRandomPassword(8));
    setAddShowPassword(true);
    setAddRole('teacher');
    setAddDepartment(linkTeacher?.department || defaultDeptName || 'Tổ Toán - Tin học');
    setAddSubject(linkTeacher?.subject || 'Tin học');
    setAddPhone(linkTeacher?.phone || '');
    setAddEmail(linkTeacher?.email || '');
    setLastIssuedSingle(null);
    setIsAddOpen(true);
  };

  const handleSaveNewTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addDisplayName.trim()) {
      showNotification('Vui lòng nhập Họ và tên giáo viên.', 'error');
      return;
    }

    if (!session) {
      // Local mode: add teacher profile directly to roster
      const newId = `gv_${Date.now()}`;
      const newTeacher: TeacherProfile = {
        id: newId,
        name: addDisplayName.trim(),
        role: addRole === 'admin' ? 'Giáo viên phụ trách phòng' : 'Giáo viên bộ môn',
        department: addDepartment,
        subject: addSubject || 'Tin học',
        email: addEmail.trim() || addUsername.trim(),
        phone: addPhone.trim(),
        status: 'active',
        lbgFileName: null,
        lbgItems: [],
        signatureUrl: null,
      };
      onUpdateTeachersRoster([...teachersRoster, newTeacher]);
      setSelectedKey(`teacher:${newId}`);
      setIsAddOpen(false);
      showNotification(`Đã thêm giáo viên "${newTeacher.name}" vào danh sách!`);
      return;
    }

    if (!addUsername.trim() || addPassword.length < 6) {
      showNotification('Vui lòng nhập đầy đủ Họ tên, Tên đăng nhập và Mật khẩu (>= 6 ký tự).', 'error');
      return;
    }
    setIsBusy(true);
    try {
      const res = await createSchoolMember(session.schoolId, {
        displayName: addDisplayName.trim(),
        username: addUsername.trim().toLowerCase(),
        password: addPassword,
        role: addRole,
        department: addDepartment,
        subject: addSubject,
        phone: addPhone,
        email: addEmail,
        linkedTeacherId: addLinkTeacherId || undefined,
      });
      onMembersAndStateUpdated({
        members: res.members,
        state: res.state,
        version: res.version,
        updatedAt: res.updatedAt,
      });
      setSelectedKey(`teacher:${res.createdMember.linkedTeacherId || res.createdMember.id}`);
      setLastIssuedSingle({
        displayName: res.createdMember.displayName,
        username: res.createdMember.username,
        password: addPassword,
        role: res.createdMember.role,
      });
      showNotification(`Đã thêm nhân sự "${res.createdMember.displayName}" lên Firebase!`);
    } catch (err: any) {
      showNotification(err.message || 'Không thể tạo tài khoản giáo viên.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const parseBulkInputLines = (raw: string, pwdMode: 'shared' | 'random', sharedPwd: string) => {
    setBulkRawText(raw);
    const taken = new Set(usedUsernamesSet);
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 2);

    const parsed: BulkDraftRow[] = lines.map((line, idx) => {
      // Support Tab, Pipe |, or Semicolon ; (e.g. copied from Excel columns: Họ tên | Tài khoản | Mật khẩu)
      const cols = line.split(/\t|\||;/).map((c) => c.trim());
      const cleanName = cols[0].replace(/^[\d.\-•*\s]+/, '').trim();
      const explicitUser = cols[1] ? stripVietnameseAccents(cols[1]).toLowerCase().replace(/\s+/g, '') : '';
      const generatedUser = explicitUser || suggestVneduUsername(cleanName, resolvedSchoolId, taken);
      taken.add(generatedUser);

      const pwd =
        cols[2] && cols[2].length >= 6
          ? cols[2]
          : pwdMode === 'random'
          ? generateRandomPassword(8)
          : sharedPwd;

      return {
        id: `bulk_${idx}_${Date.now()}`,
        displayName: cleanName,
        username: generatedUser,
        password: pwd,
        department: bulkDefaultDept,
        subject: bulkDefaultSubject,
        role: 'teacher',
        createAccount: true,
        selected: cleanName.length >= 2,
      };
    });

    setBulkRows(parsed);
  };

  const handleBulkExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1 });
      const extractedLines: string[] = [];
      for (const r of rows) {
        if (!Array.isArray(r) || r.length === 0) continue;
        const cells = r.map((c) => String(c ?? '').trim());
        // Skip header rows
        const joinedLower = cells.join(' ').toLowerCase();
        if (
          joinedLower.includes('họ và tên') ||
          joinedLower.includes('ho va ten') ||
          joinedLower.includes('tên đăng nhập')
        ) {
          continue;
        }
        // If column 0 is STT number (e.g. "1"), take column 1 as name
        const startIdx = /^\d+$/.test(cells[0]) && cells[1] ? 1 : 0;
        const name = cells[startIdx] || '';
        const user = cells[startIdx + 1] || '';
        const pass = cells[startIdx + 2] || '';
        if (name.length >= 2) {
          extractedLines.push([name, user, pass].filter(Boolean).join('\t'));
        }
      }
      if (extractedLines.length === 0) {
        showNotification('Không tìm thấy cột Họ và tên giáo viên trong file Excel.', 'error');
      } else {
        parseBulkInputLines(extractedLines.join('\n'), bulkPasswordMode, bulkDefaultPassword);
        showNotification(`Đã đọc ${extractedLines.length} dòng từ file ${file.name}.`);
      }
    } catch {
      showNotification('Không thể đọc file Excel danh sách giáo viên.', 'error');
    }
    e.target.value = '';
  };

  const handleApplyBulkDefaultsToRows = () => {
    setBulkRows((prev) =>
      prev.map((row) => ({
        ...row,
        department: bulkDefaultDept,
        subject: bulkDefaultSubject,
        password: bulkPasswordMode === 'random' ? generateRandomPassword(8) : bulkDefaultPassword,
      }))
    );
    showNotification('Đã áp dụng Tổ bộ môn & Mật khẩu mặc định cho danh sách xem trước.');
  };

  const handleSubmitBulkCreate = async () => {
    const activeRows = bulkRows.filter((r) => r.selected && r.displayName.trim().length >= 2);
    if (activeRows.length === 0) {
      showNotification('Vui lòng nhập và tích chọn ít nhất 1 giáo viên.', 'error');
      return;
    }

    if (!session) {
      const existingNames = new Set(teachersRoster.map((t) => t.name.trim().toLowerCase()));
      const added: TeacherProfile[] = [];
      const skipped: Array<{ displayName: string; reason: string }> = [];
      activeRows.forEach((r, idx) => {
        const clean = r.displayName.trim();
        if (existingNames.has(clean.toLowerCase())) {
          skipped.push({ displayName: clean, reason: 'Đã tồn tại trong danh sách' });
          return;
        }
        existingNames.add(clean.toLowerCase());
        added.push({
          id: `gv_${Date.now()}_${idx}`,
          name: clean,
          role: r.role === 'admin' ? 'Giáo viên phụ trách phòng' : 'Giáo viên bộ môn',
          department: r.department,
          subject: r.subject || 'Tin học',
          email: r.username,
          phone: '',
          status: 'active',
          lbgFileName: null,
          lbgItems: [],
          signatureUrl: null,
        });
      });
      if (added.length > 0) {
        onUpdateTeachersRoster([...teachersRoster, ...added]);
      }
      setIsBulkOpen(false);
      showNotification(`Đã thêm ${added.length} giáo viên vào danh sách${skipped.length > 0 ? ` (bỏ qua ${skipped.length} trùng tên)` : ''}!`);
      return;
    }

    setIsBusy(true);
    try {
      const res = await bulkCreateSchoolMembers(
        session.schoolId,
        activeRows.map((r) => ({
          displayName: r.displayName.trim(),
          username: r.username.trim().toLowerCase(),
          password: r.password,
          role: r.role,
          department: r.department,
          subject: r.subject,
          createAccount: r.createAccount,
        }))
      );
      onMembersAndStateUpdated({
        members: res.members,
        state: res.state,
        version: res.version,
        updatedAt: res.updatedAt,
      });

      const skippedNames = new Set(res.skipped.map((s) => s.displayName.toLowerCase()));
      const succeededCreds: IssuedCredentialRow[] = activeRows
        .filter((r) => r.createAccount && !skippedNames.has(r.displayName.trim().toLowerCase()))
        .map((r) => ({
          displayName: r.displayName.trim(),
          username: r.username.trim().toLowerCase(),
          password: r.password,
          role: r.role,
        }));

      setBulkIssuedResult({
        created: succeededCreds,
        skipped: res.skipped,
      });
      showNotification(
        `Đã thêm thành công ${res.createdCount} hồ sơ giáo viên${
          res.createdRosterOnlyCount > 0 ? ` và ${res.createdRosterOnlyCount} hồ sơ chưa cấp TK` : ''
        }!`
      );
    } catch (err: any) {
      showNotification(err.message || 'Lỗi khi nhập danh sách giáo viên.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportBulkCredentialsExcel = (creds: IssuedCredentialRow[]) => {
    const wsData = [
      ['STT', 'Họ và tên Giáo viên', 'Tên đăng nhập', 'Mật khẩu khởi tạo', 'Vai trò', 'Trường'],
      ...creds.map((c, idx) => [
        idx + 1,
        c.displayName,
        c.username,
        c.password,
        c.role === 'admin' ? 'Quản trị trường' : 'Giáo viên',
        resolvedSchoolName,
      ]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'TaiKhoanGiaoVien');
    XLSX.writeFile(wb, `Danh_sach_Tai_khoan_${resolvedSchoolId}.xlsx`);
  };

  const handleSaveSelectedProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRow) return;
    if (!canModifySelectedRow) {
      showNotification('Bạn chỉ có quyền chỉnh sửa thông tin hồ sơ của chính mình.', 'error');
      return;
    }

    if (!effectiveIsAdmin && session) {
      setIsBusy(true);
      try {
        const res = await updateOwnTeacherProfile(session.schoolId, {
          displayName: editDisplayName.trim(),
          department: editDepartment.trim(),
          subject: editSubject.trim(),
          phone: editPhone.trim(),
          email: editEmail.trim(),
        });
        onMembersAndStateUpdated({
          members: res.members,
          activeMember: res.activeMember,
          state: res.state,
          version: res.version,
          updatedAt: res.updatedAt,
        });
        showNotification(`Đã cập nhật thông tin cá nhân "${editDisplayName.trim()}"!`);
      } catch (err: any) {
        showNotification(err?.message || 'Không thể lưu thông tin cá nhân.', 'error');
      } finally {
        setIsBusy(false);
      }
      return;
    }

    if (selectedRow.member && session) {
      setIsBusy(true);
      try {
        const res = await updateSchoolMember(session.schoolId, selectedRow.member.id, {
          displayName: editDisplayName.trim(),
          username: editUsername.trim().toLowerCase(),
          role: editRole,
          department: editDepartment.trim(),
          subject: editSubject.trim(),
          phone: editPhone.trim(),
          email: editEmail.trim(),
          status: editStatus,
          linkedTeacherId: editLinkedTeacherId || undefined,
        });
        onMembersAndStateUpdated({
          members: res.members,
          activeMember: res.activeMember,
          state: res.state,
          version: res.version,
          updatedAt: res.updatedAt,
        });
        showNotification(`Đã lưu hồ sơ nhân sự "${editDisplayName}"!`);
      } catch (err: any) {
        const msg = err?.message || 'Không thể lưu cập nhật.';
        if (msg.includes('Reset Pass')) {
          setResetUsernameValue(editUsername.trim().toLowerCase());
          setResetPasswordValue(generateRandomPassword(8));
          setResetShowPassword(true);
          setResetDoneCreds(null);
          setIsResetPassOpen(true);
          showNotification('Nhập mật khẩu mới để hoàn tất đổi Tên đăng nhập cho tài khoản này.', 'info');
        } else {
          showNotification(msg, 'error');
        }
      } finally {
        setIsBusy(false);
      }
    } else if (selectedRow.teacherProfile) {
      const updated = teachersRoster.map((t) =>
        t.id === selectedRow.teacherProfile!.id
          ? {
              ...t,
              name: editDisplayName.trim() || t.name,
              department: editDepartment.trim(),
              subject: editSubject.trim(),
              phone: editPhone.trim(),
              email: editEmail.trim(),
              status: editStatus,
            }
          : t
      );
      onUpdateTeachersRoster(updated);
      showNotification(`Đã cập nhật thông tin hồ sơ "${editDisplayName}"!`);
    }
  };

  const handleQuickChangeStatus = async (nextStatus: TeacherEmploymentStatus) => {
    setShowStatusDropdown(false);
    if (!selectedRow) return;
    if (selectedRow.member && session) {
      setIsBusy(true);
      try {
        const res = await updateSchoolMember(session.schoolId, selectedRow.member.id, {
          status: nextStatus,
        });
        onMembersAndStateUpdated({
          members: res.members,
          activeMember: res.activeMember,
          state: res.state,
          version: res.version,
          updatedAt: res.updatedAt,
        });
        showNotification(`Đã đổi trạng thái "${selectedRow.displayName}" sang "${STATUS_LABELS[nextStatus]}".`);
      } catch (err: any) {
        showNotification(err.message || 'Không thể đổi trạng thái.', 'error');
      } finally {
        setIsBusy(false);
      }
    } else if (selectedRow.teacherProfile) {
      const updated = teachersRoster.map((t) =>
        t.id === selectedRow.teacherProfile!.id ? { ...t, status: nextStatus } : t
      );
      onUpdateTeachersRoster(updated);
      showNotification(`Đã đổi trạng thái "${selectedRow.displayName}" sang "${STATUS_LABELS[nextStatus]}".`);
    }
  };

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRow?.member || !session) return;
    if (resetPasswordValue.length < 6) {
      showNotification('Mật khẩu mới phải có ít nhất 6 ký tự.', 'error');
      return;
    }
    setIsBusy(true);
    try {
      const res = await resetSchoolMemberPassword(
        session.schoolId,
        selectedRow.member.id,
        resetPasswordValue,
        resetUsernameValue.trim() || selectedRow.member.username
      );
      onMembersAndStateUpdated({
        members: res.members,
        activeMember: res.activeMember,
        state: res.state,
        version: res.version,
        updatedAt: res.updatedAt,
      });
      setResetDoneCreds({
        displayName: res.updatedMember.displayName || selectedRow.displayName,
        username: res.updatedMember.username,
        password: resetPasswordValue,
        role: res.updatedMember.role,
      });
      showNotification(`Đã cập nhật tài khoản & mật khẩu mới cho "${selectedRow.displayName}"!`);
    } catch (err: any) {
      showNotification(err.message || 'Không thể đặt lại mật khẩu.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!selectedRow) return;
    if (selectedRow.member && session) {
      setIsBusy(true);
      try {
        const res = await removeSchoolMember(session.schoolId, selectedRow.member.id, deleteProfileToo);
        onMembersAndStateUpdated({
          members: res.members,
          state: res.state,
          version: res.version,
          updatedAt: res.updatedAt,
        });
        setIsDeleteOpen(false);
        setSelectedKey(null);
        showNotification(`Đã xóa tài khoản "${selectedRow.displayName}" khỏi trường.`);
      } catch (err: any) {
        showNotification(err.message || 'Không thể xóa thành viên.', 'error');
      } finally {
        setIsBusy(false);
      }
    } else if (selectedRow.teacherProfile) {
      if (teachersRoster.length <= 1) {
        showNotification('Cần giữ lại ít nhất 1 hồ sơ giáo viên trong sổ.', 'error');
        return;
      }
      const updated = teachersRoster.filter((t) => t.id !== selectedRow.teacherProfile!.id);
      onUpdateTeachersRoster(updated);
      setIsDeleteOpen(false);
      setSelectedKey(null);
      showNotification(`Đã xóa giáo viên "${selectedRow.displayName}".`);
    }
  };

  const handleUploadSignature = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedRow?.teacherProfile) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const compressed = await compressImageBase64(reader.result as string, 320, 120);
        const bolded = await makeSignatureBold(compressed);
        const finalSig = bolded.length <= 190000 ? bolded : compressed;
        const updated = teachersRoster.map((t) =>
          t.id === selectedRow.teacherProfile!.id ? { ...t, signatureUrl: finalSig } : t
        );
        onUpdateTeachersRoster(updated);
        showNotification(`Đã lưu vĩnh viễn chữ ký cho ${selectedRow.displayName}!`);
      } catch {
        showNotification('Không thể xử lý ảnh chữ ký.', 'error');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const canModifySelectedRow = useMemo(() => {
    if (!selectedRow) return false;
    if (effectiveIsAdmin) return true;
    if (session?.member?.id && selectedRow.member?.id === session.member.id) return true;
    if (currentTeacherId && selectedRow.teacherProfile?.id === currentTeacherId) return true;
    if (
      !session &&
      currentTeacherName &&
      selectedRow.displayName.trim().toLowerCase() === currentTeacherName.trim().toLowerCase()
    ) {
      return true;
    }
    return false;
  }, [selectedRow, effectiveIsAdmin, session, currentTeacherId, currentTeacherName]);

  const isSelectedSelf = Boolean(session && selectedRow?.member?.id === session.member.id);

  const selectedAvatarUrl =
    selectedRow?.teacherProfile?.avatarUrl || selectedRow?.member?.avatarUrl || '';

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedRow || !canModifySelectedRow) return;
    if (!file.type.startsWith('image/')) {
      showNotification('Vui lòng chọn tệp hình ảnh (PNG, JPG, WebP) làm ảnh đại diện.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const raw = ev.target?.result as string;
      if (!raw) return;
      setIsBusy(true);
      try {
        const compressed = await compressAvatarImage(raw, 160);
        if (session) {
          const res = await updateAccountAvatar({
            schoolId: session.schoolId,
            targetAccountId: selectedRow.member?.id,
            targetTeacherId: selectedRow.teacherProfile?.id,
            isUpdatingSelf: isSelectedSelf,
            avatarUrl: compressed,
          });
          onMembersAndStateUpdated(res);
          showNotification(`Đã cập nhật ảnh đại diện cho ${selectedRow.displayName}!`);
        } else if (selectedRow.teacherProfile) {
          const updated = teachersRoster.map((t) =>
            t.id === selectedRow.teacherProfile!.id ? { ...t, avatarUrl: compressed } : t
          );
          onUpdateTeachersRoster(updated);
          showNotification(`Đã lưu ảnh đại diện cho ${selectedRow.displayName}!`);
        }
      } catch (err: any) {
        showNotification(err?.message || 'Không thể tải lên ảnh đại diện.', 'error');
      } finally {
        setIsBusy(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveAvatar = async () => {
    if (!selectedRow || !canModifySelectedRow) return;
    setIsBusy(true);
    try {
      if (session) {
        const res = await updateAccountAvatar({
          schoolId: session.schoolId,
          targetAccountId: selectedRow.member?.id,
          targetTeacherId: selectedRow.teacherProfile?.id,
          isUpdatingSelf: isSelectedSelf,
          avatarUrl: null,
        });
        onMembersAndStateUpdated(res);
        showNotification(`Đã xóa ảnh đại diện của ${selectedRow.displayName}.`);
      } else if (selectedRow.teacherProfile) {
        const updated = teachersRoster.map((t) =>
          t.id === selectedRow.teacherProfile!.id ? { ...t, avatarUrl: null } : t
        );
        onUpdateTeachersRoster(updated);
        showNotification(`Đã xóa ảnh đại diện của ${selectedRow.displayName}.`);
      }
    } catch (err: any) {
      showNotification(err?.message || 'Không thể xóa ảnh đại diện.', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div
      className={
        inline
          ? 'w-full'
          : 'fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-2 sm:p-4'
      }
    >
      <div
        className={
          inline
            ? 'bg-white rounded-xl shadow-xs border border-[#8fb2d9] w-full min-h-[calc(100vh-150px)] lg:h-[calc(100vh-150px)] flex flex-col overflow-hidden'
            : 'bg-white rounded-xl shadow-2xl border border-[#8fb2d9] w-full max-w-7xl h-[92vh] flex flex-col overflow-hidden'
        }
      >
        {/* Desktop Window Title Bar (VNEDU-inspired) */}
        <div className="bg-gradient-to-r from-[#d4e5f7] via-[#e6f0fb] to-[#d4e5f7] border-b border-[#9cbce0] px-3.5 py-2 flex items-center justify-between gap-2 shrink-0 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-6 h-6 rounded bg-[#2563eb] text-white flex items-center justify-center shadow-2xs shrink-0">
              <Users className="w-3.5 h-3.5" />
            </div>
            <h2 className="text-xs sm:text-sm font-bold text-[#1e3a5f]">
              {resolvedSchoolName ? `Nhân sự - ${resolvedSchoolName}` : 'Nhân sự'}
            </h2>
            {effectiveIsAdmin && onOpenConfig && (
              <button
                type="button"
                onClick={onOpenConfig}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/90 hover:bg-blue-50 border border-[#9cbce0] text-[11px] font-semibold text-[#1e40af] transition cursor-pointer shrink-0"
                title="Đổi tên trường và cấu hình phòng máy"
              >
                <Edit3 className="w-3 h-3" />
                <span>Đổi tên trường</span>
              </button>
            )}
            <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/80 border border-[#b4cbe6] text-[11px] font-semibold text-[#1e40af]">
              <Building2 className="w-3 h-3" />
              {session ? `${members.length} tài khoản • ${teachersRoster.length} hồ sơ GV` : `${teachersRoster.length} giáo viên (trên máy)`}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {inline && !session && onOpenAuthModal && (
              <button
                type="button"
                onClick={onOpenAuthModal}
                className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold transition cursor-pointer shadow-2xs"
              >
                Kết nối Firebase / Sổ Trường
              </button>
            )}
            {!inline && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="w-7 h-7 rounded bg-white/70 hover:bg-red-500 hover:text-white text-slate-600 flex items-center justify-center transition border border-slate-300 cursor-pointer shrink-0"
                title="Đóng cửa sổ"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Split-Pane Main Body */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* LEFT PANE: Search + Staff Grid + Checkboxes */}
          <div className="w-full lg:w-[40%] xl:w-[38%] border-b lg:border-b-0 lg:border-r border-slate-300 flex flex-col min-h-0 bg-white h-[42%] lg:h-auto">
            {/* Search Input */}
            <div className="p-2 border-b border-slate-200 bg-[#f8fafc] shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm kiếm theo tên, tài khoản của nhân sự..."
                  className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-400"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Staff Table */}
            <div className="flex-1 overflow-y-auto min-h-0">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-[#eef2f7] border-b border-slate-300 text-slate-700 z-10">
                  <tr>
                    <th className="py-1.5 px-2 text-center font-semibold border-r border-slate-300 w-10">STT</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold border-r border-slate-300">Họ và tên</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold">username</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-8 text-center text-slate-400 text-xs">
                        Không có nhân sự nào khớp bộ lọc.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row, idx) => {
                      const isSelected = selectedRow?.rowKey === row.rowKey;
                      return (
                        <tr
                          key={row.rowKey}
                          onClick={() => setSelectedKey(row.rowKey)}
                          className={`border-b border-slate-200 cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-[#dbeafe] text-slate-950 font-semibold'
                              : idx % 2 === 1
                              ? 'bg-slate-50/70 hover:bg-blue-50/60 text-slate-800'
                              : 'bg-white hover:bg-blue-50/60 text-slate-800'
                          }`}
                        >
                          <td className="py-1.5 px-2 text-center border-r border-slate-200 text-slate-500">
                            {idx + 1}
                          </td>
                          <td className="py-1.5 px-2.5 border-r border-slate-200">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {(row.teacherProfile?.avatarUrl || row.member?.avatarUrl) && (
                                <img
                                  src={row.teacherProfile?.avatarUrl || row.member?.avatarUrl || ''}
                                  alt={row.displayName}
                                  className="w-5 h-5 rounded-full object-cover border border-slate-300 shrink-0"
                                />
                              )}
                              <span>{row.displayName}</span>
                              {row.role === 'admin' && row.member && (
                                <span className="shrink-0 px-1 py-0.2 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-bold">
                                  Admin
                                </span>
                              )}
                              {row.status !== 'active' && (
                                <span className="shrink-0 px-1 py-0.2 rounded bg-slate-200 text-slate-600 text-[9px]">
                                  {STATUS_LABELS[row.status]}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-1.5 px-2.5 font-mono text-[11px]">
                            {row.username ? (
                              <span className="text-slate-700">{row.username}</span>
                            ) : (
                              <span className="italic text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 text-[10px]">
                                Chưa cấp TK
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* RIGHT PANE: Toolbar + Selected Teacher Summary + Tabs */}
          <div className="flex-1 flex flex-col min-h-0 bg-[#f3f6fa] overflow-hidden">
            {/* Ribbon Action Toolbar */}
            <div className="bg-white border-b border-slate-300 px-3 py-2 space-y-1.5 shrink-0">
              {/* Row 1: Add / Bulk Import / Provision */}
              {effectiveIsAdmin && (
                <div className="flex items-center flex-wrap gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => openAddSingleModal(null)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded hover:bg-emerald-50 text-slate-800 font-semibold transition cursor-pointer border border-transparent hover:border-emerald-200"
                  >
                    <PlusCircle className="w-4 h-4 text-emerald-600" />
                    <span>Thêm mới</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setBulkIssuedResult(null);
                      setIsBulkOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded hover:bg-emerald-50 text-slate-800 font-semibold transition cursor-pointer border border-transparent hover:border-emerald-200"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                    <span>Thêm danh sách giáo viên &amp; Cấp TK</span>
                  </button>

                  {session && selectedRow && !selectedRow.member && selectedRow.teacherProfile && (
                    <button
                      type="button"
                      onClick={() => openAddSingleModal(selectedRow.teacherProfile)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition cursor-pointer shadow-2xs"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Cấp tài khoản cho {selectedRow.displayName}</span>
                    </button>
                  )}
                </div>
              )}

              {/* Row 2: Status / Delete / Department / Reset Pass */}
              <div className={`flex items-center flex-wrap gap-2 text-xs ${effectiveIsAdmin ? 'pt-1 border-t border-slate-100' : ''}`}>
                {effectiveIsAdmin && (
                  <>
                    <div className="relative">
                      <button
                        type="button"
                        disabled={!selectedRow || isBusy}
                        onClick={() => setShowStatusDropdown((prev) => !prev)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded hover:bg-slate-100 text-slate-800 font-medium transition cursor-pointer disabled:opacity-40"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-amber-600" />
                        <span>Đổi trạng thái</span>
                      </button>
                      {showStatusDropdown && selectedRow && (
                        <div className="absolute left-0 top-full mt-1 w-44 bg-white border border-slate-300 rounded-lg shadow-lg py-1 z-30">
                          {(Object.keys(STATUS_LABELS) as TeacherEmploymentStatus[]).map((st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => handleQuickChangeStatus(st)}
                              className={`w-full text-left px-3 py-1.5 text-xs hover:bg-blue-50 flex items-center justify-between cursor-pointer ${
                                selectedRow.status === st ? 'font-bold text-blue-700 bg-blue-50/50' : 'text-slate-700'
                              }`}
                            >
                              <span>{STATUS_LABELS[st]}</span>
                              {selectedRow.status === st && <Check className="w-3.5 h-3.5" />}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={!selectedRow || isSelectedSelf || isBusy}
                      onClick={() => {
                        setDeleteProfileToo(false);
                        setIsDeleteOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded hover:bg-red-50 text-slate-800 hover:text-red-700 font-medium transition cursor-pointer disabled:opacity-40"
                      title={isSelectedSelf ? 'Không thể tự xóa tài khoản quản trị đang đăng nhập' : 'Xóa tài khoản hoặc nhân sự'}
                    >
                      <UserMinus className="w-3.5 h-3.5 text-red-500" />
                      <span>Xóa</span>
                    </button>
                  </>
                )}

                <div className="flex items-center gap-1.5 px-1">
                  <span className="text-slate-600 font-medium">Tổ bộ môn:</span>
                  <select
                    value={departmentFilter}
                    onChange={(e) => setDepartmentFilter(e.target.value)}
                    className="px-2 py-1 text-xs border border-slate-300 rounded bg-white text-slate-800 focus:outline-none focus:border-blue-500"
                  >
                    <option value="ALL">Tất cả</option>
                    {availableDepartments.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>
                </div>

                {effectiveIsAdmin && session && (
                  <button
                    type="button"
                    disabled={!selectedRow?.member || isBusy}
                    onClick={() => {
                      setResetUsernameValue(selectedRow?.member?.username || '');
                      setResetPasswordValue(generateRandomPassword(8));
                      setResetShowPassword(true);
                      setResetDoneCreds(null);
                      setIsResetPassOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded hover:bg-amber-50 text-slate-800 font-semibold transition cursor-pointer disabled:opacity-40 border border-transparent hover:border-amber-200"
                    title="Đặt lại mật khẩu mới cho giáo viên"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                    <span>Reset Pass</span>
                  </button>
                )}
              </div>
            </div>

            {/* Right Pane Scrollable Content */}
            {selectedRow ? (
              <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
                {/* Summary Header Card (Avatar + Status + Key Info) */}
                <div className="bg-white border border-slate-300 rounded-lg p-3.5 shadow-2xs flex flex-col sm:flex-row items-start gap-4">
                  <div className="flex flex-col items-center gap-1.5 shrink-0 mx-auto sm:mx-0">
                    <div className="relative w-20 h-24 rounded-lg border border-slate-300 bg-gradient-to-b from-blue-50 to-slate-100 flex flex-col items-center justify-center text-blue-800 font-extrabold text-xl shadow-inner select-none overflow-hidden">
                      {selectedAvatarUrl ? (
                        <img
                          src={selectedAvatarUrl}
                          alt={selectedRow.displayName}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        selectedRow.displayName
                          .split(/\s+/)
                          .filter(Boolean)
                          .slice(-2)
                          .map((w) => w[0]?.toUpperCase())
                          .join('')
                      )}
                      {canModifySelectedRow && (
                        <label
                          className="absolute inset-0 bg-slate-900/45 opacity-0 hover:opacity-100 transition flex flex-col items-center justify-center text-white text-[10px] font-bold cursor-pointer gap-0.5"
                          title="Tải ảnh đại diện"
                        >
                          <Camera className="w-4 h-4" />
                          <span>Đổi ảnh</span>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handleAvatarUpload}
                            disabled={isBusy}
                            className="hidden"
                          />
                        </label>
                      )}
                    </div>
                    {canModifySelectedRow && (
                      <div className="flex items-center gap-1.5">
                        <label className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 text-[10px] font-bold cursor-pointer transition">
                          <Camera className="w-3 h-3" />
                          <span>Tải ảnh</span>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handleAvatarUpload}
                            disabled={isBusy}
                            className="hidden"
                          />
                        </label>
                        {selectedAvatarUrl && (
                          <button
                            type="button"
                            onClick={handleRemoveAvatar}
                            disabled={isBusy}
                            className="px-1.5 py-0.5 rounded bg-red-50 hover:bg-red-100 border border-red-200 text-red-600 text-[10px] font-bold cursor-pointer"
                            title="Xóa ảnh đại diện"
                          >
                            Xóa
                          </button>
                        )}
                      </div>
                    )}
                    <div
                      className={`w-6 h-6 rounded-full flex items-center justify-center shadow-xs ${
                        selectedRow.status === 'active'
                          ? 'bg-emerald-500 text-white'
                          : 'bg-slate-400 text-white'
                      }`}
                      title={STATUS_LABELS[selectedRow.status]}
                    >
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </div>
                  </div>

                  <div className="flex-1 w-full grid grid-cols-1 gap-2 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-[140px_1fr] items-center gap-1">
                      <span className="text-slate-600 font-medium">Tài khoản:</span>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={selectedRow.username || 'Chưa cấp tài khoản đăng nhập'}
                          className={`w-full px-2.5 py-1.5 border rounded font-mono text-xs ${
                            selectedRow.username
                              ? 'bg-slate-50 border-slate-300 text-slate-800 font-semibold'
                              : 'bg-amber-50 border-amber-300 text-amber-800 italic'
                          }`}
                        />
                        {selectedRow.username && (
                          <button
                            type="button"
                            onClick={() =>
                              copyText(selectedRow.username!, `Đã sao chép tài khoản "${selectedRow.username}"`)
                            }
                            className="p-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer shrink-0"
                            title="Sao chép tên đăng nhập"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-[140px_1fr] items-center gap-1">
                      <span className="text-red-700 font-bold">Họ và tên:</span>
                      <input
                        type="text"
                        readOnly
                        value={selectedRow.displayName}
                        className="w-full px-2.5 py-1.5 border border-slate-300 bg-slate-50 rounded font-bold text-slate-900"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-[140px_1fr] items-center gap-1">
                      <span className="text-slate-600 font-medium">Vai trò trên sổ:</span>
                      <div className="px-2.5 py-1.5 border border-slate-300 bg-slate-50 rounded flex items-center justify-between">
                        <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                          {selectedRow.role === 'admin' ? (
                            <>
                              <Shield className="w-3.5 h-3.5 text-amber-600" />
                              Quản trị viên trường (Admin)
                            </>
                          ) : (
                            <>
                              <UserCheck className="w-3.5 h-3.5 text-blue-600" />
                              Giáo viên bộ môn
                            </>
                          )}
                        </span>
                        <span className="text-[11px] text-slate-500">{selectedRow.department}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-[140px_1fr] items-center gap-1">
                      <span className="text-slate-600 font-medium">Trạng thái:</span>
                      <input
                        type="text"
                        readOnly
                        value={STATUS_LABELS[selectedRow.status]}
                        className={`w-full px-2.5 py-1.5 border rounded font-semibold ${
                          selectedRow.status === 'active'
                            ? 'bg-emerald-50/50 border-emerald-300 text-emerald-800'
                            : 'bg-slate-100 border-slate-300 text-slate-600'
                        }`}
                      />
                    </div>
                  </div>
                </div>

                {/* Classic Folder Tabs */}
                <div className="bg-white border border-slate-300 rounded-lg overflow-hidden shadow-2xs">
                  <div className="flex items-center flex-wrap bg-[#edf2f7] border-b border-slate-300 px-2 pt-1.5 gap-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setDetailTab('profile')}
                      className={`px-3 py-1.5 rounded-t border-x border-t transition cursor-pointer ${
                        detailTab === 'profile'
                          ? 'bg-white border-slate-300 text-blue-800 font-bold -mb-px pb-2'
                          : 'bg-[#e2e8f0] border-transparent text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      1. Thông tin &amp; Tài khoản
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailTab('lbg')}
                      className={`px-3 py-1.5 rounded-t border-x border-t transition cursor-pointer ${
                        detailTab === 'lbg'
                          ? 'bg-white border-slate-300 text-blue-800 font-bold -mb-px pb-2'
                          : 'bg-[#e2e8f0] border-transparent text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      2. Lịch báo giảng &amp; Chuyên môn
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailTab('signature')}
                      className={`px-3 py-1.5 rounded-t border-x border-t transition cursor-pointer ${
                        detailTab === 'signature'
                          ? 'bg-white border-slate-300 text-blue-800 font-bold -mb-px pb-2'
                          : 'bg-[#e2e8f0] border-transparent text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      3. Chữ ký cá nhân
                    </button>
                  </div>

                  {/* TAB 1: Profile & Account Details */}
                  {detailTab === 'profile' && (
                    <form onSubmit={handleSaveSelectedProfile} className="p-4 space-y-4 text-xs">
                      {!effectiveIsAdmin && (
                        <div
                          className={`px-3 py-2 rounded-lg border text-[11px] font-medium ${
                            canModifySelectedRow
                              ? 'bg-blue-50 border-blue-200 text-blue-900'
                              : 'bg-amber-50 border-amber-200 text-amber-900'
                          }`}
                        >
                          {canModifySelectedRow
                            ? 'Hồ sơ của bạn: Bạn có thể tự cập nhật Họ tên, Tổ bộ môn, Môn giảng dạy, Email, Số điện thoại, Lịch báo giảng và Chữ ký cá nhân.'
                            : 'Chế độ chỉ xem: Tài khoản giáo viên chỉ có quyền xem danh sách nhân sự của trường và tự sửa thông tin của chính mình.'}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Họ và tên giáo viên *</label>
                          <input
                            type="text"
                            required
                            disabled={!canModifySelectedRow}
                            value={editDisplayName}
                            onChange={(e) => setEditDisplayName(e.target.value)}
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded focus:outline-none focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-600"
                          />
                        </div>

                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">
                            Tài khoản đăng nhập {selectedRow.member ? '*' : '(Chưa cấp)'}
                          </label>
                          {selectedRow.member ? (
                            <input
                              type="text"
                              required
                              disabled={!effectiveIsAdmin}
                              value={editUsername}
                              onChange={(e) => setEditUsername(e.target.value)}
                              className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono focus:outline-none focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-600"
                            />
                          ) : effectiveIsAdmin ? (
                            <button
                              type="button"
                              onClick={() => openAddSingleModal(selectedRow.teacherProfile)}
                              className="w-full px-2.5 py-1.5 rounded bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-800 font-bold text-left cursor-pointer flex items-center justify-between"
                            >
                              <span>+ Cấp tài khoản &amp; mật khẩu ngay</span>
                              <UserPlus className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <div className="w-full px-2.5 py-1.5 rounded bg-slate-100 border border-slate-200 text-slate-500 italic">
                              Chưa được Quản trị cấp tài khoản
                            </div>
                          )}
                        </div>

                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Tổ bộ môn</label>
                          <select
                            value={editDepartment}
                            disabled={!canModifySelectedRow}
                            onChange={(e) => setEditDepartment(e.target.value)}
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white focus:outline-none focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-600"
                          >
                            {availableDepartments.map((dept) => (
                              <option key={dept} value={dept}>
                                {dept}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Môn giảng dạy</label>
                          <input
                            type="text"
                            disabled={!canModifySelectedRow}
                            value={editSubject}
                            onChange={(e) => setEditSubject(e.target.value)}
                            placeholder="Tin học"
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded focus:outline-none focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-600"
                          />
                        </div>

                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Email</label>
                          <input
                            type="text"
                            disabled={!canModifySelectedRow}
                            value={editEmail}
                            onChange={(e) => setEditEmail(e.target.value)}
                            placeholder="giaovien@truong.edu.vn"
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded focus:outline-none focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-600"
                          />
                        </div>

                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Số điện thoại</label>
                          <input
                            type="text"
                            disabled={!canModifySelectedRow}
                            value={editPhone}
                            onChange={(e) => setEditPhone(e.target.value)}
                            placeholder="09xxxxxxxx"
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded focus:outline-none focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-600"
                          />
                        </div>

                        {selectedRow.member && effectiveIsAdmin && (
                          <>
                            <div>
                              <label className="block font-semibold text-slate-700 mb-1">Phân quyền trên phần mềm</label>
                              <select
                                value={editRole}
                                disabled={isSelectedSelf}
                                onChange={(e) => setEditRole(e.target.value as WorkspaceRole)}
                                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white focus:outline-none focus:border-blue-500 disabled:bg-slate-100"
                              >
                                <option value="teacher">Giáo viên bộ môn (Sửa tiết dạy của mình)</option>
                                <option value="admin">Quản trị viên trường (Toàn quyền)</option>
                              </select>
                            </div>

                            <div>
                              <label className="block font-semibold text-slate-700 mb-1">
                                Gắn với hồ sơ Giáo viên (Tab 1)
                              </label>
                              <select
                                value={editLinkedTeacherId}
                                onChange={(e) => setEditLinkedTeacherId(e.target.value)}
                                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white focus:outline-none focus:border-blue-500"
                              >
                                <option value="">-- Chọn hồ sơ gắn kết --</option>
                                {teachersRoster.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name} ({t.subject || 'Tin học'})
                                  </option>
                                ))}
                              </select>
                            </div>
                          </>
                        )}
                      </div>

                      <div className="pt-2 border-t border-slate-200 flex items-center justify-between flex-wrap gap-2">
                        <div className="text-[11px] text-slate-500">
                          Hồ sơ nhân sự và chữ ký của <strong>{resolvedSchoolName}</strong> được đồng bộ trực tiếp với Tab 2 (Sổ nhật ký).
                        </div>
                        {canModifySelectedRow && (
                          <button
                            type="submit"
                            disabled={isBusy}
                            className="px-4 py-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{isBusy ? 'Đang lưu...' : 'Lưu thông tin'}</span>
                          </button>
                        )}
                      </div>
                    </form>
                  )}

                  {/* TAB 2: LBG & Teaching Schedule */}
                  {detailTab === 'lbg' && (
                    <div className="p-4 space-y-3 text-xs">
                      {selectedRow.teacherProfile ? (
                        <>
                          <div className="p-3 rounded border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="font-bold text-slate-800">
                                File Lịch báo giảng hiện tại:{' '}
                                <span className="text-blue-700">
                                  {selectedRow.teacherProfile.lbgFileName || 'Chưa tải lên'}
                                </span>
                              </div>
                              <div className="text-slate-500 mt-0.5">
                                Đã bóc tách: <strong>{selectedRow.teacherProfile.lbgItems.length}</strong> tiết trong Lịch báo giảng.
                              </div>
                            </div>
                            {canModifySelectedRow && (
                              <div className="flex items-center gap-2">
                                <label className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer inline-flex items-center gap-1.5">
                                  <Upload className="w-3.5 h-3.5" />
                                  <span>Tải file LBG (Excel/PDF)</span>
                                  <input
                                    type="file"
                                    accept=".xlsx,.xls,.pdf"
                                    className="hidden"
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      if (f && selectedRow.teacherProfile) {
                                        onUploadLBGForTeacher(selectedRow.teacherProfile.id, f);
                                      }
                                      e.target.value = '';
                                    }}
                                  />
                                </label>
                                {selectedRow.teacherProfile.lbgFileName && (
                                  <button
                                    type="button"
                                    onClick={() => onClearLBGForTeacher(selectedRow.teacherProfile!.id)}
                                    className="px-2.5 py-1.5 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-semibold cursor-pointer"
                                  >
                                    Xóa LBG
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                          <p className="text-slate-500">
                            Lưu ý: Lịch báo giảng tải lên sẽ được đồng bộ trực tiếp sang Tab 2 để phân tích AI và điền vào Sổ nhật ký.
                          </p>
                        </>
                      ) : (
                        <div className="p-4 text-center text-slate-500 bg-slate-50 rounded border border-slate-200">
                          Tài khoản này chưa gắn với hồ sơ Giáo viên nào trong danh sách LBG. Hãy chọn hồ sơ gắn kết ở tab <strong>1. Thông tin &amp; Tài khoản</strong>.
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB 3: Personal Signature (matching bottom-right of VNEDU sample) */}
                  {detailTab === 'signature' && (
                    <div className="p-4 space-y-3 text-xs">
                      <div className="inline-block px-3 py-1 rounded border border-slate-300 bg-slate-100 font-bold text-slate-800">
                        Chữ ký cá nhân
                      </div>

                      {selectedRow.teacherProfile ? (
                        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                          <div className="w-60 h-32 rounded border border-slate-300 bg-white flex items-center justify-center p-2 overflow-hidden">
                            {selectedRow.teacherProfile.signatureUrl ? (
                              <img
                                src={selectedRow.teacherProfile.signatureUrl}
                                alt={`Chữ ký ${selectedRow.displayName}`}
                                className="max-h-full max-w-full object-contain"
                              />
                            ) : (
                              <span className="text-slate-400 italic">Chưa có mẫu chữ ký</span>
                            )}
                          </div>
                          {canModifySelectedRow && (
                            <div className="space-y-2">
                              <label className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer inline-flex items-center gap-1.5">
                                <PenTool className="w-3.5 h-3.5" />
                                <span>Tải ảnh chữ ký (PNG/JPG)</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={handleUploadSignature}
                                />
                              </label>
                              {selectedRow.teacherProfile.signatureUrl && (
                                <div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const updated = teachersRoster.map((t) =>
                                        t.id === selectedRow.teacherProfile!.id ? { ...t, signatureUrl: null } : t
                                      );
                                      onUpdateTeachersRoster(updated);
                                      showNotification('Đã xóa chữ ký.');
                                    }}
                                    className="px-3 py-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-semibold cursor-pointer"
                                  >
                                    Xóa chữ ký
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded text-slate-500">
                          Hãy gắn hồ sơ Giáo viên cho tài khoản này ở tab 1 để lưu chữ ký in trên Sổ nhật ký.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-slate-500 p-6 text-xs space-y-2">
                <Users className="w-10 h-10 text-slate-300" />
                <p>Chưa có nhân sự nào. Bấm <strong>Thêm mới</strong> hoặc <strong>Thêm danh sách giáo viên &amp; Cấp TK</strong> ở thanh công cụ phía trên.</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* SUB-MODAL 1: ADD SINGLE TEACHER & PROVISION ACCOUNT */}
      {isAddOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-3">
          <div className="bg-white rounded-xl border border-slate-300 shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 bg-[#e6f0fb] border-b border-slate-300 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 font-bold text-sm text-[#1e3a5f]">
                <UserPlus className="w-4 h-4 text-emerald-600" />
                <span>{addLinkTeacherId ? 'Cấp tài khoản cho Giáo viên' : 'Thêm Giáo viên & Cấp Tài khoản'}</span>
              </div>
              <button
                type="button"
                onClick={() => setIsAddOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {lastIssuedSingle ? (
              <>
                <div className="p-5 space-y-3 overflow-y-auto text-xs">
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-2">
                    <div className="font-bold text-sm flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      <span>Đã cấp tài khoản thành công!</span>
                    </div>
                    <p>Gửi thông tin dưới đây cho giáo viên để đăng nhập thẳng vào <strong>{resolvedSchoolName}</strong> (không cần nhập Mã trường):</p>
                    <div className="bg-white p-3 rounded-lg border border-emerald-200 space-y-1 font-mono text-xs">
                      <div>Họ tên: <span className="font-sans font-bold">{lastIssuedSingle.displayName}</span></div>
                      <div>Tài khoản: <span className="font-bold text-blue-700">{lastIssuedSingle.username}</span></div>
                      <div>Mật khẩu: <span className="font-bold text-emerald-700">{lastIssuedSingle.password}</span></div>
                    </div>
                  </div>
                </div>
                <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        `Trường: ${resolvedSchoolName}\nGiáo viên: ${lastIssuedSingle.displayName}\nTài khoản: ${lastIssuedSingle.username}\nMật khẩu: ${lastIssuedSingle.password}`,
                        'Đã sao chép tài khoản & mật khẩu!'
                      )
                    }
                    className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Sao chép thông tin gửi GV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsAddOpen(false)}
                    className="px-4 py-2 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold cursor-pointer"
                  >
                    Đóng
                  </button>
                </div>
              </>
            ) : (
              <form onSubmit={handleSaveNewTeacher} className="flex flex-col min-h-0 flex-1">
                <div className="p-4 space-y-3 overflow-y-auto text-xs">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Họ và tên Giáo viên *</label>
                    <input
                      type="text"
                      required
                      value={addDisplayName}
                      onChange={(e) => {
                        const val = e.target.value;
                        setAddDisplayName(val);
                        if (!addLinkTeacherId) {
                          setAddUsername(val.trim() ? suggestVneduUsername(val, resolvedSchoolId, usedUsernamesSet) : '');
                        }
                      }}
                      placeholder="VD: Hà Thị Dậu"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-bold text-slate-700">Tên đăng nhập *</label>
                        <button
                          type="button"
                          onClick={() =>
                            setAddUsername(suggestVneduUsername(addDisplayName || 'giaovien', resolvedSchoolId, usedUsernamesSet))
                          }
                          className="text-[11px] text-blue-600 hover:underline font-semibold flex items-center gap-0.5 cursor-pointer"
                        >
                          <Wand2 className="w-3 h-3" /> Tự tạo
                        </button>
                      </div>
                      <input
                        type="text"
                        required
                        value={addUsername}
                        onChange={(e) => setAddUsername(e.target.value)}
                        placeholder="VD: htdau.thcstanloan"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-bold text-slate-700">Mật khẩu cấp (&gt;= 6 ký tự) *</label>
                        <button
                          type="button"
                          onClick={() => setAddPassword(generateRandomPassword(8))}
                          className="text-[11px] text-blue-600 hover:underline font-semibold flex items-center gap-0.5 cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" /> Ngẫu nhiên
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          type={addShowPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={addPassword}
                          onChange={(e) => setAddPassword(e.target.value)}
                          className="w-full px-3 py-2 pr-8 border border-slate-300 rounded-lg font-mono focus:outline-none focus:border-blue-500"
                        />
                        <button
                          type="button"
                          onClick={() => setAddShowPassword((v) => !v)}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                        >
                          {addShowPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Tổ bộ môn</label>
                      <select
                        value={addDepartment}
                        onChange={(e) => setAddDepartment(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        {availableDepartments.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Môn giảng dạy</label>
                      <input
                        type="text"
                        value={addSubject}
                        onChange={(e) => setAddSubject(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Quyền hạn trong trường</label>
                      <select
                        value={addRole}
                        onChange={(e) => setAddRole(e.target.value as WorkspaceRole)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="teacher">Giáo viên bộ môn</option>
                        <option value="admin">Quản trị viên trường (Admin)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Số điện thoại (tùy chọn)</label>
                      <input
                        type="text"
                        value={addPhone}
                        onChange={(e) => setAddPhone(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                </div>

                <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsAddOpen(false)}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {isBusy ? 'Đang tạo...' : 'Xác nhận & Cấp tài khoản'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* SUB-MODAL 2: BULK IMPORT & PROVISION ACCOUNTS */}
      {isBulkOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/55 p-3">
          <div className="bg-white rounded-xl border border-slate-300 shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 bg-[#e6f0fb] border-b border-slate-300 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 font-bold text-sm text-[#1e3a5f]">
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                <span>Nhập Danh sách Giáo viên &amp; Cấp Tài khoản hàng loạt</span>
              </div>
              <button
                type="button"
                onClick={() => setIsBulkOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {bulkIssuedResult ? (
              <>
                <div className="p-4 space-y-3 overflow-y-auto text-xs flex-1">
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-sm">
                        Đã tạo {bulkIssuedResult.created.length} tài khoản giáo viên cho {resolvedSchoolName}!
                      </div>
                      <div className="text-[11px] text-emerald-800">
                        Hãy sao chép hoặc xuất file Excel dưới đây để gửi cho từng giáo viên đăng nhập.
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            bulkIssuedResult.created
                              .map((c, i) => `${i + 1}. ${c.displayName} | TK: ${c.username} | MK: ${c.password}`)
                              .join('\n'),
                            'Đã sao chép toàn bộ danh sách tài khoản & mật khẩu!'
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Sao chép tất cả</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportBulkCredentialsExcel(bulkIssuedResult.created)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>Xuất Excel gửi GV</span>
                      </button>
                    </div>
                  </div>

                  {bulkIssuedResult.created.length > 0 && (
                    <div className="border border-slate-200 rounded-lg overflow-hidden">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-100 border-b border-slate-200">
                          <tr>
                            <th className="p-2 text-center w-10">STT</th>
                            <th className="p-2 text-left">Họ và tên</th>
                            <th className="p-2 text-left">Tên đăng nhập</th>
                            <th className="p-2 text-left">Mật khẩu cấp</th>
                          </tr>
                        </thead>
                        <tbody>
                          {bulkIssuedResult.created.map((c, idx) => (
                            <tr key={c.username} className="border-b border-slate-100">
                              <td className="p-2 text-center text-slate-500">{idx + 1}</td>
                              <td className="p-2 font-semibold">{c.displayName}</td>
                              <td className="p-2 font-mono text-blue-700 font-bold">{c.username}</td>
                              <td className="p-2 font-mono text-emerald-700 font-bold">{c.password}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {bulkIssuedResult.skipped.length > 0 && (
                    <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                      <div className="font-bold mb-1">Dòng bỏ qua ({bulkIssuedResult.skipped.length}):</div>
                      <ul className="list-disc pl-5 space-y-0.5">
                        {bulkIssuedResult.skipped.map((s, i) => (
                          <li key={i}>
                            <strong>{s.displayName}</strong>: {s.reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex justify-end shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsBulkOpen(false)}
                    className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                  >
                    Hoàn tất
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="p-4 space-y-3 overflow-y-auto text-xs flex-1">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-bold text-slate-700">
                          Dán danh sách giáo viên (mỗi người 1 dòng) hoặc tải Excel:
                        </label>
                        <label className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer flex items-center gap-1">
                          <Upload className="w-3 h-3" /> Chọn file Excel (.xlsx)
                          <input
                            type="file"
                            accept=".xlsx,.xls,.csv"
                            className="hidden"
                            onChange={handleBulkExcelUpload}
                          />
                        </label>
                      </div>
                      <textarea
                        rows={5}
                        value={bulkRawText}
                        onChange={(e) => parseBulkInputLines(e.target.value, bulkPasswordMode, bulkDefaultPassword)}
                        placeholder={`Ví dụ:\nHà Thị Dậu\nHoàng Minh Hiếu\nĐặng Thị Thúy Hà\n(Hoặc dán cột từ Excel: Họ tên [Tab] username [Tab] mật khẩu)`}
                        className="w-full p-2.5 border border-slate-300 rounded-lg focus:outline-none focus:border-blue-500 text-xs"
                      />
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5">
                      <div className="font-bold text-slate-800">Thiết lập cấp tài khoản chung:</div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Tổ bộ môn</label>
                          <select
                            value={bulkDefaultDept}
                            onChange={(e) => setBulkDefaultDept(e.target.value)}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
                          >
                            {availableDepartments.map((d) => (
                              <option key={d} value={d}>{d}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Môn dạy</label>
                          <input
                            type="text"
                            value={bulkDefaultSubject}
                            onChange={(e) => setBulkDefaultSubject(e.target.value)}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 items-end">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Kiểu mật khẩu</label>
                          <select
                            value={bulkPasswordMode}
                            onChange={(e) => setBulkPasswordMode(e.target.value as 'shared' | 'random')}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
                          >
                            <option value="shared">Dùng chung 1 mật khẩu</option>
                            <option value="random">Ngẫu nhiên từng người</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                            Mật khẩu mặc định (&gt;=6 ký tự)
                          </label>
                          <input
                            type="text"
                            disabled={bulkPasswordMode === 'random'}
                            value={bulkDefaultPassword}
                            onChange={(e) => setBulkDefaultPassword(e.target.value)}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white font-mono disabled:bg-slate-200"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleApplyBulkDefaultsToRows}
                        className="w-full py-1.5 rounded bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold cursor-pointer"
                      >
                        Áp dụng xuống bảng xem trước
                      </button>
                    </div>
                  </div>

                  {/* Preview Table */}
                  {bulkRows.length > 0 && (
                    <div className="border border-slate-300 rounded-lg overflow-hidden">
                      <div className="bg-slate-100 px-3 py-1.5 border-b border-slate-300 flex items-center justify-between font-bold text-slate-700">
                        <span>Xem trước danh sách ({bulkRows.filter((r) => r.selected).length}/{bulkRows.length} được chọn)</span>
                      </div>
                      <div className="max-h-60 overflow-y-auto">
                        <table className="w-full text-xs">
                          <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
                            <tr>
                              <th className="p-2 text-center w-8">Chọn</th>
                              <th className="p-2 text-left">Họ và tên</th>
                              <th className="p-2 text-left">Tên đăng nhập</th>
                              <th className="p-2 text-left">Mật khẩu</th>
                              <th className="p-2 text-left">Vai trò</th>
                              <th className="p-2 text-center w-16">Cấp TK</th>
                            </tr>
                          </thead>
                          <tbody>
                            {bulkRows.map((row) => (
                              <tr key={row.id} className="border-b border-slate-100">
                                <td className="p-1.5 text-center">
                                  <input
                                    type="checkbox"
                                    checked={row.selected}
                                    onChange={(e) =>
                                      setBulkRows((prev) =>
                                        prev.map((r) => (r.id === row.id ? { ...r, selected: e.target.checked } : r))
                                      )
                                    }
                                  />
                                </td>
                                <td className="p-1.5">
                                  <input
                                    type="text"
                                    value={row.displayName}
                                    onChange={(e) =>
                                      setBulkRows((prev) =>
                                        prev.map((r) => (r.id === row.id ? { ...r, displayName: e.target.value } : r))
                                      )
                                    }
                                    className="w-full px-2 py-1 border border-slate-200 rounded"
                                  />
                                </td>
                                <td className="p-1.5">
                                  <input
                                    type="text"
                                    disabled={!row.createAccount}
                                    value={row.username}
                                    onChange={(e) =>
                                      setBulkRows((prev) =>
                                        prev.map((r) => (r.id === row.id ? { ...r, username: e.target.value } : r))
                                      )
                                    }
                                    className="w-full px-2 py-1 border border-slate-200 rounded font-mono disabled:bg-slate-100"
                                  />
                                </td>
                                <td className="p-1.5">
                                  <input
                                    type="text"
                                    disabled={!row.createAccount}
                                    value={row.password}
                                    onChange={(e) =>
                                      setBulkRows((prev) =>
                                        prev.map((r) => (r.id === row.id ? { ...r, password: e.target.value } : r))
                                      )
                                    }
                                    className="w-full px-2 py-1 border border-slate-200 rounded font-mono disabled:bg-slate-100"
                                  />
                                </td>
                                <td className="p-1.5">
                                  <select
                                    value={row.role}
                                    onChange={(e) =>
                                      setBulkRows((prev) =>
                                        prev.map((r) =>
                                          r.id === row.id ? { ...r, role: e.target.value as WorkspaceRole } : r
                                        )
                                      )
                                    }
                                    className="px-2 py-1 border border-slate-200 rounded bg-white"
                                  >
                                    <option value="teacher">Giáo viên</option>
                                    <option value="admin">Admin</option>
                                  </select>
                                </td>
                                <td className="p-1.5 text-center">
                                  <input
                                    type="checkbox"
                                    checked={row.createAccount}
                                    onChange={(e) =>
                                      setBulkRows((prev) =>
                                        prev.map((r) =>
                                          r.id === row.id ? { ...r, createAccount: e.target.checked } : r
                                        )
                                      )
                                    }
                                    title="Bỏ tích nếu chỉ muốn thêm tên giáo viên chưa cấp tài khoản"
                                  />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>

                <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsBulkOpen(false)}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={isBusy || bulkRows.filter((r) => r.selected).length === 0}
                    onClick={handleSubmitBulkCreate}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {isBusy
                      ? 'Đang tạo tài khoản...'
                      : `Xác nhận Thêm & Cấp TK (${bulkRows.filter((r) => r.selected).length})`}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* SUB-MODAL 3: RESET PASSWORD */}
      {isResetPassOpen && selectedRow?.member && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-3">
          <div className="bg-white rounded-xl border border-slate-300 shadow-2xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 bg-amber-50 border-b border-amber-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 font-bold text-sm text-amber-950">
                <KeyRound className="w-4 h-4 text-amber-600" />
                <span>Đặt lại Mật khẩu (Reset Pass)</span>
              </div>
              <button
                type="button"
                onClick={() => setIsResetPassOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {resetDoneCreds ? (
              <>
                <div className="p-4 space-y-3 text-xs">
                  <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-1.5">
                    <div className="font-bold">Đã đặt lại mật khẩu thành công!</div>
                    <div className="bg-white p-2.5 rounded border border-emerald-200 font-mono">
                      <div>Giáo viên: <span className="font-sans font-bold">{resetDoneCreds.displayName}</span></div>
                      <div>Tài khoản: <span className="font-bold text-blue-700">{resetDoneCreds.username}</span></div>
                      <div>Mật khẩu mới: <span className="font-bold text-emerald-700">{resetDoneCreds.password}</span></div>
                    </div>
                  </div>
                </div>
                <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        `Tài khoản: ${resetDoneCreds.username}\nMật khẩu mới: ${resetDoneCreds.password}`,
                        'Đã sao chép mật khẩu mới!'
                      )
                    }
                    className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Sao chép mật khẩu mới</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsResetPassOpen(false)}
                    className="px-4 py-2 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold cursor-pointer"
                  >
                    Đóng
                  </button>
                </div>
              </>
            ) : (
              <form onSubmit={handleConfirmResetPassword} className="flex flex-col flex-1">
                <div className="p-4 space-y-3 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                    <div>Nhân sự: <strong>{selectedRow.displayName}</strong></div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Bạn có thể đổi Tên đăng nhập và đặt Mật khẩu mới (áp dụng cho cả tài khoản Admin &amp; Giáo viên).
                    </div>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Tên đăng nhập *</label>
                    <input
                      type="text"
                      required
                      value={resetUsernameValue}
                      onChange={(e) => setResetUsernameValue(e.target.value)}
                      placeholder="VD: admin.tanloan hoặc tanloan@123"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-bold text-slate-700">Mật khẩu mới (&gt;= 6 ký tự) *</label>
                      <button
                        type="button"
                        onClick={() => setResetPasswordValue(generateRandomPassword(8))}
                        className="text-[11px] text-blue-600 hover:underline font-semibold cursor-pointer"
                      >
                        Tạo ngẫu nhiên
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={resetShowPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={resetPasswordValue}
                        onChange={(e) => setResetPasswordValue(e.target.value)}
                        className="w-full px-3 py-2 pr-8 border border-slate-300 rounded-lg font-mono focus:outline-none focus:border-amber-500"
                      />
                      <button
                        type="button"
                        onClick={() => setResetShowPassword((v) => !v)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 cursor-pointer"
                      >
                        {resetShowPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>
                <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsResetPassOpen(false)}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {isBusy ? 'Đang lưu...' : 'Xác nhận đổi mật khẩu'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* SUB-MODAL 4: CONFIRM DELETE */}
      {isDeleteOpen && selectedRow && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-3">
          <div className="bg-white rounded-xl border border-slate-300 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-4 py-3 bg-red-50 border-b border-red-200 flex items-center gap-2 font-bold text-sm text-red-900">
              <AlertTriangle className="w-4 h-4 text-red-600" />
              <span>Xác nhận xóa nhân sự</span>
            </div>
            <div className="p-4 space-y-3 text-xs text-slate-700">
              <p>
                Bạn có chắc muốn xóa tài khoản của <strong>{selectedRow.displayName}</strong>
                {selectedRow.username ? ` (${selectedRow.username})` : ''} khỏi trường không?
              </p>
              {selectedRow.member && selectedRow.teacherProfile && (
                <label className="flex items-center gap-2 bg-slate-50 p-2.5 rounded border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deleteProfileToo}
                    onChange={(e) => setDeleteProfileToo(e.target.checked)}
                  />
                  <span>Xóa luôn hồ sơ giáo viên (LBG &amp; chữ ký) ở Tab 1</span>
                </label>
              )}
            </div>
            <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsDeleteOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {isBusy ? 'Đang xóa...' : 'Xác nhận xóa'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

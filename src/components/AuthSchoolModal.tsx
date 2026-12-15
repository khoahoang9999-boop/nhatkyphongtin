import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowRightLeft,
  Building2,
  Camera,
  Check,
  Cloud,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LogIn,
  LogOut,
  RefreshCw,
  Shield,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  SchoolAuthSession,
  SchoolMember,
  SchoolWorkspaceState,
  TeacherProfile,
  WorkspaceRole,
} from '../types';
import {
  compressAvatarImage,
  clearRememberedLoginPrefs,
  loadRememberedLoginPrefs,
  saveRememberedLoginPrefs,
} from '../utils/storage';
import {
  PendingFirebaseMigration,
  executeSyncOldToNewFirebase,
  joinSchoolWorkspace,
  loginSchoolWorkspace,
  prepareAndSwitchAdminFirebaseAccount,
  registerSchoolWorkspace,
  removeSchoolMember,
  rotateSchoolJoinCode,
  updateAccountAvatar,
  updateSchoolMemberRole,
} from '../utils/workspaceApi';

interface AuthSchoolModalProps {
  isOpen: boolean;
  onClose: () => void;
  firebaseUser: User | null;
  session: SchoolAuthSession | null;
  teachersRoster: TeacherProfile[];
  currentLocalState: SchoolWorkspaceState;
  onAuthSuccess: (session: SchoolAuthSession, state: SchoolWorkspaceState) => void;
  onUpdateMembers: (members: SchoolMember[], newJoinCode?: string) => void;
  onMembersAndStateUpdated?: (payload: {
    members?: SchoolMember[];
    activeMember?: SchoolMember;
    state?: SchoolWorkspaceState;
    version?: number;
    updatedAt?: string;
  }) => void;
  onBeginFirebaseSwitch?: () => void;
  pendingMigration?: PendingFirebaseMigration | null;
  onSetPendingMigration?: (migration: PendingFirebaseMigration | null) => void;
  onSyncNow: () => Promise<void>;
  onLogout: () => void;
  onOpenPersonnelModal?: () => void;
  showNotification: (message: string, type?: 'success' | 'info' | 'error') => void;
}

export const AuthSchoolModal: React.FC<AuthSchoolModalProps> = ({
  isOpen,
  onClose,
  firebaseUser,
  session,
  teachersRoster,
  currentLocalState,
  onAuthSuccess,
  onUpdateMembers,
  onMembersAndStateUpdated,
  onBeginFirebaseSwitch,
  pendingMigration,
  onSetPendingMigration,
  onSyncNow,
  onLogout,
  onOpenPersonnelModal,
  showNotification,
}) => {
  const [authTab, setAuthTab] = useState<'login' | 'register' | 'join'>('login');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  // Form states
  const [schoolCode, setSchoolCode] = useState('');
  const [schoolName, setSchoolName] = useState(currentLocalState.roomConfig?.schoolName || '');
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState<boolean>(() => loadRememberedLoginPrefs().rememberMe);
  const [showPassword, setShowPassword] = useState(false);
  const [migrateLocalData, setMigrateLocalData] = useState(true);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedJoinCode, setCopiedJoinCode] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    if (!schoolName && currentLocalState.roomConfig?.schoolName) {
      setSchoolName(currentLocalState.roomConfig.schoolName);
    }
    if (!session) {
      const prefs = loadRememberedLoginPrefs();
      setRememberMe(prefs.rememberMe);
      if (prefs.rememberMe) {
        if (!username && prefs.username) setUsername(prefs.username);
        if (!schoolCode && prefs.schoolCode) setSchoolCode(prefs.schoolCode);
      }
      if (firebaseUser && !displayName && firebaseUser.displayName) {
        setDisplayName(firebaseUser.displayName);
      }
    }
  }, [isOpen, firebaseUser, session]);

  if (!isOpen) return null;

  const resetMessages = () => {
    setErrorMsg(null);
  };

  const handleStartAdminFirebaseSwitch = async () => {
    if (!session || session.member.role !== 'admin') return;
    resetMessages();
    setIsSubmitting(true);
    try {
      onBeginFirebaseSwitch?.();
      const migration = await prepareAndSwitchAdminFirebaseAccount(session, currentLocalState);
      onSetPendingMigration?.(migration);
      showNotification(
        `Đã chọn tài khoản Firebase mới (${migration.newFirebaseEmail}). Bấm "Đồng bộ từ Firebase cũ sang Firebase mới" để chuyển toàn bộ dữ liệu.`,
        'info'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể chuyển sang tài khoản Firebase mới.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExecuteFirebaseMigration = async () => {
    if (!pendingMigration) return;
    resetMessages();
    setIsSubmitting(true);
    try {
      const payload = await executeSyncOldToNewFirebase(pendingMigration);
      onSetPendingMigration?.(null);
      onAuthSuccess(payload.session, payload.state);
      showNotification(
        `Đã đồng bộ toàn bộ dữ liệu trường "${payload.session.schoolName}" từ ${pendingMigration.oldFirebaseEmail} sang ${pendingMigration.newFirebaseEmail} thành công!`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể đồng bộ dữ liệu sang tài khoản Firebase mới.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUploadMyAvatar = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !session) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Vui lòng chọn tệp hình ảnh (PNG, JPG, WebP) làm ảnh đại diện.');
      return;
    }
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const raw = ev.target?.result as string;
      if (!raw) return;
      resetMessages();
      setIsSubmitting(true);
      try {
        const compressed = await compressAvatarImage(raw, 160);
        const res = await updateAccountAvatar({
          schoolId: session.schoolId,
          targetAccountId: session.member.id,
          targetTeacherId: session.member.linkedTeacherId,
          isUpdatingSelf: true,
          avatarUrl: compressed,
        });
        onMembersAndStateUpdated?.(res);
        showNotification('Đã cập nhật ảnh đại diện tài khoản và đồng bộ lên Firebase!');
      } catch (err: any) {
        setErrorMsg(err?.message || 'Không thể lưu ảnh đại diện.');
      } finally {
        setIsSubmitting(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveMyAvatar = async () => {
    if (!session) return;
    resetMessages();
    setIsSubmitting(true);
    try {
      const res = await updateAccountAvatar({
        schoolId: session.schoolId,
        targetAccountId: session.member.id,
        targetTeacherId: session.member.linkedTeacherId,
        isUpdatingSelf: true,
        avatarUrl: null,
      });
      onMembersAndStateUpdated?.(res);
      showNotification('Đã xóa ảnh đại diện tài khoản.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể xóa ảnh đại diện.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setIsSubmitting(true);
    try {
      onBeginFirebaseSwitch?.();
      const payload = await loginSchoolWorkspace({
        schoolCode: schoolCode.trim() || undefined,
        username,
        password,
        rememberMe,
      });
      if (rememberMe) {
        saveRememberedLoginPrefs({
          rememberMe: true,
          username: username.trim(),
          schoolCode: schoolCode.trim() || payload.session.schoolId,
        });
      } else {
        clearRememberedLoginPrefs();
      }
      setPassword('');
      onAuthSuccess(payload.session, payload.state);
      showNotification(
        `Đăng nhập thành công: ${payload.session.member.displayName} (${
          payload.session.member.role === 'admin' ? 'Quản trị trường' : 'Giáo viên'
        }) — ${payload.session.schoolName}.`
      );
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Tên đăng nhập hoặc mật khẩu không chính xác.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setIsSubmitting(true);
    try {
      onBeginFirebaseSwitch?.();
      const hasLocalData =
        currentLocalState.teachersRoster.length > 0 || currentLocalState.diaryEntries.length > 0;
      const payload = await registerSchoolWorkspace({
        schoolCode,
        schoolName,
        username,
        displayName: displayName || 'Phụ trách phòng máy',
        password,
        rememberMe,
        initialState: hasLocalData && migrateLocalData ? currentLocalState : undefined,
      });
      if (rememberMe) {
        saveRememberedLoginPrefs({
          rememberMe: true,
          username: username.trim(),
          schoolCode: payload.session.schoolId,
        });
      } else {
        clearRememberedLoginPrefs();
      }
      setPassword('');
      onAuthSuccess(payload.session, payload.state);
      showNotification(
        `Đã tạo không gian trường "${payload.session.schoolName}" (Mã: ${payload.session.schoolId}) và tài khoản Quản trị "${payload.session.member.username}"!`
      );
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể tạo không gian trường trên Firebase.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setIsSubmitting(true);
    try {
      onBeginFirebaseSwitch?.();
      const payload = await joinSchoolWorkspace({
        joinCode: joinCodeInput,
        username,
        displayName: displayName || 'Giáo viên Tin học',
        password,
        rememberMe,
      });
      if (rememberMe) {
        saveRememberedLoginPrefs({
          rememberMe: true,
          username: username.trim(),
          schoolCode: payload.session.schoolId,
        });
      } else {
        clearRememberedLoginPrefs();
      }
      setPassword('');
      onAuthSuccess(payload.session, payload.state);
      showNotification(
        `Đã tham gia trường "${payload.session.schoolName}" với tài khoản Giáo viên "${payload.session.member.username}"!`
      );
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể tham gia trường.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyJoinCode = () => {
    if (!session?.joinCode) return;
    navigator.clipboard.writeText(session.joinCode);
    setCopiedJoinCode(true);
    setTimeout(() => setCopiedJoinCode(false), 2000);
  };

  const handleRotateJoinCode = async () => {
    if (!session) return;
    setIsSubmitting(true);
    try {
      const nextCode = await rotateSchoolJoinCode(session.schoolId);
      onUpdateMembers(session.members || [], nextCode);
      showNotification(`Đã tạo mã mời tham gia trường mới trên Firebase: ${nextCode}`);
    } catch (err: any) {
      showNotification(err?.message || 'Không thể đổi mã mời.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleChangeMember = async (
    memberId: string,
    updates: { role?: WorkspaceRole; linkedTeacherId?: string }
  ) => {
    if (!session) return;
    setIsSubmitting(true);
    try {
      const updatedMembers = await updateSchoolMemberRole(session.schoolId, memberId, updates);
      onUpdateMembers(updatedMembers);
      showNotification('Đã cập nhật phân quyền tài khoản trên Firebase.');
    } catch (err: any) {
      showNotification(err?.message || 'Không thể cập nhật phân quyền.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteMember = async (memberId: string, name: string) => {
    if (!session) return;
    if (pendingDeleteId !== memberId) {
      setPendingDeleteId(memberId);
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await removeSchoolMember(session.schoolId, memberId);
      onUpdateMembers(res.members);
      setPendingDeleteId(null);
      showNotification(`Đã xóa tài khoản "${name}" khỏi trường.`);
    } catch (err: any) {
      showNotification(err?.message || 'Không thể xóa tài khoản.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
        {/* Modal Header */}
        <div className="bg-gradient-to-r from-slate-900 via-blue-950 to-indigo-950 text-white px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-blue-500/20 border border-blue-400/30 text-amber-300">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base">
                {session
                  ? 'Tài Khoản Nhà Trường & Giáo Viên'
                  : 'Đăng Nhập / Tạo Sổ Trường Riêng'}
              </h3>
              <p className="text-xs text-blue-200">
                Đồng bộ Firebase mặc định • Tài khoản Quản trị nhà trường &amp; Giáo viên bộ môn
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-4">
          {/* Layer 1: Persistent Firebase Cloud Connection Status Bar */}
          <div
            className={`px-3.5 py-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
              firebaseUser
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                : 'bg-blue-50/70 border-blue-200 text-blue-950'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Cloud
                className={`w-4 h-4 shrink-0 ${
                  firebaseUser ? 'text-emerald-600' : 'text-blue-600'
                }`}
              />
              {firebaseUser ? (
                <div className="min-w-0">
                  <span className="font-bold">
                    {firebaseUser.email
                      ? 'Firebase Cloud: Đã kết nối mặc định'
                      : 'Firebase Nhà Trường: Đã kết nối dùng chung'}
                  </span>
                  <span className="text-emerald-700 ml-1.5 text-[11px] break-all">
                    ({firebaseUser.email || 'Không cần Google/Firebase cá nhân'})
                  </span>
                </div>
              ) : (
                <div>
                  <span className="font-bold">Firebase Nhà Trường:</span>{' '}
                  <span className="text-blue-800">
                    Giáo viên chỉ cần nhập Tài khoản &amp; Mật khẩu được cấp (không cần đăng nhập Google/Firebase cá nhân)
                  </span>
                </div>
              )}
            </div>

            {session?.member.role === 'admin' ? (
              <button
                type="button"
                onClick={handleStartAdminFirebaseSwitch}
                disabled={isSubmitting}
                className="px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-100/70 border border-emerald-300 text-emerald-900 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                title="Chỉ tài khoản Quản trị nhà trường mới được phép đổi sang tài khoản Firebase khác và đồng bộ dữ liệu"
              >
                <ArrowRightLeft className="w-3 h-3" />
                <span>Đổi TK Firebase</span>
              </button>
            ) : session?.member.role === 'teacher' ? (
              <span className="px-2.5 py-1 rounded-lg bg-white/80 border border-emerald-200 text-emerald-800 font-semibold text-[11px]">
                Dùng chung Firebase Quản trị
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded-lg bg-white/80 border border-slate-200 text-slate-600 font-semibold text-[11px]">
                Tự động đồng bộ
              </span>
            )}
          </div>

          {!session ? (
            /* LAYER 2: APP-LEVEL SCHOOL ADMIN & TEACHER ACCOUNTS */
            <div className="space-y-4">
              {/* 3 Mode Tabs */}
              <div className="grid grid-cols-3 gap-2 bg-slate-100 p-1 rounded-xl text-xs font-bold">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('login');
                    resetMessages();
                  }}
                  className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    authTab === 'login'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Đăng nhập</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('register');
                    resetMessages();
                  }}
                  className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    authTab === 'register'
                      ? 'bg-white text-emerald-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Building2 className="w-3.5 h-3.5" />
                  <span>Tạo Trường mới</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('join');
                    resetMessages();
                  }}
                  className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    authTab === 'join'
                      ? 'bg-white text-indigo-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Tham gia Trường</span>
                </button>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold">
                  {errorMsg}
                </div>
              )}

              {/* TAB 1: LOGIN WITH SCHOOL ADMIN / TEACHER USERNAME & PASSWORD */}
              {authTab === 'login' && (
                <div className="space-y-4">
                  <form onSubmit={handleLogin} className="space-y-3.5 text-xs">
                    <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-blue-900 leading-relaxed">
                      Đăng nhập bằng <strong>Tài khoản Quản trị nhà trường</strong> hoặc{' '}
                      <strong>Tài khoản Giáo viên</strong> đã được cấp trong Tab 1. Giáo viên dùng chung kết nối Firebase của nhà trường, <strong>không cần đăng nhập tài khoản Firebase/Google cá nhân</strong>.
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          Tên đăng nhập / Email *
                        </label>
                        <input
                          type="text"
                          required
                          autoComplete="username"
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder="VD: tanloan@123 hoặc hvdkhoa"
                          className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">Mật khẩu *</label>
                        <div className="relative">
                          <input
                            type={showPassword ? 'text' : 'password'}
                            required
                            autoComplete="current-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Nhập mật khẩu tài khoản..."
                            className="w-full pl-3 pr-9 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                            title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Mã trường (không bắt buộc — tự nhận theo tên đăng nhập)
                      </label>
                      <input
                        type="text"
                        value={schoolCode}
                        onChange={(e) => setSchoolCode(e.target.value)}
                        placeholder="VD: thcs-tan-loan hoặc 123456"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none font-mono"
                      />
                    </div>

                    <label className="flex items-center gap-2.5 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="font-semibold text-slate-700">
                        Ghi nhớ đăng nhập trên máy tính này (tự động mở sổ khi truy cập lại)
                      </span>
                    </label>

                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>{isSubmitting ? 'Đang kết nối & xác thực...' : 'Đăng nhập vào Sổ Trường'}</span>
                    </button>
                  </form>
                </div>
              )}

              {/* TAB 2: REGISTER NEW SCHOOL WORKSPACE (ADMIN ACCOUNT) */}
              {authTab === 'register' && (
                <form onSubmit={handleRegister} className="space-y-3.5 text-xs">
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-emerald-900">
                    Tạo không gian riêng cho trường của bạn trên Firebase. Tài khoản tạo đầu tiên là{' '}
                    <strong>Quản trị nhà trường (Phụ trách phòng máy)</strong> để quản lý nhân sự và cấp tài khoản đăng nhập cho các Giáo viên cùng trường.
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Tên trường *</label>
                      <input
                        type="text"
                        required
                        value={schoolName}
                        onChange={(e) => setSchoolName(e.target.value)}
                        placeholder="VD: TRƯỜNG THCS TÂN LOAN"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Mã trường (tự tạo nếu để trống)
                      </label>
                      <input
                        type="text"
                        value={schoolCode}
                        onChange={(e) => setSchoolCode(e.target.value)}
                        placeholder="VD: thcs-tan-loan hoặc 123456"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Họ tên Phụ trách phòng *
                      </label>
                      <input
                        type="text"
                        required
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="VD: Hoàng Văn Đình Khoa"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Tên đăng nhập quản trị *
                      </label>
                      <input
                        type="text"
                        required
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="VD: tanloan@123 hoặc admin.tanloan"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Mật khẩu quản trị (&gt;= 6 ký tự) *
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Nhập mật khẩu từ 6 ký tự trở lên..."
                        className="w-full pl-3 pr-9 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {(currentLocalState.teachersRoster.length > 0 ||
                    currentLocalState.diaryEntries.length > 0) && (
                    <label className="flex items-center gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={migrateLocalData}
                        onChange={(e) => setMigrateLocalData(e.target.checked)}
                        className="w-4 h-4 text-emerald-600 rounded"
                      />
                      <span className="font-semibold text-slate-700">
                        Đồng bộ sẵn PPCT, Danh sách Giáo viên, Chữ ký và Sổ nhật ký hiện có trên máy lên Trường mới
                      </span>
                    </label>
                  )}

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm transition cursor-pointer disabled:opacity-50"
                  >
                    {isSubmitting ? 'Đang khởi tạo trên Firebase...' : 'Tạo Không Gian Trường Mới (Admin)'}
                  </button>
                </form>
              )}

              {/* TAB 3: JOIN EXISTING SCHOOL (TEACHER ACCOUNT) */}
              {authTab === 'join' && (
                <form onSubmit={handleJoin} className="space-y-3.5 text-xs">
                  <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3 text-indigo-900">
                    Nhập <strong>Mã mời tham gia</strong> do Quản trị nhà trường cung cấp để tự tạo{' '}
                    <strong>Tài khoản Giáo viên</strong> dùng chung Firebase của trường (không cần Google/Firebase cá nhân). (Nếu Admin đã cấp sẵn Tên đăng nhập &amp; Mật khẩu cho bạn, hãy dùng tab <strong>Đăng nhập</strong>.)
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Mã mời tham gia *</label>
                      <input
                        type="text"
                        required
                        value={joinCodeInput}
                        onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                        placeholder="VD: A1B2C3"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:outline-none font-mono uppercase tracking-wider"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Họ và tên Giáo viên *
                      </label>
                      <input
                        type="text"
                        required
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="VD: Nguyễn Thị Mai"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Tên đăng nhập Giáo viên *
                      </label>
                      <input
                        type="text"
                        required
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="VD: ntmai.tanloan"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Mật khẩu (&gt;= 6 ký tự) *
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          autoComplete="new-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Từ 6 ký tự trở lên..."
                          className="w-full pl-3 pr-9 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm transition cursor-pointer disabled:opacity-50"
                  >
                    {isSubmitting ? 'Đang tham gia...' : 'Tạo Tài Khoản Giáo Viên & Tham Gia'}
                  </button>
                </form>
              )}
            </div>
          ) : (
            /* LOGGED-IN SCHOOL ADMIN / TEACHER WORKSPACE PANEL */
            <div className="space-y-4 text-xs">
              {errorMsg && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold">
                  {errorMsg}
                </div>
              )}

              {/* Pending Old Firebase -> New Firebase Migration Banner (Admin ONLY) */}
              {session.member.role === 'admin' && pendingMigration && (
                <div className="p-4 rounded-2xl bg-gradient-to-r from-emerald-50 to-teal-50 border-2 border-emerald-400 space-y-2.5 shadow-xs">
                  <div className="flex items-center gap-2 font-extrabold text-emerald-950 text-xs sm:text-sm">
                    <ArrowRightLeft className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Sẵn sàng đồng bộ dữ liệu từ Firebase cũ sang Firebase mới</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    <div className="p-2 rounded-xl bg-white/90 border border-emerald-200">
                      <div className="text-slate-500 font-semibold">Firebase cũ:</div>
                      <div className="font-mono font-bold text-slate-800 break-all">
                        {pendingMigration.oldFirebaseEmail}
                      </div>
                    </div>
                    <div className="p-2 rounded-xl bg-white/90 border border-emerald-300">
                      <div className="text-emerald-700 font-semibold">Firebase mới đã chọn:</div>
                      <div className="font-mono font-bold text-emerald-900 break-all">
                        {pendingMigration.newFirebaseEmail}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleExecuteFirebaseMigration}
                      disabled={isSubmitting}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isSubmitting ? 'animate-spin' : ''}`} />
                      <span>
                        {isSubmitting
                          ? 'Đang đồng bộ sang Firebase mới...'
                          : 'Đồng bộ từ Firebase cũ sang Firebase mới'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSetPendingMigration?.(null)}
                      disabled={isSubmitting}
                      className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-semibold text-xs cursor-pointer disabled:opacity-50"
                    >
                      Hủy
                    </button>
                  </div>
                </div>
              )}

              <div className="p-4 rounded-2xl bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3.5 min-w-0">
                  {/* Account Avatar with Upload */}
                  <div className="flex flex-col items-center gap-1 shrink-0">
                    <div className="relative w-14 h-14 rounded-full border-2 border-white shadow-sm bg-gradient-to-br from-blue-600 to-indigo-600 text-white font-extrabold text-base flex items-center justify-center overflow-hidden">
                      {session.member.avatarUrl ? (
                        <img
                          src={session.member.avatarUrl}
                          alt={session.member.displayName}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        session.member.displayName
                          .split(/\s+/)
                          .filter(Boolean)
                          .slice(-2)
                          .map((w) => w[0]?.toUpperCase())
                          .join('') || 'TK'
                      )}
                      <label
                        className="absolute inset-0 bg-slate-900/45 opacity-0 hover:opacity-100 transition flex items-center justify-center cursor-pointer text-white"
                        title="Tải ảnh đại diện mới"
                      >
                        <Camera className="w-4 h-4" />
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleUploadMyAvatar}
                          disabled={isSubmitting}
                          className="hidden"
                        />
                      </label>
                    </div>
                    <div className="flex items-center gap-1">
                      <label className="text-[10px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer underline">
                        Đổi ảnh
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleUploadMyAvatar}
                          disabled={isSubmitting}
                          className="hidden"
                        />
                      </label>
                      {session.member.avatarUrl && (
                        <button
                          type="button"
                          onClick={handleRemoveMyAvatar}
                          disabled={isSubmitting}
                          className="text-[10px] font-semibold text-red-600 hover:text-red-800 cursor-pointer"
                          title="Xóa ảnh đại diện"
                        >
                          • Xóa
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-extrabold text-sm text-slate-900">{session.schoolName}</span>
                      <span className="px-2 py-0.5 rounded-md bg-white border border-blue-200 text-blue-800 font-mono text-[11px] font-bold">
                        Mã trường: {session.schoolId}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2 text-slate-700 flex-wrap">
                      <span className="font-bold">{session.member.displayName}</span>
                      <span className="text-slate-500 font-mono text-[11px]">
                        (@{session.member.username})
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 ${
                          session.member.role === 'admin'
                            ? 'bg-amber-100 text-amber-900 border border-amber-300'
                            : 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                        }`}
                      >
                        {session.member.role === 'admin' ? (
                          <>
                            <Shield className="w-3 h-3" /> Quản trị nhà trường (Admin)
                          </>
                        ) : (
                          <>
                            <UserCheck className="w-3 h-3" /> Giáo viên bộ môn
                          </>
                        )}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onSyncNow}
                    className="px-3 py-1.5 rounded-xl bg-white hover:bg-blue-50 text-blue-700 border border-blue-300 font-bold flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Đồng bộ ngay</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onLogout();
                    }}
                    className="px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold flex items-center gap-1.5 cursor-pointer transition"
                    title="Đăng xuất tài khoản trường/giáo viên"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Đổi tài khoản / Đăng xuất</span>
                  </button>
                </div>
              </div>

              {/* Permission Summary */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 leading-relaxed">
                {session.member.role === 'admin' ? (
                  <span>
                    <strong>Quyền Quản trị nhà trường:</strong> Chỉ tài khoản Quản trị của trường mới có quyền đổi sang tài khoản Firebase khác và đồng bộ dữ liệu từ Firebase cũ sang Firebase mới, cấp/đặt lại mật khẩu Giáo viên trong Tab 1, cấu hình phòng máy và xuất PDF toàn trường.
                  </span>
                ) : (
                  <span>
                    <strong>Quyền Giáo viên bộ môn:</strong> Bạn dùng chung kết nối Firebase của nhà trường, được tải ảnh đại diện, chữ ký số &amp; Lịch báo giảng của riêng mình và chỉnh sửa tiết dạy của chính mình.
                  </span>
                )}
              </div>

              {/* Admin-Only Firebase Account Switch & Data Sync Card */}
              {session.member.role === 'admin' && !pendingMigration && (
                <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-emerald-950 flex items-center gap-1.5">
                      <Cloud className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Đổi tài khoản Firebase &amp; Đồng bộ từ Firebase cũ sang Firebase mới</span>
                    </div>
                    <div className="text-[11px] text-emerald-800 mt-0.5 leading-relaxed">
                      Dành riêng cho tài khoản Quản trị trường: chọn tài khoản Google Firebase mới, sau đó bấm đồng bộ để chuyển toàn bộ quyền sở hữu và dữ liệu sổ trường sang Firebase mới.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleStartAdminFirebaseSwitch}
                    disabled={isSubmitting}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs shrink-0 disabled:opacity-50"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>Đổi sang TK Firebase mới</span>
                  </button>
                </div>
              )}

              {/* Admin Join Code & Member Management */}
              {session.member.role === 'admin' && (
                <div className="space-y-4">
                  {onOpenPersonnelModal && (
                    <div className="p-3.5 rounded-xl bg-gradient-to-r from-[#e6f0fb] to-emerald-50 border border-[#9cbce0] flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-bold text-[#1e3a5f] flex items-center gap-1.5">
                          <Users className="w-4 h-4 text-blue-700" />
                          <span>Quản lý Nhân sự &amp; Cấp Tài khoản Giáo viên</span>
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          Cấp tên đăng nhập &amp; mật khẩu từng người hoặc hàng loạt, đặt lại mật khẩu và quản lý chữ ký/LBG ngay tại Tab 1.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenPersonnelModal();
                        }}
                        className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold flex items-center gap-1.5 cursor-pointer shadow-xs shrink-0"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>Mở Tab 1: Cấp TK</span>
                      </button>
                    </div>
                  )}

                  {/* Join Code Card */}
                  <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-bold text-amber-950 flex items-center gap-1.5">
                        <KeyRound className="w-4 h-4 text-amber-600" />
                        <span>Mã mời Giáo viên tự đăng ký:</span>
                      </div>
                      <div className="text-[11px] text-amber-800 mt-0.5">
                        Ngoài việc Admin cấp sẵn tài khoản ở Tab 1, giáo viên có thể nhập mã này ở tab <strong>Tham gia Trường</strong> để tự tạo tài khoản vào <strong>{session.schoolName}</strong>.
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 font-mono font-extrabold text-sm text-slate-900 tracking-widest">
                        {session.joinCode || '------'}
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyJoinCode}
                        className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold flex items-center gap-1 cursor-pointer"
                      >
                        {copiedJoinCode ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedJoinCode ? 'Đã chép' : 'Sao chép'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleRotateJoinCode}
                        disabled={isSubmitting}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer disabled:opacity-50"
                      >
                        Đổi mã mới
                      </button>
                    </div>
                  </div>

                  {/* Members List */}
                  <div>
                    <h4 className="font-bold text-slate-900 mb-2 flex items-center gap-1.5">
                      <Users className="w-4 h-4 text-blue-600" />
                      <span>Danh sách tài khoản Quản trị &amp; Giáo viên ({session.members?.length || 0})</span>
                    </h4>
                    <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                      {(session.members || []).map((m) => {
                        const isSelf = m.id === session.member.id;
                        return (
                          <div
                            key={m.id}
                            className="p-2.5 rounded-xl border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-[11px] font-bold text-blue-800 overflow-hidden shrink-0">
                                {m.avatarUrl ? (
                                  <img
                                    src={m.avatarUrl}
                                    alt={m.displayName}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  m.displayName
                                    .split(/\s+/)
                                    .filter(Boolean)
                                    .slice(-2)
                                    .map((w) => w[0]?.toUpperCase())
                                    .join('') || 'GV'
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 flex items-center gap-1.5">
                                  <span>{m.displayName}</span>
                                  {isSelf && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-bold">
                                      Đang dùng
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 font-mono">@{m.username}</div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 flex-wrap">
                              <select
                                value={m.linkedTeacherId || ''}
                                onChange={(e) => handleChangeMember(m.id, { linkedTeacherId: e.target.value })}
                                disabled={isSubmitting}
                                className="px-2 py-1 rounded-lg border border-slate-300 bg-slate-50 text-[11px] font-medium"
                                title="Gắn với hồ sơ Giáo viên ở Tab 1"
                              >
                                <option value="">-- Chưa gắn hồ sơ GV --</option>
                                {teachersRoster.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    GV: {t.name}
                                  </option>
                                ))}
                              </select>

                              <select
                                value={m.role}
                                onChange={(e) => handleChangeMember(m.id, { role: e.target.value as WorkspaceRole })}
                                disabled={isSubmitting || isSelf}
                                className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                              >
                                <option value="admin">Quản trị viên</option>
                                <option value="teacher">Giáo viên</option>
                              </select>

                              {!isSelf &&
                                (pendingDeleteId === m.id ? (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteMember(m.id, m.displayName)}
                                      disabled={isSubmitting}
                                      className="px-2 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer"
                                    >
                                      Xóa
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPendingDeleteId(null)}
                                      className="px-2 py-1 rounded bg-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                                    >
                                      Hủy
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteMember(m.id, m.displayName)}
                                    disabled={isSubmitting}
                                    className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg cursor-pointer"
                                    title="Xóa tài khoản khỏi trường"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

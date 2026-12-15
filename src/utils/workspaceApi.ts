import {
  User,
  browserLocalPersistence,
  browserSessionPersistence,
  onAuthStateChanged,
  setPersistence,
  signInAnonymously,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import {
  DiaryEntry,
  LBGItem,
  PPCTLesson,
  RoomConfig,
  SchoolAuthSession,
  SchoolMember,
  SchoolWorkspaceState,
  TeacherEmploymentStatus,
  TeacherProfile,
  WorkspaceRole,
} from '../types';
import { defaultRoomConfig } from './storage';

export interface AuthResponsePayload {
  session: SchoolAuthSession;
  state: SchoolWorkspaceState;
}

export interface OwnedSchoolSummary {
  schoolId: string;
  schoolName: string;
  joinCode: string;
  version: number;
}

export interface MemberMutationResult {
  members: SchoolMember[];
  activeMember?: SchoolMember;
  state?: SchoolWorkspaceState;
  version?: number;
  updatedAt?: string;
}

interface ActiveAccountHint {
  accountId?: string;
  username?: string;
  displayName?: string;
  role?: WorkspaceRole;
  linkedTeacherId?: string;
}

const PBKDF2_ITERATIONS = 100000;

// ==========================================
// Cryptographic Credential Helpers (Web Crypto PBKDF2-SHA256)
// ==========================================

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function normalizeUsernameKey(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9._\-@]+/g, '')
    .slice(0, 80);
}

function generateHexSalt(byteLength = 16): string {
  const arr = new Uint8Array(byteLength);
  crypto.getRandomValues(arr);
  return bytesToHex(arr);
}

async function deriveCredentialKey(
  usernameKey: string,
  password: string,
  saltHex: string,
  iterations = PBKDF2_ITERATIONS
): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(saltHex),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  const pbkdf2Hex = bytesToHex(new Uint8Array(derivedBits));
  const finalDigest = await crypto.subtle.digest(
    'SHA-256',
    enc.encode(`${usernameKey}:${pbkdf2Hex}`)
  );
  return bytesToHex(new Uint8Array(finalDigest));
}

// ==========================================
// Payload Sanitizers (Validation Synchronicity with firestore.rules)
// ==========================================

function stripUndefinedDeep<T>(input: T): T {
  if (Array.isArray(input)) {
    return input
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return input;
}

export function normalizeSchoolId(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function normalizeSafeDocId(raw: string, fallbackPrefix = 'id'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

function generateJoinCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rand = new Uint8Array(6);
  crypto.getRandomValues(rand);
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[rand[i] % chars.length];
  }
  return out;
}

function sanitizeRoomConfig(raw?: Partial<RoomConfig>, fallbackSchoolName?: string): RoomConfig {
  const merged = { ...defaultRoomConfig, ...(raw || {}) };
  const campuses = Array.isArray(merged.campuses)
    ? merged.campuses.slice(0, 10).map((c, idx) => ({
        id: normalizeSafeDocId(c?.id || `campus_${idx + 1}`, 'campus'),
        name: String(c?.name || `Điểm trường ${idx + 1}`).trim().slice(0, 120),
        roomName: String(c?.roomName || merged.roomName || 'Phòng Tin học').trim().slice(0, 160),
        classRules: String(c?.classRules || '').trim().slice(0, 200),
      }))
    : [];

  return {
    schoolName: String(fallbackSchoolName || merged.schoolName || 'TRƯỜNG THCS').trim().slice(0, 160),
    deptName: String(merged.deptName || 'TỔ TOÁN - TIN HỌC').trim().slice(0, 160),
    roomName: String(merged.roomName || 'PHÒNG BỘ MÔN TIN HỌC 1').trim().slice(0, 160),
    academicYear: String(merged.academicYear || '2025 - 2026').trim().slice(0, 40),
    semester: String(merged.semester || 'Học kỳ I').trim().slice(0, 40),
    totalComputers: Math.max(0, Math.min(500, Math.round(Number(merged.totalComputers) || 25))),
    teacherInCharge: String(merged.teacherInCharge || '').trim().slice(0, 120),
    secondTeacherName: String(merged.secondTeacherName || '').trim().slice(0, 120),
    startWeek: Math.max(1, Math.min(52, Math.round(Number(merged.startWeek) || 1))),
    endWeek: Math.max(1, Math.min(52, Math.round(Number(merged.endWeek) || 20))),
    hasMultipleCampuses: Boolean(merged.hasMultipleCampuses),
    campuses,
    tanLoanRoomName: String(merged.tanLoanRoomName || '').trim().slice(0, 160),
    vietThanhRoomName: String(merged.vietThanhRoomName || '').trim().slice(0, 160),
  };
}

function sanitizeStatus(raw?: string): TeacherEmploymentStatus {
  if (raw === 'transferred' || raw === 'resigned' || raw === 'retired') return raw;
  return 'active';
}

function sanitizeLbgItems(items: LBGItem[] | undefined): LBGItem[] {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 800).map((it) => stripUndefinedDeep({ ...it }));
}

function sanitizePpctLessons(lessons: PPCTLesson[] | undefined): PPCTLesson[] {
  if (!Array.isArray(lessons)) return [];
  return lessons.slice(0, 400).map((l) => stripUndefinedDeep({ ...l }));
}

function sanitizeDiaryEntriesForCloud(entries: DiaryEntry[] | undefined): DiaryEntry[] {
  if (!Array.isArray(entries)) return [];
  return entries.slice(0, 800).map((e) => {
    const { teacherSignature: _ignored, ...rest } = e;
    return stripUndefinedDeep(rest);
  });
}

function sanitizeSignatureForCloud(sig: string | null | undefined): string {
  if (!sig || typeof sig !== 'string') return '';
  if (sig.length > 200000) return '';
  return sig;
}

function sanitizeAvatarForCloud(avatar: string | null | undefined): string {
  if (!avatar || typeof avatar !== 'string') return '';
  const trimmed = avatar.trim();
  if (trimmed.length > 60000) return '';
  return trimmed;
}

function formatTimestampIso(ts: any): string {
  if (!ts) return new Date().toISOString();
  if (typeof ts?.toDate === 'function') {
    return ts.toDate().toISOString();
  }
  if (typeof ts === 'string') return ts;
  return new Date().toISOString();
}

function isCloudAuthenticatedUser(user: User | null | undefined): user is User {
  return Boolean(user && (user.emailVerified || user.isAnonymous));
}

function requireCloudUser(): User {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Kết nối Firebase Cloud chưa sẵn sàng. Vui lòng đăng nhập lại để tiếp tục.');
  }
  if (!user.emailVerified && !user.isAnonymous) {
    throw new Error('Phiên kết nối Firebase chưa được xác minh.');
  }
  return user;
}

function requireVerifiedUser(): User {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Kết nối Firebase Cloud chưa sẵn sàng. Vui lòng đăng nhập tài khoản Quản trị trường để tiếp tục.');
  }
  if (!user.emailVerified) {
    throw new Error('Thao tác này yêu cầu tài khoản Quản trị nhà trường đã đăng nhập Google Firebase.');
  }
  return user;
}

// ==========================================
// Layer 1: Persistent Firebase Cloud Connection
// ==========================================

export async function applyRememberMePersistence(rememberMe = true): Promise<void> {
  try {
    await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
  } catch {
    // Ignore if browser restricts persistence switching
  }
}

export function getCurrentFirebaseUser(): User | null {
  return auth.currentUser;
}

export function subscribeToFirebaseAuth(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

/**
 * Ensures Firebase Cloud Auth is connected via the Admin's Google account.
 * If already connected via persistent browser session, returns immediately with no popup.
 */
export async function ensureFirebaseConnected(rememberMe = true): Promise<User> {
  await applyRememberMePersistence(rememberMe);
  const current = auth.currentUser;
  if (current && current.emailVerified) {
    return current;
  }
  try {
    const result = await signInWithPopup(auth, googleProvider);
    if (!result.user.emailVerified) {
      throw new Error('Tài khoản Google chưa xác minh email.');
    }
    return result.user;
  } catch (err: any) {
    const code = String(err?.code || '');
    if (code === 'auth/popup-closed-by-user') {
      throw new Error('Bạn đã đóng cửa sổ kết nối Firebase trước khi hoàn tất. Vui lòng thử lại.');
    }
    if (code === 'auth/popup-blocked') {
      throw new Error('Trình duyệt đang chặn cửa sổ kết nối Firebase. Vui lòng cho phép pop-up và thử lại.');
    }
    throw err;
  }
}

/**
 * Connects Teacher accounts to the school's shared Firebase project WITHOUT requiring
 * a personal Google/Firebase login. Reuses existing Admin Google session on the device if present,
 * or opens a silent anonymous session scoped by Admin-issued username + password.
 */
export async function ensureSharedFirebaseSession(rememberMe = true): Promise<User> {
  await applyRememberMePersistence(rememberMe);
  const current = auth.currentUser;
  if (current && (current.emailVerified || current.isAnonymous)) {
    return current;
  }
  try {
    const result = await signInAnonymously(auth);
    return result.user;
  } catch (err: any) {
    const code = String(err?.code || '');
    if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
      throw new Error(
        'Quản trị trường cần bật mục "Anonymous" (Ẩn danh) 1 lần trong Firebase Console → Authentication → Sign-in method → Anonymous để Giáo viên đăng nhập không cần tài khoản Google cá nhân.'
      );
    }
    throw err;
  }
}

/**
 * Logs out ONLY from the active School Admin / Teacher app account.
 * Firebase Cloud connection remains signed in by default so teachers/admins
 * can immediately switch accounts or log back in seamlessly.
 */
export async function logoutSchoolWorkspace(): Promise<void> {
  const user = auth.currentUser;
  if (!isCloudAuthenticatedUser(user)) return;
  try {
    await deleteDoc(doc(db, 'userLinks', user.uid));
  } catch {
    // Ignore if userLink did not exist
  }
}

/**
 * Optional explicit disconnect of the underlying Firebase Cloud Google account
 * (only used if the user intentionally clicks "Đổi tài khoản Firebase").
 */
export async function disconnectFirebaseAuth(): Promise<void> {
  try {
    await signOut(auth);
  } catch {
    // Ignore transient sign-out errors
  }
}

// ==========================================
// Firestore Mappers & Read Helpers
// ==========================================

function mapMemberDoc(docId: string, data: any): SchoolMember {
  return {
    id: docId,
    username: String(data?.username || data?.email || docId),
    displayName: String(data?.displayName || data?.username || 'Giáo viên'),
    role: data?.role === 'admin' ? 'admin' : 'teacher',
    linkedTeacherId: data?.linkedTeacherId || '',
    department: data?.department || '',
    subject: data?.subject || 'Tin học',
    phone: data?.phone || '',
    email: data?.email || '',
    status: sanitizeStatus(data?.status),
    avatarUrl: data?.avatarUrl ? String(data.avatarUrl) : '',
    createdAt: formatTimestampIso(data?.createdAt),
  };
}

function mapAppAccountDoc(docId: string, data: any): SchoolMember {
  return {
    id: docId,
    username: String(data?.username || data?.usernameKey || docId),
    displayName: String(data?.displayName || data?.username || 'Giáo viên'),
    role: data?.role === 'admin' ? 'admin' : 'teacher',
    linkedTeacherId: data?.linkedTeacherId || '',
    department: data?.department || '',
    subject: data?.subject || 'Tin học',
    phone: data?.phone || '',
    email: data?.email || '',
    status: sanitizeStatus(data?.status),
    avatarUrl: data?.avatarUrl ? String(data.avatarUrl) : '',
    createdAt: formatTimestampIso(data?.createdAt),
  };
}

function buildStaffAccountFields(schoolId: string, member: {
  accountId: string;
  username: string;
  displayName: string;
  role: WorkspaceRole;
  linkedTeacherId: string;
  department: string;
  subject: string;
  phone: string;
  email: string;
  status: TeacherEmploymentStatus;
  avatarUrl?: string;
}) {
  return {
    accountId: normalizeSafeDocId(member.accountId, 'acc'),
    schoolId,
    username: String(member.username || member.accountId).trim().slice(0, 160),
    displayName: String(member.displayName || member.username || 'Giáo viên').trim().slice(0, 120),
    role: member.role === 'admin' ? ('admin' as WorkspaceRole) : ('teacher' as WorkspaceRole),
    linkedTeacherId: String(member.linkedTeacherId || '').trim().slice(0, 128),
    department: String(member.department || '').trim().slice(0, 120),
    subject: String(member.subject || 'Tin học').trim().slice(0, 120),
    phone: String(member.phone || '').trim().slice(0, 40),
    email: String(member.email || '').trim().slice(0, 160),
    status: sanitizeStatus(member.status),
    avatarUrl: sanitizeAvatarForCloud(member.avatarUrl),
  };
}

async function backfillStaffAccountsDirectory(
  schoolId: string,
  authoritativeMembers: SchoolMember[]
): Promise<void> {
  if (authoritativeMembers.length === 0) return;
  try {
    const existingSnap = await getDocs(
      query(collection(db, 'schools', schoolId, 'staffAccounts'), where('schoolId', '==', schoolId), limit(200))
    );
    const existingById = new Map<string, any>();
    existingSnap.docs.forEach((d) => existingById.set(d.id, d.data()));

    const batch = writeBatch(db);
    let ops = 0;
    const keepIds = new Set<string>();

    for (const m of authoritativeMembers) {
      const safeId = normalizeSafeDocId(m.id, 'acc');
      keepIds.add(safeId);
      const next = buildStaffAccountFields(schoolId, {
        accountId: safeId,
        username: m.username,
        displayName: m.displayName,
        role: m.role,
        linkedTeacherId: m.linkedTeacherId || '',
        department: m.department || '',
        subject: m.subject || 'Tin học',
        phone: m.phone || '',
        email: m.email || '',
        status: sanitizeStatus(m.status),
        avatarUrl: m.avatarUrl || '',
      });
      const prev = existingById.get(safeId);
      const ref = doc(db, 'schools', schoolId, 'staffAccounts', safeId);
      if (!prev) {
        batch.set(ref, {
          ...next,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        ops += 1;
      } else if (
        String(prev.username || '') !== next.username ||
        String(prev.displayName || '') !== next.displayName ||
        String(prev.role || '') !== next.role ||
        String(prev.linkedTeacherId || '') !== next.linkedTeacherId ||
        String(prev.department || '') !== next.department ||
        String(prev.subject || '') !== next.subject ||
        String(prev.phone || '') !== next.phone ||
        String(prev.email || '') !== next.email ||
        String(prev.status || '') !== next.status ||
        String(prev.avatarUrl || '') !== next.avatarUrl
      ) {
        batch.update(ref, {
          username: next.username,
          displayName: next.displayName,
          role: next.role,
          linkedTeacherId: next.linkedTeacherId,
          department: next.department,
          subject: next.subject,
          phone: next.phone,
          email: next.email,
          status: next.status,
          avatarUrl: next.avatarUrl,
          updatedAt: serverTimestamp(),
        });
        ops += 1;
      }
    }

    for (const oldId of existingById.keys()) {
      if (!keepIds.has(oldId)) {
        batch.delete(doc(db, 'schools', schoolId, 'staffAccounts', oldId));
        ops += 1;
      }
    }

    if (ops > 0) {
      await batch.commit();
    }
  } catch {
    // Non-fatal background sync (e.g., if teacher lacks admin privileges to backfill)
  }
}

/**
 * Checks whether `usernameKey` is available in `accountSalts`.
 * - If unused: returns immediately.
 * - If already assigned to an active appAccount in the SAME school: throws a clear error naming that account.
 * - If orphaned in the SAME school OR left over from another school owned by the SAME Firebase Admin (`ownerUid === user.uid`):
 *   cleanly removes the stale salt/appAccount/staffAccount/credential so the Admin can immediately reuse the username.
 * - If owned by a different school/admin: throws a clear collision error.
 */
async function ensureUsernameAvailableOrReclaim(
  targetSchoolId: string,
  usernameKey: string,
  user: User,
  ignoreAccountId?: string
): Promise<void> {
  const saltRef = doc(db, 'accountSalts', usernameKey);
  const existingSalt = await getDoc(saltRef).catch(() => null);
  if (!existingSalt?.exists()) return;

  const saltData = existingSalt.data();
  const existingSchoolId = String(saltData?.schoolId || '');
  const existingOwnerUid = String(saltData?.ownerUid || '');

  if (existingSchoolId === targetSchoolId) {
    let matchedAcc: { id: string; displayName: string } | null = null;
    try {
      const accsSnap = await getDocs(
        query(collection(db, 'schools', targetSchoolId, 'appAccounts'), where('schoolId', '==', targetSchoolId), limit(200))
      );
      const found = accsSnap.docs.find(
        (d) => d.id !== ignoreAccountId && String(d.data()?.usernameKey || '') === usernameKey
      );
      if (found) {
        matchedAcc = {
          id: found.id,
          displayName: String(found.data()?.displayName || usernameKey),
        };
      }
    } catch {
      throw new Error(`Tên đăng nhập "${usernameKey}" đã được sử dụng. Vui lòng chọn tên đăng nhập khác.`);
    }

    if (matchedAcc) {
      throw new Error(
        `Tên đăng nhập "${usernameKey}" đã được cấp cho "${matchedAcc.displayName}" trong trường này. Hãy bấm "Reset Pass" ở dòng đó nếu muốn đổi mật khẩu.`
      );
    }

    // Orphaned salt with no active account in this school -> remove cleanly
    try {
      await deleteDoc(saltRef);
      return;
    } catch {
      throw new Error(`Tên đăng nhập "${usernameKey}" đã tồn tại trên Firebase. Vui lòng chọn tên đăng nhập khác.`);
    }
  }

  // Belongs to a different school owned by this SAME Firebase user -> reclaim & clean up stale old-school account
  if (existingSchoolId && existingOwnerUid === user.uid) {
    try {
      const cleanupBatch = writeBatch(db);
      cleanupBatch.delete(saltRef);

      const oldAccsSnap = await getDocs(
        query(collection(db, 'schools', existingSchoolId, 'appAccounts'), where('schoolId', '==', existingSchoolId), limit(200))
      ).catch(() => null);

      if (oldAccsSnap) {
        for (const d of oldAccsSnap.docs) {
          const data = d.data();
          if (String(data?.usernameKey || '') === usernameKey) {
            cleanupBatch.delete(doc(db, 'schools', existingSchoolId, 'appAccounts', d.id));
            cleanupBatch.delete(doc(db, 'schools', existingSchoolId, 'staffAccounts', d.id));
            if (data?.credentialKey) {
              cleanupBatch.delete(doc(db, 'accountCredentials', String(data.credentialKey)));
            }
          }
        }
      }

      await cleanupBatch.commit();
      return;
    } catch {
      // Fall through to error message below
    }
  }

  throw new Error(
    `Tên đăng nhập "${usernameKey}" đã được sử dụng ở một trường khác. Vui lòng chọn tên đăng nhập khác (VD: ${usernameKey}.${targetSchoolId.slice(0, 8)}).`
  );
}

function mapTeacherDoc(docId: string, data: any): TeacherProfile {
  return {
    id: docId,
    name: String(data?.name || 'Giáo viên'),
    role: data?.role || 'Giáo viên bộ môn',
    department: data?.department || '',
    subject: data?.subject || 'Tin học',
    email: data?.email || '',
    phone: data?.phone || '',
    status: sanitizeStatus(data?.status),
    lbgFileName: data?.lbgFileName ? String(data.lbgFileName) : null,
    lbgItems: Array.isArray(data?.lbgItems) ? (data.lbgItems as LBGItem[]) : [],
    signatureUrl: data?.signatureUrl ? String(data.signatureUrl) : null,
    avatarUrl: data?.avatarUrl ? String(data.avatarUrl) : null,
  };
}

function hydrateEntriesWithSignatures(
  entries: DiaryEntry[],
  teachers: TeacherProfile[]
): DiaryEntry[] {
  const sigById = new Map<string, string>();
  const sigByName = new Map<string, string>();
  teachers.forEach((t) => {
    if (t.signatureUrl) {
      sigById.set(t.id, t.signatureUrl);
      if (t.name) sigByName.set(t.name.trim().toLowerCase(), t.signatureUrl);
    }
  });

  return entries.map((e) => {
    const matchedSig =
      (e.teacherId && sigById.get(e.teacherId)) ||
      (e.teacherName && sigByName.get(e.teacherName.trim().toLowerCase())) ||
      undefined;
    return {
      ...e,
      teacherSignature: matchedSig,
    };
  });
}

async function loadFullSchoolWorkspace(
  schoolId: string,
  user: User,
  hint?: ActiveAccountHint
): Promise<AuthResponsePayload> {
  const schoolPath = `schools/${schoolId}`;
  let schoolSnap;
  try {
    schoolSnap = await getDoc(doc(db, 'schools', schoolId));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, schoolPath);
  }
  if (!schoolSnap.exists()) {
    throw new Error(`Không tìm thấy không gian trường "${schoolId}" trên Firebase.`);
  }
  const schoolData = schoolSnap.data();

  // Load own Firebase membership record (enforces Firestore RBAC)
  const myMemberPath = `schools/${schoolId}/members/${user.uid}`;
  let myMemberSnap;
  try {
    myMemberSnap = await getDoc(doc(db, 'schools', schoolId, 'members', user.uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, myMemberPath);
  }
  if (!myMemberSnap.exists()) {
    throw new Error('Phiên kết nối chưa có quyền truy cập vào trường này. Vui lòng đăng nhập lại.');
  }
  const myMember = mapMemberDoc(myMemberSnap.id, myMemberSnap.data());
  if (myMember.status && myMember.status !== 'active') {
    throw new Error('Tài khoản này đang tạm ngừng hoạt động. Vui lòng liên hệ Quản trị trường.');
  }

  // Read active app account hint from userLinks if not explicitly provided
  let activeAccountId = hint?.accountId || '';
  if (!activeAccountId) {
    try {
      const linkSnap = await getDoc(doc(db, 'userLinks', user.uid));
      if (linkSnap.exists() && linkSnap.data()?.schoolId === schoolId) {
        activeAccountId = String(linkSnap.data()?.activeAccountId || '');
      }
    } catch {
      // Optional enrichment
    }
  }

  // Load teachers subcollection
  const teachersPath = `schools/${schoolId}/teachers`;
  let teachersSnap;
  try {
    teachersSnap = await getDocs(
      query(collection(db, 'schools', schoolId, 'teachers'), where('schoolId', '==', schoolId), limit(100))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, teachersPath);
  }
  const teachersRoster: TeacherProfile[] = teachersSnap.docs.map((d) => mapTeacherDoc(d.id, d.data()));

  // Load PPCT subcollection
  const ppctPath = `schools/${schoolId}/ppct`;
  let ppctSnap;
  try {
    ppctSnap = await getDocs(
      query(collection(db, 'schools', schoolId, 'ppct'), where('schoolId', '==', schoolId), limit(10))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, ppctPath);
  }
  const ppctList: PPCTLesson[] = [];
  let ppctFileName: string | null = schoolData.ppctFileName || null;
  ppctSnap.docs.forEach((d) => {
    const data = d.data();
    if (Array.isArray(data.lessons)) {
      ppctList.push(...(data.lessons as PPCTLesson[]));
    }
    if (data.fileName && !ppctFileName) {
      ppctFileName = String(data.fileName);
    }
  });

  // Load per-teacher diary subcollection
  const diariesPath = `schools/${schoolId}/teacherDiaries`;
  let diariesSnap;
  try {
    diariesSnap = await getDocs(
      query(collection(db, 'schools', schoolId, 'teacherDiaries'), where('schoolId', '==', schoolId), limit(100))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, diariesPath);
  }
  const rawDiaryEntries: DiaryEntry[] = [];
  diariesSnap.docs.forEach((d) => {
    const data = d.data();
    if (Array.isArray(data.entries)) {
      rawDiaryEntries.push(...(data.entries as DiaryEntry[]));
    }
  });
  const diaryEntries = hydrateEntriesWithSignatures(rawDiaryEntries, teachersRoster);

  // Resolve active app account & (for Admin) full list of school accounts
  let activeMember: SchoolMember = {
    ...myMember,
    ...(hint?.accountId ? { id: hint.accountId } : {}),
    ...(hint?.username ? { username: hint.username } : {}),
    ...(hint?.displayName ? { displayName: hint.displayName } : {}),
    ...(hint?.linkedTeacherId !== undefined ? { linkedTeacherId: hint.linkedTeacherId } : {}),
    // Never elevate above Firestore member role
    role: myMember.role === 'admin' && hint?.role ? hint.role : myMember.role,
  };

  const deduplicateSchoolMembers = (list: SchoolMember[]): SchoolMember[] => {
    // Prefer authoritative appAccounts records (acc_*) over UID-based session bindings
    const sorted = [...list].sort((a, b) => {
      const aIsAcc = a.id.startsWith('acc_') ? 0 : 1;
      const bIsAcc = b.id.startsWith('acc_') ? 0 : 1;
      return aIsAcc - bIsAcc;
    });
    const out: SchoolMember[] = [];
    const seenIds = new Set<string>();
    const seenUsernames = new Set<string>();
    for (const item of sorted) {
      const unameKey = normalizeUsernameKey(item.username || '');
      if (seenIds.has(item.id)) continue;
      if (unameKey && seenUsernames.has(unameKey)) continue;
      seenIds.add(item.id);
      if (unameKey) seenUsernames.add(unameKey);
      out.push(item);
    }
    return out;
  };

  let membersList: SchoolMember[] = [];
  if (myMember.role === 'admin') {
    const accountsPath = `schools/${schoolId}/appAccounts`;
    let appAccounts: SchoolMember[] = [];
    const claimedUids = new Set<string>();
    const appUsernames = new Set<string>();
    const appTeacherIds = new Set<string>();
    try {
      const accountsSnap = await getDocs(
        query(collection(db, 'schools', schoolId, 'appAccounts'), where('schoolId', '==', schoolId), limit(200))
      );
      appAccounts = accountsSnap.docs.map((d) => {
        const data = d.data();
        if (data?.claimedByUid) claimedUids.add(String(data.claimedByUid));
        const mapped = mapAppAccountDoc(d.id, data);
        const uKey = normalizeUsernameKey(mapped.username);
        if (uKey) appUsernames.add(uKey);
        if (mapped.linkedTeacherId) appTeacherIds.add(mapped.linkedTeacherId);
        return mapped;
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, accountsPath);
    }

    // Merge any genuine legacy Firebase-only member records that don't have an appAccount yet
    let legacyMembers: SchoolMember[] = [];
    try {
      const membersSnap = await getDocs(
        query(collection(db, 'schools', schoolId, 'members'), limit(200))
      );
      legacyMembers = membersSnap.docs
        .filter((d) => {
          if (claimedUids.has(d.id)) return false;
          const data = d.data();
          if (data?.credentialKeyUsed) return false;
          const uKey = normalizeUsernameKey(String(data?.username || ''));
          if (uKey && appUsernames.has(uKey)) return false;
          const tid = String(data?.linkedTeacherId || '').trim();
          if (tid && appTeacherIds.has(tid)) return false;
          return true;
        })
        .map((d) => mapMemberDoc(d.id, d.data()));
    } catch {
      legacyMembers = [];
    }

    membersList = deduplicateSchoolMembers([...appAccounts, ...legacyMembers]);

    // Keep secret-free staffAccounts directory synchronized so teachers always see the exact Admin account list
    void backfillStaffAccountsDirectory(schoolId, membersList);

    if (activeAccountId) {
      const matched = appAccounts.find((a) => a.id === activeAccountId);
      if (matched) {
        activeMember = {
          ...matched,
          role: myMember.role === 'admin' ? matched.role : 'teacher',
        };
      }
    } else if (appAccounts.length > 0) {
      const ownAccount = appAccounts.find(
        (a) => a.linkedTeacherId === myMember.linkedTeacherId || a.role === 'admin'
      );
      if (ownAccount) {
        activeMember = ownAccount;
      }
    }
  } else {
    // Teacher role: Load secret-free synchronized staffAccounts directory (and resolve activeMember)
    if (activeAccountId) {
      try {
        const accSnap = await getDoc(doc(db, 'schools', schoolId, 'appAccounts', activeAccountId));
        if (accSnap.exists()) {
          const acc = mapAppAccountDoc(accSnap.id, accSnap.data());
          activeMember = {
            ...acc,
            role: 'teacher',
          };
        }
      } catch {
        // Fallback to myMember
      }
    }

    try {
      const staffSnap = await getDocs(
        query(collection(db, 'schools', schoolId, 'staffAccounts'), where('schoolId', '==', schoolId), limit(200))
      );
      membersList = deduplicateSchoolMembers(
        staffSnap.docs.map((d) => mapAppAccountDoc(d.id, d.data()))
      );
    } catch {
      membersList = [];
    }

    // If staffAccounts hasn't been backfilled yet on a shared Admin Firebase account, safely sync it now
    if (membersList.length === 0) {
      try {
        const [accountsSnap, membersSnap] = await Promise.all([
          getDocs(query(collection(db, 'schools', schoolId, 'appAccounts'), where('schoolId', '==', schoolId), limit(200))),
          getDocs(query(collection(db, 'schools', schoolId, 'members'), limit(200))),
        ]);
        const claimedUids = new Set<string>();
        const appUsernames = new Set<string>();
        const appTeacherIds = new Set<string>();
        const appAccounts = accountsSnap.docs.map((d) => {
          const data = d.data();
          if (data?.claimedByUid) claimedUids.add(String(data.claimedByUid));
          const mapped = mapAppAccountDoc(d.id, data);
          const uKey = normalizeUsernameKey(mapped.username);
          if (uKey) appUsernames.add(uKey);
          if (mapped.linkedTeacherId) appTeacherIds.add(mapped.linkedTeacherId);
          return mapped;
        });
        const legacyMembers = membersSnap.docs
          .filter((d) => {
            if (claimedUids.has(d.id)) return false;
            const data = d.data();
            if (data?.credentialKeyUsed) return false;
            const uKey = normalizeUsernameKey(String(data?.username || ''));
            if (uKey && appUsernames.has(uKey)) return false;
            const tid = String(data?.linkedTeacherId || '').trim();
            if (tid && appTeacherIds.has(tid)) return false;
            return true;
          })
          .map((d) => mapMemberDoc(d.id, d.data()));
        membersList = deduplicateSchoolMembers([...appAccounts, ...legacyMembers]);
        if (membersList.length > 0) {
          void backfillStaffAccountsDirectory(schoolId, membersList);
        }
      } catch {
        // Regular non-system-admin Firebase account before first Admin sync: show own activeMember
      }
    }

    // Ensure teacher's own activeMember is always represented and synchronized
    if (activeMember.id) {
      const activeUnameKey = normalizeUsernameKey(activeMember.username || '');
      const idx = membersList.findIndex(
        (m) =>
          m.id === activeMember.id ||
          (activeUnameKey && normalizeUsernameKey(m.username || '') === activeUnameKey) ||
          (activeMember.linkedTeacherId && m.linkedTeacherId === activeMember.linkedTeacherId)
      );
      if (idx >= 0) {
        activeMember = {
          ...membersList[idx],
          role: 'teacher',
        };
      } else {
        membersList = [activeMember, ...membersList];
      }
    }
  }

  // Hydrate activeMember and membersList avatars from linked teacher profiles if missing
  const avatarByTeacherId = new Map<string, string>();
  teachersRoster.forEach((t) => {
    if (t.avatarUrl) avatarByTeacherId.set(t.id, t.avatarUrl);
  });
  membersList = membersList.map((m) => ({
    ...m,
    avatarUrl: m.avatarUrl || (m.linkedTeacherId ? avatarByTeacherId.get(m.linkedTeacherId) || '' : ''),
  }));
  const matchedActiveInList = membersList.find((m) => m.id === activeMember.id);
  activeMember = {
    ...activeMember,
    avatarUrl:
      activeMember.avatarUrl ||
      matchedActiveInList?.avatarUrl ||
      (activeMember.linkedTeacherId ? avatarByTeacherId.get(activeMember.linkedTeacherId) || '' : '') ||
      myMember.avatarUrl ||
      '',
  };

  const roomConfig = sanitizeRoomConfig(schoolData.roomConfig, schoolData.schoolName);

  const session: SchoolAuthSession = {
    token: user.uid,
    schoolId,
    schoolName: String(schoolData.schoolName || roomConfig.schoolName),
    members: membersList,
    ...(myMember.role === 'admin' ? { joinCode: String(schoolData.joinCode || '') } : {}),
    member: activeMember,
    version: Number(schoolData.version) || 1,
    updatedAt: formatTimestampIso(schoolData.updatedAt),
  };

  const state: SchoolWorkspaceState = {
    roomConfig,
    ppctList,
    ppctFileName: ppctFileName || null,
    teachersRoster,
    diaryEntries,
  };

  return { session, state };
}

export async function listMyOwnedSchools(): Promise<OwnedSchoolSummary[]> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return [];
  const path = 'schools';
  try {
    const snap = await getDocs(
      query(collection(db, 'schools'), where('ownerUid', '==', user.uid), limit(10))
    );
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        schoolId: d.id,
        schoolName: String(data.schoolName || d.id),
        joinCode: String(data.joinCode || ''),
        version: Number(data.version) || 1,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function switchToOwnedSchool(schoolId: string): Promise<AuthResponsePayload> {
  const user = await ensureFirebaseConnected();
  const cleanId = normalizeSchoolId(schoolId);
  const loaded = await loadFullSchoolWorkspace(cleanId, user);

  const linkRef = doc(db, 'userLinks', user.uid);
  const linkPath = `userLinks/${user.uid}`;
  try {
    const existingLink = await getDoc(linkRef);
    const payload = {
      schoolId: loaded.session.schoolId,
      schoolName: loaded.session.schoolName,
      role: loaded.session.member.role,
      displayName: loaded.session.member.displayName,
      linkedTeacherId: loaded.session.member.linkedTeacherId || '',
      activeAccountId: loaded.session.member.id || '',
      activeUsername: loaded.session.member.username || '',
      updatedAt: serverTimestamp(),
    };
    if (existingLink.exists()) {
      await updateDoc(linkRef, payload);
    } else {
      await setDoc(linkRef, {
        uid: user.uid,
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, linkPath);
  }

  return loaded;
}

export async function restoreSchoolSession(explicitUser?: User | null): Promise<AuthResponsePayload | null> {
  const user = explicitUser ?? auth.currentUser;
  if (!isCloudAuthenticatedUser(user)) return null;

  const linkPath = `userLinks/${user.uid}`;
  let linkSnap;
  try {
    linkSnap = await getDoc(doc(db, 'userLinks', user.uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, linkPath);
  }

  if (linkSnap.exists()) {
    const linkData = linkSnap.data();
    const linkedSchoolId = String(linkData?.schoolId || '').trim();
    if (linkedSchoolId) {
      try {
        return await loadFullSchoolWorkspace(linkedSchoolId, user, {
          accountId: String(linkData?.activeAccountId || ''),
          username: String(linkData?.activeUsername || ''),
          displayName: String(linkData?.displayName || ''),
          role: linkData?.role === 'admin' && user.emailVerified ? 'admin' : 'teacher',
          linkedTeacherId: String(linkData?.linkedTeacherId || ''),
        });
      } catch (err) {
        console.warn('Linked school could not be loaded:', err);
      }
    }
  }

  return null;
}

// ==========================================
// Layer 2: School Admin & Teacher Account Login / Registration / Join
// ==========================================

export async function loginSchoolWorkspace(params: {
  schoolCode?: string;
  username: string;
  password: string;
  rememberMe?: boolean;
}): Promise<AuthResponsePayload> {
  const rememberMe = params.rememberMe !== false;
  let user = await ensureSharedFirebaseSession(rememberMe);

  const usernameKey = normalizeUsernameKey(params.username);
  const rawPassword = String(params.password || '');
  if (usernameKey.length < 3 || !rawPassword) {
    throw new Error('Vui lòng nhập đầy đủ Tên đăng nhập và Mật khẩu.');
  }

  // 1. Lookup per-username salt (non-enumerable, get-only)
  const saltPath = `accountSalts/${usernameKey}`;
  let saltSnap;
  try {
    saltSnap = await getDoc(doc(db, 'accountSalts', usernameKey));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, saltPath);
  }

  if (!saltSnap.exists()) {
    throw new Error('Tên đăng nhập hoặc mật khẩu không chính xác.');
  }
  const saltData = saltSnap.data();
  const targetSchoolId = String(saltData.schoolId || '');
  if (params.schoolCode && normalizeSchoolId(params.schoolCode) !== targetSchoolId) {
    throw new Error('Tên đăng nhập không thuộc Mã trường bạn vừa nhập.');
  }

  // 2. Derive PBKDF2-SHA256 credential key locally and look up exact document
  const iterations = Number(saltData.iterations) || PBKDF2_ITERATIONS;
  const credentialKey = await deriveCredentialKey(
    usernameKey,
    rawPassword,
    String(saltData.salt || ''),
    iterations
  );

  const credPath = `accountCredentials/${credentialKey}`;
  let credSnap;
  try {
    credSnap = await getDoc(doc(db, 'accountCredentials', credentialKey));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, credPath);
  }

  if (!credSnap.exists()) {
    throw new Error('Tên đăng nhập hoặc mật khẩu không chính xác.');
  }

  const cred = credSnap.data();
  const status = sanitizeStatus(cred.status);
  if (status !== 'active') {
    throw new Error('Tài khoản này đang ở trạng thái tạm ngừng hoạt động. Vui lòng liên hệ Quản trị trường.');
  }

  const schoolId = String(cred.schoolId);
  const schoolName = String(cred.schoolName || schoolId);
  const role: WorkspaceRole = cred.role === 'admin' ? 'admin' : 'teacher';
  const displayName = String(cred.displayName || usernameKey).slice(0, 120);
  const linkedTeacherId = String(cred.linkedTeacherId || '').slice(0, 128);
  const accountId = String(cred.accountId || '').slice(0, 128);

  // Admin logins automatically connect/verify with the Admin's Google Firebase account;
  // Teacher logins seamlessly share the school's Firebase connection without personal Google sign-in.
  if (role === 'admin' && !user.emailVerified) {
    user = await ensureFirebaseConnected(rememberMe);
  }

  // 3. Bind active Firebase UID membership & userLinks pointer atomically
  const memberRef = doc(db, 'schools', schoolId, 'members', user.uid);
  const userLinkRef = doc(db, 'userLinks', user.uid);
  const [existingMemberSnap, existingLinkSnap] = await Promise.all([
    getDoc(memberRef).catch(() => null),
    getDoc(userLinkRef).catch(() => null),
  ]);

  const batch = writeBatch(db);

  if (existingMemberSnap?.exists()) {
    batch.update(memberRef, {
      role,
      displayName,
      username: usernameKey,
      linkedTeacherId,
      status: 'active',
      credentialKeyUsed: credentialKey,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(memberRef, {
      uid: user.uid,
      schoolId,
      email: (user.email || '').slice(0, 160),
      username: usernameKey,
      displayName,
      role,
      linkedTeacherId,
      department: 'Tổ Toán - Tin học',
      subject: 'Tin học',
      phone: '',
      status: 'active',
      joinCodeUsed: '',
      credentialKeyUsed: credentialKey,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (existingLinkSnap?.exists()) {
    batch.update(userLinkRef, {
      schoolId,
      schoolName,
      role,
      displayName,
      linkedTeacherId,
      activeAccountId: accountId,
      activeUsername: usernameKey,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(userLinkRef, {
      uid: user.uid,
      schoolId,
      schoolName,
      role,
      displayName,
      linkedTeacherId,
      activeAccountId: accountId,
      activeUsername: usernameKey,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `schools/${schoolId}/members/${user.uid}`);
  }

  return await loadFullSchoolWorkspace(schoolId, user, {
    accountId,
    username: usernameKey,
    displayName,
    role,
    linkedTeacherId,
  });
}

export async function registerSchoolWorkspace(params: {
  schoolCode?: string;
  schoolName: string;
  username: string;
  displayName: string;
  password: string;
  rememberMe?: boolean;
  initialState?: Partial<SchoolWorkspaceState>;
}): Promise<AuthResponsePayload> {
  const user = await ensureFirebaseConnected(params.rememberMe !== false);

  const cleanSchoolName = String(params.schoolName || '').trim().slice(0, 160);
  const cleanDisplayName = String(params.displayName || user.displayName || 'Quản trị phòng máy').trim().slice(0, 120);
  const rawUsername = String(params.username || '').trim().slice(0, 160);
  const usernameKey = normalizeUsernameKey(rawUsername);
  const rawPassword = String(params.password || '');

  if (!cleanSchoolName) {
    throw new Error('Vui lòng nhập Tên trường.');
  }
  if (usernameKey.length < 3) {
    throw new Error('Tên đăng nhập quản trị cần ít nhất 3 ký tự (chữ không dấu, số, dấu chấm, gạch dưới hoặc @).');
  }
  if (rawPassword.length < 6) {
    throw new Error('Mật khẩu quản trị cần có ít nhất 6 ký tự.');
  }

  const explicitCode = normalizeSchoolId(params.schoolCode || '');
  let schoolId = explicitCode || normalizeSchoolId(cleanSchoolName) || `truong-${Date.now().toString(36)}`;
  if (schoolId.length < 3) {
    schoolId = `truong-${schoolId}`;
  }

  // Check username availability (reclaiming stale salt from this user's own previous school if applicable)
  await ensureUsernameAvailableOrReclaim(schoolId, usernameKey, user);

  const joinCode = generateJoinCode();
  const salt = generateHexSalt(16);
  const credentialKey = await deriveCredentialKey(usernameKey, rawPassword, salt, PBKDF2_ITERATIONS);
  const accountId = normalizeSafeDocId(`acc_admin_${Date.now().toString(36)}`, 'acc');

  const initialRoster = Array.isArray(params.initialState?.teachersRoster)
    ? params.initialState!.teachersRoster
    : [];

  const sanitizedRoster: TeacherProfile[] =
    initialRoster.length > 0
      ? initialRoster.map((t, idx) => ({
          ...t,
          id: normalizeSafeDocId(t.id || `gv${idx + 1}`, 'gv'),
          name: String(t.name || `Giáo viên ${idx + 1}`).trim().slice(0, 120),
        }))
      : [
          {
            id: 'gv1',
            name: cleanDisplayName,
            role: 'Giáo viên phụ trách phòng',
            department: 'Tổ Toán - Tin học',
            subject: 'Tin học',
            email: user.email || '',
            phone: '',
            status: 'active',
            lbgFileName: null,
            lbgItems: [],
            signatureUrl: null,
          },
        ];

  const matchedTeacher = sanitizedRoster.find(
    (t) => t.name.trim().toLowerCase() === cleanDisplayName.toLowerCase()
  );
  const linkedTeacherId = matchedTeacher?.id || sanitizedRoster[0].id;

  const roomConfig = sanitizeRoomConfig(
    {
      ...(params.initialState?.roomConfig || {}),
      teacherInCharge: params.initialState?.roomConfig?.teacherInCharge || cleanDisplayName,
      secondTeacherName: params.initialState?.roomConfig?.secondTeacherName || sanitizedRoster[1]?.name || '',
    },
    cleanSchoolName
  );
  const ppctList = sanitizePpctLessons(params.initialState?.ppctList);
  const ppctFileName = String(params.initialState?.ppctFileName || '').trim().slice(0, 240);

  // Batch 1: Atomic creation of School + Admin Member + Admin AppAccount + Salt + Credential + Invite + UserLink
  const batch1 = writeBatch(db);
  const schoolRef = doc(db, 'schools', schoolId);
  const memberRef = doc(db, 'schools', schoolId, 'members', user.uid);
  const appAccountRef = doc(db, 'schools', schoolId, 'appAccounts', accountId);
  const saltRef = doc(db, 'accountSalts', usernameKey);
  const credRef = doc(db, 'accountCredentials', credentialKey);
  const inviteRef = doc(db, 'schoolInvites', joinCode);
  const userLinkRef = doc(db, 'userLinks', user.uid);

  batch1.set(schoolRef, {
    schoolId,
    schoolName: cleanSchoolName,
    ownerUid: user.uid,
    joinCode,
    ppctFileName,
    version: 1,
    roomConfig,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch1.set(memberRef, {
    uid: user.uid,
    schoolId,
    email: (user.email || '').slice(0, 160),
    username: usernameKey,
    displayName: cleanDisplayName,
    role: 'admin',
    linkedTeacherId,
    department: roomConfig.deptName.slice(0, 120),
    subject: 'Tin học',
    phone: '',
    status: 'active',
    joinCodeUsed: joinCode,
    credentialKeyUsed: credentialKey,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch1.set(appAccountRef, {
    accountId,
    schoolId,
    username: rawUsername || usernameKey,
    usernameKey,
    displayName: cleanDisplayName,
    role: 'admin',
    linkedTeacherId,
    department: roomConfig.deptName.slice(0, 120),
    subject: 'Tin học',
    phone: '',
    email: (user.email || '').slice(0, 160),
    status: 'active',
    credentialKey,
    claimedByUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch1.set(doc(db, 'schools', schoolId, 'staffAccounts', accountId), {
    ...buildStaffAccountFields(schoolId, {
      accountId,
      username: rawUsername || usernameKey,
      displayName: cleanDisplayName,
      role: 'admin',
      linkedTeacherId,
      department: roomConfig.deptName.slice(0, 120),
      subject: 'Tin học',
      phone: '',
      email: (user.email || '').slice(0, 160),
      status: 'active',
    }),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch1.set(saltRef, {
    usernameKey,
    salt,
    iterations: PBKDF2_ITERATIONS,
    schoolId,
    ownerUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch1.set(credRef, {
    credentialKey,
    usernameKey,
    accountId,
    schoolId,
    schoolName: cleanSchoolName,
    displayName: cleanDisplayName,
    role: 'admin',
    linkedTeacherId,
    status: 'active',
    ownerUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch1.set(inviteRef, {
    joinCode,
    schoolId,
    schoolName: cleanSchoolName,
    ownerUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const existingLinkSnap = await getDoc(userLinkRef).catch(() => null);
  if (existingLinkSnap?.exists()) {
    batch1.update(userLinkRef, {
      schoolId,
      schoolName: cleanSchoolName,
      role: 'admin',
      displayName: cleanDisplayName,
      linkedTeacherId,
      activeAccountId: accountId,
      activeUsername: usernameKey,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch1.set(userLinkRef, {
      uid: user.uid,
      schoolId,
      schoolName: cleanSchoolName,
      role: 'admin',
      displayName: cleanDisplayName,
      linkedTeacherId,
      activeAccountId: accountId,
      activeUsername: usernameKey,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch1.commit();
  } catch (err: any) {
    if (String(err?.code || err?.message || '').includes('permission-denied')) {
      throw new Error(
        `Mã trường "${schoolId}" hoặc tên đăng nhập "${usernameKey}" đã tồn tại trên Firebase. Vui lòng chọn Mã trường khác (VD: ${schoolId}-2026) hoặc đăng nhập bằng tài khoản đã tạo.`
      );
    }
    handleFirestoreError(err, OperationType.CREATE, `schools/${schoolId}`);
  }

  // Batch 2: Teachers, PPCT, and per-teacher Diary Entries
  const batch2 = writeBatch(db);

  for (const t of sanitizedRoster) {
    const teacherRef = doc(db, 'schools', schoolId, 'teachers', t.id);
    batch2.set(teacherRef, {
      id: t.id,
      schoolId,
      name: t.name.slice(0, 120),
      role: String(t.role || 'Giáo viên bộ môn').slice(0, 120),
      department: String(t.department || roomConfig.deptName || '').slice(0, 120),
      subject: String(t.subject || 'Tin học').slice(0, 120),
      email: String(t.email || (t.id === linkedTeacherId ? user.email || '' : '')).slice(0, 160),
      phone: String(t.phone || '').slice(0, 40),
      status: sanitizeStatus(t.status),
      ownerUid: t.id === linkedTeacherId ? user.uid : '',
      lbgFileName: String(t.lbgFileName || '').slice(0, 240),
      lbgItems: sanitizeLbgItems(t.lbgItems),
      signatureUrl: sanitizeSignatureForCloud(t.signatureUrl),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  batch2.set(doc(db, 'schools', schoolId, 'ppct', 'ppct_main'), {
    id: 'ppct_main',
    schoolId,
    fileName: ppctFileName,
    lessons: ppctList,
    updatedByUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const groupedDiaries = groupEntriesByTeacher(
    params.initialState?.diaryEntries || [],
    sanitizedRoster
  );
  for (const [tid, entries] of Object.entries(groupedDiaries)) {
    batch2.set(doc(db, 'schools', schoolId, 'teacherDiaries', tid), {
      teacherId: tid,
      schoolId,
      ownerUid: tid === linkedTeacherId ? user.uid : '',
      entries: sanitizeDiaryEntriesForCloud(entries),
      updatedByUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch2.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `schools/${schoolId}/teachers`);
  }

  return await loadFullSchoolWorkspace(schoolId, user, {
    accountId,
    username: usernameKey,
    displayName: cleanDisplayName,
    role: 'admin',
    linkedTeacherId,
  });
}

export async function joinSchoolWorkspace(params: {
  joinCode: string;
  username: string;
  displayName: string;
  password: string;
  rememberMe?: boolean;
}): Promise<AuthResponsePayload> {
  const user = await ensureSharedFirebaseSession(params.rememberMe !== false);
  const cleanJoinCode = String(params.joinCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const cleanDisplayName = String(params.displayName || user.displayName || 'Giáo viên').trim().slice(0, 120);
  const rawUsername = String(params.username || '').trim().slice(0, 160);
  const usernameKey = normalizeUsernameKey(rawUsername);
  const rawPassword = String(params.password || '');

  if (cleanJoinCode.length < 4) {
    throw new Error('Vui lòng nhập Mã mời tham gia hợp lệ.');
  }
  if (usernameKey.length < 3) {
    throw new Error('Tên đăng nhập cần ít nhất 3 ký tự (chữ không dấu, số, dấu chấm, gạch dưới hoặc @).');
  }
  if (rawPassword.length < 6) {
    throw new Error('Mật khẩu giáo viên cần có ít nhất 6 ký tự.');
  }

  const invitePath = `schoolInvites/${cleanJoinCode}`;
  let inviteSnap;
  try {
    inviteSnap = await getDoc(doc(db, 'schoolInvites', cleanJoinCode));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, invitePath);
  }

  if (!inviteSnap.exists()) {
    throw new Error('Mã mời tham gia trường không chính xác hoặc đã được đổi.');
  }

  const existingSalt = await getDoc(doc(db, 'accountSalts', usernameKey)).catch(() => null);
  if (existingSalt?.exists()) {
    throw new Error(`Tên đăng nhập "${usernameKey}" đã tồn tại. Vui lòng chọn tên khác hoặc chuyển sang tab Đăng nhập.`);
  }

  const inviteData = inviteSnap.data();
  const schoolId = String(inviteData.schoolId);
  const schoolName = String(inviteData.schoolName || schoolId);

  const salt = generateHexSalt(16);
  const credentialKey = await deriveCredentialKey(usernameKey, rawPassword, salt, PBKDF2_ITERATIONS);
  const accountId = normalizeSafeDocId(`acc_gv_${Date.now().toString(36)}`, 'acc');
  const linkedTeacherId = normalizeSafeDocId(`gv_${Date.now().toString(36)}_${user.uid.slice(0, 6)}`, 'gv');

  const memberRef = doc(db, 'schools', schoolId, 'members', user.uid);
  const teacherRef = doc(db, 'schools', schoolId, 'teachers', linkedTeacherId);
  const appAccountRef = doc(db, 'schools', schoolId, 'appAccounts', accountId);
  const saltRef = doc(db, 'accountSalts', usernameKey);
  const credRef = doc(db, 'accountCredentials', credentialKey);
  const userLinkRef = doc(db, 'userLinks', user.uid);

  const [existingMemberSnap, existingLinkSnap] = await Promise.all([
    getDoc(memberRef).catch(() => null),
    getDoc(userLinkRef).catch(() => null),
  ]);

  if (!existingMemberSnap?.exists()) {
    const batch = writeBatch(db);
    batch.set(memberRef, {
      uid: user.uid,
      schoolId,
      email: (user.email || '').slice(0, 160),
      username: usernameKey,
      displayName: cleanDisplayName,
      role: 'teacher',
      linkedTeacherId,
      department: 'Tổ Toán - Tin học',
      subject: 'Tin học',
      phone: '',
      status: 'active',
      joinCodeUsed: cleanJoinCode,
      credentialKeyUsed: credentialKey,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(teacherRef, {
      id: linkedTeacherId,
      schoolId,
      name: cleanDisplayName,
      role: 'Giáo viên bộ môn',
      department: 'Tổ Toán - Tin học',
      subject: 'Tin học',
      email: (user.email || '').slice(0, 160),
      phone: '',
      status: 'active',
      ownerUid: user.uid,
      lbgFileName: '',
      lbgItems: [],
      signatureUrl: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(appAccountRef, {
      accountId,
      schoolId,
      username: rawUsername || usernameKey,
      usernameKey,
      displayName: cleanDisplayName,
      role: 'teacher',
      linkedTeacherId,
      department: 'Tổ Toán - Tin học',
      subject: 'Tin học',
      phone: '',
      email: (user.email || '').slice(0, 160),
      status: 'active',
      credentialKey,
      claimedByUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'schools', schoolId, 'staffAccounts', accountId), {
      ...buildStaffAccountFields(schoolId, {
        accountId,
        username: rawUsername || usernameKey,
        displayName: cleanDisplayName,
        role: 'teacher',
        linkedTeacherId,
        department: 'Tổ Toán - Tin học',
        subject: 'Tin học',
        phone: '',
        email: (user.email || '').slice(0, 160),
        status: 'active',
      }),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(saltRef, {
      usernameKey,
      salt,
      iterations: PBKDF2_ITERATIONS,
      schoolId,
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(credRef, {
      credentialKey,
      usernameKey,
      accountId,
      schoolId,
      schoolName,
      displayName: cleanDisplayName,
      role: 'teacher',
      linkedTeacherId,
      status: 'active',
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (existingLinkSnap?.exists()) {
      batch.update(userLinkRef, {
        schoolId,
        schoolName,
        role: 'teacher',
        displayName: cleanDisplayName,
        linkedTeacherId,
        activeAccountId: accountId,
        activeUsername: usernameKey,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(userLinkRef, {
        uid: user.uid,
        schoolId,
        schoolName,
        role: 'teacher',
        displayName: cleanDisplayName,
        linkedTeacherId,
        activeAccountId: accountId,
        activeUsername: usernameKey,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `schools/${schoolId}/members/${user.uid}`);
    }
  } else {
    // Device already has a membership record for this school -> create Teacher account in batch 1, then rebind in batch 2
    const batch1 = writeBatch(db);
    batch1.set(teacherRef, {
      id: linkedTeacherId,
      schoolId,
      name: cleanDisplayName,
      role: 'Giáo viên bộ môn',
      department: 'Tổ Toán - Tin học',
      subject: 'Tin học',
      email: (user.email || '').slice(0, 160),
      phone: '',
      status: 'active',
      ownerUid: user.uid,
      lbgFileName: '',
      lbgItems: [],
      signatureUrl: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch1.set(appAccountRef, {
      accountId,
      schoolId,
      username: rawUsername || usernameKey,
      usernameKey,
      displayName: cleanDisplayName,
      role: 'teacher',
      linkedTeacherId,
      department: 'Tổ Toán - Tin học',
      subject: 'Tin học',
      phone: '',
      email: (user.email || '').slice(0, 160),
      status: 'active',
      credentialKey,
      claimedByUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch1.set(doc(db, 'schools', schoolId, 'staffAccounts', accountId), {
      ...buildStaffAccountFields(schoolId, {
        accountId,
        username: rawUsername || usernameKey,
        displayName: cleanDisplayName,
        role: 'teacher',
        linkedTeacherId,
        department: 'Tổ Toán - Tin học',
        subject: 'Tin học',
        phone: '',
        email: (user.email || '').slice(0, 160),
        status: 'active',
      }),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch1.set(saltRef, {
      usernameKey,
      salt,
      iterations: PBKDF2_ITERATIONS,
      schoolId,
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch1.set(credRef, {
      credentialKey,
      usernameKey,
      accountId,
      schoolId,
      schoolName,
      displayName: cleanDisplayName,
      role: 'teacher',
      linkedTeacherId,
      status: 'active',
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    try {
      await batch1.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `schools/${schoolId}/appAccounts/${accountId}`);
    }

    const batch2 = writeBatch(db);
    batch2.update(memberRef, {
      role: 'teacher',
      displayName: cleanDisplayName,
      username: usernameKey,
      linkedTeacherId,
      status: 'active',
      credentialKeyUsed: credentialKey,
      updatedAt: serverTimestamp(),
    });
    if (existingLinkSnap?.exists()) {
      batch2.update(userLinkRef, {
        schoolId,
        schoolName,
        role: 'teacher',
        displayName: cleanDisplayName,
        linkedTeacherId,
        activeAccountId: accountId,
        activeUsername: usernameKey,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch2.set(userLinkRef, {
        uid: user.uid,
        schoolId,
        schoolName,
        role: 'teacher',
        displayName: cleanDisplayName,
        linkedTeacherId,
        activeAccountId: accountId,
        activeUsername: usernameKey,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch2.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `schools/${schoolId}/members/${user.uid}`);
    }
  }

  return await loadFullSchoolWorkspace(schoolId, user, {
    accountId,
    username: usernameKey,
    displayName: cleanDisplayName,
    role: 'teacher',
    linkedTeacherId,
  });
}

// ==========================================
// Workspace State Sync (Fetch & Push)
// ==========================================

function groupEntriesByTeacher(
  entries: DiaryEntry[],
  roster: TeacherProfile[]
): Record<string, DiaryEntry[]> {
  const grouped: Record<string, DiaryEntry[]> = {};
  const validIds = new Set(roster.map((t) => normalizeSafeDocId(t.id, 'gv')));
  const nameToId = new Map<string, string>();
  roster.forEach((t) => {
    const safeId = normalizeSafeDocId(t.id, 'gv');
    grouped[safeId] = [];
    if (t.name) nameToId.set(t.name.trim().toLowerCase(), safeId);
  });

  const fallbackId = roster[0] ? normalizeSafeDocId(roster[0].id, 'gv') : 'gv1';
  if (!grouped[fallbackId]) grouped[fallbackId] = [];

  for (const e of entries) {
    let tid = e.teacherId ? normalizeSafeDocId(e.teacherId, 'gv') : '';
    if (!tid || !validIds.has(tid)) {
      const byName = e.teacherName ? nameToId.get(e.teacherName.trim().toLowerCase()) : undefined;
      tid = byName || fallbackId;
    }
    if (!grouped[tid]) grouped[tid] = [];
    grouped[tid].push({ ...e, teacherId: tid });
  }
  return grouped;
}

export async function fetchSchoolWorkspaceState(schoolId: string): Promise<{
  sessionUpdate: Partial<SchoolAuthSession>;
  state: SchoolWorkspaceState;
}> {
  const user = requireCloudUser();
  const loaded = await loadFullSchoolWorkspace(schoolId, user);
  return {
    sessionUpdate: {
      schoolName: loaded.session.schoolName,
      joinCode: loaded.session.joinCode,
      member: loaded.session.member,
      members: loaded.session.members,
      version: loaded.session.version,
      updatedAt: loaded.session.updatedAt,
    },
    state: loaded.state,
  };
}

export async function pushSchoolWorkspaceState(
  schoolId: string,
  state: SchoolWorkspaceState
): Promise<{ version: number; updatedAt: string; schoolName: string; state: SchoolWorkspaceState }> {
  const user = requireCloudUser();
  const schoolRef = doc(db, 'schools', schoolId);

  let schoolSnap;
  try {
    schoolSnap = await getDoc(schoolRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `schools/${schoolId}`);
  }
  if (!schoolSnap.exists()) {
    throw new Error('Không gian trường không tồn tại trên Firebase.');
  }

  let myMemberSnap;
  try {
    myMemberSnap = await getDoc(doc(db, 'schools', schoolId, 'members', user.uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `schools/${schoolId}/members/${user.uid}`);
  }
  if (!myMemberSnap.exists()) {
    throw new Error('Bạn không còn là thành viên của trường này.');
  }

  const myMember = mapMemberDoc(myMemberSnap.id, myMemberSnap.data());
  const nextVersion = (Number(schoolSnap.data()?.version) || 1) + 1;

  if (myMember.role === 'admin') {
    const prevSchoolName = String(schoolSnap.data()?.schoolName || '').trim();
    const joinCode = String(schoolSnap.data()?.joinCode || '').trim().toUpperCase();
    const requestedSchoolName = String(state.roomConfig?.schoolName || '').trim();
    const cleanConfig = sanitizeRoomConfig(state.roomConfig, requestedSchoolName || prevSchoolName);
    const nextSchoolName = cleanConfig.schoolName;
    const schoolNameChanged = Boolean(nextSchoolName && nextSchoolName !== prevSchoolName);
    const cleanPpctFileName = String(state.ppctFileName || '').trim().slice(0, 240);

    const [
      existingTeachersSnap,
      existingDiariesSnap,
      existingPpctSnap,
      membersSnap,
      userLinkSnap,
      inviteSnap,
      appAccountsSnap,
    ] = await Promise.all([
      getDocs(query(collection(db, 'schools', schoolId, 'teachers'), where('schoolId', '==', schoolId), limit(100))),
      getDocs(query(collection(db, 'schools', schoolId, 'teacherDiaries'), where('schoolId', '==', schoolId), limit(100))),
      getDoc(doc(db, 'schools', schoolId, 'ppct', 'ppct_main')),
      getDocs(query(collection(db, 'schools', schoolId, 'members'), limit(200))),
      getDoc(doc(db, 'userLinks', user.uid)).catch(() => null),
      joinCode ? getDoc(doc(db, 'schoolInvites', joinCode)).catch(() => null) : Promise.resolve(null),
      schoolNameChanged
        ? getDocs(query(collection(db, 'schools', schoolId, 'appAccounts'), where('schoolId', '==', schoolId), limit(200))).catch(() => null)
        : Promise.resolve(null),
    ]);

    const existingTeacherIds = new Set(existingTeachersSnap.docs.map((d) => d.id));
    const existingTeacherOwners = new Map<string, string>();
    existingTeachersSnap.docs.forEach((d) => existingTeacherOwners.set(d.id, String(d.data()?.ownerUid || '')));

    const memberOwnerByTeacherId = new Map<string, string>();
    membersSnap.docs.forEach((d) => {
      const m = d.data();
      if (m?.linkedTeacherId) {
        memberOwnerByTeacherId.set(String(m.linkedTeacherId), d.id);
      }
    });

    const existingDiaryIds = new Set(existingDiariesSnap.docs.map((d) => d.id));

    const batch = writeBatch(db);

    batch.update(schoolRef, {
      schoolName: nextSchoolName,
      ppctFileName: cleanPpctFileName,
      version: nextVersion,
      roomConfig: cleanConfig,
      updatedAt: serverTimestamp(),
    });

    // Keep userLinks, schoolInvites, and all app account credentials synchronized with the updated schoolName
    if (
      userLinkSnap?.exists() &&
      String(userLinkSnap.data()?.schoolId || '') === schoolId &&
      String(userLinkSnap.data()?.schoolName || '') !== nextSchoolName
    ) {
      batch.update(doc(db, 'userLinks', user.uid), {
        schoolName: nextSchoolName,
        updatedAt: serverTimestamp(),
      });
    }

    if (
      joinCode &&
      inviteSnap?.exists() &&
      String(inviteSnap.data()?.schoolId || '') === schoolId &&
      String(inviteSnap.data()?.schoolName || '') !== nextSchoolName
    ) {
      batch.update(doc(db, 'schoolInvites', joinCode), {
        schoolName: nextSchoolName,
        updatedAt: serverTimestamp(),
      });
    }

    if (schoolNameChanged && appAccountsSnap) {
      const credKeys = Array.from(
        new Set(
          appAccountsSnap.docs
            .map((d) => String(d.data()?.credentialKey || '').trim())
            .filter((k) => /^[a-f0-9]{64}$/.test(k))
        )
      );
      if (credKeys.length > 0) {
        const credSnaps = await Promise.all(
          credKeys.map((k) => getDoc(doc(db, 'accountCredentials', k)).catch(() => null))
        );
        credSnaps.forEach((snap, idx) => {
          if (snap?.exists() && String(snap.data()?.schoolId || '') === schoolId) {
            batch.update(doc(db, 'accountCredentials', credKeys[idx]), {
              schoolName: nextSchoolName,
              updatedAt: serverTimestamp(),
            });
          }
        });
      }
    }

    const incomingTeacherIds = new Set<string>();
    const normalizedRoster = (state.teachersRoster || []).map((t, idx) => ({
      ...t,
      id: normalizeSafeDocId(t.id || `gv_${idx + 1}`, 'gv'),
    }));

    for (const t of normalizedRoster) {
      incomingTeacherIds.add(t.id);
      const tRef = doc(db, 'schools', schoolId, 'teachers', t.id);
      const resolvedOwnerUid =
        memberOwnerByTeacherId.get(t.id) || existingTeacherOwners.get(t.id) || '';

      if (existingTeacherIds.has(t.id)) {
        batch.update(tRef, {
          name: String(t.name || 'Giáo viên').trim().slice(0, 120),
          role: String(t.role || 'Giáo viên bộ môn').slice(0, 120),
          department: String(t.department || cleanConfig.deptName || '').slice(0, 120),
          subject: String(t.subject || 'Tin học').slice(0, 120),
          email: String(t.email || '').slice(0, 160),
          phone: String(t.phone || '').slice(0, 40),
          status: sanitizeStatus(t.status),
          ownerUid: resolvedOwnerUid,
          lbgFileName: String(t.lbgFileName || '').slice(0, 240),
          lbgItems: sanitizeLbgItems(t.lbgItems),
          signatureUrl: sanitizeSignatureForCloud(t.signatureUrl),
          avatarUrl: sanitizeAvatarForCloud(t.avatarUrl),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(tRef, {
          id: t.id,
          schoolId,
          name: String(t.name || 'Giáo viên').trim().slice(0, 120),
          role: String(t.role || 'Giáo viên bộ môn').slice(0, 120),
          department: String(t.department || cleanConfig.deptName || '').slice(0, 120),
          subject: String(t.subject || 'Tin học').slice(0, 120),
          email: String(t.email || '').slice(0, 160),
          phone: String(t.phone || '').slice(0, 40),
          status: sanitizeStatus(t.status),
          ownerUid: resolvedOwnerUid,
          lbgFileName: String(t.lbgFileName || '').slice(0, 240),
          lbgItems: sanitizeLbgItems(t.lbgItems),
          signatureUrl: sanitizeSignatureForCloud(t.signatureUrl),
          avatarUrl: sanitizeAvatarForCloud(t.avatarUrl),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    for (const oldId of existingTeacherIds) {
      if (!incomingTeacherIds.has(oldId)) {
        batch.delete(doc(db, 'schools', schoolId, 'teachers', oldId));
      }
    }

    const ppctRef = doc(db, 'schools', schoolId, 'ppct', 'ppct_main');
    const cleanLessons = sanitizePpctLessons(state.ppctList);
    if (existingPpctSnap.exists()) {
      batch.update(ppctRef, {
        fileName: cleanPpctFileName,
        lessons: cleanLessons,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(ppctRef, {
        id: 'ppct_main',
        schoolId,
        fileName: cleanPpctFileName,
        lessons: cleanLessons,
        updatedByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const grouped = groupEntriesByTeacher(state.diaryEntries || [], normalizedRoster);
    for (const [tid, entries] of Object.entries(grouped)) {
      const dRef = doc(db, 'schools', schoolId, 'teacherDiaries', tid);
      const resolvedOwnerUid =
        memberOwnerByTeacherId.get(tid) || existingTeacherOwners.get(tid) || '';
      const cleanEntries = sanitizeDiaryEntriesForCloud(entries);

      if (existingDiaryIds.has(tid)) {
        batch.update(dRef, {
          ownerUid: resolvedOwnerUid,
          entries: cleanEntries,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(dRef, {
          teacherId: tid,
          schoolId,
          ownerUid: resolvedOwnerUid,
          entries: cleanEntries,
          updatedByUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    for (const oldDiaryId of existingDiaryIds) {
      if (!grouped[oldDiaryId]) {
        batch.delete(doc(db, 'schools', schoolId, 'teacherDiaries', oldDiaryId));
      }
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `schools/${schoolId}`);
    }
  } else {
    // Teacher role: Strictly update only their own teacher profile and their own diary doc
    const myTeacherId = normalizeSafeDocId(myMember.linkedTeacherId || `gv_${user.uid.slice(0, 16)}`, 'gv');
    const myProfile = (state.teachersRoster || []).find(
      (t) =>
        t.id === myTeacherId ||
        t.name?.trim().toLowerCase() === myMember.displayName.trim().toLowerCase()
    );

    const myEntries = (state.diaryEntries || []).filter(
      (e) =>
        e.teacherId === myTeacherId ||
        e.teacherName?.trim().toLowerCase() === myMember.displayName.trim().toLowerCase() ||
        (myProfile && e.teacherName?.trim().toLowerCase() === myProfile.name.trim().toLowerCase())
    );

    const teacherRef = doc(db, 'schools', schoolId, 'teachers', myTeacherId);
    const diaryRef = doc(db, 'schools', schoolId, 'teacherDiaries', myTeacherId);
    const [tSnap, dSnap] = await Promise.all([getDoc(teacherRef), getDoc(diaryRef)]);

    const batch = writeBatch(db);

    if (myProfile) {
      if (tSnap.exists()) {
        batch.update(teacherRef, {
          lbgFileName: String(myProfile.lbgFileName || '').slice(0, 240),
          lbgItems: sanitizeLbgItems(myProfile.lbgItems),
          signatureUrl: sanitizeSignatureForCloud(myProfile.signatureUrl),
          avatarUrl: sanitizeAvatarForCloud(myProfile.avatarUrl),
          subject: String(myProfile.subject || 'Tin học').slice(0, 120),
          phone: String(myProfile.phone || '').slice(0, 40),
          email: String(myProfile.email || user.email || '').slice(0, 160),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(teacherRef, {
          id: myTeacherId,
          schoolId,
          name: myMember.displayName.slice(0, 120),
          role: 'Giáo viên bộ môn',
          department: String(myMember.department || '').slice(0, 120),
          subject: String(myProfile.subject || 'Tin học').slice(0, 120),
          email: String(myProfile.email || user.email || '').slice(0, 160),
          phone: String(myProfile.phone || '').slice(0, 40),
          status: 'active',
          ownerUid: user.uid,
          lbgFileName: String(myProfile.lbgFileName || '').slice(0, 240),
          lbgItems: sanitizeLbgItems(myProfile.lbgItems),
          signatureUrl: sanitizeSignatureForCloud(myProfile.signatureUrl),
          avatarUrl: sanitizeAvatarForCloud(myProfile.avatarUrl),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const cleanMine = sanitizeDiaryEntriesForCloud(
      myEntries.map((e) => ({
        ...e,
        teacherId: myTeacherId,
        teacherName: e.className ? (myProfile?.name || myMember.displayName) : '',
      }))
    );

    if (dSnap.exists()) {
      batch.update(diaryRef, {
        entries: cleanMine,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(diaryRef, {
        teacherId: myTeacherId,
        schoolId,
        ownerUid: user.uid,
        entries: cleanMine,
        updatedByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(schoolRef, {
      version: nextVersion,
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `schools/${schoolId}/teachers/${myTeacherId}`);
    }
  }

  const refreshed = await loadFullSchoolWorkspace(schoolId, user);
  return {
    version: refreshed.session.version,
    updatedAt: refreshed.session.updatedAt || new Date().toISOString(),
    schoolName: refreshed.session.schoolName,
    state: refreshed.state,
  };
}

// ==========================================
// Admin Operations (Join Code & School/Teacher Accounts)
// ==========================================

export async function rotateSchoolJoinCode(schoolId: string): Promise<string> {
  const user = requireVerifiedUser();
  const schoolRef = doc(db, 'schools', schoolId);
  let schoolSnap;
  try {
    schoolSnap = await getDoc(schoolRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `schools/${schoolId}`);
  }
  if (!schoolSnap.exists()) {
    throw new Error('Không tìm thấy trường.');
  }

  const oldCode = String(schoolSnap.data()?.joinCode || '').trim().toUpperCase();
  const schoolName = String(schoolSnap.data()?.schoolName || schoolId);
  const newCode = generateJoinCode();

  const batch = writeBatch(db);
  batch.set(doc(db, 'schoolInvites', newCode), {
    joinCode: newCode,
    schoolId,
    schoolName,
    ownerUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.update(schoolRef, {
    joinCode: newCode,
    updatedAt: serverTimestamp(),
  });
  if (oldCode && oldCode !== newCode) {
    batch.delete(doc(db, 'schoolInvites', oldCode));
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `schoolInvites/${newCode}`);
  }

  return newCode;
}

export async function updateSchoolMember(
  schoolId: string,
  memberId: string,
  updates: {
    role?: WorkspaceRole;
    linkedTeacherId?: string;
    displayName?: string;
    username?: string;
    department?: string;
    subject?: string;
    phone?: string;
    email?: string;
    status?: TeacherEmploymentStatus;
  }
): Promise<MemberMutationResult> {
  const user = requireVerifiedUser();
  const appAccountRef = doc(db, 'schools', schoolId, 'appAccounts', memberId);
  const [appAccountSnap, userLinkSnap] = await Promise.all([
    getDoc(appAccountRef).catch(() => null),
    getDoc(doc(db, 'userLinks', user.uid)).catch(() => null),
  ]);

  if (appAccountSnap?.exists()) {
    const acc = appAccountSnap.data();
    const nextDisplayName =
      updates.displayName !== undefined ? updates.displayName.trim().slice(0, 120) : String(acc.displayName || '');
    const nextRole: WorkspaceRole =
      updates.role !== undefined ? (updates.role === 'admin' ? 'admin' : 'teacher') : acc.role === 'admin' ? 'admin' : 'teacher';
    const nextLinkedTeacherId =
      updates.linkedTeacherId !== undefined ? updates.linkedTeacherId.trim().slice(0, 128) : String(acc.linkedTeacherId || '');
    const nextDepartment =
      updates.department !== undefined ? updates.department.trim().slice(0, 120) : String(acc.department || '');
    const nextSubject =
      updates.subject !== undefined ? updates.subject.trim().slice(0, 120) : String(acc.subject || 'Tin học');
    const nextPhone =
      updates.phone !== undefined ? updates.phone.trim().slice(0, 40) : String(acc.phone || '');
    const nextEmail =
      updates.email !== undefined ? updates.email.trim().slice(0, 160) : String(acc.email || '');
    const nextStatus =
      updates.status !== undefined ? sanitizeStatus(updates.status) : sanitizeStatus(acc.status);

    if (updates.username !== undefined) {
      const requestedKey = normalizeUsernameKey(updates.username);
      if (requestedKey && requestedKey !== String(acc.usernameKey || '')) {
        throw new Error(
          'Để đổi Tên đăng nhập cho tài khoản đã cấp mật khẩu, vui lòng bấm nút "Reset Pass" ở thanh công cụ phía trên để đổi Tên đăng nhập kèm Mật khẩu mới.'
        );
      }
    }

    const batch = writeBatch(db);
    batch.update(appAccountRef, {
      displayName: nextDisplayName,
      role: nextRole,
      linkedTeacherId: nextLinkedTeacherId,
      department: nextDepartment,
      subject: nextSubject,
      phone: nextPhone,
      email: nextEmail,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });

    const staffAccRef = doc(db, 'schools', schoolId, 'staffAccounts', memberId);
    const staffAccSnap = await getDoc(staffAccRef).catch(() => null);
    if (staffAccSnap?.exists()) {
      batch.update(staffAccRef, {
        displayName: nextDisplayName,
        role: nextRole,
        linkedTeacherId: nextLinkedTeacherId,
        department: nextDepartment,
        subject: nextSubject,
        phone: nextPhone,
        email: nextEmail,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(staffAccRef, {
        ...buildStaffAccountFields(schoolId, {
          accountId: memberId,
          username: String(acc.username || acc.usernameKey || memberId),
          displayName: nextDisplayName,
          role: nextRole,
          linkedTeacherId: nextLinkedTeacherId,
          department: nextDepartment,
          subject: nextSubject,
          phone: nextPhone,
          email: nextEmail,
          status: nextStatus,
        }),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (acc.credentialKey) {
      batch.update(doc(db, 'accountCredentials', String(acc.credentialKey)), {
        displayName: nextDisplayName,
        role: nextRole,
        linkedTeacherId: nextLinkedTeacherId,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    }

    if (nextLinkedTeacherId) {
      const tRef = doc(db, 'schools', schoolId, 'teachers', nextLinkedTeacherId);
      const tSnap = await getDoc(tRef).catch(() => null);
      if (tSnap?.exists()) {
        batch.update(tRef, {
          name: nextDisplayName,
          role: nextRole === 'admin' ? 'Giáo viên phụ trách phòng' : 'Giáo viên bộ môn',
          department: nextDepartment,
          subject: nextSubject,
          phone: nextPhone,
          email: nextEmail,
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (
      userLinkSnap?.exists() &&
      userLinkSnap.data()?.schoolId === schoolId &&
      userLinkSnap.data()?.activeAccountId === memberId
    ) {
      batch.update(doc(db, 'userLinks', user.uid), {
        displayName: nextDisplayName,
        linkedTeacherId: nextLinkedTeacherId,
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `schools/${schoolId}/appAccounts/${memberId}`);
    }
  } else {
    // Legacy Firebase-only member (e.g., original school creator before appAccounts existed)
    const memberRef = doc(db, 'schools', schoolId, 'members', memberId);
    const existingMemberSnap = await getDoc(memberRef).catch(() => null);
    const existingMemberData = existingMemberSnap?.exists() ? existingMemberSnap.data() : {};

    const nextDisplayName =
      updates.displayName !== undefined
        ? updates.displayName.trim().slice(0, 120)
        : String(existingMemberData?.displayName || 'Quản trị trường');
    const nextUsername =
      updates.username !== undefined
        ? updates.username.trim().slice(0, 160)
        : String(existingMemberData?.username || existingMemberData?.email || memberId);
    const nextRole: WorkspaceRole =
      updates.role !== undefined
        ? updates.role === 'admin'
          ? 'admin'
          : 'teacher'
        : existingMemberData?.role === 'admin'
        ? 'admin'
        : 'teacher';
    const nextLinkedTeacherId =
      updates.linkedTeacherId !== undefined
        ? updates.linkedTeacherId.trim().slice(0, 128)
        : String(existingMemberData?.linkedTeacherId || '');
    const nextDepartment =
      updates.department !== undefined
        ? updates.department.trim().slice(0, 120)
        : String(existingMemberData?.department || 'Tổ Toán - Tin học');
    const nextSubject =
      updates.subject !== undefined
        ? updates.subject.trim().slice(0, 120)
        : String(existingMemberData?.subject || 'Tin học');
    const nextPhone =
      updates.phone !== undefined
        ? updates.phone.trim().slice(0, 40)
        : String(existingMemberData?.phone || '');
    const nextEmail =
      updates.email !== undefined
        ? updates.email.trim().slice(0, 160)
        : String(existingMemberData?.email || '');
    const nextStatus =
      updates.status !== undefined
        ? sanitizeStatus(updates.status)
        : sanitizeStatus(existingMemberData?.status);

    const batch = writeBatch(db);
    batch.update(memberRef, {
      displayName: nextDisplayName,
      username: nextUsername,
      email: nextEmail,
      role: nextRole,
      linkedTeacherId: nextLinkedTeacherId,
      department: nextDepartment,
      subject: nextSubject,
      phone: nextPhone,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });

    if (nextLinkedTeacherId) {
      const tRef = doc(db, 'schools', schoolId, 'teachers', nextLinkedTeacherId);
      const tSnap = await getDoc(tRef).catch(() => null);
      if (tSnap?.exists()) {
        batch.update(tRef, {
          name: nextDisplayName,
          role: nextRole === 'admin' ? 'Giáo viên phụ trách phòng' : 'Giáo viên bộ môn',
          department: nextDepartment,
          subject: nextSubject,
          phone: nextPhone,
          email: nextEmail,
          status: nextStatus,
          ownerUid: memberId,
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (memberId === user.uid && userLinkSnap?.exists() && userLinkSnap.data()?.schoolId === schoolId) {
      batch.update(doc(db, 'userLinks', user.uid), {
        displayName: nextDisplayName,
        linkedTeacherId: nextLinkedTeacherId,
        activeUsername: nextUsername,
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `schools/${schoolId}/members/${memberId}`);
    }
  }

  const loaded = await loadFullSchoolWorkspace(schoolId, user);
  return {
    members: loaded.session.members || [],
    activeMember: loaded.session.member,
    state: loaded.state,
    version: loaded.session.version,
    updatedAt: loaded.session.updatedAt,
  };
}

/**
 * Safe self-profile update for Teachers (non-admin).
 * Updates ONLY the signed-in teacher's own personal info (displayName, department, subject, phone, email).
 * Never alters role, username, status, linkedTeacherId, or any other teacher's record.
 */
export async function updateOwnTeacherProfile(
  schoolId: string,
  updates: {
    displayName: string;
    department?: string;
    subject?: string;
    phone?: string;
    email?: string;
  }
): Promise<MemberMutationResult> {
  const user = requireCloudUser();
  const cleanDisplayName = String(updates.displayName || '').trim().slice(0, 120);
  if (!cleanDisplayName) {
    throw new Error('Họ và tên giáo viên không được để trống.');
  }
  const cleanDepartment = String(updates.department || 'Tổ Toán - Tin học').trim().slice(0, 120);
  const cleanSubject = String(updates.subject || 'Tin học').trim().slice(0, 120);
  const cleanPhone = String(updates.phone || '').trim().slice(0, 40);
  const cleanEmail = String(updates.email || '').trim().slice(0, 160);

  const memberRef = doc(db, 'schools', schoolId, 'members', user.uid);
  const userLinkRef = doc(db, 'userLinks', user.uid);
  const [memberSnap, userLinkSnap] = await Promise.all([
    getDoc(memberRef).catch(() => null),
    getDoc(userLinkRef).catch(() => null),
  ]);

  if (!memberSnap?.exists()) {
    throw new Error('Không tìm thấy hồ sơ thành viên của bạn trong trường này.');
  }

  const memberData = memberSnap.data();
  const linkedTeacherId = String(memberData?.linkedTeacherId || userLinkSnap?.data()?.linkedTeacherId || '').trim();
  const activeAccountId = String(userLinkSnap?.data()?.activeAccountId || '').trim();

  const [teacherSnap, staffSnap] = await Promise.all([
    linkedTeacherId ? getDoc(doc(db, 'schools', schoolId, 'teachers', linkedTeacherId)).catch(() => null) : Promise.resolve(null),
    activeAccountId ? getDoc(doc(db, 'schools', schoolId, 'staffAccounts', activeAccountId)).catch(() => null) : Promise.resolve(null),
  ]);

  const batch = writeBatch(db);
  batch.update(memberRef, {
    displayName: cleanDisplayName,
    department: cleanDepartment,
    subject: cleanSubject,
    phone: cleanPhone,
    email: cleanEmail,
    updatedAt: serverTimestamp(),
  });

  if (teacherSnap?.exists()) {
    batch.update(doc(db, 'schools', schoolId, 'teachers', linkedTeacherId), {
      name: cleanDisplayName,
      department: cleanDepartment,
      subject: cleanSubject,
      phone: cleanPhone,
      email: cleanEmail,
      updatedAt: serverTimestamp(),
    });
  }

  if (
    staffSnap?.exists() &&
    linkedTeacherId &&
    String(staffSnap.data()?.linkedTeacherId || '') === linkedTeacherId
  ) {
    batch.update(doc(db, 'schools', schoolId, 'staffAccounts', activeAccountId), {
      displayName: cleanDisplayName,
      department: cleanDepartment,
      subject: cleanSubject,
      phone: cleanPhone,
      email: cleanEmail,
      updatedAt: serverTimestamp(),
    });
  }

  if (userLinkSnap?.exists() && String(userLinkSnap.data()?.schoolId || '') === schoolId) {
    batch.update(userLinkRef, {
      displayName: cleanDisplayName,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `schools/${schoolId}/members/${user.uid}`);
  }

  const loaded = await loadFullSchoolWorkspace(schoolId, user);
  return {
    members: loaded.session.members || [],
    activeMember: loaded.session.member,
    state: loaded.state,
    version: loaded.session.version,
    updatedAt: loaded.session.updatedAt,
  };
}

export async function updateSchoolMemberRole(
  schoolId: string,
  memberId: string,
  updates: { role?: WorkspaceRole; linkedTeacherId?: string }
): Promise<SchoolMember[]> {
  const res = await updateSchoolMember(schoolId, memberId, updates);
  return res.members;
}

export async function removeSchoolMember(
  schoolId: string,
  memberId: string,
  removeTeacherProfile = false
): Promise<MemberMutationResult> {
  const user = requireVerifiedUser();
  const appAccountRef = doc(db, 'schools', schoolId, 'appAccounts', memberId);
  const appAccountSnap = await getDoc(appAccountRef).catch(() => null);

  if (appAccountSnap?.exists()) {
    const acc = appAccountSnap.data();
    const batch = writeBatch(db);
    batch.delete(appAccountRef);
    batch.delete(doc(db, 'schools', schoolId, 'staffAccounts', memberId));
    if (acc.usernameKey) {
      batch.delete(doc(db, 'accountSalts', String(acc.usernameKey)));
    }
    if (acc.credentialKey) {
      batch.delete(doc(db, 'accountCredentials', String(acc.credentialKey)));
    }
    if (removeTeacherProfile && acc.linkedTeacherId) {
      const tid = String(acc.linkedTeacherId);
      batch.delete(doc(db, 'schools', schoolId, 'teachers', tid));
      batch.delete(doc(db, 'schools', schoolId, 'teacherDiaries', tid));
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `schools/${schoolId}/appAccounts/${memberId}`);
    }
  } else {
    const memberRef = doc(db, 'schools', schoolId, 'members', memberId);
    try {
      const memberSnap = await getDoc(memberRef);
      const linkedTeacherId = memberSnap.exists() ? String(memberSnap.data()?.linkedTeacherId || '') : '';
      await deleteDoc(memberRef);
      await deleteDoc(doc(db, 'schools', schoolId, 'staffAccounts', memberId)).catch(() => {});
      if (removeTeacherProfile && linkedTeacherId) {
        await deleteDoc(doc(db, 'schools', schoolId, 'teachers', linkedTeacherId));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `schools/${schoolId}/members/${memberId}`);
    }
  }

  const loaded = await loadFullSchoolWorkspace(schoolId, user);
  return {
    members: loaded.session.members || [],
    state: loaded.state,
    version: loaded.session.version,
    updatedAt: loaded.session.updatedAt,
  };
}

// ==========================================
// Roster & Account Provisioning (Tab 1: Quản lý Nhân sự & Cấp TK)
// ==========================================

export async function createSchoolMember(
  schoolId: string,
  payload: {
    username: string;
    displayName: string;
    password: string;
    role?: WorkspaceRole;
    department?: string;
    subject?: string;
    phone?: string;
    email?: string;
    status?: TeacherEmploymentStatus;
    linkedTeacherId?: string;
  }
): Promise<MemberMutationResult & { createdMember: SchoolMember }> {
  const user = requireVerifiedUser();
  const cleanDisplayName = String(payload.displayName || '').trim().slice(0, 120);
  const rawUsername = String(payload.username || '').trim().slice(0, 160);
  const usernameKey = normalizeUsernameKey(rawUsername);
  const rawPassword = String(payload.password || '');

  if (!cleanDisplayName) {
    throw new Error('Vui lòng nhập Họ tên giáo viên.');
  }
  if (usernameKey.length < 3) {
    throw new Error('Tên đăng nhập cần ít nhất 3 ký tự (chữ không dấu, số, dấu chấm, gạch dưới hoặc @).');
  }
  if (rawPassword.length < 6) {
    throw new Error('Mật khẩu cấp tài khoản cần có ít nhất 6 ký tự.');
  }

  const schoolSnap = await getDoc(doc(db, 'schools', schoolId));
  if (!schoolSnap.exists()) {
    throw new Error('Không tìm thấy không gian trường trên Firebase.');
  }
  await ensureUsernameAvailableOrReclaim(schoolId, usernameKey, user);

  const schoolName = String(schoolSnap.data()?.schoolName || schoolId).slice(0, 160);
  const role: WorkspaceRole = payload.role === 'admin' ? 'admin' : 'teacher';
  const status = sanitizeStatus(payload.status);
  const department = String(payload.department || 'Tổ Toán - Tin học').trim().slice(0, 120);
  const subject = String(payload.subject || 'Tin học').trim().slice(0, 120);
  const phone = String(payload.phone || '').trim().slice(0, 40);
  const email = String(payload.email || '').trim().slice(0, 160);

  let resolvedTeacherId = payload.linkedTeacherId ? normalizeSafeDocId(payload.linkedTeacherId, 'gv') : '';
  if (!resolvedTeacherId) {
    // Reuse an existing unlinked teacher profile with the exact same name to avoid duplicate teacher rows
    try {
      const [teachersSnap, accountsSnap] = await Promise.all([
        getDocs(query(collection(db, 'schools', schoolId, 'teachers'), where('schoolId', '==', schoolId), limit(100))),
        getDocs(query(collection(db, 'schools', schoolId, 'appAccounts'), where('schoolId', '==', schoolId), limit(200))),
      ]);
      const linkedIds = new Set(
        accountsSnap.docs.map((d) => String(d.data()?.linkedTeacherId || '')).filter(Boolean)
      );
      const matchedUnlinked = teachersSnap.docs.find(
        (d) =>
          !linkedIds.has(d.id) &&
          String(d.data()?.name || '').trim().toLowerCase() === cleanDisplayName.toLowerCase()
      );
      if (matchedUnlinked) {
        resolvedTeacherId = matchedUnlinked.id;
      }
    } catch {
      // Fallback to creating a fresh teacher ID
    }
  }
  const teacherId = resolvedTeacherId || normalizeSafeDocId(`gv_${Date.now().toString(36)}`, 'gv');
  const accountId = normalizeSafeDocId(`acc_${Date.now().toString(36)}_${usernameKey.slice(0, 16)}`, 'acc');
  const salt = generateHexSalt(16);
  const credentialKey = await deriveCredentialKey(usernameKey, rawPassword, salt, PBKDF2_ITERATIONS);

  const tRef = doc(db, 'schools', schoolId, 'teachers', teacherId);
  const existingTeacher = await getDoc(tRef).catch(() => null);

  const batch = writeBatch(db);
  if (existingTeacher?.exists()) {
    batch.update(tRef, {
      name: cleanDisplayName,
      role: role === 'admin' ? 'Giáo viên phụ trách phòng' : 'Giáo viên bộ môn',
      department,
      subject,
      email,
      phone,
      status,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(tRef, {
      id: teacherId,
      schoolId,
      name: cleanDisplayName,
      role: role === 'admin' ? 'Giáo viên phụ trách phòng' : 'Giáo viên bộ môn',
      department,
      subject,
      email,
      phone,
      status,
      ownerUid: '',
      lbgFileName: '',
      lbgItems: [],
      signatureUrl: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'schools', schoolId, 'appAccounts', accountId), {
    accountId,
    schoolId,
    username: rawUsername || usernameKey,
    usernameKey,
    displayName: cleanDisplayName,
    role,
    linkedTeacherId: teacherId,
    department,
    subject,
    phone,
    email,
    status,
    credentialKey,
    claimedByUid: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'schools', schoolId, 'staffAccounts', accountId), {
    ...buildStaffAccountFields(schoolId, {
      accountId,
      username: rawUsername || usernameKey,
      displayName: cleanDisplayName,
      role,
      linkedTeacherId: teacherId,
      department,
      subject,
      phone,
      email,
      status,
    }),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'accountSalts', usernameKey), {
    usernameKey,
    salt,
    iterations: PBKDF2_ITERATIONS,
    schoolId,
    ownerUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'accountCredentials', credentialKey), {
    credentialKey,
    usernameKey,
    accountId,
    schoolId,
    schoolName,
    displayName: cleanDisplayName,
    role,
    linkedTeacherId: teacherId,
    status,
    ownerUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `schools/${schoolId}/appAccounts/${accountId}`);
  }

  const loaded = await loadFullSchoolWorkspace(schoolId, user);
  return {
    createdMember: {
      id: accountId,
      username: rawUsername || usernameKey,
      displayName: cleanDisplayName,
      role,
      linkedTeacherId: teacherId,
      department,
      subject,
      phone,
      email,
      status,
      createdAt: new Date().toISOString(),
    },
    members: loaded.session.members || [],
    state: loaded.state,
    version: loaded.session.version,
    updatedAt: loaded.session.updatedAt,
  };
}

export async function bulkCreateSchoolMembers(
  schoolId: string,
  items: Array<{
    username?: string;
    displayName: string;
    password?: string;
    role?: WorkspaceRole;
    department?: string;
    subject?: string;
    phone?: string;
    email?: string;
    status?: TeacherEmploymentStatus;
    linkedTeacherId?: string;
    createAccount?: boolean;
  }>
): Promise<
  MemberMutationResult & {
    createdCount: number;
    createdRosterOnlyCount: number;
    skipped: Array<{ displayName: string; reason: string }>;
  }
> {
  const user = requireVerifiedUser();
  const schoolSnap = await getDoc(doc(db, 'schools', schoolId));
  if (!schoolSnap.exists()) {
    throw new Error('Không tìm thấy không gian trường trên Firebase.');
  }
  const schoolName = String(schoolSnap.data()?.schoolName || schoolId).slice(0, 160);

  let createdCount = 0;
  let createdRosterOnlyCount = 0;
  const skipped: Array<{ displayName: string; reason: string }> = [];
  const usedInBatch = new Set<string>();

  // Prepare operations in small chunks (each account = 4 writes, keep <= 80 items per batch)
  let batch = writeBatch(db);
  let opsInBatch = 0;

  const flushBatch = async () => {
    if (opsInBatch === 0) return;
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `schools/${schoolId}/appAccounts`);
    }
    batch = writeBatch(db);
    opsInBatch = 0;
  };

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const cleanName = String(item.displayName || '').trim().slice(0, 120);
    if (!cleanName) {
      skipped.push({ displayName: '(Trống)', reason: 'Thiếu họ tên' });
      continue;
    }

    const role: WorkspaceRole = item.role === 'admin' ? 'admin' : 'teacher';
    const department = String(item.department || 'Tổ Toán - Tin học').trim().slice(0, 120);
    const subject = String(item.subject || 'Tin học').trim().slice(0, 120);
    const phone = String(item.phone || '').trim().slice(0, 40);
    const email = String(item.email || '').trim().slice(0, 160);
    const status = sanitizeStatus(item.status);
    const tid = normalizeSafeDocId(item.linkedTeacherId || `gv_bulk_${Date.now().toString(36)}_${idx}`, 'gv');

    const wantsAccount = item.createAccount !== false && Boolean(item.username && item.password);

    if (wantsAccount) {
      const rawUsername = String(item.username || '').trim().slice(0, 160);
      const usernameKey = normalizeUsernameKey(rawUsername);
      const rawPassword = String(item.password || '');

      if (usernameKey.length < 3) {
        skipped.push({ displayName: cleanName, reason: 'Tên đăng nhập không hợp lệ (< 3 ký tự)' });
        continue;
      }
      if (rawPassword.length < 6) {
        skipped.push({ displayName: cleanName, reason: 'Mật khẩu phải từ 6 ký tự trở lên' });
        continue;
      }
      if (usedInBatch.has(usernameKey)) {
        skipped.push({ displayName: cleanName, reason: `Trùng tên đăng nhập "${usernameKey}" trong danh sách` });
        continue;
      }

      try {
        await ensureUsernameAvailableOrReclaim(schoolId, usernameKey, user);
      } catch (err: any) {
        skipped.push({
          displayName: cleanName,
          reason: err?.message || `Tên đăng nhập "${usernameKey}" đã tồn tại trên Firebase`,
        });
        continue;
      }

      usedInBatch.add(usernameKey);
      const accountId = normalizeSafeDocId(`acc_${Date.now().toString(36)}_${idx}_${usernameKey.slice(0, 12)}`, 'acc');
      const salt = generateHexSalt(16);
      const credentialKey = await deriveCredentialKey(usernameKey, rawPassword, salt, PBKDF2_ITERATIONS);

      batch.set(doc(db, 'schools', schoolId, 'teachers', tid), {
        id: tid,
        schoolId,
        name: cleanName,
        role: role === 'admin' ? 'Giáo viên phụ trách phòng' : 'Giáo viên bộ môn',
        department,
        subject,
        email,
        phone,
        status,
        ownerUid: '',
        lbgFileName: '',
        lbgItems: [],
        signatureUrl: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'schools', schoolId, 'appAccounts', accountId), {
        accountId,
        schoolId,
        username: rawUsername || usernameKey,
        usernameKey,
        displayName: cleanName,
        role,
        linkedTeacherId: tid,
        department,
        subject,
        phone,
        email,
        status,
        credentialKey,
        claimedByUid: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'schools', schoolId, 'staffAccounts', accountId), {
        ...buildStaffAccountFields(schoolId, {
          accountId,
          username: rawUsername || usernameKey,
          displayName: cleanName,
          role,
          linkedTeacherId: tid,
          department,
          subject,
          phone,
          email,
          status,
        }),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'accountSalts', usernameKey), {
        usernameKey,
        salt,
        iterations: PBKDF2_ITERATIONS,
        schoolId,
        ownerUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'accountCredentials', credentialKey), {
        credentialKey,
        usernameKey,
        accountId,
        schoolId,
        schoolName,
        displayName: cleanName,
        role,
        linkedTeacherId: tid,
        status,
        ownerUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      opsInBatch += 5;
      createdCount += 1;
    } else {
      batch.set(doc(db, 'schools', schoolId, 'teachers', tid), {
        id: tid,
        schoolId,
        name: cleanName,
        role: role === 'admin' ? 'Giáo viên phụ trách phòng' : 'Giáo viên bộ môn',
        department,
        subject,
        email,
        phone,
        status,
        ownerUid: '',
        lbgFileName: '',
        lbgItems: [],
        signatureUrl: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      opsInBatch += 1;
      createdRosterOnlyCount += 1;
    }

    if (opsInBatch >= 320) {
      await flushBatch();
    }
  }

  await flushBatch();

  const loaded = await loadFullSchoolWorkspace(schoolId, user);
  return {
    createdCount,
    createdRosterOnlyCount,
    skipped,
    members: loaded.session.members || [],
    state: loaded.state,
    version: loaded.session.version,
    updatedAt: loaded.session.updatedAt,
  };
}

export async function resetSchoolMemberPassword(
  schoolId: string,
  memberId: string,
  newPassword: string,
  newUsername?: string
): Promise<MemberMutationResult & { updatedMember: SchoolMember }> {
  const user = requireVerifiedUser();
  const rawPassword = String(newPassword || '');
  if (rawPassword.length < 6) {
    throw new Error('Mật khẩu mới cần có ít nhất 6 ký tự.');
  }

  const appAccountRef = doc(db, 'schools', schoolId, 'appAccounts', memberId);
  const legacyMemberRef = doc(db, 'schools', schoolId, 'members', memberId);
  const userLinkRef = doc(db, 'userLinks', user.uid);

  const [schoolSnap, appAccountSnap, legacyMemberSnap, userLinkSnap] = await Promise.all([
    getDoc(doc(db, 'schools', schoolId)),
    getDoc(appAccountRef).catch(() => null),
    getDoc(legacyMemberRef).catch(() => null),
    getDoc(userLinkRef).catch(() => null),
  ]);

  if (!schoolSnap.exists()) {
    throw new Error('Không tìm thấy không gian trường.');
  }
  const schoolName = String(schoolSnap.data()?.schoolName || schoolId).slice(0, 160);

  if (appAccountSnap?.exists()) {
    // Existing appAccount: support password reset + optional username rename
    const acc = appAccountSnap.data();
    const oldUsernameKey = String(acc.usernameKey || '');
    const rawTargetUsername = String(newUsername || acc.username || oldUsernameKey).trim().slice(0, 160);
    const nextUsernameKey = normalizeUsernameKey(rawTargetUsername);

    if (nextUsernameKey.length < 3) {
      throw new Error('Tên đăng nhập cần ít nhất 3 ký tự (chữ không dấu, số, dấu chấm, gạch dưới hoặc @).');
    }

    const isRenamingUsername = nextUsernameKey !== oldUsernameKey;
    if (isRenamingUsername) {
      await ensureUsernameAvailableOrReclaim(schoolId, nextUsernameKey, user, memberId);
    }

    const oldCredentialKey = String(acc.credentialKey || '');
    const newSalt = generateHexSalt(16);
    const newCredentialKey = await deriveCredentialKey(nextUsernameKey, rawPassword, newSalt, PBKDF2_ITERATIONS);

    const batch = writeBatch(db);
    if (isRenamingUsername) {
      if (oldUsernameKey) {
        batch.delete(doc(db, 'accountSalts', oldUsernameKey));
      }
      batch.set(doc(db, 'accountSalts', nextUsernameKey), {
        usernameKey: nextUsernameKey,
        salt: newSalt,
        iterations: PBKDF2_ITERATIONS,
        schoolId,
        ownerUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(doc(db, 'accountSalts', nextUsernameKey), {
        salt: newSalt,
        iterations: PBKDF2_ITERATIONS,
        ownerUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    }

    if (oldCredentialKey && oldCredentialKey !== newCredentialKey) {
      batch.delete(doc(db, 'accountCredentials', oldCredentialKey));
    }
    batch.set(doc(db, 'accountCredentials', newCredentialKey), {
      credentialKey: newCredentialKey,
      usernameKey: nextUsernameKey,
      accountId: memberId,
      schoolId,
      schoolName,
      displayName: String(acc.displayName || nextUsernameKey).slice(0, 120),
      role: acc.role === 'admin' ? 'admin' : 'teacher',
      linkedTeacherId: String(acc.linkedTeacherId || '').slice(0, 128),
      status: sanitizeStatus(acc.status),
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(appAccountRef, {
      username: rawTargetUsername || nextUsernameKey,
      usernameKey: nextUsernameKey,
      credentialKey: newCredentialKey,
      updatedAt: serverTimestamp(),
    });

    const staffAccRef = doc(db, 'schools', schoolId, 'staffAccounts', memberId);
    const staffAccSnap = await getDoc(staffAccRef).catch(() => null);
    if (staffAccSnap?.exists()) {
      batch.update(staffAccRef, {
        username: rawTargetUsername || nextUsernameKey,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(staffAccRef, {
        ...buildStaffAccountFields(schoolId, {
          accountId: memberId,
          username: rawTargetUsername || nextUsernameKey,
          displayName: String(acc.displayName || nextUsernameKey),
          role: acc.role === 'admin' ? 'admin' : 'teacher',
          linkedTeacherId: String(acc.linkedTeacherId || ''),
          department: String(acc.department || ''),
          subject: String(acc.subject || 'Tin học'),
          phone: String(acc.phone || ''),
          email: String(acc.email || ''),
          status: sanitizeStatus(acc.status),
        }),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (
      userLinkSnap?.exists() &&
      userLinkSnap.data()?.schoolId === schoolId &&
      (userLinkSnap.data()?.activeAccountId === memberId || acc.claimedByUid === user.uid)
    ) {
      batch.update(userLinkRef, {
        activeAccountId: memberId,
        activeUsername: nextUsernameKey,
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `schools/${schoolId}/appAccounts/${memberId}`);
    }

    const loaded = await loadFullSchoolWorkspace(schoolId, user);
    return {
      updatedMember: mapAppAccountDoc(memberId, {
        ...acc,
        username: rawTargetUsername || nextUsernameKey,
        usernameKey: nextUsernameKey,
      }),
      members: loaded.session.members || [],
      activeMember: loaded.session.member,
      state: loaded.state,
      version: loaded.session.version,
      updatedAt: loaded.session.updatedAt,
    };
  }

  if (legacyMemberSnap?.exists()) {
    // Legacy Firebase-only member (e.g., original school Admin): automatically upgrade into a full appAccount!
    const m = legacyMemberSnap.data();
    const rawTargetUsername = String(newUsername || m.username || m.email || memberId).trim().slice(0, 160);
    const usernameKey = normalizeUsernameKey(rawTargetUsername);

    if (usernameKey.length < 3) {
      throw new Error('Tên đăng nhập cần ít nhất 3 ký tự (chữ không dấu, số, dấu chấm, gạch dưới hoặc @).');
    }

    await ensureUsernameAvailableOrReclaim(schoolId, usernameKey, user);

    const role: WorkspaceRole = m.role === 'admin' ? 'admin' : 'teacher';
    const displayName = String(m.displayName || usernameKey).trim().slice(0, 120);
    const linkedTeacherId = String(m.linkedTeacherId || '').slice(0, 128);
    const department = String(m.department || 'Tổ Toán - Tin học').slice(0, 120);
    const subject = String(m.subject || 'Tin học').slice(0, 120);
    const phone = String(m.phone || '').slice(0, 40);
    const email = String(m.email || '').slice(0, 160);
    const status = sanitizeStatus(m.status);

    const newAccountId = normalizeSafeDocId(`acc_${role}_${Date.now().toString(36)}`, 'acc');
    const newSalt = generateHexSalt(16);
    const newCredentialKey = await deriveCredentialKey(usernameKey, rawPassword, newSalt, PBKDF2_ITERATIONS);

    const batch = writeBatch(db);
    batch.set(doc(db, 'schools', schoolId, 'appAccounts', newAccountId), {
      accountId: newAccountId,
      schoolId,
      username: rawTargetUsername || usernameKey,
      usernameKey,
      displayName,
      role,
      linkedTeacherId,
      department,
      subject,
      phone,
      email,
      status,
      credentialKey: newCredentialKey,
      claimedByUid: memberId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'schools', schoolId, 'staffAccounts', newAccountId), {
      ...buildStaffAccountFields(schoolId, {
        accountId: newAccountId,
        username: rawTargetUsername || usernameKey,
        displayName,
        role,
        linkedTeacherId,
        department,
        subject,
        phone,
        email,
        status,
      }),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.delete(doc(db, 'schools', schoolId, 'staffAccounts', memberId));

    batch.set(doc(db, 'accountSalts', usernameKey), {
      usernameKey,
      salt: newSalt,
      iterations: PBKDF2_ITERATIONS,
      schoolId,
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'accountCredentials', newCredentialKey), {
      credentialKey: newCredentialKey,
      usernameKey,
      accountId: newAccountId,
      schoolId,
      schoolName,
      displayName,
      role,
      linkedTeacherId,
      status,
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(legacyMemberRef, {
      username: usernameKey,
      updatedAt: serverTimestamp(),
    });

    if (memberId === user.uid && userLinkSnap?.exists() && userLinkSnap.data()?.schoolId === schoolId) {
      batch.update(userLinkRef, {
        activeAccountId: newAccountId,
        activeUsername: usernameKey,
        displayName,
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `schools/${schoolId}/appAccounts/${newAccountId}`);
    }

    const loaded = await loadFullSchoolWorkspace(schoolId, user, {
      accountId: newAccountId,
      username: rawTargetUsername || usernameKey,
      displayName,
      role,
      linkedTeacherId,
    });

    return {
      updatedMember: {
        id: newAccountId,
        username: rawTargetUsername || usernameKey,
        displayName,
        role,
        linkedTeacherId,
        department,
        subject,
        phone,
        email,
        status,
        createdAt: new Date().toISOString(),
      },
      members: loaded.session.members || [],
      activeMember: loaded.session.member,
      state: loaded.state,
      version: loaded.session.version,
      updatedAt: loaded.session.updatedAt,
    };
  }

  throw new Error('Không tìm thấy tài khoản cần đặt lại mật khẩu trên Firebase.');
}

// ==========================================
// Account Avatar Upload & Sync (Admin & Self-Teacher)
// ==========================================

export async function updateAccountAvatar(params: {
  schoolId: string;
  targetAccountId?: string;
  targetTeacherId?: string;
  isUpdatingSelf?: boolean;
  avatarUrl: string | null;
}): Promise<MemberMutationResult> {
  const user = requireCloudUser();
  const { schoolId } = params;
  const cleanAvatar = sanitizeAvatarForCloud(params.avatarUrl);
  if (params.avatarUrl && !cleanAvatar) {
    throw new Error('Ảnh đại diện quá lớn sau khi nén. Vui lòng chọn ảnh nhỏ hơn.');
  }

  const memberRef = doc(db, 'schools', schoolId, 'members', user.uid);
  const userLinkRef = doc(db, 'userLinks', user.uid);
  const [myMemberSnap, userLinkSnap] = await Promise.all([
    getDoc(memberRef).catch(() => null),
    getDoc(userLinkRef).catch(() => null),
  ]);

  if (!myMemberSnap?.exists()) {
    throw new Error('Không tìm thấy quyền truy cập trường học hiện tại.');
  }
  const myMemberData = myMemberSnap.data();
  const callerIsAdmin = myMemberData?.role === 'admin';
  const myLinkedTeacherId = String(myMemberData?.linkedTeacherId || userLinkSnap?.data()?.linkedTeacherId || '').trim();
  const myActiveAccountId = String(userLinkSnap?.data()?.activeAccountId || '').trim();

  const resolvedTeacherId = String(params.targetTeacherId || (params.isUpdatingSelf ? myLinkedTeacherId : '') || '').trim();
  const resolvedAccountId = String(params.targetAccountId || (params.isUpdatingSelf ? myActiveAccountId : '') || '').trim();

  if (!callerIsAdmin) {
    // Non-admin teacher can ONLY update their own avatar
    const isSelfTeacher = Boolean(resolvedTeacherId && myLinkedTeacherId && resolvedTeacherId === myLinkedTeacherId);
    const isSelfAccount = Boolean(resolvedAccountId && myActiveAccountId && resolvedAccountId === myActiveAccountId);
    if (!params.isUpdatingSelf && !isSelfTeacher && !isSelfAccount) {
      throw new Error('Bạn chỉ được phép thay đổi ảnh đại diện của chính mình.');
    }
  }

  const [teacherSnap, staffSnap, appAccSnap] = await Promise.all([
    resolvedTeacherId
      ? getDoc(doc(db, 'schools', schoolId, 'teachers', resolvedTeacherId)).catch(() => null)
      : Promise.resolve(null),
    resolvedAccountId
      ? getDoc(doc(db, 'schools', schoolId, 'staffAccounts', resolvedAccountId)).catch(() => null)
      : Promise.resolve(null),
    callerIsAdmin && resolvedAccountId
      ? getDoc(doc(db, 'schools', schoolId, 'appAccounts', resolvedAccountId)).catch(() => null)
      : Promise.resolve(null),
  ]);

  const batch = writeBatch(db);
  let ops = 0;

  if (
    params.isUpdatingSelf ||
    (resolvedTeacherId && resolvedTeacherId === myLinkedTeacherId) ||
    (resolvedAccountId && resolvedAccountId === myActiveAccountId)
  ) {
    batch.update(memberRef, {
      avatarUrl: cleanAvatar,
      updatedAt: serverTimestamp(),
    });
    ops += 1;
  }

  if (teacherSnap?.exists()) {
    batch.update(doc(db, 'schools', schoolId, 'teachers', resolvedTeacherId), {
      avatarUrl: cleanAvatar,
      updatedAt: serverTimestamp(),
    });
    ops += 1;
  }

  if (staffSnap?.exists()) {
    const canUpdateStaff =
      callerIsAdmin ||
      (myLinkedTeacherId && String(staffSnap.data()?.linkedTeacherId || '') === myLinkedTeacherId);
    if (canUpdateStaff) {
      batch.update(doc(db, 'schools', schoolId, 'staffAccounts', resolvedAccountId), {
        avatarUrl: cleanAvatar,
        updatedAt: serverTimestamp(),
      });
      ops += 1;
    }
  }

  if (callerIsAdmin && appAccSnap?.exists()) {
    batch.update(doc(db, 'schools', schoolId, 'appAccounts', resolvedAccountId), {
      avatarUrl: cleanAvatar,
      updatedAt: serverTimestamp(),
    });
    ops += 1;
  }

  if (ops > 0) {
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `schools/${schoolId}/teachers/${resolvedTeacherId || user.uid}`);
    }
  }

  const loaded = await loadFullSchoolWorkspace(schoolId, user);
  return {
    members: loaded.session.members || [],
    activeMember: loaded.session.member,
    state: loaded.state,
    version: loaded.session.version,
    updatedAt: loaded.session.updatedAt,
  };
}

// ==========================================
// Admin-Only: Switch Firebase Account & Sync Old Firebase -> New Firebase
// ==========================================

export interface PendingFirebaseMigration {
  schoolId: string;
  schoolName: string;
  oldFirebaseUid: string;
  oldFirebaseEmail: string;
  newFirebaseUid: string;
  newFirebaseEmail: string;
  adminAccountId: string;
  adminUsername: string;
  adminDisplayName: string;
  adminLinkedTeacherId: string;
  adminCredentialKey: string;
  joinCode: string;
  snapshotState: SchoolWorkspaceState;
}

/**
 * Step 1 (Admin ONLY): Captures full snapshot + admin credential key while signed into the old Firebase account,
 * then opens Google account selector to switch to the new Firebase account.
 */
export async function prepareAndSwitchAdminFirebaseAccount(
  currentSession: SchoolAuthSession,
  currentState: SchoolWorkspaceState
): Promise<PendingFirebaseMigration> {
  if (currentSession.member.role !== 'admin') {
    throw new Error('Chỉ tài khoản Quản trị nhà trường (Admin) mới được phép đổi tài khoản Firebase.');
  }

  const oldUser = requireVerifiedUser();
  const schoolId = currentSession.schoolId;

  // Read active Admin appAccount credentialKey so the new Firebase account can be securely authorized
  let adminCredentialKey = '';
  let adminAccountId = currentSession.member.id;
  let adminUsername = currentSession.member.username;
  let adminDisplayName = currentSession.member.displayName;
  let adminLinkedTeacherId = currentSession.member.linkedTeacherId || '';

  const accountsSnap = await getDocs(
    query(collection(db, 'schools', schoolId, 'appAccounts'), where('schoolId', '==', schoolId), limit(100))
  );

  const exactAdmin = accountsSnap.docs.find((d) => {
    const data = d.data();
    return (
      data?.role === 'admin' &&
      data?.status === 'active' &&
      (d.id === currentSession.member.id ||
        normalizeUsernameKey(String(data?.username || '')) === normalizeUsernameKey(currentSession.member.username))
    );
  });
  const fallbackAdmin = accountsSnap.docs.find((d) => {
    const data = d.data();
    return data?.role === 'admin' && data?.status === 'active' && typeof data?.credentialKey === 'string';
  });

  const matchedAdminDoc = exactAdmin || fallbackAdmin;
  if (!matchedAdminDoc) {
    throw new Error(
      'Tài khoản quản trị chưa có mật khẩu ứng dụng. Vui lòng vào Tab 1 bấm "Reset Pass" đặt mật khẩu cho tài khoản Admin trước khi đổi Firebase.'
    );
  }

  const adminData = matchedAdminDoc.data();
  adminCredentialKey = String(adminData.credentialKey || '');
  adminAccountId = matchedAdminDoc.id;
  adminUsername = String(adminData.username || currentSession.member.username);
  adminDisplayName = String(adminData.displayName || currentSession.member.displayName);
  adminLinkedTeacherId = String(adminData.linkedTeacherId || currentSession.member.linkedTeacherId || '');

  if (!adminCredentialKey) {
    throw new Error('Không tìm thấy khóa xác thực tài khoản quản trị để chuyển đổi Firebase.');
  }

  const oldFirebaseUid = oldUser.uid;
  const oldFirebaseEmail = oldUser.email || oldUser.uid;

  // Deep copy current workspace state as migration snapshot
  const snapshotState: SchoolWorkspaceState = JSON.parse(JSON.stringify(currentState));

  // Switch Google Firebase account via account picker popup
  let newUser: User;
  try {
    const result = await signInWithPopup(auth, googleProvider);
    if (!result.user.emailVerified) {
      throw new Error('Tài khoản Google Firebase mới chưa xác minh email.');
    }
    newUser = result.user;
  } catch (err: any) {
    const code = String(err?.code || '');
    if (code === 'auth/popup-closed-by-user') {
      throw new Error('Bạn đã đóng cửa sổ chọn tài khoản Google Firebase mới.');
    }
    if (code === 'auth/popup-blocked') {
      throw new Error('Trình duyệt đang chặn cửa sổ pop-up chọn tài khoản Google.');
    }
    throw err;
  }

  return {
    schoolId,
    schoolName: currentSession.schoolName,
    oldFirebaseUid,
    oldFirebaseEmail,
    newFirebaseUid: newUser.uid,
    newFirebaseEmail: newUser.email || newUser.uid,
    adminAccountId,
    adminUsername,
    adminDisplayName,
    adminLinkedTeacherId,
    adminCredentialKey,
    joinCode: currentSession.joinCode || '',
    snapshotState,
  };
}

/**
 * Step 2 (Admin ONLY): Authorizes the new Firebase account on the school using the verified Admin credential,
 * transfers school ownership (`ownerUid`) from old Firebase to new Firebase, and syncs all school data.
 */
export async function executeSyncOldToNewFirebase(
  migration: PendingFirebaseMigration
): Promise<AuthResponsePayload> {
  const newUser = requireVerifiedUser();
  if (newUser.uid !== migration.newFirebaseUid) {
    throw new Error('Tài khoản Firebase hiện tại không khớp với tài khoản mới vừa chọn. Vui lòng thử lại.');
  }

  const { schoolId } = migration;
  const memberRef = doc(db, 'schools', schoolId, 'members', newUser.uid);
  const userLinkRef = doc(db, 'userLinks', newUser.uid);

  const [existingMemberSnap, existingLinkSnap] = await Promise.all([
    getDoc(memberRef).catch(() => null),
    getDoc(userLinkRef).catch(() => null),
  ]);

  // Batch 1: Authorize new Firebase UID as active School Admin via verified cryptographic admin credential
  const batch1 = writeBatch(db);
  if (existingMemberSnap?.exists()) {
    batch1.update(memberRef, {
      role: 'admin',
      displayName: migration.adminDisplayName.slice(0, 120),
      username: normalizeUsernameKey(migration.adminUsername) || migration.adminUsername.slice(0, 160),
      linkedTeacherId: migration.adminLinkedTeacherId.slice(0, 128),
      status: 'active',
      credentialKeyUsed: migration.adminCredentialKey,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch1.set(memberRef, {
      uid: newUser.uid,
      schoolId,
      email: (newUser.email || '').slice(0, 160),
      username: normalizeUsernameKey(migration.adminUsername) || migration.adminUsername.slice(0, 160),
      displayName: migration.adminDisplayName.slice(0, 120),
      role: 'admin',
      linkedTeacherId: migration.adminLinkedTeacherId.slice(0, 128),
      department: 'Tổ Toán - Tin học',
      subject: 'Tin học',
      phone: '',
      status: 'active',
      joinCodeUsed: '',
      credentialKeyUsed: migration.adminCredentialKey,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (existingLinkSnap?.exists()) {
    batch1.update(userLinkRef, {
      schoolId,
      schoolName: migration.schoolName.slice(0, 160),
      role: 'admin',
      displayName: migration.adminDisplayName.slice(0, 120),
      linkedTeacherId: migration.adminLinkedTeacherId.slice(0, 128),
      activeAccountId: migration.adminAccountId.slice(0, 128),
      activeUsername: migration.adminUsername.slice(0, 160),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch1.set(userLinkRef, {
      uid: newUser.uid,
      schoolId,
      schoolName: migration.schoolName.slice(0, 160),
      role: 'admin',
      displayName: migration.adminDisplayName.slice(0, 120),
      linkedTeacherId: migration.adminLinkedTeacherId.slice(0, 128),
      activeAccountId: migration.adminAccountId.slice(0, 128),
      activeUsername: migration.adminUsername.slice(0, 160),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch1.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `schools/${schoolId}/members/${newUser.uid}`);
  }

  // Batch 2: Transfer school root & invite & account ownership to the new Firebase UID
  const batch2 = writeBatch(db);
  batch2.update(doc(db, 'schools', schoolId), {
    ownerUid: newUser.uid,
    updatedAt: serverTimestamp(),
  });

  if (migration.joinCode) {
    try {
      const inviteSnap = await getDoc(doc(db, 'schoolInvites', migration.joinCode));
      if (inviteSnap.exists()) {
        batch2.update(doc(db, 'schoolInvites', migration.joinCode), {
          ownerUid: newUser.uid,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-fatal
    }
  }

  // Transfer ownerUid on all school appAccounts' salts & credentials so the new Firebase Admin owns every login lookup
  try {
    const accountsSnap = await getDocs(
      query(collection(db, 'schools', schoolId, 'appAccounts'), where('schoolId', '==', schoolId), limit(200))
    );
    for (const accDoc of accountsSnap.docs) {
      const acc = accDoc.data();
      const uKey = String(acc?.usernameKey || '');
      const cKey = String(acc?.credentialKey || '');
      if (accDoc.id === migration.adminAccountId) {
        batch2.update(accDoc.ref, {
          claimedByUid: newUser.uid,
          updatedAt: serverTimestamp(),
        });
      }
      if (uKey) {
        try {
          const sSnap = await getDoc(doc(db, 'accountSalts', uKey));
          if (sSnap.exists() && sSnap.data()?.schoolId === schoolId) {
            batch2.update(doc(db, 'accountSalts', uKey), {
              ownerUid: newUser.uid,
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // Non-fatal
        }
      }
      if (cKey) {
        try {
          const cSnap = await getDoc(doc(db, 'accountCredentials', cKey));
          if (cSnap.exists() && cSnap.data()?.schoolId === schoolId) {
            batch2.update(doc(db, 'accountCredentials', cKey), {
              ownerUid: newUser.uid,
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // Non-fatal
        }
      }
    }
  } catch {
    // Non-fatal
  }

  try {
    await batch2.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `schools/${schoolId}`);
  }

  // Push the complete snapshot from the old Firebase account into the school workspace under the new Firebase account
  await pushSchoolWorkspaceState(schoolId, migration.snapshotState);

  return await loadFullSchoolWorkspace(schoolId, newUser, {
    accountId: migration.adminAccountId,
    username: migration.adminUsername,
    displayName: migration.adminDisplayName,
    role: 'admin',
    linkedTeacherId: migration.adminLinkedTeacherId,
  });
}


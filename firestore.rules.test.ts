/**
 * Phase 0 Security Test Specification for Firestore Rules
 * Verifies the "Dirty Dozen" payloads against firestore.rules when run with @firebase/rules-unit-testing.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Shadow Field Injection on School Create',
    operation: 'create',
    path: 'schools/thcs-tan-loan',
    auth: { uid: 'uid_admin', email: 'admin@school.edu.vn', email_verified: true },
    payload: {
      schoolId: 'thcs-tan-loan',
      schoolName: 'THCS Tân Loan',
      ownerUid: 'uid_admin',
      joinCode: 'ABC123',
      ppctFileName: '',
      version: 1,
      roomConfig: {},
      isPremium: true, // Ghost field — MUST be rejected by keys().hasOnly()
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Self-Admin Escalation on School Join',
    operation: 'create',
    path: 'schools/thcs-tan-loan/members/uid_attacker',
    auth: { uid: 'uid_attacker', email: 'attacker@gmail.com', email_verified: true },
    payload: {
      uid: 'uid_attacker',
      schoolId: 'thcs-tan-loan',
      email: 'attacker@gmail.com',
      username: 'attacker@gmail.com',
      displayName: 'Attacker',
      role: 'admin', // Escalation — MUST be rejected
      linkedTeacherId: '',
      department: '',
      subject: 'Tin học',
      phone: '',
      status: 'active',
      joinCodeUsed: 'ABC123',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Invalid Join Code Spoofing',
    operation: 'create',
    path: 'schools/thcs-tan-loan/members/uid_attacker',
    auth: { uid: 'uid_attacker', email: 'attacker@gmail.com', email_verified: true },
    payload: {
      uid: 'uid_attacker',
      schoolId: 'thcs-tan-loan',
      email: 'attacker@gmail.com',
      username: 'attacker@gmail.com',
      displayName: 'Attacker',
      role: 'teacher',
      linkedTeacherId: '',
      department: '',
      subject: 'Tin học',
      phone: '',
      status: 'active',
      joinCodeUsed: 'WRONG9',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Unverified Email Spoofing as Bootstrapped Admin',
    operation: 'get',
    path: 'schools/thcs-tan-loan',
    auth: { uid: 'uid_spoof', email: 'trananh123k@gmail.com', email_verified: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'PII Cross-Member Read',
    operation: 'get',
    path: 'schools/thcs-tan-loan/members/uid_teacher_b',
    auth: { uid: 'uid_teacher_a', email: 'a@school.edu.vn', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Invite Code Collection Scraping (list)',
    operation: 'list',
    path: 'schoolInvites',
    auth: { uid: 'uid_attacker', email: 'attacker@gmail.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Path Variable ID Poisoning',
    operation: 'create',
    path: 'schools/invalid$school..id',
    auth: { uid: 'uid_admin', email: 'admin@school.edu.vn', email_verified: true },
    payload: { schoolId: 'invalid$school..id', schoolName: 'Bad' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Cross-Teacher Signature Tampering',
    operation: 'update',
    path: 'schools/thcs-tan-loan/teachers/gv_teacher_b',
    auth: { uid: 'uid_teacher_a', email: 'a@school.edu.vn', email_verified: true },
    payload: { signatureUrl: 'data:image/png;base64,fake' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Cross-Teacher Diary Tampering',
    operation: 'update',
    path: 'schools/thcs-tan-loan/teacherDiaries/gv_teacher_b',
    auth: { uid: 'uid_teacher_a', email: 'a@school.edu.vn', email_verified: true },
    payload: { entries: [] },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Non-Admin PPCT Modification',
    operation: 'update',
    path: 'schools/thcs-tan-loan/ppct/ppct_main',
    auth: { uid: 'uid_teacher_a', email: 'a@school.edu.vn', email_verified: true },
    payload: { fileName: 'hacked.xlsx', lessons: [] },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Immutable ownerUid Mutation on School Update',
    operation: 'update',
    path: 'schools/thcs-tan-loan',
    auth: { uid: 'uid_admin', email: 'admin@school.edu.vn', email_verified: true },
    payload: { ownerUid: 'uid_hijacker' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Member Self Role Promotion on Update',
    operation: 'update',
    path: 'schools/thcs-tan-loan/members/uid_teacher_a',
    auth: { uid: 'uid_teacher_a', email: 'a@school.edu.vn', email_verified: true },
    payload: { role: 'admin' },
    expected: 'PERMISSION_DENIED',
  },
];

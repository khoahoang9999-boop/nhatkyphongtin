export type CampusId = string;

export interface CampusConfig {
  id: CampusId;
  name: string;
  roomName: string;
  classRules: string; // VD: "6A-D, 7-9 A-C"
}

export interface PPCTLesson {
  id: string;
  grade?: number | string; // Khối (ví dụ 6, 7, 8, 9, 10, 11, 12)
  lessonNumber: number; // Tiết theo PPCT
  topicName: string; // Tên chủ đề / bài học
  lessonName: string; // Tên bài
  location?: string; // Địa điểm dạy học: Phòng tin học, Lớp học, v.v.
  isPractical?: boolean; // Là tiết thực hành
  note?: string; // Ghi chú
  duration?: number; // Số tiết của bài (vd 2 tiết)
  lessonOrderInTopic?: number; // Tiết thứ mấy trong bài (1 hay 2)
}

export interface LBGItem {
  id: string;
  week: number;
  dayOfWeek: string; // Thứ hai, Thứ ba...
  date: string; // DD/MM/YYYY
  period: number; // Tiết (1-5 buổi sáng, 1-5 buổi chiều)
  session?: 'Sáng' | 'Chiều'; // Buổi
  className: string; // Lớp (vd: 6A1, 10A2)
  subject: string; // Tin học
  ppctPeriod?: number; // Tiết PPCT
  lessonName: string; // Tên bài dạy
  location?: string; // Phòng tin học / Lớp học
  teacherName?: string;
  teacherId?: string;
  isPractical?: boolean; // Tiết thực hành
  campus?: CampusId; // Điểm trường
  notes?: string;
}

export interface DiaryEntry {
  id: string;
  week: number;
  dayOfWeek: string; // Thứ
  date: string; // Ngày/tháng/năm
  period: number | string; // Tiết PPCT hoặc Tiết TKB
  session: 'Sáng' | 'Chiều';
  className: string; // Lớp
  subject: string; // Môn học
  ppctPeriod: number | string; // Tiết theo PPCT
  lessonName: string; // Tên bài học / Bài thực hành
  equipmentUsed: string; // Thiết bị / Số lượng máy tính (vd: 24 bộ máy tính, Máy chiếu, Switch)
  roomConditionBefore: string; // Tình trạng phòng máy trước khi học
  roomConditionAfter: string; // Tình trạng phòng máy sau khi học
  teacherName: string; // Giáo viên giảng dạy
  teacherId?: string;
  teacherSignature?: string; // URL base64 chữ ký
  campus?: CampusId; // Điểm trường (tùy cấu hình từng trường)
  notes?: string;
}

export type TeacherEmploymentStatus = 'active' | 'transferred' | 'resigned' | 'retired';

export interface TeacherProfile {
  id: string;
  name: string;
  role?: string;
  department?: string;
  subject?: string;
  email?: string;
  phone?: string;
  status?: TeacherEmploymentStatus;
  lbgFileName: string | null;
  lbgItems: LBGItem[];
  signatureUrl: string | null;
  avatarUrl?: string | null;
}

export interface RoomConfig {
  schoolName: string; // Tên trường (vd: THCS & THPT ...)
  deptName: string; // Tổ chuyên môn (vd: Tổ Tin học - Công nghệ)
  roomName: string; // Phòng Tin học số 1 / Phòng máy 1
  academicYear: string; // 2025 - 2026
  semester: string; // Học kỳ I / Học kỳ II
  totalComputers: number; // Tổng số máy học sinh
  teacherInCharge: string; // Giáo viên 1 (Phụ trách phòng máy)
  secondTeacherName?: string; // Giáo viên 2
  startWeek?: number; // Tuần bắt đầu (vd: 1)
  endWeek?: number; // Tuần kết thúc (vd: 20 hoặc 35)
  hasMultipleCampuses?: boolean; // Trường có nhiều điểm trường hay không
  campuses?: CampusConfig[]; // Danh sách điểm trường khai báo linh hoạt
  tanLoanRoomName?: string; // Legacy: Tên phòng điểm chính Tân Loan
  vietThanhRoomName?: string; // Legacy: Tên phòng điểm Việt Thành
}

export interface DiaryArchiveRecord {
  id: string;
  title: string;
  archiveType: 'week' | 'month' | 'year' | 'custom';
  targetWeek?: number;
  targetMonth?: number;
  academicYear: string;
  semester: string;
  createdAt: string;
  entriesCount: number;
  practicalCount: number;
  roomConfig: RoomConfig;
  teacher1: TeacherProfile;
  teacher2: TeacherProfile;
  entries: DiaryEntry[];
  note?: string;
}

export type WorkspaceRole = 'admin' | 'teacher';

export interface SchoolMember {
  id: string;
  username: string;
  displayName: string;
  role: WorkspaceRole;
  linkedTeacherId?: string;
  department?: string;
  subject?: string;
  phone?: string;
  email?: string;
  status?: TeacherEmploymentStatus;
  avatarUrl?: string;
  createdAt: string;
}

export interface SchoolWorkspaceState {
  roomConfig: RoomConfig;
  ppctList: PPCTLesson[];
  ppctFileName: string | null;
  teachersRoster: TeacherProfile[];
  diaryEntries: DiaryEntry[];
}

export interface SchoolAuthSession {
  token: string;
  schoolId: string;
  schoolName: string;
  joinCode?: string;
  member: SchoolMember;
  members?: SchoolMember[];
  version: number;
  updatedAt?: string;
}


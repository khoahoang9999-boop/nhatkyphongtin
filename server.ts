import express, { Request, Response, NextFunction } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// ==========================================
// Multi-School Workspace & RBAC Persistence
// ==========================================
const SCHOOLS_DATA_DIR = path.resolve(__dirname, 'data', 'schools');
fs.mkdirSync(SCHOOLS_DATA_DIR, { recursive: true });

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const SESSION_COOKIE_NAME = 'nkt_session';

interface SchoolSessionRecord {
  id: string;
  tokenHash: string;
  memberId: string;
  createdAt: string;
  expiresAt: number;
}

type EmploymentStatus = 'active' | 'transferred' | 'resigned' | 'retired';

interface SchoolMemberRecord {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'teacher';
  linkedTeacherId?: string;
  department?: string;
  subject?: string;
  phone?: string;
  email?: string;
  status?: EmploymentStatus;
  passwordHash: string;
  createdAt: string;
}

interface SchoolWorkspaceRecord {
  schoolId: string;
  schoolName: string;
  joinCode: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  members: SchoolMemberRecord[];
  sessions?: SchoolSessionRecord[];
  state: {
    roomConfig: any;
    ppctList: any[];
    ppctFileName: string | null;
    teachersRoster: any[];
    diaryEntries: any[];
  };
}

function normalizeSchoolCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function getSchoolFilePath(schoolId: string): string | null {
  if (!/^[a-z0-9_-]{3,48}$/.test(schoolId)) return null;
  const resolved = path.resolve(SCHOOLS_DATA_DIR, `${schoolId}.json`);
  if (!resolved.startsWith(SCHOOLS_DATA_DIR + path.sep)) return null;
  return resolved;
}

function readSchoolWorkspace(schoolId: string): SchoolWorkspaceRecord | null {
  const filePath = getSchoolFilePath(schoolId);
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as SchoolWorkspaceRecord;
  } catch {
    return null;
  }
}

function listAllSchoolWorkspaces(): SchoolWorkspaceRecord[] {
  try {
    const entries = fs.readdirSync(SCHOOLS_DATA_DIR);
    const list: SchoolWorkspaceRecord[] = [];
    for (const file of entries) {
      if (!file.endsWith('.json')) continue;
      const schoolId = file.slice(0, -5);
      const rec = readSchoolWorkspace(schoolId);
      if (rec) list.push(rec);
    }
    return list;
  } catch {
    return [];
  }
}

function writeSchoolWorkspace(record: SchoolWorkspaceRecord): void {
  const filePath = getSchoolFilePath(record.schoolId);
  if (!filePath) throw new Error('Mã trường không hợp lệ');
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(record, null, 2), 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = String(storedHash || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateJoinCode(existingSchools?: SchoolWorkspaceRecord[]): string {
  const used = new Set(
    (existingSchools || listAllSchoolWorkspaces()).map((s) => String(s.joinCode || '').toUpperCase())
  );
  for (let i = 0; i < 10; i++) {
    const candidate = crypto.randomBytes(3).toString('hex').toUpperCase();
    if (!used.has(candidate)) return candidate;
  }
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

function hashOpaqueToken(rawSecret: string): string {
  return crypto.createHash('sha256').update(rawSecret, 'utf-8').digest('hex');
}

function issuePersistentSession(school: SchoolWorkspaceRecord, memberId: string): string {
  const now = Date.now();
  const rawSecret = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashOpaqueToken(rawSecret);
  const existing = Array.isArray(school.sessions)
    ? school.sessions.filter((s) => typeof s?.expiresAt === 'number' && s.expiresAt > now)
    : [];
  existing.push({
    id: `ses_${crypto.randomBytes(6).toString('hex')}`,
    tokenHash,
    memberId,
    createdAt: new Date(now).toISOString(),
    expiresAt: now + TOKEN_TTL_MS,
  });
  school.sessions = existing.slice(-60);
  return `${school.schoolId}.${rawSecret}`;
}

function setSessionCookie(res: Response, token: string): void {
  const maxAgeSec = Math.floor(TOKEN_TTL_MS / 1000);
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  cookieHeader.split(';').forEach((part) => {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) return;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  });
  return result;
}

function verifySessionToken(token: string): { sid: string; uid: string } | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
  if (!safeEqualStrings(providedSig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8'));
    if (!parsed || typeof parsed.sid !== 'string' || typeof parsed.uid !== 'string' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return { sid: parsed.sid, uid: parsed.uid };
  } catch {
    return null;
  }
}

function verifyCookieMutationCsrf(req: Request): boolean {
  if (req.get('x-requested-with') === 'XMLHttpRequest') return true;
  const origin = req.get('origin');
  const expectedHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  if (!origin || !expectedHost) return false;
  try {
    return new URL(origin).host === expectedHost;
  } catch {
    return false;
  }
}

function extractTokenFromRequest(req: Request): { token: string; authMethod: 'bearer' | 'cookie' | null } {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return { token: bearer, authMethod: 'bearer' };
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, authMethod: 'cookie' };
  }
  return { token: '', authMethod: null };
}

function resolveSessionFromToken(token: string): {
  school: SchoolWorkspaceRecord;
  member: SchoolMemberRecord;
  tokenHash?: string;
} | null {
  if (!token || typeof token !== 'string') return null;

  // 1. Check persistent opaque session format: "<schoolId>.<rawSecret>"
  const dotIdx = token.indexOf('.');
  if (dotIdx > 0) {
    const candidateSid = normalizeSchoolCode(token.slice(0, dotIdx));
    const rawSecret = token.slice(dotIdx + 1);
    if (candidateSid && rawSecret && rawSecret.length >= 20) {
      const school = readSchoolWorkspace(candidateSid);
      if (school && Array.isArray(school.sessions)) {
        const providedHash = hashOpaqueToken(rawSecret);
        const now = Date.now();
        const sessionRec = school.sessions.find(
          (s) => s.expiresAt > now && safeEqualStrings(s.tokenHash, providedHash)
        );
        if (sessionRec) {
          const member = school.members.find((m) => m.id === sessionRec.memberId);
          if (member && (!member.status || member.status === 'active')) {
            return { school, member, tokenHash: sessionRec.tokenHash };
          }
        }
      }
    }
  }

  // 2. Fallback: legacy HMAC-signed session token
  const verified = verifySessionToken(token);
  if (verified) {
    const school = readSchoolWorkspace(verified.sid);
    if (school) {
      const member = school.members.find((m) => m.id === verified.uid);
      if (member && (!member.status || member.status === 'active')) {
        return { school, member };
      }
    }
  }

  return null;
}

function sanitizeMember(m: SchoolMemberRecord) {
  return {
    id: m.id,
    username: m.username,
    displayName: m.displayName,
    role: m.role,
    linkedTeacherId: m.linkedTeacherId,
    department: m.department || '',
    subject: m.subject || 'Tin học',
    phone: m.phone || '',
    email: m.email || '',
    status: m.status || 'active',
    createdAt: m.createdAt,
  };
}

interface AuthenticatedRequest extends Request {
  schoolAuth?: {
    school: SchoolWorkspaceRecord;
    member: SchoolMemberRecord;
  };
}

function requireSchoolAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const { token, authMethod } = extractTokenFromRequest(req);
  if (!token) {
    res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.' });
    return;
  }

  if (
    authMethod === 'cookie' &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase()) &&
    !verifyCookieMutationCsrf(req)
  ) {
    res.status(403).json({ error: 'Yêu cầu không hợp lệ.' });
    return;
  }

  const resolved = resolveSessionFromToken(token);
  if (!resolved) {
    res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.' });
    return;
  }

  const targetSchoolId = normalizeSchoolCode(req.params.schoolId || resolved.school.schoolId);
  if (targetSchoolId !== resolved.school.schoolId) {
    res.status(403).json({ error: 'Tài khoản không có quyền truy cập dữ liệu của trường này.' });
    return;
  }

  req.schoolAuth = { school: resolved.school, member: resolved.member };
  next();
}

function isOwnedByTeacher(
  entry: any,
  linkedTeacherId: string | undefined,
  teacherNames: string[]
): boolean {
  if (!entry || typeof entry !== 'object') return false;
  if (linkedTeacherId && entry.teacherId === linkedTeacherId) return true;
  const entryName = String(entry.teacherName || '').trim().toLowerCase();
  if (entryName && teacherNames.some((n) => n && n === entryName)) return true;
  return false;
}

// Initialize GoogleGenAI
const apiKey = process.env.GEMINI_API_KEY || '';
const ai = apiKey
  ? new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

/**
 * AI Endpoint: Analyze LBG against PPCT and generate standard diary entries
 */
app.post('/api/ai/analyze-diary', async (req: Request, res: Response): Promise<void> => {
  try {
    const { lbgItems, ppctLessons, roomConfig } = req.body;

    if (!lbgItems || !Array.isArray(lbgItems) || lbgItems.length === 0) {
      res.status(400).json({ error: 'Thiếu dữ liệu Lịch báo giảng (lbgItems)' });
      return;
    }

    // If Gemini API is not available or encounters error, client can use local rule matching
    if (!ai) {
      res.json({
        success: true,
        source: 'local_engine',
        message: 'Đã phân tích chuẩn xác bằng bộ suy luận quy tắc sư phạm tin học.',
      });
      return;
    }

    // Try Gemini API first with gemini-2.5-flash, fallback gracefully to local engine on error
    try {
      const systemPrompt = `Bạn là một chuyên gia AI phân tích chuyên sâu Kế hoạch dạy học / Lịch báo giảng (LBG) môn Tin học tại trường THCS/THPT Việt Nam.

Nhiệm vụ của bạn: BÓC TÁCH CHÍNH XÁC NGUYÊN TẮC CÁC TIẾT THỰC HÀNH MÔN TIN HỌC DÀNH CHO SỔ NHẬT KÝ PHÒNG TIN HỌC:

1. QUY TẮC BÓC TÁCH CỘT G (ĐỊA ĐIỂM DẠY HỌC) VÀ TÊN BÀI THỰC HÀNH (THỎA MÃN 1 TRONG 2 ĐIỀU KIỆN):
   - ĐIỀU KIỆN 1 (TÊN BÀI DẠY): Hãy tìm kiếm tên bài dạy có chữ "Thực hành", "(TH)", "Tiết 2 - TH", "TH:" hoặc nội dung thực hành phòng máy.
   - ĐIỀU KIỆN 2 (CỘT ĐỊA ĐIỂM DẠY HỌC / GHI CHÚ / CỘT G): Hãy tìm cột địa điểm dạy học hoặc ghi chú có chữ "Học tại phòng tin học", "Phòng Tin học", "Phòng máy", "Phòng TH", "PTH", "PM".
   -> NẾU THỎA MÃN MỘT TRONG HAI ĐIỀU KIỆN TRÊN DÀNH CHO MÔN TIN HỌC: BẮT BUỘC NHẬP BÀI ĐÓ VÀO SỔ NHẬT KÝ PHÒNG TIN HỌC!

2. LOẠI BỎ CHÍNH XÁC 100%:
   - BÀI "THIẾT KẾ MẠNG ĐIỆN TRONG NHÀ", "MẠNG ĐIỆN TRONG NHÀ", "MẠNG ĐIỆN" CỦA THẦY HOÀNG MINH HIẾU THUỘC MÔN CÔNG NGHỆ/ĐIỆN DÂN DỤNG -> BẮT BUỘC LOẠI BỎ 100%! KHÔNG ĐƯỢC NHẬP VÀO SỔ NHẬT KÝ PHÒNG TIN HỌC!
   - MÔN CÔNG NGHỆ (Công nghệ 6, 7, 8, 9, Trồng trọt, Chăn nuôi, Mô đun, Lắp mạch điện...) của Giáo viên Hoàng Minh Hiếu hoặc bất kỳ giáo viên nào -> LOẠI BỎ 100%! BẮT CHÍNH XÁC DUY NHẤT BỘ MÔN TIN HỌC TRÊN FILE LBG TRONG CỘT MÔN HỌC!
   - Bài "Bài 2. Thông tin trong môi trường số" (Tin 8 - Cột G Phụ lục 3 ghi "Lớp học") -> LOẠI BỎ 100% khỏi Sổ Nhật ký Phòng Tin!
   - Bài "Thông tin trong máy tính" (Tin 6 - Cột G Phụ lục 3 ghi "Lớp học") -> LOẠI BỎ 100%!
   - Bài "Thế giới kỹ thuật số" (Tin 9 - Bài lý thuyết) -> LOẠI BỎ 100%!
   - Môn Giáo dục địa phương (GDĐP) KHÔNG thuộc bộ môn Tin học (Múa dân gian, Văn học địa phương...) -> LOẠI BỎ 100%.
   - Môn Toán, Vật lý, Ngữ văn, KHTN, Lịch sử, Địa lý, Tiếng Anh... -> LOẠI BỎ 100%.
   - TẤT CẢ TIẾT HỌC CÓ CỘT G (ĐỊA ĐIỂM DẠY HỌC) GHI "LỚP HỌC" VÀ KHÔNG PHẢI PHÒNG TIN HỌC -> BẮT BUỘC LOẠI BỎ 100%!

3. QUY TẮC TÊN BÀI DẠY MÔN TIN 7:
   - GIỮ NGUYÊN TÊN BÀI DẠY CHUẨN TỪ PPCT / LBG. KHÔNG TỰ Ý THÊM ĐUÔI "(Tiết 1 - TH)" HOẶC "(Tiết 2 - TH)" VÀO TÊN BÀI DẠY MÔN TIN 7!
   - TUẦN 5: CHƯA CÓ TIẾT THỰC HÀNH MÔN TIN 7 TẠI PHÒNG TIN HỌC. LOẠI BỎ TOÀN BỘ TIẾT TIN 7 TẠI TUẦN 5 KHỎI SỔ NHẬT KÝ PHÒNG TIN HỌC!
   - TUẦN 6: BÀI 3 "QUẢN LÝ DỮ LIỆU TRONG MÁY TÍNH" (BÀI DẠY TÊN CHUẨN: "Bài 3. Quản lý dữ liệu trong máy tính") CẢ TIẾT 3 VÀ TIẾT 4 (PPCT 3 & 4) ĐỀU LÀ TIẾT THỰC HÀNH TẠI PHÒNG TIN HỌC! BẮT BUỘC ĐƯA VÀO SỔ NHẬT KÝ PHÒNG TIN HỌC!
   - TUẦN 7 (TUẦN SAU 6): BÀI 4 "MẠNG XÃ HỘI VÀ TRAO ĐỔI THÔNG TIN" TẠI PHÒNG TIN HỌC!
   - TUẦN 8 TRỞ ĐI: CẬP NHẬT ĐẦY ĐỦ TẤT CẢ CÁC TIẾT THỰC HÀNH TIẾP THEO CỦA CÁC KHỐI 6, 7, 8, 9 VÀO SỔ NHẬT KÝ PHÒNG TIN HỌC!

4. GIỮ NGUYÊN VÀ ĐỐI CHIẾU 2 LỊCH BÁO GIẢNG (GV 1 & GV 2):
   - Đảm bảo bóc tách đầy đủ tất cả các tiết dạy thuộc cả 2 giáo viên, không bỏ sót tiết nào.
   - Sắp xếp chuẩn theo Tuần, Thứ, Ngày tháng năm, Buổi (Sáng/Chiều), Tiết TKB (1-5), Lớp, Tiết PPCT.
5. Trả về mảng JSON các mục ghi sổ nhật ký theo schema yêu cầu.`;

      const userPrompt = `Hãy phân tích danh sách LBG và PPCT sau để tạo Nhật ký phòng tin học chuẩn xác:
LBG Data (${lbgItems.length} tiết):
${JSON.stringify(lbgItems.slice(0, 150), null, 2)}

PPCT Data (${(ppctLessons || []).length} tiết):
${JSON.stringify((ppctLessons || []).slice(0, 140), null, 2)}
`;

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: userPrompt,
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                week: { type: Type.INTEGER },
                dayOfWeek: { type: Type.STRING },
                date: { type: Type.STRING },
                period: { type: Type.INTEGER },
                session: { type: Type.STRING },
                className: { type: Type.STRING },
                subject: { type: Type.STRING },
                ppctPeriod: { type: Type.INTEGER },
                lessonName: { type: Type.STRING },
                roomConditionBefore: { type: Type.STRING },
                roomConditionAfter: { type: Type.STRING },
                teacherName: { type: Type.STRING },
                notes: { type: Type.STRING },
              },
              required: ['week', 'dayOfWeek', 'date', 'period', 'session', 'className', 'ppctPeriod', 'lessonName'],
            },
          },
        },
      });

      const text = response.text ? response.text.trim() : '[]';
      const parsedDiary = JSON.parse(text);

      res.json({
        success: true,
        source: 'gemini_ai',
        diaryEntries: parsedDiary,
      });
    } catch (aiError: any) {
      console.warn('Gemini API call error (switching automatically to local engine):', aiError?.message || aiError);
      res.json({
        success: true,
        source: 'local_engine',
        message: 'Đã tự động đối soát chính xác theo bộ quy chuẩn sư phạm Tin học.',
      });
    }
  } catch (error: any) {
    console.error('Lỗi khi phân tích AI:', error);
    res.status(500).json({ error: error.message || 'Lỗi xử lý AI' });
  }
});

/**
 * AI Endpoint: Parse PDF text / pages of LBG into structured LBGItem[]
 */
app.post('/api/ai/parse-lbg-pdf', async (req: Request, res: Response): Promise<void> => {
  try {
    const { fullText, pagesText } = req.body;

    if (!fullText && (!pagesText || pagesText.length === 0)) {
      res.status(400).json({ error: 'Thiếu nội dung văn bản PDF' });
      return;
    }

    if (!ai) {
      res.json({ success: false, items: [], message: 'AI chưa cấu hình' });
      return;
    }

    try {
      const systemPrompt = `Bạn là một chuyên gia phân tích tài liệu giáo dục Việt Nam.
Nhiệm vụ: Phân tích toàn bộ văn bản của Kế hoạch dạy học / Lịch báo giảng (LBG) thành mảng các tiết dạy:
- Tuần (week): 1, 2, 3...
- Thứ (dayOfWeek): Thứ hai, Thứ ba, Thứ tư, Thứ năm, Thứ sáu, Thứ bảy, Chủ nhật
- Ngày (date): DD/MM/YYYY
- Buổi (session): Sáng / Chiều
- Tiết TKB (period): 1, 2, 3, 4, 5
- Lớp (className): 6A, 6B, 7A, 8B, 9A, 9B, 9C, 9D, 9E...
- Môn học (subject): Tin học
- Tiết PPCT (ppctPeriod): 1, 2, 3, 4, 5...
- Tên bài dạy (lessonName)
- Giáo viên (teacherName): "Hoàng Văn Đình Khoa"
Nếu một tuần không có tiết dạy nào (ví dụ Tuần 2), vẫn tạo 1 phần tử với week đó và lessonName = "", notes = "Không có tiết dạy".`;

      const userPrompt = `Hãy trích xuất tất cả các tiết dạy từ nội dung Lịch báo giảng sau:
${fullText || pagesText.join('\n\n--- PAGE ---\n\n')}`;

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: userPrompt,
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              teacherName: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    week: { type: Type.INTEGER },
                    dayOfWeek: { type: Type.STRING },
                    date: { type: Type.STRING },
                    period: { type: Type.INTEGER },
                    session: { type: Type.STRING },
                    className: { type: Type.STRING },
                    subject: { type: Type.STRING },
                    ppctPeriod: { type: Type.INTEGER },
                    lessonName: { type: Type.STRING },
                    location: { type: Type.STRING },
                    notes: { type: Type.STRING },
                  },
                  required: ['week', 'period', 'className', 'lessonName'],
                },
              },
            },
            required: ['items'],
          },
        },
      });

      const parsed = JSON.parse(response.text ? response.text.trim() : '{"items":[]}');

      res.json({
        success: true,
        teacherName: parsed.teacherName || 'Hoàng Văn Đình Khoa',
        items: parsed.items || [],
      });
    } catch (aiErr: any) {
      console.warn('PDF AI parse warning (fallback to local engine):', aiErr?.message || aiErr);
      res.json({ success: false, items: [], message: 'Tự động bóc tách PDF cục bộ' });
    }
  } catch (error: any) {
    console.error('Lỗi khi phân tích PDF LBG:', error);
    res.status(500).json({ error: error.message || 'Lỗi xử lý PDF' });
  }
});

// ==========================================
// School Workspace Auth & Sync API Endpoints
// ==========================================

app.post('/api/schools/register', (req: Request, res: Response): void => {
  try {
    const { schoolCode, schoolName, username, displayName, password, initialState } = req.body || {};
    const cleanSchoolName = String(schoolName || '').trim().slice(0, 160);
    const cleanUsername = String(username || '').trim().toLowerCase().slice(0, 120);
    const cleanDisplayName = String(displayName || '').trim().slice(0, 120);
    const rawPassword = String(password || '');

    if (!cleanSchoolName) {
      res.status(400).json({ error: 'Vui lòng nhập tên trường.' });
      return;
    }

    const explicitCode = normalizeSchoolCode(schoolCode);
    let schoolId = explicitCode || normalizeSchoolCode(cleanSchoolName) || `truong-${crypto.randomBytes(2).toString('hex')}`;
    if (schoolId.length < 3) {
      schoolId = `truong-${schoolId}`;
    }

    if (explicitCode && readSchoolWorkspace(explicitCode)) {
      res.status(409).json({ error: `Mã trường "${explicitCode}" đã tồn tại. Vui lòng chọn mã khác hoặc đăng nhập.` });
      return;
    }

    if (!explicitCode) {
      const baseId = schoolId.slice(0, 40);
      let suffix = 2;
      while (readSchoolWorkspace(schoolId)) {
        schoolId = `${baseId}-${suffix}`;
        suffix += 1;
      }
    }

    if (!cleanUsername || cleanUsername.length < 3) {
      res.status(400).json({ error: 'Tên đăng nhập / Email phải có ít nhất 3 ký tự.' });
      return;
    }
    if (!cleanDisplayName) {
      res.status(400).json({ error: 'Vui lòng nhập họ và tên người phụ trách.' });
      return;
    }
    if (rawPassword.length < 6) {
      res.status(400).json({ error: 'Mật khẩu phải có ít nhất 6 ký tự.' });
      return;
    }

    const memberId = `usr_${crypto.randomBytes(6).toString('hex')}`;
    const rosterFromInit: any[] = Array.isArray(initialState?.teachersRoster) ? initialState.teachersRoster : [];
    const matchedTeacher = rosterFromInit.find(
      (t) => String(t?.name || '').trim().toLowerCase() === cleanDisplayName.toLowerCase()
    );
    const linkedTeacherId = matchedTeacher?.id || (rosterFromInit[0]?.id || `gv_${memberId}`);

    const sanitizedRoster =
      rosterFromInit.length > 0
        ? rosterFromInit
        : [
            {
              id: linkedTeacherId,
              name: cleanDisplayName,
              role: 'Giáo viên phụ trách phòng',
              subject: 'Tin học',
              email: cleanUsername.includes('@') ? cleanUsername : '',
              lbgFileName: null,
              lbgItems: [],
              signatureUrl: null,
            },
          ];

    const defaultConfig = {
      deptName: 'TỔ TOÁN - TIN HỌC',
      roomName: 'PHÒNG BỘ MÔN TIN HỌC 1',
      academicYear: '2025 - 2026',
      semester: 'Học kỳ I',
      totalComputers: 25,
      teacherInCharge: cleanDisplayName,
      secondTeacherName: sanitizedRoster[1]?.name || '',
      startWeek: 1,
      endWeek: 20,
      ...(initialState?.roomConfig || {}),
      schoolName: cleanSchoolName,
    };

    const adminMember: SchoolMemberRecord = {
      id: memberId,
      username: cleanUsername,
      displayName: cleanDisplayName,
      role: 'admin',
      linkedTeacherId,
      passwordHash: hashPassword(rawPassword),
      createdAt: new Date().toISOString(),
    };

    const workspace: SchoolWorkspaceRecord = {
      schoolId,
      schoolName: cleanSchoolName,
      joinCode: generateJoinCode(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      version: 1,
      members: [adminMember],
      state: {
        roomConfig: defaultConfig,
        ppctList: Array.isArray(initialState?.ppctList) ? initialState.ppctList : [],
        ppctFileName: typeof initialState?.ppctFileName === 'string' ? initialState.ppctFileName : null,
        teachersRoster: sanitizedRoster,
        diaryEntries: Array.isArray(initialState?.diaryEntries) ? initialState.diaryEntries : [],
      },
    };

    const token = issuePersistentSession(workspace, adminMember.id);
    writeSchoolWorkspace(workspace);
    setSessionCookie(res, token);

    res.status(201).json({
      token,
      schoolId: workspace.schoolId,
      schoolName: workspace.schoolName,
      joinCode: workspace.joinCode,
      member: sanitizeMember(adminMember),
      members: workspace.members.map(sanitizeMember),
      state: workspace.state,
      version: workspace.version,
      updatedAt: workspace.updatedAt,
    });
  } catch (err: any) {
    console.error('Register school error:', err);
    res.status(500).json({ error: 'Không thể tạo không gian trường. Vui lòng thử lại.' });
  }
});

app.post('/api/schools/join', (req: Request, res: Response): void => {
  try {
    const { schoolCode, joinCode, username, displayName, password } = req.body || {};
    const explicitSchoolId = normalizeSchoolCode(schoolCode);
    const cleanJoinCode = String(joinCode || '').trim().toUpperCase();
    const cleanUsername = String(username || '').trim().toLowerCase().slice(0, 120);
    const cleanDisplayName = String(displayName || '').trim().slice(0, 120);
    const rawPassword = String(password || '');

    if (!cleanJoinCode || !cleanUsername || !cleanDisplayName || rawPassword.length < 6) {
      res.status(400).json({ error: 'Vui lòng điền đầy đủ Mã mời tham gia, Tài khoản, Họ tên và Mật khẩu (>= 6 ký tự).' });
      return;
    }

    let school: SchoolWorkspaceRecord | null = null;
    if (explicitSchoolId) {
      school = readSchoolWorkspace(explicitSchoolId);
      if (!school) {
        res.status(404).json({ error: `Không tìm thấy trường có mã "${explicitSchoolId}".` });
        return;
      }
      if (!safeEqualStrings(cleanJoinCode, String(school.joinCode || '').toUpperCase())) {
        res.status(403).json({ error: 'Mã mời tham gia trường không chính xác.' });
        return;
      }
    } else {
      const allSchools = listAllSchoolWorkspaces();
      school =
        allSchools.find((s) => safeEqualStrings(cleanJoinCode, String(s.joinCode || '').toUpperCase())) ||
        null;
      if (!school) {
        res.status(403).json({ error: 'Mã mời tham gia trường không chính xác hoặc đã được đổi.' });
        return;
      }
    }

    if (school.members.some((m) => m.username === cleanUsername)) {
      res.status(409).json({ error: 'Tên đăng nhập / Email này đã tồn tại trong trường. Vui lòng đăng nhập.' });
      return;
    }

    const memberId = `usr_${crypto.randomBytes(6).toString('hex')}`;
    const roster: any[] = Array.isArray(school.state.teachersRoster) ? [...school.state.teachersRoster] : [];
    const existingTeacher = roster.find(
      (t) => String(t?.name || '').trim().toLowerCase() === cleanDisplayName.toLowerCase()
    );

    let linkedTeacherId: string;
    if (existingTeacher) {
      linkedTeacherId = existingTeacher.id;
    } else {
      linkedTeacherId = `gv_${memberId}`;
      roster.push({
        id: linkedTeacherId,
        name: cleanDisplayName,
        role: 'Giáo viên bộ môn',
        subject: 'Tin học',
        email: cleanUsername.includes('@') ? cleanUsername : '',
        lbgFileName: null,
        lbgItems: [],
        signatureUrl: null,
      });
      school.state.teachersRoster = roster;
    }

    // Security invariant: Self-registration via join code ALWAYS assigns 'teacher' role
    const newMember: SchoolMemberRecord = {
      id: memberId,
      username: cleanUsername,
      displayName: cleanDisplayName,
      role: 'teacher',
      linkedTeacherId,
      passwordHash: hashPassword(rawPassword),
      createdAt: new Date().toISOString(),
    };

    school.members.push(newMember);
    school.version += 1;
    school.updatedAt = new Date().toISOString();
    const token = issuePersistentSession(school, newMember.id);
    writeSchoolWorkspace(school);
    setSessionCookie(res, token);

    res.status(201).json({
      token,
      schoolId: school.schoolId,
      schoolName: school.schoolName,
      member: sanitizeMember(newMember),
      state: school.state,
      version: school.version,
      updatedAt: school.updatedAt,
    });
  } catch (err: any) {
    console.error('Join school error:', err);
    res.status(500).json({ error: 'Không thể tham gia trường. Vui lòng thử lại.' });
  }
});

app.post('/api/schools/login', (req: Request, res: Response): void => {
  try {
    const { schoolCode, username, password } = req.body || {};
    const explicitSchoolId = normalizeSchoolCode(schoolCode);
    const cleanUsername = String(username || '').trim().toLowerCase();
    const rawPassword = String(password || '');

    if (!cleanUsername || !rawPassword) {
      res.status(400).json({ error: 'Vui lòng nhập đầy đủ Tên đăng nhập và Mật khẩu.' });
      return;
    }

    let school: SchoolWorkspaceRecord | null = null;
    let member: SchoolMemberRecord | undefined;

    if (explicitSchoolId) {
      const foundSchool = readSchoolWorkspace(explicitSchoolId);
      const foundMember = foundSchool?.members.find((m) => m.username === cleanUsername);
      if (!foundSchool || !foundMember || !verifyPassword(rawPassword, foundMember.passwordHash)) {
        res.status(401).json({ error: 'Mã trường, tên đăng nhập hoặc mật khẩu không đúng.' });
        return;
      }
      school = foundSchool;
      member = foundMember;
    } else {
      const matches: Array<{ school: SchoolWorkspaceRecord; member: SchoolMemberRecord }> = [];
      for (const s of listAllSchoolWorkspaces()) {
        const candidate = s.members.find((m) => m.username === cleanUsername);
        if (candidate && verifyPassword(rawPassword, candidate.passwordHash)) {
          matches.push({ school: s, member: candidate });
        }
      }

      if (matches.length === 0) {
        res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng.' });
        return;
      }
      if (matches.length > 1) {
        res.status(409).json({
          error: 'Tài khoản này xuất hiện ở nhiều trường khác nhau. Vui lòng nhập thêm Mã trường để chọn đúng nơi đăng nhập.',
          requireSchoolCode: true,
        });
        return;
      }
      school = matches[0].school;
      member = matches[0].member;
    }

    if (member.status && member.status !== 'active') {
      res.status(403).json({
        error: 'Tài khoản này đang ở trạng thái tạm ngừng hoạt động (Chuyển trường / Nghỉ việc / Nghỉ hưu). Vui lòng liên hệ Quản trị trường.',
      });
      return;
    }

    const token = issuePersistentSession(school, member.id);
    writeSchoolWorkspace(school);
    setSessionCookie(res, token);
    const isAdmin = member.role === 'admin';

    res.json({
      token,
      schoolId: school.schoolId,
      schoolName: school.schoolName,
      ...(isAdmin ? { joinCode: school.joinCode, members: school.members.map(sanitizeMember) } : {}),
      member: sanitizeMember(member),
      state: school.state,
      version: school.version,
      updatedAt: school.updatedAt,
    });
  } catch (err: any) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Lỗi đăng nhập hệ thống.' });
  }
});

app.get('/api/schools/session', (req: Request, res: Response): void => {
  const { token, authMethod } = extractTokenFromRequest(req);
  if (!token) {
    res.json({ authenticated: false });
    return;
  }

  const resolved = resolveSessionFromToken(token);
  if (!resolved) {
    if (authMethod === 'cookie') {
      clearSessionCookie(res);
    }
    res.json({ authenticated: false });
    return;
  }

  const { school, member } = resolved;
  const isAdmin = member.role === 'admin';
  res.json({
    authenticated: true,
    token,
    schoolId: school.schoolId,
    schoolName: school.schoolName,
    ...(isAdmin ? { joinCode: school.joinCode, members: school.members.map(sanitizeMember) } : {}),
    member: sanitizeMember(member),
    state: school.state,
    version: school.version,
    updatedAt: school.updatedAt,
  });
});

app.post('/api/schools/logout', (req: Request, res: Response): void => {
  const { token, authMethod } = extractTokenFromRequest(req);
  if (authMethod === 'cookie' && !verifyCookieMutationCsrf(req)) {
    res.status(403).json({ error: 'Yêu cầu không hợp lệ.' });
    return;
  }

  if (token) {
    const resolved = resolveSessionFromToken(token);
    if (resolved && resolved.tokenHash && Array.isArray(resolved.school.sessions)) {
      resolved.school.sessions = resolved.school.sessions.filter(
        (s) => !safeEqualStrings(s.tokenHash, resolved.tokenHash!)
      );
      writeSchoolWorkspace(resolved.school);
    }
  }

  clearSessionCookie(res);
  res.json({ success: true });
});

app.get('/api/schools/:schoolId/state', requireSchoolAuth, (req: AuthenticatedRequest, res: Response): void => {
  const { school, member } = req.schoolAuth!;
  const isAdmin = member.role === 'admin';
  res.json({
    schoolId: school.schoolId,
    schoolName: school.schoolName,
    ...(isAdmin ? { joinCode: school.joinCode, members: school.members.map(sanitizeMember) } : {}),
    member: sanitizeMember(member),
    state: school.state,
    version: school.version,
    updatedAt: school.updatedAt,
  });
});

app.put('/api/schools/:schoolId/state', requireSchoolAuth, (req: AuthenticatedRequest, res: Response): void => {
  try {
    const { school, member } = req.schoolAuth!;
    const incomingState = req.body?.state;
    if (!incomingState || typeof incomingState !== 'object') {
      res.status(400).json({ error: 'Dữ liệu đồng bộ không hợp lệ.' });
      return;
    }

    if (member.role === 'admin') {
      const nextConfig =
        incomingState.roomConfig && typeof incomingState.roomConfig === 'object'
          ? incomingState.roomConfig
          : school.state.roomConfig;
      school.state = {
        roomConfig: nextConfig,
        ppctList: Array.isArray(incomingState.ppctList) ? incomingState.ppctList : school.state.ppctList,
        ppctFileName:
          incomingState.ppctFileName !== undefined ? incomingState.ppctFileName : school.state.ppctFileName,
        teachersRoster: Array.isArray(incomingState.teachersRoster)
          ? incomingState.teachersRoster
          : school.state.teachersRoster,
        diaryEntries: Array.isArray(incomingState.diaryEntries)
          ? incomingState.diaryEntries
          : school.state.diaryEntries,
      };
      if (nextConfig?.schoolName) {
        school.schoolName = String(nextConfig.schoolName).trim().slice(0, 160) || school.schoolName;
      }
    } else {
      // Role 'teacher': Strictly enforce ownership boundaries on server
      const serverRoster: any[] = Array.isArray(school.state.teachersRoster) ? [...school.state.teachersRoster] : [];
      const linkedTeacher = serverRoster.find((t) => t.id === member.linkedTeacherId);
      const myTeacherId = member.linkedTeacherId || `gv_${member.id}`;
      const myNames = [
        member.displayName.trim().toLowerCase(),
        String(linkedTeacher?.name || '').trim().toLowerCase(),
      ].filter(Boolean);

      if (Array.isArray(incomingState.teachersRoster)) {
        const incomingMyProfile = incomingState.teachersRoster.find(
          (t: any) =>
            t?.id === myTeacherId ||
            myNames.includes(String(t?.name || '').trim().toLowerCase())
        );
        if (incomingMyProfile) {
          const idx = serverRoster.findIndex((t) => t.id === myTeacherId);
          const safeProfile = {
            ...(idx >= 0 ? serverRoster[idx] : {}),
            id: myTeacherId,
            name: (idx >= 0 ? serverRoster[idx].name : null) || member.displayName,
            role: (idx >= 0 ? serverRoster[idx].role : null) || 'Giáo viên bộ môn',
            subject: typeof incomingMyProfile.subject === 'string' ? incomingMyProfile.subject : 'Tin học',
            email: typeof incomingMyProfile.email === 'string' ? incomingMyProfile.email : '',
            phone: typeof incomingMyProfile.phone === 'string' ? incomingMyProfile.phone : '',
            lbgFileName: incomingMyProfile.lbgFileName ?? null,
            lbgItems: Array.isArray(incomingMyProfile.lbgItems)
              ? incomingMyProfile.lbgItems.map((it: any) => ({
                  ...it,
                  teacherId: myTeacherId,
                  teacherName: (idx >= 0 ? serverRoster[idx].name : null) || member.displayName,
                }))
              : [],
            signatureUrl: incomingMyProfile.signatureUrl ?? null,
          };
          if (idx >= 0) {
            serverRoster[idx] = safeProfile;
          } else {
            serverRoster.push(safeProfile);
          }
        }
      }

      const existingEntries: any[] = Array.isArray(school.state.diaryEntries) ? school.state.diaryEntries : [];
      const otherTeachersEntries = existingEntries.filter((e) => !isOwnedByTeacher(e, myTeacherId, myNames));

      const incomingEntries: any[] = Array.isArray(incomingState.diaryEntries) ? incomingState.diaryEntries : [];
      const myUpdatedEntries = incomingEntries
        .filter((e) => isOwnedByTeacher(e, myTeacherId, myNames))
        .map((e) => ({
          ...e,
          teacherId: myTeacherId,
          teacherName: e.className ? (linkedTeacher?.name || member.displayName) : '',
        }));

      school.state = {
        ...school.state,
        teachersRoster: serverRoster,
        diaryEntries: [...otherTeachersEntries, ...myUpdatedEntries],
      };
    }

    school.version += 1;
    school.updatedAt = new Date().toISOString();
    writeSchoolWorkspace(school);

    res.json({
      success: true,
      version: school.version,
      updatedAt: school.updatedAt,
      state: school.state,
    });
  } catch (err: any) {
    console.error('Update school state error:', err);
    res.status(500).json({ error: 'Không thể đồng bộ dữ liệu lên máy chủ.' });
  }
});

app.post('/api/schools/:schoolId/join-code/rotate', requireSchoolAuth, (req: AuthenticatedRequest, res: Response): void => {
  const { school, member } = req.schoolAuth!;
  if (member.role !== 'admin') {
    res.status(403).json({ error: 'Chỉ Quản trị viên trường mới có quyền đổi mã mời.' });
    return;
  }
  school.joinCode = generateJoinCode();
  school.updatedAt = new Date().toISOString();
  writeSchoolWorkspace(school);
  res.json({ joinCode: school.joinCode });
});

const VALID_STATUSES: EmploymentStatus[] = ['active', 'transferred', 'resigned', 'retired'];

function normalizeEmploymentStatus(raw: unknown): EmploymentStatus {
  const s = String(raw || '').trim() as EmploymentStatus;
  return VALID_STATUSES.includes(s) ? s : 'active';
}

function normalizeMemberUsername(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .slice(0, 120);
}

app.post('/api/schools/:schoolId/members', requireSchoolAuth, (req: AuthenticatedRequest, res: Response): void => {
  const { school, member } = req.schoolAuth!;
  if (member.role !== 'admin') {
    res.status(403).json({ error: 'Chỉ Quản trị viên trường mới có quyền cấp tài khoản giáo viên.' });
    return;
  }

  const {
    username,
    displayName,
    password,
    role,
    department,
    subject,
    phone,
    email,
    status,
    linkedTeacherId,
  } = req.body || {};

  const cleanUsername = normalizeMemberUsername(username);
  const cleanDisplayName = String(displayName || '').trim().slice(0, 120);
  const rawPassword = String(password || '');
  const cleanRole: 'admin' | 'teacher' = role === 'admin' ? 'admin' : 'teacher';
  const cleanStatus = normalizeEmploymentStatus(status);
  const cleanDepartment = String(department || school.state.roomConfig?.deptName || 'Tổ Toán - Tin học').trim().slice(0, 120);
  const cleanSubject = String(subject || 'Tin học').trim().slice(0, 120);
  const cleanPhone = String(phone || '').trim().slice(0, 40);
  const cleanEmail = String(email || (cleanUsername.includes('@') ? cleanUsername : '')).trim().slice(0, 120);

  if (!cleanDisplayName) {
    res.status(400).json({ error: 'Vui lòng nhập Họ và tên giáo viên.' });
    return;
  }
  if (!cleanUsername || cleanUsername.length < 3 || !/^[a-z0-9._@-]+$/.test(cleanUsername)) {
    res.status(400).json({ error: 'Tên đăng nhập phải từ 3 ký tự trở lên (chữ thường không dấu, số, dấu chấm, gạch dưới hoặc @).' });
    return;
  }
  if (rawPassword.length < 6) {
    res.status(400).json({ error: 'Mật khẩu cấp cho giáo viên phải có ít nhất 6 ký tự.' });
    return;
  }
  if (school.members.some((m) => m.username === cleanUsername)) {
    res.status(409).json({ error: `Tài khoản "${cleanUsername}" đã tồn tại trong trường.` });
    return;
  }

  const memberId = `usr_${crypto.randomBytes(6).toString('hex')}`;
  const roster: any[] = Array.isArray(school.state.teachersRoster) ? [...school.state.teachersRoster] : [];

  let resolvedTeacherId = String(linkedTeacherId || '').trim();
  const existingIdx = resolvedTeacherId
    ? roster.findIndex((t) => t.id === resolvedTeacherId)
    : roster.findIndex((t) => String(t?.name || '').trim().toLowerCase() === cleanDisplayName.toLowerCase());

  if (existingIdx >= 0) {
    resolvedTeacherId = roster[existingIdx].id;
    roster[existingIdx] = {
      ...roster[existingIdx],
      name: cleanDisplayName,
      role: cleanRole === 'admin' ? 'Giáo viên phụ trách phòng' : (roster[existingIdx].role || 'Giáo viên bộ môn'),
      department: cleanDepartment,
      subject: cleanSubject,
      email: cleanEmail || roster[existingIdx].email || '',
      phone: cleanPhone || roster[existingIdx].phone || '',
      status: cleanStatus,
    };
  } else {
    resolvedTeacherId = `gv_${memberId}`;
    roster.push({
      id: resolvedTeacherId,
      name: cleanDisplayName,
      role: cleanRole === 'admin' ? 'Giáo viên phụ trách phòng' : 'Giáo viên bộ môn',
      department: cleanDepartment,
      subject: cleanSubject,
      email: cleanEmail,
      phone: cleanPhone,
      status: cleanStatus,
      lbgFileName: null,
      lbgItems: [],
      signatureUrl: null,
    });
  }

  const newMember: SchoolMemberRecord = {
    id: memberId,
    username: cleanUsername,
    displayName: cleanDisplayName,
    role: cleanRole,
    linkedTeacherId: resolvedTeacherId,
    department: cleanDepartment,
    subject: cleanSubject,
    phone: cleanPhone,
    email: cleanEmail,
    status: cleanStatus,
    passwordHash: hashPassword(rawPassword),
    createdAt: new Date().toISOString(),
  };

  school.members.push(newMember);
  school.state.teachersRoster = roster;
  school.version += 1;
  school.updatedAt = new Date().toISOString();
  writeSchoolWorkspace(school);

  res.status(201).json({
    createdMember: sanitizeMember(newMember),
    members: school.members.map(sanitizeMember),
    state: school.state,
    version: school.version,
    updatedAt: school.updatedAt,
  });
});

app.post('/api/schools/:schoolId/members/bulk', requireSchoolAuth, (req: AuthenticatedRequest, res: Response): void => {
  const { school, member } = req.schoolAuth!;
  if (member.role !== 'admin') {
    res.status(403).json({ error: 'Chỉ Quản trị viên trường mới có quyền nhập danh sách và cấp tài khoản hàng loạt.' });
    return;
  }

  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (items.length === 0) {
    res.status(400).json({ error: 'Danh sách giáo viên cần thêm đang trống.' });
    return;
  }
  if (items.length > 200) {
    res.status(400).json({ error: 'Mỗi lần nhập tối đa 200 giáo viên.' });
    return;
  }

  const roster: any[] = Array.isArray(school.state.teachersRoster) ? [...school.state.teachersRoster] : [];
  const usedUsernames = new Set(school.members.map((m) => m.username.toLowerCase()));
  const createdMembers: SchoolMemberRecord[] = [];
  const skipped: Array<{ displayName: string; reason: string }> = [];
  let createdRosterOnlyCount = 0;

  for (const rawItem of items) {
    const cleanDisplayName = String(rawItem?.displayName || '').trim().slice(0, 120);
    if (cleanDisplayName.length < 2) {
      skipped.push({ displayName: cleanDisplayName || '(Trống)', reason: 'Họ và tên không hợp lệ' });
      continue;
    }

    const shouldCreateAccount = rawItem?.createAccount !== false;
    const cleanRole: 'admin' | 'teacher' = rawItem?.role === 'admin' ? 'admin' : 'teacher';
    const cleanStatus = normalizeEmploymentStatus(rawItem?.status);
    const cleanDepartment = String(
      rawItem?.department || school.state.roomConfig?.deptName || 'Tổ Toán - Tin học'
    ).trim().slice(0, 120);
    const cleanSubject = String(rawItem?.subject || 'Tin học').trim().slice(0, 120);
    const cleanPhone = String(rawItem?.phone || '').trim().slice(0, 40);
    const cleanEmail = String(rawItem?.email || '').trim().slice(0, 120);

    if (!shouldCreateAccount) {
      const existsInRoster = roster.some(
        (t) => String(t?.name || '').trim().toLowerCase() === cleanDisplayName.toLowerCase()
      );
      if (existsInRoster) {
        skipped.push({ displayName: cleanDisplayName, reason: 'Giáo viên đã có trong danh sách' });
        continue;
      }
      roster.push({
        id: `gv_${crypto.randomBytes(6).toString('hex')}`,
        name: cleanDisplayName,
        role: cleanRole === 'admin' ? 'Giáo viên phụ trách phòng' : 'Giáo viên bộ môn',
        department: cleanDepartment,
        subject: cleanSubject,
        email: cleanEmail,
        phone: cleanPhone,
        status: cleanStatus,
        lbgFileName: null,
        lbgItems: [],
        signatureUrl: null,
      });
      createdRosterOnlyCount += 1;
      continue;
    }

    const cleanUsername = normalizeMemberUsername(rawItem?.username);
    const rawPassword = String(rawItem?.password || '');

    if (!cleanUsername || cleanUsername.length < 3 || !/^[a-z0-9._@-]+$/.test(cleanUsername)) {
      skipped.push({ displayName: cleanDisplayName, reason: 'Tên đăng nhập không hợp lệ (< 3 ký tự hoặc chứa ký tự đặc biệt)' });
      continue;
    }
    if (rawPassword.length < 6) {
      skipped.push({ displayName: cleanDisplayName, reason: 'Mật khẩu phải có ít nhất 6 ký tự' });
      continue;
    }
    if (usedUsernames.has(cleanUsername)) {
      skipped.push({ displayName: cleanDisplayName, reason: `Tài khoản "${cleanUsername}" đã tồn tại` });
      continue;
    }

    const memberId = `usr_${crypto.randomBytes(6).toString('hex')}`;
    const existingIdx = rawItem?.linkedTeacherId
      ? roster.findIndex((t) => t.id === rawItem.linkedTeacherId)
      : roster.findIndex((t) => String(t?.name || '').trim().toLowerCase() === cleanDisplayName.toLowerCase());

    let resolvedTeacherId: string;
    if (existingIdx >= 0) {
      resolvedTeacherId = roster[existingIdx].id;
      roster[existingIdx] = {
        ...roster[existingIdx],
        name: cleanDisplayName,
        department: cleanDepartment,
        subject: cleanSubject,
        email: cleanEmail || (cleanUsername.includes('@') ? cleanUsername : roster[existingIdx].email || ''),
        phone: cleanPhone || roster[existingIdx].phone || '',
        status: cleanStatus,
      };
    } else {
      resolvedTeacherId = `gv_${memberId}`;
      roster.push({
        id: resolvedTeacherId,
        name: cleanDisplayName,
        role: cleanRole === 'admin' ? 'Giáo viên phụ trách phòng' : 'Giáo viên bộ môn',
        department: cleanDepartment,
        subject: cleanSubject,
        email: cleanEmail || (cleanUsername.includes('@') ? cleanUsername : ''),
        phone: cleanPhone,
        status: cleanStatus,
        lbgFileName: null,
        lbgItems: [],
        signatureUrl: null,
      });
    }

    const newMember: SchoolMemberRecord = {
      id: memberId,
      username: cleanUsername,
      displayName: cleanDisplayName,
      role: cleanRole,
      linkedTeacherId: resolvedTeacherId,
      department: cleanDepartment,
      subject: cleanSubject,
      phone: cleanPhone,
      email: cleanEmail || (cleanUsername.includes('@') ? cleanUsername : ''),
      status: cleanStatus,
      passwordHash: hashPassword(rawPassword),
      createdAt: new Date().toISOString(),
    };

    usedUsernames.add(cleanUsername);
    school.members.push(newMember);
    createdMembers.push(newMember);
  }

  school.state.teachersRoster = roster;
  school.version += 1;
  school.updatedAt = new Date().toISOString();
  writeSchoolWorkspace(school);

  res.status(201).json({
    createdCount: createdMembers.length,
    createdRosterOnlyCount,
    skipped,
    members: school.members.map(sanitizeMember),
    state: school.state,
    version: school.version,
    updatedAt: school.updatedAt,
  });
});

app.patch('/api/schools/:schoolId/members/:memberId', requireSchoolAuth, (req: AuthenticatedRequest, res: Response): void => {
  const { school, member } = req.schoolAuth!;
  if (member.role !== 'admin') {
    res.status(403).json({ error: 'Chỉ Quản trị viên trường mới có quyền cập nhật thông tin & phân quyền thành viên.' });
    return;
  }

  const target = school.members.find((m) => m.id === req.params.memberId);
  if (!target) {
    res.status(404).json({ error: 'Không tìm thấy thành viên.' });
    return;
  }

  const {
    role,
    linkedTeacherId,
    displayName,
    username,
    department,
    subject,
    phone,
    email,
    status,
  } = req.body || {};

  if (role === 'admin' || role === 'teacher') {
    if (target.id === member.id && role !== 'admin') {
      const adminCount = school.members.filter((m) => m.role === 'admin' && (!m.status || m.status === 'active')).length;
      if (adminCount <= 1) {
        res.status(400).json({ error: 'Trường phải có ít nhất 1 Quản trị viên đang hoạt động.' });
        return;
      }
    }
    target.role = role;
  }

  if (typeof status === 'string') {
    const nextStatus = normalizeEmploymentStatus(status);
    if (target.id === member.id && nextStatus !== 'active') {
      res.status(400).json({ error: 'Không thể tự khóa tài khoản quản trị đang đăng nhập.' });
      return;
    }
    target.status = nextStatus;
    if (nextStatus !== 'active' && Array.isArray(school.sessions)) {
      school.sessions = school.sessions.filter((s) => s.memberId !== target.id);
    }
  }

  if (typeof username === 'string' && username.trim()) {
    const nextUsername = normalizeMemberUsername(username);
    if (nextUsername.length < 3 || !/^[a-z0-9._@-]+$/.test(nextUsername)) {
      res.status(400).json({ error: 'Tên đăng nhập không hợp lệ.' });
      return;
    }
    if (school.members.some((m) => m.id !== target.id && m.username === nextUsername)) {
      res.status(409).json({ error: `Tên đăng nhập "${nextUsername}" đã được sử dụng trong trường.` });
      return;
    }
    target.username = nextUsername;
  }

  if (typeof displayName === 'string' && displayName.trim()) {
    target.displayName = displayName.trim().slice(0, 120);
  }
  if (typeof department === 'string') {
    target.department = department.trim().slice(0, 120);
  }
  if (typeof subject === 'string') {
    target.subject = subject.trim().slice(0, 120);
  }
  if (typeof phone === 'string') {
    target.phone = phone.trim().slice(0, 40);
  }
  if (typeof email === 'string') {
    target.email = email.trim().slice(0, 120);
  }
  if (typeof linkedTeacherId === 'string' && linkedTeacherId.trim()) {
    target.linkedTeacherId = linkedTeacherId.trim();
  }

  // Keep linked TeacherProfile synchronized with member HR updates
  if (target.linkedTeacherId && Array.isArray(school.state.teachersRoster)) {
    const tIdx = school.state.teachersRoster.findIndex((t: any) => t.id === target.linkedTeacherId);
    if (tIdx >= 0) {
      school.state.teachersRoster[tIdx] = {
        ...school.state.teachersRoster[tIdx],
        name: target.displayName,
        department: target.department ?? school.state.teachersRoster[tIdx].department,
        subject: target.subject ?? school.state.teachersRoster[tIdx].subject,
        phone: target.phone ?? school.state.teachersRoster[tIdx].phone,
        email: target.email ?? school.state.teachersRoster[tIdx].email,
        status: target.status || 'active',
      };
    }
  }

  school.version += 1;
  school.updatedAt = new Date().toISOString();
  writeSchoolWorkspace(school);
  res.json({
    members: school.members.map(sanitizeMember),
    state: school.state,
    version: school.version,
    updatedAt: school.updatedAt,
  });
});

app.post('/api/schools/:schoolId/members/:memberId/reset-password', requireSchoolAuth, (req: AuthenticatedRequest, res: Response): void => {
  const { school, member } = req.schoolAuth!;
  if (member.role !== 'admin') {
    res.status(403).json({ error: 'Chỉ Quản trị viên trường mới có quyền đặt lại mật khẩu giáo viên.' });
    return;
  }

  const target = school.members.find((m) => m.id === req.params.memberId);
  if (!target) {
    res.status(404).json({ error: 'Không tìm thấy tài khoản thành viên.' });
    return;
  }

  const newPassword = String(req.body?.newPassword || '');
  if (newPassword.length < 6) {
    res.status(400).json({ error: 'Mật khẩu mới phải có ít nhất 6 ký tự.' });
    return;
  }

  target.passwordHash = hashPassword(newPassword);
  if (target.id !== member.id && Array.isArray(school.sessions)) {
    school.sessions = school.sessions.filter((s) => s.memberId !== target.id);
  }
  school.updatedAt = new Date().toISOString();
  writeSchoolWorkspace(school);

  res.json({
    success: true,
    member: sanitizeMember(target),
  });
});

app.delete('/api/schools/:schoolId/members/:memberId', requireSchoolAuth, (req: AuthenticatedRequest, res: Response): void => {
  const { school, member } = req.schoolAuth!;
  if (member.role !== 'admin') {
    res.status(403).json({ error: 'Chỉ Quản trị viên trường mới có quyền xóa thành viên.' });
    return;
  }
  if (req.params.memberId === member.id) {
    res.status(400).json({ error: 'Không thể tự xóa tài khoản quản trị đang đăng nhập.' });
    return;
  }

  const targetMember = school.members.find((m) => m.id === req.params.memberId);
  if (!targetMember) {
    res.status(404).json({ error: 'Không tìm thấy thành viên cần xóa.' });
    return;
  }

  school.members = school.members.filter((m) => m.id !== req.params.memberId);
  if (Array.isArray(school.sessions)) {
    school.sessions = school.sessions.filter((s) => s.memberId !== req.params.memberId);
  }

  if (req.query.removeTeacherProfile === 'true' && targetMember.linkedTeacherId && Array.isArray(school.state.teachersRoster)) {
    school.state.teachersRoster = school.state.teachersRoster.filter(
      (t: any) => t.id !== targetMember.linkedTeacherId
    );
  }

  school.version += 1;
  school.updatedAt = new Date().toISOString();
  writeSchoolWorkspace(school);
  res.json({
    members: school.members.map(sanitizeMember),
    state: school.state,
    version: school.version,
    updatedAt: school.updatedAt,
  });
});

// Setup Vite middleware in dev or static files in prod
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
  });
}

startServer();

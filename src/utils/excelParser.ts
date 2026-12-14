import * as XLSX from 'xlsx';
import { LBGItem, PPCTLesson } from '../types';

export function cleanStr(val: any): string {
  if (val === null || val === undefined) return '';
  return String(val).normalize('NFC').trim().replace(/\s+/g, ' ');
}

/**
 * Check if a subject or lesson name strictly belongs to Informatics (Tin học)
 * Filters out Toán, Văn, KHTN, Công nghệ, GDĐP, etc.
 * Specially designed to prevent any Math (Toán) session from leaking in.
 */
export function isTinHocSubject(subject?: string, lessonName?: string, location?: string, fullRowText?: string): boolean {
  const s = cleanStr(subject).toLowerCase();
  const l = cleanStr(lessonName).toLowerCase();
  const loc = cleanStr(location).toLowerCase();
  const row = cleanStr(fullRowText).toLowerCase();

  // RULE 0: STRICT ABSOLUTE BLOCKLIST for non-Informatics lessons
  // Reject Công nghệ, Thiết kế mạng điện, Múa dân gian, Tuyên Quang, Âm nhạc, Đo điện, Toán, Ngữ văn IMMEDIATELY!
  const absoluteBlocklist = [
    'thiết kế mạng điện', 'mạng điện', 'mạng điện trong nhà', 'điện trong nhà', 'lắp đặt mạng điện', 'sơ đồ mạng điện', 'thiết bị điện', 'đồ dùng điện', 'mạch điện',
    'công nghệ', 'môn công nghệ', 'công nghệ 9', 'công nghệ 8', 'công nghệ 7', 'công nghệ 6', 'mô đun', 'trồng trọt', 'chăn nuôi', 'lắp mạch', 'thiết kế kỹ thuật', 'vẽ kỹ thuật',
    'múa', 'dân gian', 'tuyên quang', 'múa dân gian', 'hát dân gian', 'âm nhạc', 'mĩ thuật', 'mỹ thuật', 'nghệ thuật',
    'đo điện', 'dụng cụ đo điện', 'đo điện cơ bản', 'điện cơ bản',
    'đại số', 'hình học', 'giải tích', 'phương trình', 'bất phương trình', 'tam giác', 'pytago',
    'ngữ văn', 'văn học', 'tiếng anh', 'ngoại ngữ', 'khoa học tự nhiên', 'vật lí', 'vật lý', 'hóa học', 'sinh học',
    'lịch sử', 'địa lí', 'địa lý', 'giáo dục công dân', 'thể dục', 'quốc phòng'
  ];

  for (const kw of absoluteBlocklist) {
    if ((l.includes(kw) || row.includes(kw) || s.includes(kw)) && !l.includes('tin học') && !l.includes('máy tính') && !l.includes('dữ liệu trong máy tính')) {
      return false;
    }
  }

  // RULE 1: If Subject Column (Cột E / Môn học) is explicitly stated
  if (s) {
    // If Column E explicitly says "Tin học" or "Tin" -> IT IS A TIN HỌC CLASS 100%!
    if (s.includes('tin') || s.includes('tin học')) {
      return true;
    }

    // Special Check for Giáo dục địa phương (GDĐP):
    // Only accept GDĐP if the lesson name or location explicitly specifies "tin học", "máy tính", or "phòng tin"!
    const isGDDP = s.includes('gdđp') || s.includes('giáo dục địa phương');
    if (isGDDP) {
      const hasTinContent = 
        l.includes('tin') || 
        l.includes('máy tính') || 
        l.includes('dữ liệu') || 
        loc.includes('phòng tin') || 
        loc.includes('phòng máy') ||
        row.includes('phòng tin') ||
        row.includes('tin học');

      const isNonTinGDDP = 
        l.includes('múa') || 
        l.includes('âm nhạc') || 
        l.includes('dân gian') || 
        l.includes('văn') || 
        l.includes('sử') || 
        l.includes('địa') || 
        l.includes('nghệ thuật') || 
        l.includes('mĩ thuật') || 
        l.includes('mỹ thuật') ||
        row.includes('múa') ||
        row.includes('âm nhạc');

      if (hasTinContent && !isNonTinGDDP) {
        return true;
      }
      return false; // Reject general non-Tin GDĐP lessons
    }

    // List of explicit non-Tin subject names in Column E
    const nonTinSubjects = [
      'gdđp', 'giáo dục địa phương', 'múa', 'dân gian', 'múa dân gian', 'nghệ thuật', 'âm nhạc', 'mĩ thuật', 'mỹ thuật',
      'đo điện', 'dụng cụ đo điện', 'đo điện cơ bản', 'điện cơ bản', 'mạch điện', 'mô đun',
      'toán', 'toán học', 'đại số', 'hình học', 'giải tích', 'toan',
      'ngữ văn', 'văn', 'tiếng việt', 'văn học',
      'tiếng anh', 'ngoại ngữ', 'anh văn', 'tiếng pháp', 'tiếng trung',
      'khtn', 'khoa học tự nhiên', 'vật lí', 'vật lý', 'hóa học', 'hóa', 'sinh học', 'sinh',
      'lịch sử', 'địa lí', 'địa lý', 'gdcd', 'giáo dục công dân', 'ls&đl',
      'công nghệ', 'thể dục', 'gdth', 'gdtc', 'hđtn', 'trải nghiệm', 'hoạt động trải nghiệm',
      'sinh hoạt', 'chào cờ', 'shl', 'shdc', 'gdqp', 'quốc phòng'
    ];

    if (nonTinSubjects.some((kw) => s.includes(kw))) {
      return false;
    }
    return false;
  }

  // RULE 2: If Subject Column is empty/not present, check lessonName / row text
  const nonTinLessonKeywords = [
    'gdđp', 'giáo dục địa phương', 'múa dân gian', 'âm nhạc', 'mĩ thuật', 'mỹ thuật', 'hát dân gian',
    'đo điện', 'dụng cụ đo điện', 'đo điện cơ bản', 'điện cơ bản', 'mạch điện',
    'đại số', 'hình học', 'giải tích',
    'ngữ văn', 'văn học',
    'tiếng anh', 'ngoại ngữ',
    'khoa học tự nhiên', 'vật lí', 'vật lý', 'hóa học', 'sinh học',
    'lịch sử', 'địa lí', 'địa lý', 'giáo dục công dân',
    'thể dục', 'hoạt động trải nghiệm', 'chào cờ', 'quốc phòng'
  ];

  for (const kw of nonTinLessonKeywords) {
    if ((l.includes(kw) || row.includes(kw)) && !l.includes('tin') && !l.includes('máy tính') && !l.includes('dữ liệu')) {
      return false;
    }
  }

  // RULE 3: Mathematics topics detection in lesson name
  const mathTopicKeywords = [
    'số tự nhiên', 'phân số', 'số nguyên', 'tam giác', 'tứ giác', 'hình vuông', 'hình chữ nhật',
    'hình bình hành', 'hình thoi', 'hình tròn', 'phép cộng', 'phép trừ', 'phép nhân', 'phép chia',
    'ước chung', 'bội chung', 'lũy thừa', 'căn bậc', 'phương trình', 'bất phương trình',
    'hàm số', 'đơn thức', 'đa thức', 'hằng đẳng thức', 'định lý', 'định lí', 'pytago',
    'tọa độ', 'xác suất', 'thống kê', 'đo góc', 'đường thẳng', 'đoạn thẳng', 'trung điểm',
    'biểu thức đại số', 'chia hết'
  ];
  for (const mKw of mathTopicKeywords) {
    if (l.includes(mKw) && !l.includes('tin') && !l.includes('máy tính')) {
      return false;
    }
  }

  // RULE 4: Informatics terms in lesson name or location
  const tinKeywords = [
    'tin', 'tin học', 'máy tính', 'thông tin', 'dữ liệu', 'quản lý dữ liệu', 'quan ly du lieu',
    'internet', 'mạng', 'phần mềm', 'bảng tính', 'trình chiếu', 'soạn thảo', 'thuật toán',
    'lập trình', 'scratch', 'python', 'word', 'excel', 'powerpoint', 'canva', 'sơ đồ tư duy',
    'robot', 'thiết bị vào - ra', 'hệ điều hành', 'tệp', 'thư mục', 'ổ đĩa', 'an toàn thông tin',
    'bản quyền', 'virus', 'công nghệ số', 'môi trường số', 'gỡ lỗi', 'biến', 'hằng',
    'cấu trúc rẽ nhánh', 'vòng lặp'
  ];

  for (const tKw of tinKeywords) {
    if (l.includes(tKw)) {
      return true;
    }
  }

  // Strictly check computer lab location (MUST specifically mention 'phòng tin' or 'phòng máy')
  if (
    loc.includes('phòng tin') ||
    loc.includes('phòng máy') ||
    loc.includes('phòng th tin') ||
    loc.includes('tại phòng tin') ||
    loc.includes('phòng tin học')
  ) {
    return true;
  }

  return false;
}

export function extractWeekNumberFromSheet(sheetName: string, defaultIdx: number): number {
  const match = sheetName.match(/tuan[_\s-]*(\d+)/i) || 
                sheetName.match(/tuần[_\s-]*(\d+)/i) || 
                sheetName.match(/w[_\s-]*(\d+)/i) ||
                sheetName.match(/(\d+)/);
  if (match && match[1]) {
    return parseInt(match[1], 10);
  }
  return defaultIdx + 1;
}

export interface LBGParseResult {
  items: LBGItem[];
  sheetNames: string[];
  teacherName?: string;
  dateRangeByWeek: { [week: number]: { fromDate: string; toDate: string } };
}

// Convert day number (2, 3, 4, 5, 6, 7, CN) into standard Vietnamese Day string
function formatDayString(rawDay: string): string {
  const d = rawDay.trim().toLowerCase();
  if (d === '2' || d === 'thứ 2' || d === 'thứ hai') return 'Thứ hai';
  if (d === '3' || d === 'thứ 3' || d === 'thứ ba') return 'Thứ ba';
  if (d === '4' || d === 'thứ 4' || d === 'thứ tư') return 'Thứ tư';
  if (d === '5' || d === 'thứ 5' || d === 'thứ năm') return 'Thứ năm';
  if (d === '6' || d === 'thứ 6' || d === 'thứ sáu') return 'Thứ sáu';
  if (d === '7' || d === 'thứ 7' || d === 'thứ bảy') return 'Thứ bảy';
  if (d === 'cn' || d === 'chủ nhật' || d === '8') return 'Chủ nhật';
  return rawDay;
}

/**
 * Enhanced Excel Parser specifically tailored for Vietnamese KẾ HOẠCH DẠY HỌC (LBG)
 */
export function parseLBGExcel(workbook: XLSX.WorkBook): LBGParseResult {
  const allItems: LBGItem[] = [];
  let extractedTeacher = '';
  const dateRangeByWeek: { [week: number]: { fromDate: string; toDate: string } } = {};

  workbook.SheetNames.forEach((sheetName, idx) => {
    const sheet = workbook.Sheets[sheetName];
    const data: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

    if (!data || data.length === 0) return;

    let weekNum = extractWeekNumberFromSheet(sheetName, idx);
    let fromDate = '';
    let toDate = '';

    // 1. Scan metadata in first 6 rows (Giáo viên, Tuần, Từ ngày, Đến ngày)
    for (let r = 0; r < Math.min(6, data.length); r++) {
      const rowStr = data[r].map(cleanStr).join(' ');
      
      const teacherMatch = rowStr.match(/giáo viên\s*:\s*([^Từ\n\r]+)/i);
      if (teacherMatch && teacherMatch[1]) {
        const t = teacherMatch[1].trim();
        if (t && !extractedTeacher) extractedTeacher = t;
      }

      const weekMatch = rowStr.match(/tuần\s*:\s*tuần\s*(\d+)/i) || rowStr.match(/tuần\s*(\d+)/i);
      if (weekMatch && weekMatch[1]) {
        weekNum = parseInt(weekMatch[1], 10);
      }

      const fromMatch = rowStr.match(/từ ngày\s*:\s*([\d/.-]+)/i);
      if (fromMatch && fromMatch[1]) fromDate = fromMatch[1].trim();

      const toMatch = rowStr.match(/đến ngày\s*:\s*([\d/.-]+)/i);
      if (toMatch && toMatch[1]) toDate = toMatch[1].trim();
    }

    if (fromDate || toDate) {
      dateRangeByWeek[weekNum] = { fromDate, toDate };
    }

    // 2. Identify column index mapping
    let colDay = 0;
    let colSession = 1;
    let colPeriod = 2;
    let colSubject = -1; // Must be -1 initially to avoid misidentifying class/ppct as subject
    let colClass = 3;
    let colPpct = 4;
    let colLessonName = 5;
    let colLocation = -1;
    let colNote = -1;
    let headerRowIdx = -1;

    for (let r = 0; r < Math.min(12, data.length); r++) {
      const row = data[r].map((c) => cleanStr(c).toLowerCase());
      for (let c = 0; c < row.length; c++) {
        const text = row[c];
        if (text.includes('thứ') || (text.includes('ngày') && !text.includes('từ ngày') && !text.includes('đến ngày'))) colDay = c;
        if (text.includes('buổi')) colSession = c;
        if (text.includes('tiết') && text.includes('tkb')) colPeriod = c;
        else if (text.includes('tiết') && !text.includes('ppct') && !text.includes('ct') && colPeriod === -1) colPeriod = c;
        if (text.includes('môn') || text.includes('bộ môn') || text.includes('phân môn')) colSubject = c;
        if (text.includes('lớp')) colClass = c;
        if (text.includes('ppct') || text.includes('tiết ct') || text.includes('tiết theo ppct')) colPpct = c;
        if (text.includes('tên bài') || text.includes('bài dạy') || text.includes('tên đầu bài') || text.includes('nội dung')) colLessonName = c;
        if (
          text.includes('địa điểm') || 
          text.includes('phòng học') || 
          text.includes('phòng máy') || 
          text.includes('nơi học') || 
          text.includes('tên học') ||
          text.includes('địa điểm dạy học') ||
          text.includes('phòng tin')
        ) {
          colLocation = c;
        }
        if (text.includes('ghi chú') || text.includes('yccđ') || text.includes('thiết bị')) colNote = c;
      }
      if (row.some((t) => t.includes('lớp') || t.includes('tên bài') || t.includes('tiết') || t.includes('môn') || t.includes('địa điểm'))) {
        headerRowIdx = r;
        break;
      }
    }

    // Auto-detect colSubject if not found in header
    if (colSubject === -1) {
      for (let r = Math.max(0, headerRowIdx + 1); r < Math.min(headerRowIdx + 15, data.length); r++) {
        const row = data[r];
        if (!row) continue;
        for (let c = 0; c < row.length; c++) {
          const val = cleanStr(row[c]).toLowerCase();
          if (val === 'tin học' || val === 'tin' || val === 'toán' || val === 'ngữ văn' || val === 'khtn') {
            colSubject = c;
            break;
          }
        }
        if (colSubject !== -1) break;
      }
    }

    // 3. Process table rows
    const startRow = headerRowIdx >= 0 ? headerRowIdx + 1 : 4;
    let currentDayStr = '';
    let currentDateStr = '';
    let currentSession: 'Sáng' | 'Chiều' = 'Sáng';

    for (let r = startRow; r < data.length; r++) {
      const row = data[r];
      if (!row || row.length === 0) continue;

      const fullRowText = row.map(cleanStr).join(' ').toLowerCase();
      if (fullRowText.includes('duyệt của') || fullRowText.includes('tổ trưởng chuyên môn') || fullRowText.includes('hiệu trưởng')) {
        break;
      }

      const rawDayCell = cleanStr(row[colDay]);
      if (rawDayCell) {
        const dateMatch = rawDayCell.match(/(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})/);
        if (dateMatch) {
          currentDateStr = dateMatch[1];
        }

        const dayNumMatch = rawDayCell.match(/^([2-7]|cn|chủ nhật)/i) || rawDayCell.match(/thứ\s*([2-7]|hai|ba|tư|năm|sáu|bảy)/i);
        if (dayNumMatch) {
          currentDayStr = formatDayString(dayNumMatch[0]);
        }
      }

      if (colDay < row.length && !currentDateStr) {
        const possibleDate = cleanStr(row[colDay]);
        const dateMatch = possibleDate.match(/(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})/);
        if (dateMatch) {
          currentDateStr = dateMatch[1];
        }
      }

      const rawSession = cleanStr(row[colSession]);
      if (rawSession.toLowerCase().includes('chiều')) {
        currentSession = 'Chiều';
      } else if (rawSession.toLowerCase().includes('sáng')) {
        currentSession = 'Sáng';
      }

      const rawPeriod = cleanStr(row[colPeriod]);
      let rawSubjectCell = colSubject >= 0 && colSubject < row.length ? cleanStr(row[colSubject]) : '';
      
      // If subject cell is empty, check other cells for explicit subject names
      if (!rawSubjectCell) {
        for (let c = 0; c < row.length; c++) {
          const val = cleanStr(row[c]).toLowerCase();
          if (val === 'tin học' || val === 'tin' || val.includes('môn: tin')) {
            rawSubjectCell = 'Tin học';
            break;
          }
          if (val === 'toán' || val.startsWith('toán ') || val.includes('môn: toán') || val === 'ngữ văn') {
            rawSubjectCell = val;
            break;
          }
        }
      }

      const rawClass = cleanStr(row[colClass]);
      const rawPpct = cleanStr(row[colPpct]);
      const rawLessonName = cleanStr(row[colLessonName]);

      let rawLocation = colLocation >= 0 && colLocation < row.length ? cleanStr(row[colLocation]) : '';
      const rawNote = colNote >= 0 && colNote < row.length ? cleanStr(row[colNote]) : '';

      // BÓC TÁCH CỘT G (ĐỊA ĐIỂM DẠY HỌC) & TOÀN BỘ CÁC Ô TRONG DÒNG CHUYÊN SÂU
      if (!rawLocation) {
        // Kiểm tra trực tiếp Cột G (Index 6)
        if (row.length > 6 && cleanStr(row[6])) {
          const colGVal = cleanStr(row[6]);
          const gLower = colGVal.toLowerCase();
          if (
            gLower.includes('phòng tin') ||
            gLower.includes('phòng máy') ||
            gLower.includes('phòng th') ||
            gLower.includes('pth') ||
            gLower.includes('pm')
          ) {
            rawLocation = colGVal;
          }
        }
      }

      // Quét toàn bộ các ô trong dòng để tìm từ khóa "Phòng tin học" / "Phòng máy" / "Phòng TH"
      if (!rawLocation) {
        for (let c = 0; c < row.length; c++) {
          const cellStr = cleanStr(row[c]);
          const cellLower = cellStr.toLowerCase();
          if (
            cellLower.includes('phòng tin') ||
            cellLower.includes('tại phòng tin') ||
            cellLower.includes('phòng máy') ||
            cellLower.includes('phòng th') ||
            cellLower.includes('pth') ||
            cellLower.includes('pm')
          ) {
            rawLocation = cellStr;
            break;
          }
        }
      }

      // BẮT BUỘC: Chỉ lấy thông tin của bộ môn Tin học trên lịch báo giảng.
      // Tuyệt đối loại bỏ môn Toán (tiết 1, tiết 2...), Ngữ văn, KHTN... không đưa vào nhật ký phòng tin!
      if (!isTinHocSubject(rawSubjectCell, rawLessonName, rawLocation, fullRowText)) {
        continue;
      }

      if (!rawClass && !rawLessonName) {
        continue;
      }

      const periodNum = parseInt(rawPeriod.replace(/\D/g, ''), 10) || 1;
      const ppctNum = parseInt(rawPpct.replace(/\D/g, ''), 10) || undefined;

      allItems.push({
        id: `lbg_w${weekNum}_r${r}_${allItems.length}`,
        week: weekNum,
        dayOfWeek: currentDayStr || 'Thứ hai',
        date: currentDateStr || fromDate || '',
        period: periodNum,
        session: currentSession,
        className: rawClass,
        subject: rawSubjectCell || 'Tin học',
        ppctPeriod: ppctNum,
        lessonName: rawLessonName,
        location: rawLocation,
        teacherName: extractedTeacher,
        notes: rawNote,
      });
    }

    const weekItems = allItems.filter((it) => it.week === weekNum);
    if (weekItems.length === 0) {
      allItems.push({
        id: `lbg_w${weekNum}_empty`,
        week: weekNum,
        dayOfWeek: 'Thứ hai',
        date: fromDate || '',
        period: 1,
        session: 'Sáng',
        className: '',
        subject: 'Tin học',
        ppctPeriod: undefined,
        lessonName: '',
        teacherName: extractedTeacher,
        notes: 'Không có tiết dạy',
      });
    }
  });

  return {
    items: allItems,
    sheetNames: workbook.SheetNames,
    teacherName: extractedTeacher,
    dateRangeByWeek,
  };
}

export interface PPCTParseResult {
  lessons: PPCTLesson[];
  schoolName?: string;
  deptName?: string;
  teacherName?: string;
  academicYear?: string;
}

/**
 * Strict and Exact Parser for Phân phối chương trình (Phụ lục III)
 * Strictly enforces 35 lessons per grade (Khối 6, 7, 8, 9 -> 140 lessons total)
 */
export function parsePPCTExcel(workbook: XLSX.WorkBook): PPCTParseResult {
  const lessons: PPCTLesson[] = [];
  const processedKeys = new Set<string>(); // grade_lessonNumber to prevent duplicates

  let extractedSchool = '';
  let extractedDept = '';
  let extractedTeacher = '';
  let extractedYear = '';

  // Process each sheet (e.g. 'TIN 6', 'TIN 7', 'TIN 8', 'TIN 9')
  workbook.SheetNames.forEach((sheetName) => {
    const sheet = workbook.Sheets[sheetName];
    const data: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

    if (!data || data.length === 0) return;

    // Detect grade from sheet name
    let sheetGrade = '';
    const sheetGradeMatch = sheetName.match(/(\d+)/);
    if (sheetGradeMatch) {
      sheetGrade = sheetGradeMatch[1];
    }

    // 1. Scan metadata in first 14 rows
    for (let r = 0; r < Math.min(14, data.length); r++) {
      const rowStr = data[r].map(cleanStr).join(' ');
      
      const schoolMatch = rowStr.match(/trường\s*:\s*([^CỘNG\n\r]+)/i);
      if (schoolMatch && schoolMatch[1] && !extractedSchool) {
        extractedSchool = schoolMatch[1].trim();
      }

      const deptMatch = rowStr.match(/tổ\s*:\s*([^Độc\n\r]+)/i);
      if (deptMatch && deptMatch[1] && !extractedDept) {
        extractedDept = deptMatch[1].trim();
      }

      const teacherMatch = rowStr.match(/họ và tên giáo viên\s*:\s*([^\n\r]+)/i) || rowStr.match(/giáo viên\s*:\s*([^\n\r]+)/i);
      if (teacherMatch && teacherMatch[1] && !extractedTeacher) {
        extractedTeacher = teacherMatch[1].trim();
      }

      const yearMatch = rowStr.match(/năm học\s*([\d\s–-]+)/i);
      if (yearMatch && yearMatch[1] && !extractedYear) {
        extractedYear = yearMatch[1].trim();
      }

      const gradeMatch = rowStr.match(/lớp\s*(\d+)/i) || rowStr.match(/khối\s*(\d+)/i);
      if (gradeMatch && gradeMatch[1] && !sheetGrade) {
        sheetGrade = gradeMatch[1];
      }
    }

    // Default to grade 6, 7, 8, 9 if sheet index
    if (!sheetGrade) {
      const idx = workbook.SheetNames.indexOf(sheetName);
      if (idx >= 0 && idx < 4) {
        sheetGrade = String(6 + idx);
      } else {
        sheetGrade = '6';
      }
    }

    // 2. Identify exact column index mapping
    // Expected template columns:
    // Col 0: STT
    // Col 1: Bài học (1)
    // Col 2: Số tiết (2)
    // Col 3: Tiết PPCT (3)
    // Col 4: Thời điểm (4)
    // Col 5: Thiết bị dạy học (5)
    // Col 6: Địa điểm dạy học (6)
    // Col 7: Liệt kê các YCCĐ (7)
    let colLessonName = 1;
    let colDuration = 2;
    let colPpct = 3;
    let colLocation = 6;
    let colNote = 7;
    let headerRowIdx = -1;

    for (let r = 0; r < Math.min(20, data.length); r++) {
      const row = data[r].map((c) => cleanStr(c).toLowerCase());
      for (let c = 0; c < row.length; c++) {
        const text = row[c];
        if (text.includes('bài học') || text.includes('tên bài')) colLessonName = c;
        if (text.includes('số tiết')) colDuration = c;
        if (text.includes('tiết ppct')) colPpct = c;
        if (text.includes('địa điểm')) colLocation = c;
        if (text.includes('yccđ') || text.includes('ghi chú')) colNote = c;
      }
      if (row.some((t) => t.includes('bài học') || t.includes('tiết ppct'))) {
        headerRowIdx = r;
        break;
      }
    }

    const startRow = headerRowIdx >= 0 ? headerRowIdx + 1 : 14;
    let currentTopic = '';

    for (let r = startRow; r < data.length; r++) {
      const row = data[r];
      if (!row || row.length === 0) continue;

      const fullRowText = row.map(cleanStr).join(' ').toLowerCase();
      if (
        fullRowText.includes('ban giám hiệu') || 
        fullRowText.includes('tổ trưởng chuyên môn') || 
        fullRowText.includes('nhiệm vụ khác') ||
        fullRowText.includes('tổ chuyên môn')
      ) {
        break;
      }

      const lessonRaw = cleanStr(row[colLessonName]);
      const ppctRaw = cleanStr(row[colPpct]);
      const durationRaw = cleanStr(row[colDuration]);
      let locationRaw = colLocation >= 0 && colLocation < row.length ? cleanStr(row[colLocation]) : '';
      const noteRaw = colNote >= 0 && colNote < row.length ? cleanStr(row[colNote]) : '';

      // Fallback: If location is not in colLocation, scan other cells
      if (!locationRaw) {
        for (let c = 0; c < row.length; c++) {
          const cellStr = cleanStr(row[c]);
          const cellLower = cellStr.toLowerCase();
          if (
            cellLower.includes('phòng tin') ||
            cellLower.includes('học tại phòng') ||
            cellLower.includes('tại phòng tin') ||
            cellLower.includes('phòng máy') ||
            cellLower.includes('phòng bộ môn') ||
            cellLower.includes('phòng th')
          ) {
            locationRaw = cellStr;
            break;
          }
        }
      }

      // Check if this row is a topic banner (CHỦ ĐỀ 1..., HỌC KỲ I...)
      if (lessonRaw && !ppctRaw && !locationRaw && (lessonRaw.toLowerCase().includes('chủ đề') || lessonRaw.toLowerCase().includes('học kì') || lessonRaw.toLowerCase().includes('phân phối'))) {
        currentTopic = lessonRaw;
        continue;
      }

      // Ignore row if no lesson title AND no PPCT
      if (!lessonRaw && !ppctRaw) continue;

      // Extract valid PPCT numbers strictly between 1 and 35
      const ppctNumbers: number[] = [];
      const matches = ppctRaw.match(/\b([1-9]|1[0-9]|2[0-9]|3[0-5])\b/g);
      
      if (matches && matches.length > 0) {
        matches.forEach((m) => {
          const n = parseInt(m, 10);
          if (n >= 1 && n <= 35 && !ppctNumbers.includes(n)) {
            ppctNumbers.push(n);
          }
        });
      }

      // If no valid numbers found in ppctRaw, skip this non-lesson row
      if (ppctNumbers.length === 0) {
        continue;
      }

      const lessonTitle = lessonRaw || currentTopic || `Tiết ${ppctNumbers[0]}`;
      const durationLower = durationRaw.toLowerCase();
      const locationLower = locationRaw.toLowerCase();
      const titleLower = lessonTitle.toLowerCase();

      const isLocationLab = locationLower.includes('phòng tin') || 
                            locationLower.includes('phòng máy') || 
                            locationLower.includes('học tại phòng') ||
                            locationLower.includes('tại phòng tin') ||
                            locationLower.includes('phòng bộ môn') ||
                            locationLower.includes('phòng th');

      const isTitlePractical = titleLower.includes('thực hành') || 
                               titleLower.includes('(th)') || 
                               titleLower.includes('luyện tập thực hành') ||
                               titleLower.includes('kiểm tra thực hành');

      // Expand and deduplicate each lesson number (strictly 1 to 35 per grade)
      ppctNumbers.forEach((pNum, pIdx) => {
        const key = `${sheetGrade}_${pNum}`;
        if (processedKeys.has(key)) return; // Avoid duplicate lesson numbers
        processedKeys.add(key);

        let isPracticalThisLesson = false;

        if (durationLower.includes('lt+th') || durationLower.includes('lt + th') || durationLower.includes('lt-th')) {
          // Rule: 1st lesson is LT (class), 2nd lesson is TH in Computer Lab
          if (pIdx > 0 || ppctNumbers.length === 1) {
            isPracticalThisLesson = true;
          }
        } else if (durationLower.includes('th') && !durationLower.includes('lt')) {
          isPracticalThisLesson = true;
        } else if (isTitlePractical) {
          isPracticalThisLesson = true;
        } else if (isLocationLab) {
          // If location is Computer Lab (Phòng Tin học):
          // If lesson has 2 periods: 1st period is LT, 2nd period is TH
          if (ppctNumbers.length > 1) {
            isPracticalThisLesson = (pIdx > 0);
          } else {
            isPracticalThisLesson = !durationLower.includes('lt');
          }
        }

        const finalLocation = isPracticalThisLesson ? 'Phòng Tin học' : (isLocationLab && pIdx === 0 ? 'Lớp học' : (locationRaw || 'Lớp học'));

        lessons.push({
          id: `ppct_g${sheetGrade}_p${pNum}`,
          grade: sheetGrade,
          lessonNumber: pNum,
          topicName: currentTopic,
          lessonName: lessonTitle,
          location: finalLocation,
          isPractical: isPracticalThisLesson,
          duration: ppctNumbers.length,
          lessonOrderInTopic: pIdx + 1,
          note: noteRaw,
        });
      });
    }
  });

  // Sort lessons by Grade then Lesson Number
  lessons.sort((a, b) => {
    const gA = Number(a.grade) || 0;
    const gB = Number(b.grade) || 0;
    if (gA !== gB) return gA - gB;
    return a.lessonNumber - b.lessonNumber;
  });

  return {
    lessons,
    schoolName: extractedSchool,
    deptName: extractedDept,
    teacherName: extractedTeacher,
    academicYear: extractedYear,
  };
}

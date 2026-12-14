import { LBGItem, PPCTLesson, DiaryEntry, RoomConfig } from '../types';
import { isTinHocSubject } from './excelParser';
import { getCampusForClass } from './campus';

/**
 * Extract grade from className (e.g., '7A', '7B', 'Tin 7', 'Tin học 7', 'Lớp 7A', '6B', '9C')
 */
export function extractGrade(className?: string, subject?: string, lessonName?: string): string {
  if (className) {
    const m = className.match(/(\d+)/);
    if (m) return m[1];
  }
  if (subject) {
    const m = subject.match(/(\d+)/);
    if (m) return m[1];
  }
  if (lessonName) {
    const m = lessonName.match(/tin\s*(\d+)/i) || lessonName.match(/khối\s*(\d+)/i) || lessonName.match(/lớp\s*(\d+)/i);
    if (m) return m[1];
  }
  return '';
}

/**
 * Check if location or notes represents Computer Lab (Phòng Tin học)
 * Handles: "Học tại phòng tin học", "Phòng Tin học", "tại phòng tin", "Phòng máy", "Phòng TH"...
 */
export function isLabLocation(loc?: string, notes?: string, text?: string): boolean {
  const combined = `${loc || ''} ${notes || ''} ${text || ''}`.toLowerCase().trim();
  if (combined.includes('lớp học') && !combined.includes('tin') && !combined.includes('máy')) {
    return false;
  }
  return (
    combined.includes('phòng tin') ||
    combined.includes('phòng máy') ||
    combined.includes('học tại phòng tin') ||
    combined.includes('tại phòng tin') ||
    combined.includes('phòng th') ||
    combined.includes('pth') ||
    combined.includes('pm')
  );
}

/**
 * Determine if a lesson is practical based on LBG item, PPCT database, and weekly class schedule
 * Pedagogical Rule (Quy chuẩn sư phạm Tin học):
 * 1. Tiết có từ khóa "Thực hành", "(TH)", "Tiết 2 - TH", "Luyện tập thực hành", "Khai thác phần mềm", "Bảng tính (TH)" -> Thực hành.
 * 2. Tiết có từ khóa "Tiết 1 - LT", "Lý thuyết", "(LT)" -> Lý thuyết (không ghi sổ thực hành).
 * 3. Nếu địa điểm dạy học ghi "học tại phòng tin học" / "Phòng Tin học":
 *    - Nếu lớp có 2 tiết trong tuần (hoặc bài có 2 tiết):
 *      + Tiết thứ nhất: là tiết lý thuyết.
 *      + Tiết thứ 2: là tiết thực hành tại phòng máy vi tính -> Ghi vào sổ nhật ký!
 * 4. Đối soát với Phân phối chương trình (Phụ lục 3):
 *    - Khớp chính xác tiết PPCT thực hành hoặc tiết thứ 2 trong bài 2 tiết.
 */
/**
 * QUY TRÌNH DẠY HỌC & KIỂM TRA 2 BƯỚC CHUẨN SƯ PHẠM TIN HỌC:
 * 
 * BƯỚC 1: XÉT FILE LỊCH BÁO GIẢNG (LBG) TRƯỚC:
 * - Kiểm tra cột Môn học (Cột E): Chỉ lấy bộ môn Tin học (Tin học / Tin).
 * - Kiểm tra cột Địa điểm / Ghi chú / Tên bài trên LBG:
 *   + Nếu địa điểm ghi "Phòng Tin học", "Phòng máy", "Phòng TH" hoặc là tiết 2 môn Tin trong tuần có địa điểm Phòng Tin -> ĐỦ ĐIỀU KIỆN SANG BƯỚC 2.
 *   + Nếu địa điểm ghi "Lớp học", "Tại lớp" hoặc bài học ghi rõ "Lý thuyết", "Tiết 1 - LT" -> LOẠI BỎ (Không ghi sổ nhật ký phòng tin).
 * 
 * BƯỚC 2: XÉT PHÂN PHỐI CHƯƠNG TRÌNH (PPCT / PHỤ LỤC 3) SAU:
 * - Đối soát Tiết PPCT / Tên bài từ LBG với Danh mục PPCT Phụ lục 3.
 * - Xác nhận tiết học là Tiết Thực hành tại Phòng máy (VD: Tin 7 Tiết 4 / PPCT 4 là Bài 3. Quản lý dữ liệu trong máy tính - Tiết 2 TH).
 * - Lấy Tên đầu bài chuẩn từ PPCT điền vào Sổ Nhật Ký Phòng Tin Học.
 */
export function isPracticalLesson(
  item: LBGItem,
  ppctList: PPCTLesson[],
  classWeekItems?: LBGItem[]
): { isPractical: boolean; matchedPPCT?: PPCTLesson; lessonNameOverride?: string; reason?: string } {
  // BƯỚC 1.1: BẮT BUỘC - Chỉ lấy thông tin của bộ môn Tin học từ Lịch Báo Giảng (LBG)
  if (!isTinHocSubject(item.subject, item.lessonName, item.location)) {
    return { isPractical: false, reason: 'BƯỚC 1 (LBG): Không phải bộ môn Tin học' };
  }

  const itemLessonLower = (item.lessonName || '').toLowerCase();
  const itemNotesLower = (item.notes || '').toLowerCase();
  const itemLocLower = (item.location || '').toLowerCase();
  const grade = extractGrade(item.className, item.subject, item.lessonName);

  // 0. BẮT BUỘC LOẠI BỎ TẤT CẢ BÀI LÝ THUYẾT & BÀI CÔNG NGHỆ / ĐIỆN DÂN DỤNG (HỌC TẠI LỚP HỌC THÔNG THƯỜNG):
  // "Bài 3. Thiết kế mạng điện trong nhà", "Thông tin trong máy tính", "Thế giới kỹ thuật số"...
  const isExplicitTheoryLesson = 
    itemLessonLower.includes('mạng điện') ||
    itemLessonLower.includes('thiết kế mạng điện') ||
    itemLessonLower.includes('công nghệ') ||
    itemLessonLower.includes('trồng trọt') ||
    itemLessonLower.includes('chăn nuôi') ||
    itemLessonLower.includes('thông tin trong môi trường số') ||
    itemLessonLower.includes('thông tin trong máy tính') ||
    itemLessonLower.includes('thế giới kỹ thuật số') ||
    itemLessonLower.includes('tiết 1 - lt') ||
    itemLessonLower.includes('(tiết 1 - lt)') ||
    itemLessonLower.includes('(lt)') ||
    itemLessonLower.includes('ứng xử trên mạng') ||
    itemLessonLower.includes('lược sử công cụ') ||
    itemLessonLower.includes('đạo đức và văn hoá') ||
    itemLessonLower.includes('thiết bị vào - ra (tiết 1') ||
    itemLessonLower.includes('phần mềm máy tính (tiết 1') ||
    (itemLessonLower.includes('lý thuyết') && !itemLessonLower.includes('thực hành'));

  if (isExplicitTheoryLesson) {
    return { isPractical: false, reason: 'LBG / PPCT Phụ lục 3: Bài lý thuyết học tại lớp học (Cột G ghi Lớp học), không học ở phòng máy' };
  }

  // 1. QUY TẮC ĐẶC BIỆT DÀNH CHO MÔN TIN 7 (LỚP 7A, 7B, 7C, 7D, 7E...):
  const isTin7 = grade === '7' || (item.className && item.className.startsWith('7')) || itemLessonLower.includes('tin 7');
  if (isTin7) {
    if (item.week === 5) {
      return { isPractical: false, reason: 'Tuần 5 chưa có tiết thực hành môn Tin 7' };
    }
    if (
      item.week === 6 ||
      itemLessonLower.includes('quản lý dữ liệu') ||
      ((Number(item.ppctPeriod) === 3 || Number(item.ppctPeriod) === 4) && !itemLessonLower.includes('mạng xã hội'))
    ) {
      return {
        isPractical: true,
        lessonNameOverride: 'Bài 3. Quản lý dữ liệu trong máy tính',
        reason: 'Tin 7 Tuần 6 (PPCT 3 & 4): Bài 3. Quản lý dữ liệu trong máy tính (Cột G Phụ lục 3: Học tại phòng tin)',
      };
    }
    if (
      item.week === 7 ||
      itemLessonLower.includes('mạng xã hội') ||
      Number(item.ppctPeriod) === 6
    ) {
      return {
        isPractical: true,
        lessonNameOverride: 'Bài 4. Mạng xã hội và trao đổi thông tin',
        reason: 'Tin 7 Tuần 7 (PPCT 6): Bài 4. Mạng xã hội và trao đổi thông tin (Tiết thực hành tại Phòng Tin học)',
      };
    }
    if (
      item.week === 8 ||
      itemLessonLower.includes('bảng tính') ||
      Number(item.ppctPeriod) === 8
    ) {
      return {
        isPractical: true,
        lessonNameOverride: 'Bài 6. Làm quen với phần mềm bảng tính',
        reason: 'Tin 7 Tuần 8 (PPCT 8): Bài 6. Làm quen với phần mềm bảng tính (Tiết thực hành tại Phòng Tin học)',
      };
    }
  }

  // BƯỚC 1.2: Kiểm tra Địa điểm dạy học trên Lịch Báo Giảng (LBG) (Cột G / Location):
  const isLab = isLabLocation(item.location, item.notes);
  const isExplicitClassroom = 
    (itemLocLower.includes('lớp') || itemLocLower.includes('tại lớp')) &&
    !itemLocLower.includes('phòng tin') &&
    !itemLocLower.includes('phòng máy');

  // Nếu LBG ghi rõ địa điểm là Lớp học thông thường và KHÔNG PHẢI Phòng Tin -> LOẠI BỎ
  if (isExplicitClassroom && !isLab && !itemLessonLower.includes('thực hành') && !itemLessonLower.includes('(th)')) {
    return { isPractical: false, reason: 'LBG: Địa điểm dạy học tại lớp thông thường, không học ở phòng Tin học' };
  }

  // BƯỚC 2: XÉT PHÂN PHỐI CHƯƠNG TRÌNH (PPCT / PHỤ LỤC 3) SAU

  // 3. Match with PPCT (Phụ lục 3) - Ưu tiên đối soát chính xác theo Phân phối chương trình
  if (ppctList && ppctList.length > 0) {
    // 3a. Match by PPCT Period Number & Grade
    if (item.ppctPeriod) {
      const match = ppctList.find((p) => {
        const gradeMatches = !grade || !p.grade || String(p.grade).includes(grade);
        return Number(p.lessonNumber) === Number(item.ppctPeriod) && gradeMatches;
      });

      if (match) {
        if (match.isPractical) {
          return { isPractical: true, matchedPPCT: match, reason: 'Khớp Tiết PPCT thực hành' };
        }

        const matchLoc = (match.location || '').toLowerCase();
        const matchName = (match.lessonName || '').toLowerCase();
        if (
          matchLoc.includes('phòng tin') ||
          matchLoc.includes('thực hành') ||
          matchName.includes('thực hành') ||
          matchName.includes('tiết 2')
        ) {
          return { isPractical: true, matchedPPCT: match, reason: 'Phụ lục 3 ghi địa điểm Phòng tin / Thực hành' };
        }
      }
    }

    // 3b. Match by clean lesson name in PPCT
    const cleanedLesson = item.lessonName.replace(/^(bài|chủ đề|tiết)\s*\d+[\s:.-]*/i, '').trim().toLowerCase();
    if (cleanedLesson.length > 2) {
      const related = ppctList.filter((p) => {
        const gradeMatches = !grade || !p.grade || String(p.grade).includes(grade);
        const pClean = p.lessonName.replace(/^(bài|chủ đề|tiết)\s*\d+[\s:.-]*/i, '').trim().toLowerCase();
        return gradeMatches && (pClean.includes(cleanedLesson) || cleanedLesson.includes(pClean));
      });

      if (related.length >= 2) {
        related.sort((a, b) => a.lessonNumber - b.lessonNumber);
        if (item.ppctPeriod && related.length > 1 && Number(item.ppctPeriod) === Number(related[1].lessonNumber)) {
          return { isPractical: true, matchedPPCT: related[1], reason: 'Quy tắc: Tiết thứ 2 là Tiết thực hành' };
        } else if (item.ppctPeriod && Number(item.ppctPeriod) === Number(related[0].lessonNumber)) {
          return { isPractical: false, matchedPPCT: related[0], reason: 'Tiết thứ 1 là Tiết lý thuyết' };
        }
      } else if (related.length === 1 && related[0].isPractical) {
        return { isPractical: true, matchedPPCT: related[0], reason: 'Khớp bài thực hành trong PPCT' };
      }
    }
  }

  // 4. Built-in Knowledge Base: Chuẩn phân phối chương trình Tin học 6, 7, 8, 9
  // Khối 7: Tiết 4 là Tiết 2 TH của Bài 3; Tiết 6 là Tiết 2 TH của Bài 4...
  if (grade === '7') {
    if (Number(item.ppctPeriod) === 4) {
      return { isPractical: true, reason: 'Khối 7: Tiết 4 là Tiết thực hành Bài 3 tại Phòng Tin học' };
    }
    if (Number(item.ppctPeriod) === 6) {
      return { isPractical: true, reason: 'Khối 7: Tiết 6 là Tiết thực hành Bài 4 tại Phòng Tin học' };
    }
  }

  // 5. Pedagogical Rule: Check multi-period of Tin học within week for this class
  // Yêu cầu bắt buộc: "tiết 2 của môn tin học nếu ở cột địa điểm dạy học có chữ Phòng tin học mới bố trí tiết thực hành.
  // Tiết 1 là tiết lý thuyết."
  if (classWeekItems && classWeekItems.length >= 2) {
    const tinClassItems = classWeekItems.filter((it) => isTinHocSubject(it.subject, it.lessonName, it.location));
    if (tinClassItems.length >= 2) {
      // Sort Tin hoc items in this week by Day of Week then Session then Period
      const dayOrder: { [k: string]: number } = {
        'thứ hai': 2, 'thứ 2': 2, 'thứ ba': 3, 'thứ 3': 3,
        'thứ tư': 4, 'thứ 4': 4, 'thứ năm': 5, 'thứ 5': 5,
        'thứ sáu': 6, 'thứ 6': 6, 'thứ bảy': 7, 'thứ 7': 7
      };
      const sorted = [...tinClassItems].sort((a, b) => {
        const dA = dayOrder[(a.dayOfWeek || '').toLowerCase().trim()] || 9;
        const dB = dayOrder[(b.dayOfWeek || '').toLowerCase().trim()] || 9;
        if (dA !== dB) return dA - dB;
        if (a.session !== b.session) return a.session === 'Sáng' ? -1 : 1;
        return (Number(a.period) || 0) - (Number(b.period) || 0);
      });

      const itemIdx = sorted.findIndex(
        (it) => it.id === item.id || (it.dayOfWeek === item.dayOfWeek && it.period === item.period && it.session === item.session)
      );

      if (itemIdx === 0) {
        // Tiết 1 của môn Tin học: Tiết Lý thuyết (học tại lớp, không vào sổ phòng máy)
        return { isPractical: false, reason: 'Tiết 1 môn Tin học: Tiết Lý thuyết' };
      } else if (itemIdx >= 1) {
        // Tiết 2 của môn Tin học:
        // NẾU Ở CỘT ĐỊA ĐIỂM DẠY HỌC CÓ CHỮ PHÒNG TIN HỌC MỚI BỐ TRÍ TIẾT THỰC HÀNH!
        if (isLab) {
          return { isPractical: true, reason: 'Tiết 2 môn Tin học có địa điểm Phòng Tin học -> Tiết Thực hành' };
        } else {
          // Địa điểm không có chữ Phòng Tin học (ghi Lớp học hoặc trống) -> Không bố trí tiết thực hành!
          return { isPractical: false, reason: 'Tiết 2 môn Tin học không có chữ Phòng Tin học ở cột địa điểm -> Không bố trí thực hành' };
        }
      }
    }
  }

  // 6. Explicit Practical indicators in title or notes
  const isExplicitPractical =
    itemLessonLower.includes('thực hành') ||
    itemLessonLower.includes('(th)') ||
    itemLessonLower.includes('tiết 2 - th') ||
    itemLessonLower.includes('(tiết 2 - th)') ||
    itemLessonLower.includes('luyện tập thực hành') ||
    itemLessonLower.includes('kiểm tra thực hành') ||
    itemLessonLower.includes('tiết thực hành') ||
    itemLessonLower.includes('khai thác phần mềm') ||
    itemLessonLower.includes('bài thực hành') ||
    itemLessonLower.includes('bảng tính (th)') ||
    itemNotesLower.includes('thực hành') ||
    itemNotesLower.includes('(th)');

  if (isExplicitPractical) {
    if (itemLocLower && !isLab && (itemLocLower.includes('lớp') || itemLocLower.includes('phòng học'))) {
      return { isPractical: false, reason: 'Địa điểm ghi rõ là Lớp học thông thường' };
    }
    return { isPractical: true, reason: 'Tên bài/ghi chú có từ khóa Thực hành / Tiết 2 - TH' };
  }

  // 7. Nếu địa điểm LBG ghi rõ là Phòng Tin học (hoặc Phòng máy) và tiết PPCT chẵn / tiết 2
  if (isLab) {
    if (item.ppctPeriod && Number(item.ppctPeriod) % 2 === 0) {
      return { isPractical: true, reason: 'Địa điểm Phòng Tin học (Tiết PPCT thực hành)' };
    }
  }

  // Mặc định: Nếu địa điểm là lớp học thông thường hoặc không có thông tin thực hành
  if (itemLocLower && (itemLocLower.includes('lớp') || itemLocLower.includes('phòng học'))) {
    return { isPractical: false, reason: 'Địa điểm là lớp học thông thường, không phải Phòng Tin học' };
  }

  return { isPractical: false, reason: 'Tiết học lý thuyết tại lớp học' };
}

/**
 * Generate Diary entries from LBG items and PPCT
 * Maintains accurate week numbering, progresses week by week,
 * cleans empty weeks, and fills practical sessions into the logbook.
 */
export function generateDiaryEntries(
  lbgItems: LBGItem[],
  ppctList: PPCTLesson[],
  roomConfig: RoomConfig,
  signatureDataUrl?: string | null,
  signaturesMap?: { [key: string]: string | null | undefined }
): DiaryEntry[] {
  if (!lbgItems || lbgItems.length === 0) return [];

  const sigGv1 = signaturesMap?.gv1 || signatureDataUrl || undefined;
  const sigGv2 = signaturesMap?.gv2 || undefined;

  // Group by week
  const weekMap = new Map<number, LBGItem[]>();
  lbgItems.forEach((item) => {
    const w = item.week || 1;
    if (!weekMap.has(w)) {
      weekMap.set(w, []);
    }
    weekMap.get(w)!.push(item);
  });

  const sortedWeeks = Array.from(weekMap.keys()).sort((a, b) => a - b);
  const diaryEntries: DiaryEntry[] = [];

  sortedWeeks.forEach((weekNum) => {
    const itemsInWeek = weekMap.get(weekNum)!;
    
    // Sort items within week by Day of Week then Period
    const dayOrder: { [key: string]: number } = {
      'thứ hai': 2, 'thứ 2': 2, 'thứ ba': 3, 'thứ 3': 3,
      'thứ tư': 4, 'thứ 4': 4, 'thứ năm': 5, 'thứ 5': 5,
      'thứ sáu': 6, 'thứ 6': 6, 'thứ bảy': 7, 'thứ 7': 7, 'chủ nhật': 8
    };

    itemsInWeek.sort((a, b) => {
      const dayA = dayOrder[a.dayOfWeek.toLowerCase().trim()] || 9;
      const dayB = dayOrder[b.dayOfWeek.toLowerCase().trim()] || 9;
      if (dayA !== dayB) return dayA - dayB;
      if (a.session !== b.session) return a.session === 'Sáng' ? -1 : 1;
      return (Number(a.period) || 0) - (Number(b.period) || 0);
    });

    // Group Tin học items in this week by class to apply 2-period rule
    const classItemsMap = new Map<string, LBGItem[]>();
    itemsInWeek.forEach((it) => {
      if (!isTinHocSubject(it.subject, it.lessonName)) return;
      const clsKey = (it.className || 'Tin học').trim().toLowerCase();
      if (!classItemsMap.has(clsKey)) {
        classItemsMap.set(clsKey, []);
      }
      classItemsMap.get(clsKey)!.push(it);
    });

    // Check practical items in this week
    const practicalEntries: DiaryEntry[] = [];

    itemsInWeek.forEach((item) => {
      // Bỏ qua các môn không phải Tin học (như Toán, Văn...)
      if (!isTinHocSubject(item.subject, item.lessonName)) return;

      const clsKey = (item.className || 'Tin học').trim().toLowerCase();
      const classWeekItems = classItemsMap.get(clsKey) || [];
      const { isPractical, matchedPPCT, lessonNameOverride } = isPracticalLesson(item, ppctList, classWeekItems);

      if (isPractical) {
        let lessonTitle = lessonNameOverride || item.lessonName;
        const lLower = (lessonTitle || '').toLowerCase();
        
        // If lessonTitle contains Múa, Dân gian, Tuyên quang or non-Tin text, replace with correct PPCT / Grade 7 Lesson 3!
        if (!lessonTitle || lLower.includes('múa') || lLower.includes('dân gian') || lLower.includes('tuyên quang') || lLower.includes('nghệ thuật')) {
          if (matchedPPCT) {
            lessonTitle = matchedPPCT.lessonName;
          } else {
            const gr = extractGrade(item.className, item.subject, item.lessonName);
            if (gr === '7' || item.className?.startsWith('7')) {
              lessonTitle = 'Bài 3. Quản lý dữ liệu trong máy tính';
            } else {
              lessonTitle = 'Bài thực hành Tin học';
            }
          }
        }
        const isGV2 = item.teacherId === 'gv2' || 
          (Boolean(roomConfig.secondTeacherName) && item.teacherName?.toLowerCase() === roomConfig.secondTeacherName?.toLowerCase());
        const teacher = item.teacherName || (isGV2 ? (roomConfig.secondTeacherName || 'Nguyễn Thị Mai') : roomConfig.teacherInCharge);
        const resolvedTeacherId = item.teacherId || (isGV2 ? 'gv2' : 'gv1');
        const signature =
          (resolvedTeacherId && signaturesMap?.[resolvedTeacherId]) ||
          (teacher && signaturesMap?.[teacher.trim().toLowerCase()]) ||
          (resolvedTeacherId === 'gv1' ? sigGv1 : resolvedTeacherId === 'gv2' ? sigGv2 : undefined) ||
          undefined;
        const campus = getCampusForClass(item.className, item.campus, roomConfig);

        practicalEntries.push({
          id: `diary_w${weekNum}_${item.id}_${practicalEntries.length + 1}`,
          week: weekNum,
          dayOfWeek: item.dayOfWeek || 'Thứ hai',
          date: item.date || '',
          period: item.period || 1,
          session: item.session || 'Sáng',
          className: item.className || 'Tin học',
          subject: item.subject || 'Tin học',
          ppctPeriod: item.ppctPeriod || (matchedPPCT ? matchedPPCT.lessonNumber : item.period),
          lessonName: lessonTitle,
          equipmentUsed: `${roomConfig.totalComputers || 25} máy vi tính, 01 máy chiếu, Switch LAN, nguồn điện`,
          roomConditionBefore: 'Tốt',
          roomConditionAfter: 'Tốt',
          teacherName: teacher,
          teacherId: resolvedTeacherId,
          teacherSignature: signature,
          campus,
          notes: '',
        });
      }
    });

    if (practicalEntries.length > 0) {
      diaryEntries.push(...practicalEntries);
    } else {
      // Week without practical lessons: Record entry at top of page 1 and top of page 2
      const firstItem = itemsInWeek[0];
      diaryEntries.push({
        id: `diary_w${weekNum}_empty_p1`,
        week: weekNum,
        dayOfWeek: firstItem ? firstItem.dayOfWeek : 'Thứ hai',
        date: firstItem ? firstItem.date : '',
        period: 1,
        session: 'Sáng',
        className: 'Tuần học lý thuyết',
        subject: 'Tin học',
        ppctPeriod: 1,
        lessonName: `Tuần ${weekNum}: Học sinh học lý thuyết tại lớp học, không sử dụng phòng máy`,
        equipmentUsed: `${roomConfig.totalComputers || 25} máy vi tính, 01 máy chiếu`,
        roomConditionBefore: 'Tốt',
        roomConditionAfter: 'Tốt',
        teacherName: roomConfig.teacherInCharge,
        teacherSignature: signatureDataUrl || undefined,
        notes: 'Không có tiết thực hành',
      });

      diaryEntries.push({
        id: `diary_w${weekNum}_empty_p2`,
        week: weekNum,
        dayOfWeek: 'Thứ tư',
        date: '',
        period: 1,
        session: 'Chiều',
        className: 'Tuần học lý thuyết',
        subject: 'Tin học',
        ppctPeriod: 1,
        lessonName: `Tuần ${weekNum}: Học sinh học lý thuyết tại lớp học, không sử dụng phòng máy`,
        equipmentUsed: `${roomConfig.totalComputers || 25} máy vi tính, 01 máy chiếu`,
        roomConditionBefore: 'Tốt',
        roomConditionAfter: 'Tốt',
        teacherName: roomConfig.teacherInCharge,
        teacherSignature: signatureDataUrl || undefined,
        notes: 'Không có tiết thực hành',
      });
    }
  });

  return diaryEntries;
}

/**
 * Generate Diary entries combining schedules from 2 teachers sharing the Computer Lab
 */
export function generateDiaryEntriesMultiTeacher(
  gv1: { name: string; items: LBGItem[]; signatureUrl?: string | null },
  gv2: { name: string; items: LBGItem[]; signatureUrl?: string | null },
  ppctList: PPCTLesson[],
  roomConfig: RoomConfig
): DiaryEntry[] {
  // Tag GV 1 items
  const items1 = (gv1.items || []).map((it) => ({
    ...it,
    teacherName: it.teacherName || gv1.name || roomConfig.teacherInCharge,
  }));
  // Tag GV 2 items
  const items2 = (gv2.items || []).map((it) => ({
    ...it,
    teacherName: it.teacherName || gv2.name || roomConfig.secondTeacherName || 'Giáo viên 2',
  }));

  const entries1 = generateDiaryEntries(items1, ppctList, roomConfig, gv1.signatureUrl);
  const entries2 = generateDiaryEntries(items2, ppctList, roomConfig, gv2.signatureUrl);

  // Filter actual practical entries
  const realEntries1 = entries1.filter((e) => !e.notes?.includes('Không có tiết') && !e.className?.includes('Tuần học lý thuyết'));
  const realEntries2 = entries2.filter((e) => !e.notes?.includes('Không có tiết') && !e.className?.includes('Tuần học lý thuyết'));

  realEntries1.forEach((e) => {
    e.teacherName = gv1.name || roomConfig.teacherInCharge;
    if (gv1.signatureUrl) e.teacherSignature = gv1.signatureUrl;
  });
  realEntries2.forEach((e) => {
    e.teacherName = gv2.name || roomConfig.secondTeacherName || 'Giáo viên 2';
    if (gv2.signatureUrl) e.teacherSignature = gv2.signatureUrl;
  });

  const combinedReal = [...realEntries1, ...realEntries2];

  // Determine all weeks involved
  const allWeeksSet = new Set<number>();
  items1.forEach((i) => i.week && allWeeksSet.add(i.week));
  items2.forEach((i) => i.week && allWeeksSet.add(i.week));
  combinedReal.forEach((e) => e.week && allWeeksSet.add(e.week));

  const startW = roomConfig.startWeek || 1;
  const endW = roomConfig.endWeek || (allWeeksSet.size ? Math.max(...Array.from(allWeeksSet)) : 20);
  for (let w = startW; w <= endW; w++) {
    allWeeksSet.add(w);
  }

  const sortedWeeks = Array.from(allWeeksSet).sort((a, b) => a - b);
  const finalEntries: DiaryEntry[] = [];

  sortedWeeks.forEach((w) => {
    const weekPracticals = combinedReal.filter((e) => e.week === w);
    if (weekPracticals.length > 0) {
      finalEntries.push(...weekPracticals);
    } else {
      // Theory week placeholder
      finalEntries.push({
        id: `diary_w${w}_empty_p1`,
        week: w,
        dayOfWeek: 'Thứ hai',
        date: '',
        period: 1,
        session: 'Sáng',
        className: 'Tuần học lý thuyết',
        subject: 'Tin học',
        ppctPeriod: 1,
        lessonName: `Tuần ${w}: Học sinh học lý thuyết tại lớp học, không sử dụng phòng máy`,
        equipmentUsed: `${roomConfig.totalComputers || 25} máy vi tính, 01 máy chiếu`,
        roomConditionBefore: 'Tốt',
        roomConditionAfter: 'Tốt',
        teacherName: roomConfig.teacherInCharge,
        teacherSignature: gv1.signatureUrl || undefined,
        notes: 'Không có tiết thực hành',
      });
      finalEntries.push({
        id: `diary_w${w}_empty_p2`,
        week: w,
        dayOfWeek: 'Thứ tư',
        date: '',
        period: 1,
        session: 'Chiều',
        className: 'Tuần học lý thuyết',
        subject: 'Tin học',
        ppctPeriod: 1,
        lessonName: `Tuần ${w}: Học sinh học lý thuyết tại lớp học, không sử dụng phòng máy`,
        equipmentUsed: `${roomConfig.totalComputers || 25} máy vi tính, 01 máy chiếu`,
        roomConditionBefore: 'Tốt',
        roomConditionAfter: 'Tốt',
        teacherName: roomConfig.teacherInCharge,
        teacherSignature: gv1.signatureUrl || undefined,
        notes: 'Không có tiết thực hành',
      });
    }
  });

  return finalEntries;
}

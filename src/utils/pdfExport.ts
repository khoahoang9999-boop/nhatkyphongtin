import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { CampusId, DiaryEntry, RoomConfig } from '../types';
import { loadVietnameseFontToJsPDF } from './pdfFont';
import {
  buildWeekDateHints,
  filterEntriesByCampus,
  getCampusMeta,
  getCampusRoomName,
  hasMultipleCampusesEnabled,
} from './campus';

export interface WeekGridRow {
  dayOfWeek: string;
  dayNumber: string; // 2, 3, 4, 5, 6
  date: string;
  session: 'Sáng' | 'Chiều';
  period: number;
  className: string;
  ppctPeriod: string;
  lessonName: string;
  conditionBefore: string;
  conditionAfter: string;
  teacherName: string;
  teacherId?: string;
  signatureUrl?: string;
  note?: string;
}

/**
 * Parse DD/MM/YYYY into day, month, year
 */
export function parseDateParts(dateStr: string): { day: number; month: number; year: number } | null {
  if (!dateStr) return null;
  const parts = dateStr.split(/[/.-]/);
  if (parts.length >= 3) {
    const day = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    let year = parseInt(parts[2], 10);
    if (year < 100) year += 2000;
    if (!isNaN(day) && !isNaN(month) && !isNaN(year) && day > 0 && month > 0) {
      return { day, month, year };
    }
  }
  return null;
}

/**
 * Add or subtract days from a date string (DD/MM/YYYY)
 */
export function addDaysToDateStr(dateStr: string, daysToAdd: number): string {
  const p = parseDateParts(dateStr);
  if (!p) return dateStr;
  const d = new Date(p.year, p.month - 1, p.day);
  if (!isNaN(d.getTime())) {
    d.setDate(d.getDate() + daysToAdd);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
  return dateStr;
}

/**
 * Normalize Vietnamese Day of Week to digit ('2', '3', '4', '5', '6', '7', 'cn')
 */
export function normalizeDayNumber(dayStr?: string): string {
  if (!dayStr) return '';
  const d = dayStr.trim().toLowerCase();
  if (d.includes('hai') || d.includes('2')) return '2';
  if (d.includes('ba') || d.includes('3')) return '3';
  if (d.includes('tư') || d.includes('tu') || d.includes('4')) return '4';
  if (d.includes('năm') || d.includes('nam') || d.includes('5')) return '5';
  if (d.includes('sáu') || d.includes('sau') || d.includes('6')) return '6';
  if (d.includes('bảy') || d.includes('bay') || d.includes('7')) return '7';
  if (d.includes('chủ nhật') || d.includes('cn') || d.includes('8')) return 'cn';
  return '';
}

/**
 * Standardize Vietnamese Day string to 'Thứ hai', 'Thứ ba'...
 */
export function normalizeDayOfWeek(dayStr?: string): string {
  const num = normalizeDayNumber(dayStr);
  switch (num) {
    case '2': return 'Thứ hai';
    case '3': return 'Thứ ba';
    case '4': return 'Thứ tư';
    case '5': return 'Thứ năm';
    case '6': return 'Thứ sáu';
    case '7': return 'Thứ bảy';
    default: return dayStr || 'Thứ hai';
  }
}

/**
 * Calculate the exact Monday (Thứ hai) date for any given date
 * (e.g. Wednesday 26/08/2026 -> Monday 24/08/2026)
 */
export function getMondayOfDate(dateStr: string): string {
  const p = parseDateParts(dateStr);
  if (!p) return dateStr;
  const d = new Date(p.year, p.month - 1, p.day);
  if (isNaN(d.getTime())) return dateStr;
  const jsDay = d.getDay(); // 0 = Sun, 1 = Mon, 2 = Tue, 3 = Wed, 4 = Thu, 5 = Fri, 6 = Sat
  const diffToMonday = jsDay === 0 ? -6 : 1 - jsDay;
  d.setDate(d.getDate() + diffToMonday);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Build standard weekly grid with 100% calendar-accurate dates
 * (Thứ 2 = Monday, Thứ 3 = Tuesday, Thứ 4 = Wednesday, Thứ 5 = Thursday, Thứ 6 = Friday)
 */
export function buildWeeklyGrid(
  weekNum: number,
  entries: DiaryEntry[],
  roomConfig: RoomConfig,
  signatureDataUrl?: string | null,
  signaturesMap?: { [key: string]: string | null | undefined },
  weekDateHints?: Record<number, string>
): { rows: WeekGridRow[]; weekDates: { [day: string]: string } } {
  const days = [
    { name: 'Thứ hai', num: '2', offset: 0 },
    { name: 'Thứ ba', num: '3', offset: 1 },
    { name: 'Thứ tư', num: '4', offset: 2 },
    { name: 'Thứ năm', num: '5', offset: 3 },
    { name: 'Thứ sáu', num: '6', offset: 4 },
  ];

  const weekEntries = entries.filter((e) => e.week === weekNum);
  
  // Find any valid date in this week's entries
  let anchorDate = '';
  for (const e of weekEntries) {
    if (e.date && parseDateParts(e.date)) {
      anchorDate = e.date;
      break;
    }
  }

  // Fallback 1: Use exact date hint from the other campus / LBG for this same week
  if (!anchorDate && weekDateHints && weekDateHints[weekNum] && parseDateParts(weekDateHints[weekNum])) {
    anchorDate = weekDateHints[weekNum];
  }

  // Fallback 2: Calculate week offset from any known dated entry or hint
  if (!anchorDate && entries.length > 0) {
    const firstWithDate = entries.find((e) => e.date && parseDateParts(e.date));
    if (firstWithDate) {
      const weekDiff = weekNum - firstWithDate.week;
      anchorDate = addDaysToDateStr(firstWithDate.date, weekDiff * 7);
    }
  }

  if (!anchorDate && weekDateHints) {
    const hintEntries = Object.entries(weekDateHints).filter(([, d]) => d && parseDateParts(d));
    if (hintEntries.length > 0) {
      const [hintWeekStr, hintDate] = hintEntries[0];
      const weekDiff = weekNum - Number(hintWeekStr);
      anchorDate = addDaysToDateStr(hintDate, weekDiff * 7);
    }
  }

  // Calculate true Monday (Thứ hai) for this week
  const weekDates: { [day: string]: string } = {};
  if (anchorDate) {
    const mondayDate = getMondayOfDate(anchorDate);
    days.forEach((d) => {
      weekDates[d.num] = addDaysToDateStr(mondayDate, d.offset);
    });
  }

  const gridRows: WeekGridRow[] = [];

  days.forEach((day) => {
    const dayDate = weekDates[day.num] || '';

    // Sáng: 5 tiết (1 -> 5)
    for (let p = 1; p <= 5; p++) {
      const matched = weekEntries.find((e) => {
        const entryDayNum = normalizeDayNumber(e.dayOfWeek);
        const matchesDay = entryDayNum === day.num || (e.date && e.date === dayDate);
        const matchesSession = e.session === 'Sáng';
        const matchesPeriod = Number(e.period) === p;
        return matchesDay && matchesSession && matchesPeriod && !e.notes?.includes('Không có tiết');
      });

      const hasPractical = Boolean(matched && (matched.className || matched.lessonName));

      gridRows.push({
        dayOfWeek: day.name,
        dayNumber: day.num,
        date: dayDate || (matched ? matched.date : ''),
        session: 'Sáng',
        period: p,
        className: matched ? matched.className : '',
        ppctPeriod: matched ? String(matched.ppctPeriod) : '',
        lessonName: matched ? matched.lessonName : '',
        conditionBefore: hasPractical ? (matched?.roomConditionBefore || 'Tốt') : '',
        conditionAfter: hasPractical ? (matched?.roomConditionAfter || 'Tốt') : '',
        teacherName: hasPractical ? (matched?.teacherName || roomConfig.teacherInCharge || 'Hoàng Văn Đình Khoa') : '',
        teacherId: hasPractical ? matched?.teacherId : undefined,
        signatureUrl: hasPractical 
          ? (matched?.teacherSignature || 
              (matched?.teacherId && signaturesMap?.[matched.teacherId]) ||
              (matched?.teacherName && signaturesMap?.[matched.teacherName.trim().toLowerCase()]) ||
              undefined)
          : undefined,
        note: matched ? (matched.notes || '') : '',
      });
    }

    // Chiều: 3 tiết (1 -> 3)
    for (let p = 1; p <= 3; p++) {
      const matched = weekEntries.find((e) => {
        const entryDayNum = normalizeDayNumber(e.dayOfWeek);
        const matchesDay = entryDayNum === day.num || (e.date && e.date === dayDate);
        const matchesSession = e.session === 'Chiều';
        const matchesPeriod = Number(e.period) === p;
        return matchesDay && matchesSession && matchesPeriod && !e.notes?.includes('Không có tiết');
      });

      const hasPractical = Boolean(matched && (matched.className || matched.lessonName));

      gridRows.push({
        dayOfWeek: day.name,
        dayNumber: day.num,
        date: dayDate || (matched ? matched.date : ''),
        session: 'Chiều',
        period: p,
        className: matched ? matched.className : '',
        ppctPeriod: matched ? String(matched.ppctPeriod) : '',
        lessonName: matched ? matched.lessonName : '',
        conditionBefore: hasPractical ? (matched?.roomConditionBefore || 'Tốt') : '',
        conditionAfter: hasPractical ? (matched?.roomConditionAfter || 'Tốt') : '',
        teacherName: hasPractical ? (matched?.teacherName || roomConfig.teacherInCharge || 'Hoàng Văn Đình Khoa') : '',
        teacherId: hasPractical ? matched?.teacherId : undefined,
        signatureUrl: hasPractical 
          ? (matched?.teacherSignature || 
              (matched?.teacherId && signaturesMap?.[matched.teacherId]) ||
              (matched?.teacherName && signaturesMap?.[matched.teacherName.trim().toLowerCase()]) ||
              undefined)
          : undefined,
        note: matched ? (matched.notes || '') : '',
      });
    }
  });

  // Quy chuẩn: "Tuần học lý thuyết nội dung này sẽ ghi ở đầu trang 1 và trang 2 của tuần"
  const isTheoryWeek = !weekEntries.some(
    (e) => e.className && !e.className.includes('Tuần học lý thuyết') && !e.notes?.includes('Không có tiết')
  );

  if (isTheoryWeek && gridRows.length >= 22) {
    const theoryTitle = `Tuần ${weekNum}: Học sinh học lý thuyết tại lớp học, không sử dụng phòng máy`;
    const teacher = roomConfig.teacherInCharge || 'Hoàng Văn Đình Khoa';

    // Đầu trang 1: Hàng 0 (Thứ 2, Sáng, Tiết 1)
    gridRows[0].className = 'Tuần học lý thuyết';
    gridRows[0].ppctPeriod = '';
    gridRows[0].lessonName = theoryTitle;
    gridRows[0].conditionBefore = '';
    gridRows[0].conditionAfter = '';
    gridRows[0].teacherName = '';
    gridRows[0].signatureUrl = undefined;

    // Đầu trang 2: Hàng 21 (Thứ 4, Chiều, Tiết 1)
    gridRows[21].className = 'Tuần học lý thuyết';
    gridRows[21].ppctPeriod = '';
    gridRows[21].lessonName = theoryTitle;
    gridRows[21].conditionBefore = '';
    gridRows[21].conditionAfter = '';
    gridRows[21].teacherName = '';
    gridRows[21].signatureUrl = undefined;
  }

  return { rows: gridRows, weekDates };
}

/**
 * Darken and bolden signature strokes by processing pixel values (enhancing contrast and opacity)
 */
export function makeSignatureBold(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image')) {
      resolve(dataUrl);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = imageData.data;
        
        for (let i = 0; i < data.length; i += 4) {
          const alpha = data[i + 3];
          if (alpha > 10) {
            // Darken RGB towards solid black (#000000) for high-contrast bold signature strokes
            data[i] = Math.max(0, Math.floor(data[i] * 0.15));     // Red
            data[i + 1] = Math.max(0, Math.floor(data[i + 1] * 0.15)); // Green
            data[i + 2] = Math.max(0, Math.floor(data[i + 2] * 0.15)); // Blue
            data[i + 3] = Math.min(255, Math.floor(alpha * 1.6)); // Boost stroke opacity
          }
        }
        ctx.putImageData(imageData, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch (e) {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * Export PDF in A4 LANDSCAPE (Khổ giấy A4 nằm ngang)
 * Quy chuẩn nghiêm ngặt:
 * 1. Chỉ bố trí nội dung 1 tuần trên đúng 2 trang giấy A4 (không có trang thứ 3).
 * 2. Cả trang 1 và trang 2 đều được gán tiêu đề đầu trang đầy đủ.
 * 3. Tuần học lý thuyết: Nội dung ghi ở đầu trang 1 (Thứ 2, Tiết 1) và đầu trang 2 (Thứ 4, Tiết 1 Chiều).
 * 4. Cỡ chữ nội dung chuẩn 13pt (trừ tiêu đề và cột thứ ngày tháng năm).
 * 5. Lề trên chuẩn 2cm (20mm). Chữ ký căn giữa nằm trên tên giáo viên.
 */
export async function exportDiaryToPDF(
  entries: DiaryEntry[],
  roomConfig: RoomConfig,
  signatureDataUrl?: string | null,
  selectedWeekFilter?: number | 'ALL',
  fromWeek?: number,
  toWeek?: number,
  signaturesMap?: { [key: string]: string | null | undefined },
  campus?: CampusId,
  weekDateHints?: Record<number, string>
): Promise<void> {
  // Pre-process ALL signatures in signaturesMap to make them dark, bold, and crisp
  const boldSignatureUrl = signatureDataUrl ? await makeSignatureBold(signatureDataUrl) : signatureDataUrl;
  const boldSignaturesMap: { [key: string]: string | null | undefined } = {};
  if (signaturesMap) {
    const uniqueUrlCache = new Map<string, string>();
    for (const [key, val] of Object.entries(signaturesMap)) {
      if (val && typeof val === 'string') {
        if (uniqueUrlCache.has(val)) {
          boldSignaturesMap[key] = uniqueUrlCache.get(val);
        } else {
          const bolded = await makeSignatureBold(val);
          uniqueUrlCache.set(val, bolded);
          boldSignaturesMap[key] = bolded;
        }
      } else {
        boldSignaturesMap[key] = val;
      }
    }
  }

  const effectiveWeekDateHints = weekDateHints || buildWeekDateHints(entries);
  const isMultiCampus = hasMultipleCampusesEnabled(roomConfig, entries);
  const scopedEntries = campus ? filterEntriesByCampus(entries, campus, roomConfig) : entries;

  // A4 Landscape: Width 297mm x Height 210mm
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  // Load Vietnamese Times New Roman Unicode font
  const fontLoaded = await loadVietnameseFontToJsPDF(doc);
  const fontName = fontLoaded ? 'TimesNewRoman' : 'times';

  const availableWeeks = Array.from(new Set(scopedEntries.map((e) => e.week))).sort((a, b) => a - b);
  
  let weeksToExport: number[] = [];

  // Range fromWeek -> toWeek has highest priority when specified
  if (fromWeek !== undefined && toWeek !== undefined) {
    const start = Math.min(fromWeek, toWeek);
    const end = Math.max(fromWeek, toWeek);
    for (let w = start; w <= end; w++) {
      weeksToExport.push(w);
    }
  } else if (selectedWeekFilter && selectedWeekFilter !== 'ALL') {
    weeksToExport = [selectedWeekFilter];
  } else if (roomConfig.startWeek && roomConfig.endWeek) {
    const start = Math.min(roomConfig.startWeek, roomConfig.endWeek);
    const end = Math.max(roomConfig.startWeek, roomConfig.endWeek);
    for (let w = start; w <= end; w++) {
      weeksToExport.push(w);
    }
  } else {
    weeksToExport = availableWeeks.length > 0 ? availableWeeks : [1];
  }

  // Table Column Headers: 9 standard columns
  const tableHead = [
    [
      { content: 'Thứ, ngày,\ntháng, năm', rowSpan: 1 },
      { content: 'Buổi', rowSpan: 1 },
      { content: 'Tiết\ntheo\nTKB', rowSpan: 1 },
      { content: 'Lớp', rowSpan: 1 },
      { content: 'Tiết\ntheo\nPPCT', rowSpan: 1 },
      { content: 'Tên đầu bài, nội dung', rowSpan: 1 },
      { content: 'Tình trạng\ntrước khi\nsử dụng', rowSpan: 1 },
      { content: 'Tình trạng\nsau khi\nsử dụng', rowSpan: 1 },
      { content: 'Giáo viên dạy', rowSpan: 1 },
    ],
  ];

  let isFirstPage = true;

  weeksToExport.forEach((weekNum) => {
    const { rows, weekDates } = buildWeeklyGrid(
      weekNum,
      scopedEntries,
      roomConfig,
      boldSignatureUrl,
      boldSignaturesMap,
      effectiveWeekDateHints
    );
    const pageWidth = doc.internal.pageSize.getWidth();

    // Calculate fromDate (Thứ 2) and toDate (Thứ 6)
    const fromDate = weekDates['2'] || '';
    const toDate = weekDates['6'] || (fromDate ? addDaysToDateStr(fromDate, 4) : '');

    // Bố trí 40 tiết thành đúng 2 trang A4:
    // Trang 1: 21 tiết (Thứ 2: 8 tiết, Thứ 3: 8 tiết, Thứ 4 Sáng: 5 tiết)
    // Trang 2: 19 tiết (Thứ 4 Chiều: 3 tiết, Thứ 5: 8 tiết, Thứ 6: 8 tiết)
    const page1Rows = rows.slice(0, 21);
    const page2Rows = rows.slice(21, 40);

    const pages = [
      { pageRows: page1Rows, pageIndexInWeek: 1 },
      { pageRows: page2Rows, pageIndexInWeek: 2 },
    ];

    pages.forEach(({ pageRows, pageIndexInWeek }) => {
      if (isFirstPage) {
        isFirstPage = false;
      } else {
        doc.addPage('a4', 'landscape');
      }

      // 1. Top Header on EVERY PAGE: Lề trên chuẩn đúng 20mm
      doc.setFont(fontName, 'bold');
      doc.setFontSize(11);
      doc.text(`TUẦN: ${weekNum}`, 12, 13.5);

      if (fromDate && toDate) {
        doc.setFontSize(11);
        let currentX = 12;
        const currentY = 18;

        doc.setFont(fontName, 'normal');
        doc.text('(Từ ngày: ', currentX, currentY);
        currentX += doc.getTextWidth('(Từ ngày: ');

        doc.setFont(fontName, 'bold');
        doc.text(fromDate, currentX, currentY);
        currentX += doc.getTextWidth(fromDate);

        doc.setFont(fontName, 'normal');
        doc.text(' Đến ngày: ', currentX, currentY);
        currentX += doc.getTextWidth(' Đến ngày: ');

        doc.setFont(fontName, 'bold');
        doc.text(toDate, currentX, currentY);
        currentX += doc.getTextWidth(toDate);

        doc.setFont(fontName, 'normal');
        doc.text(')', currentX, currentY);
      }

      // Top Center: NHẬT KÝ PHÒNG TIN HỌC
      doc.setFontSize(13.5);
      doc.setFont(fontName, 'bold');
      doc.text('NHẬT KÝ PHÒNG TIN HỌC', pageWidth / 2, 14.5, { align: 'center' });

      // Top Right: Campus / Room Info
      if (isMultiCampus && campus) {
        const campusMeta = getCampusMeta(roomConfig, campus, entries);
        doc.setFont(fontName, 'bold');
        doc.setFontSize(10.5);
        doc.text(campusMeta.name.toUpperCase(), pageWidth - 12, 13.5, { align: 'right' });

        doc.setFont(fontName, 'normal');
        doc.setFontSize(9.5);
        const badgePart = campusMeta.badgeText ? ` (${campusMeta.badgeText})` : '';
        doc.text(`${getCampusRoomName(roomConfig, campus)}${badgePart}`, pageWidth - 12, 18, { align: 'right' });
      } else {
        doc.setFont(fontName, 'bold');
        doc.setFontSize(10.5);
        doc.text((roomConfig.roomName || 'PHÒNG BỘ MÔN TIN HỌC').toUpperCase(), pageWidth - 12, 13.5, { align: 'right' });

        doc.setFont(fontName, 'normal');
        doc.setFontSize(9.5);
        doc.text(roomConfig.schoolName || '', pageWidth - 12, 18, { align: 'right' });
      }

      // 2. Prepare Table Body for this specific page
      const tableBody: any[] = [];

      pageRows.forEach((r, idx) => {
        let dayCell = null;
        let sessionCell = null;

        const dayCellText = r.date ? `${r.dayNumber}\n${r.date}` : `${r.dayNumber}`;

        if (pageIndexInWeek === 1) {
          // Trang 1 (21 dòng):
          // Thứ 2: idx 0..7 (day rowSpan 8, sáng rowSpan 5 ở 0, chiều rowSpan 3 ở 5)
          // Thứ 3: idx 8..15 (day rowSpan 8, sáng rowSpan 5 ở 8, chiều rowSpan 3 ở 13)
          // Thứ 4: idx 16..20 (day rowSpan 5, sáng rowSpan 5 ở 16)
          if (idx === 0) {
            dayCell = { content: dayCellText, rowSpan: 8, styles: { valign: 'middle', halign: 'center', fontStyle: 'bold', font: fontName, fontSize: 8.5 } };
            sessionCell = { content: 'Sáng', rowSpan: 5, styles: { valign: 'middle', halign: 'center', font: fontName, fontStyle: 'bold', fontSize: 12.5 } };
          } else if (idx === 5) {
            sessionCell = { content: 'Chiều', rowSpan: 3, styles: { valign: 'middle', halign: 'center', font: fontName, fontStyle: 'bold', fontSize: 12.5 } };
          } else if (idx === 8) {
            dayCell = { content: dayCellText, rowSpan: 8, styles: { valign: 'middle', halign: 'center', fontStyle: 'bold', font: fontName, fontSize: 8.5 } };
            sessionCell = { content: 'Sáng', rowSpan: 5, styles: { valign: 'middle', halign: 'center', font: fontName, fontStyle: 'bold', fontSize: 12.5 } };
          } else if (idx === 13) {
            sessionCell = { content: 'Chiều', rowSpan: 3, styles: { valign: 'middle', halign: 'center', font: fontName, fontStyle: 'bold', fontSize: 12.5 } };
          } else if (idx === 16) {
            dayCell = { content: dayCellText, rowSpan: 5, styles: { valign: 'middle', halign: 'center', fontStyle: 'bold', font: fontName, fontSize: 8.5 } };
            sessionCell = { content: 'Sáng', rowSpan: 5, styles: { valign: 'middle', halign: 'center', font: fontName, fontStyle: 'bold', fontSize: 12.5 } };
          }
        } else {
          // Trang 2 (19 dòng):
          // Thứ 4 Chiều: idx 0..2 (day rowSpan 3, chiều rowSpan 3 ở 0)
          // Thứ 5: idx 3..10 (day rowSpan 8, sáng rowSpan 5 ở 3, chiều rowSpan 3 ở 8)
          // Thứ 6: idx 11..18 (day rowSpan 8, sáng rowSpan 5 ở 11, chiều rowSpan 3 ở 16)
          if (idx === 0) {
            dayCell = { content: dayCellText, rowSpan: 3, styles: { valign: 'middle', halign: 'center', fontStyle: 'bold', font: fontName, fontSize: 8.5 } };
            sessionCell = { content: 'Chiều', rowSpan: 3, styles: { valign: 'middle', halign: 'center', font: fontName, fontStyle: 'bold', fontSize: 12.5 } };
          } else if (idx === 3) {
            dayCell = { content: dayCellText, rowSpan: 8, styles: { valign: 'middle', halign: 'center', fontStyle: 'bold', font: fontName, fontSize: 8.5 } };
            sessionCell = { content: 'Sáng', rowSpan: 5, styles: { valign: 'middle', halign: 'center', font: fontName, fontStyle: 'bold', fontSize: 12.5 } };
          } else if (idx === 8) {
            sessionCell = { content: 'Chiều', rowSpan: 3, styles: { valign: 'middle', halign: 'center', font: fontName, fontStyle: 'bold', fontSize: 12.5 } };
          } else if (idx === 11) {
            dayCell = { content: dayCellText, rowSpan: 8, styles: { valign: 'middle', halign: 'center', fontStyle: 'bold', font: fontName, fontSize: 8.5 } };
            sessionCell = { content: 'Sáng', rowSpan: 5, styles: { valign: 'middle', halign: 'center', font: fontName, fontStyle: 'bold', fontSize: 12.5 } };
          } else if (idx === 16) {
            sessionCell = { content: 'Chiều', rowSpan: 3, styles: { valign: 'middle', halign: 'center', font: fontName, fontStyle: 'bold', fontSize: 12.5 } };
          }
        }

        const rowData: any[] = [];
        if (dayCell) rowData.push(dayCell);
        if (sessionCell) rowData.push(sessionCell);

        const hasPractical = Boolean(r.className && r.lessonName);
        const rowSig = r.signatureUrl;
        const isSignedRow = Boolean(hasPractical && rowSig && r.className !== 'Tuần học lý thuyết');

        // Teacher text: gọn gàng không chèn khoảng trắng thừa làm vỡ dòng
        const teacherCellText = hasPractical && r.teacherName ? r.teacherName : '';

        rowData.push(
          { content: r.period.toString(), styles: { halign: 'center', font: fontName, fontSize: 12.5, minCellHeight: isSignedRow ? 9.5 : 5.2 } },
          { content: r.className, styles: { halign: 'center', fontStyle: 'bold', font: fontName, fontSize: 12.5, minCellHeight: isSignedRow ? 9.5 : 5.2 } },
          { content: r.ppctPeriod, styles: { halign: 'center', font: fontName, fontSize: 12.5, minCellHeight: isSignedRow ? 9.5 : 5.2 } },
          { 
            content: r.lessonName, 
            styles: { 
              halign: 'left', 
              font: fontName, 
              fontSize: 12.5, 
              overflow: 'linebreak',
              minCellHeight: isSignedRow ? 9.5 : 5.2,
              cellPadding: { top: 0.5, bottom: 0.5, left: 1.2, right: 1.2 }
            } 
          },
          { content: r.conditionBefore, styles: { halign: 'center', font: fontName, fontSize: 12.5, minCellHeight: isSignedRow ? 9.5 : 5.2 } },
          { content: r.conditionAfter, styles: { halign: 'center', font: fontName, fontSize: 12.5, minCellHeight: isSignedRow ? 9.5 : 5.2 } },
          { 
            content: teacherCellText, 
            styles: { 
              halign: 'center', 
              valign: isSignedRow ? 'bottom' : 'middle',
              font: fontName, 
              fontSize: 10.5,
              minCellHeight: isSignedRow ? 9.5 : 5.2,
              cellPadding: { top: 0.2, bottom: isSignedRow ? 0.5 : 0.4, left: 0.5, right: 0.5 }
            } 
          }
        );

        tableBody.push(rowData);
      });

      // 3. Render autoTable cho trang này (Đảm bảo vừa vặn đúng 1 trang A4 mỗi nửa tuần)
      autoTable(doc, {
        head: tableHead,
        body: tableBody,
        startY: 19.5,
        margin: { top: 16, left: 12, right: 12, bottom: 8 },
        pageBreak: 'avoid',
        theme: 'grid',
        headStyles: {
          fillColor: [255, 255, 255],
          textColor: [0, 0, 0],
          font: fontName,
          fontStyle: 'bold',
          fontSize: 8.5,
          halign: 'center',
          valign: 'middle',
          lineWidth: 0.2,
          lineColor: [0, 0, 0],
          cellPadding: 0.8,
        },
        bodyStyles: {
          font: fontName,
          fontSize: 12.5,
          cellPadding: 0.4,
          overflow: 'linebreak',
          valign: 'middle',
          textColor: [0, 0, 0],
          lineColor: [0, 0, 0],
          lineWidth: 0.2,
          minCellHeight: 5.2,
        },
        columnStyles: {
          0: { cellWidth: 22, halign: 'center' }, // Thứ / Ngày
          1: { cellWidth: 15, halign: 'center' }, // Buổi
          2: { cellWidth: 12, halign: 'center' }, // Tiết TKB
          3: { cellWidth: 16, halign: 'center' }, // Lớp
          4: { cellWidth: 15, halign: 'center' }, // Tiết PPCT
          5: { cellWidth: 102, halign: 'left', overflow: 'linebreak' }, // Tên bài rộng rãi không bị tràn dòng
          6: { cellWidth: 18, halign: 'center' }, // Tình trạng trước (mở rộng từ 14mm lên 18mm)
          7: { cellWidth: 18, halign: 'center' }, // Tình trạng sau (mở rộng từ 14mm lên 18mm)
          8: { cellWidth: 55, halign: 'center' }, // Giáo viên
        },
        didDrawCell: (data) => {
          // Draw teacher signature: CENTERED and ABOVE the teacher name
          if (data.section === 'body' && data.column.index === 8) {
            const rawRow = pageRows[data.row.index];
            const isTheory = rawRow && rawRow.className === 'Tuần học lý thuyết';
            const sigToDraw = rawRow && !isTheory ? rawRow.signatureUrl : undefined;
            if (rawRow && rawRow.className && !isTheory && sigToDraw) {
              try {
                const cell = data.cell;
                const imgW = 18;
                const imgH = 4.8;
                const x = cell.x + (cell.width - imgW) / 2;
                const y = cell.y + 0.5;
                doc.addImage(sigToDraw, 'PNG', x, y, imgW, imgH);
              } catch (e) {
                // Ignore
              }
            }
          }
        },
      });

      // 4. Footer right under the table on each page
      const finalTableY = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY : 185;
      const footerY = Math.min(finalTableY + 4.5, 203);
      const teacherName = roomConfig.teacherInCharge || 'Hoàng Văn Đình Khoa';
      const teacher2 = roomConfig.secondTeacherName;
      const footerText = teacher2
        ? `Giáo viên phụ trách: ${teacherName}    |    Giáo viên bộ môn: ${teacher2}`
        : `Giáo viên phụ trách: ${teacherName}`;

      doc.setFont(fontName, 'normal');
      doc.setFontSize(9.5);
      doc.text(footerText, 14, footerY);
    });
  });

  // Save PDF with clear campus & week range in filename
  const safeRoom = (roomConfig.teacherInCharge || 'Hoang_Van_Dinh_Khoa').replace(/[^a-zA-Z0-9]/g, '_');
  const weekRangeStr = weeksToExport.length > 1 
    ? `Tuan_${weeksToExport[0]}_den_Tuan_${weeksToExport[weeksToExport.length - 1]}`
    : `Tuan_${weeksToExport[0] || 1}`;
  const campusPart = isMultiCampus && campus ? `${getCampusMeta(roomConfig, campus, entries).filePrefix}_` : '';
  const fileName = `Nhat_Ky_Phong_Tin_${campusPart}${weekRangeStr}_${safeRoom}.pdf`;
  doc.save(fileName);
}

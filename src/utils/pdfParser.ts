import * as pdfjsLib from 'pdfjs-dist';
import { LBGItem } from '../types';

// Configure pdfjs worker
if (typeof window !== 'undefined' && 'Worker' in window) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.mjs`;
}

/**
 * Extract text from all pages of a PDF File
 */
export async function extractTextFromPDF(file: File): Promise<{ pagesText: string[]; fullText: string }> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdfDoc = await loadingTask.promise;
  const numPages = pdfDoc.numPages;
  const pagesText: string[] = [];

  for (let i = 1; i <= numPages; i++) {
    const page = await pdfDoc.getPage(i);
    const textContent = await page.getTextContent();
    const pageText = textContent.items
      .map((item: any) => item.str)
      .join(' ')
      .normalize('NFC');
    pagesText.push(pageText);
  }

  return {
    pagesText,
    fullText: pagesText.join('\n--- PAGE ---\n'),
  };
}

/**
 * Parse structured LBG schedule items from PDF pages
 */
export function parseLBGFromPDFText(pagesText: string[]): { items: LBGItem[]; teacherName: string } {
  const items: LBGItem[] = [];
  let extractedTeacher = 'Hoàng Văn Đình Khoa';

  pagesText.forEach((pageText, pageIdx) => {
    const defaultWeek = pageIdx + 1;
    
    // 1. Extract week number
    const weekMatch = pageText.match(/tuần\s*:\s*tuần\s*(\d+)/i) || pageText.match(/tuần\s*(\d+)/i);
    const weekNum = weekMatch ? parseInt(weekMatch[1], 10) : defaultWeek;

    // 2. Extract teacher name
    const teacherMatch = pageText.match(/giáo viên\s*:\s*([^Từ\n\r]+)/i);
    if (teacherMatch && teacherMatch[1]) {
      const t = teacherMatch[1].trim();
      if (t) extractedTeacher = t;
    }

    // 3. Extract Date range (Từ ngày ... Đến ngày)
    let fromDate = '';
    const fromMatch = pageText.match(/từ ngày\s*:\s*([\d/.-]+)/i);
    if (fromMatch && fromMatch[1]) fromDate = fromMatch[1].trim();

    // 4. Extract lesson lines (Matches: [Tiết TKB] [Môn học / Tin học] [Lớp: 6A, 7B, 8C, 9A, 9B...] [Tiết PPCT] [Tên bài])
    // Regular expression to scan through the schedule tokens in the page text
    const lessonRegex = /(?:(\d)\s+)?(?:tin học|tin)\s+([6-9][A-Za-z0-9]?)\s+(\d+)\s+([^\n\r]+?)(?=(?:tin học|tin|[2-7]\s+\d{2}\/\d{2}|\n|$))/gi;
    
    let match;
    let foundInPage = 0;
    while ((match = lessonRegex.exec(pageText)) !== null) {
      foundInPage++;
      const periodRaw = match[1];
      const className = match[2];
      const ppctRaw = match[3];
      const lessonRaw = match[4].replace(/Bình thường/gi, '').trim();

      const period = periodRaw ? parseInt(periodRaw, 10) : (foundInPage <= 5 ? foundInPage : foundInPage - 5);
      const session = foundInPage > 5 ? 'Chiều' : 'Sáng';
      const ppctPeriod = parseInt(ppctRaw, 10) || 1;
      const isLab = pageText.toLowerCase().includes('phòng tin') || pageText.toLowerCase().includes('học tại phòng');

      items.push({
        id: `pdf_w${weekNum}_p${period}_${foundInPage}`,
        week: weekNum,
        dayOfWeek: 'Thứ ba', // fallback default
        date: fromDate || '',
        period: period,
        session: session,
        className: className,
        subject: 'Tin học',
        ppctPeriod: ppctPeriod,
        lessonName: lessonRaw || 'Bài học Tin học',
        location: isLab ? 'Phòng Tin học' : undefined,
        teacherName: extractedTeacher,
      });
    }

    // If no lessons on this page (like Week 2 in template), register empty week
    if (foundInPage === 0) {
      items.push({
        id: `pdf_w${weekNum}_empty`,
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

  return { items, teacherName: extractedTeacher };
}

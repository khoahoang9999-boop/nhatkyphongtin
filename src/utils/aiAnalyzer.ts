import { DiaryEntry, LBGItem, PPCTLesson, RoomConfig } from '../types';
import { generateDiaryEntries } from './diaryGenerator';
import { isTinHocSubject } from './excelParser';
import { getCampusForClass } from './campus';

export interface AIAnalysisResponse {
  success: boolean;
  source: 'gemini_ai' | 'local_engine';
  entries: DiaryEntry[];
  message: string;
}

/**
 * Call Server-Side Gemini AI to analyze LBG against PPCT
 */
export async function analyzeDiaryWithAI(
  lbgItems: LBGItem[],
  ppctList: PPCTLesson[],
  roomConfig: RoomConfig,
  signatureUrl?: string | null
): Promise<AIAnalysisResponse> {
  // Lọc sạch 100% LBG chỉ lấy duy nhất môn Tin học trước khi đưa vào phân tích
  const tinLBGItems = lbgItems.filter((item) =>
    isTinHocSubject(item.subject, item.lessonName, item.location, `${item.subject} ${item.lessonName}`)
  );

  try {
    const res = await fetch('/api/ai/analyze-diary', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        lbgItems: tinLBGItems,
        ppctLessons: ppctList,
        roomConfig,
      }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data.source === 'gemini_ai' && Array.isArray(data.diaryEntries) && data.diaryEntries.length > 0) {
        const mappedEntries: DiaryEntry[] = data.diaryEntries
          .map((item: any, idx: number) => {
            let lName = item.lessonName || 'Bài thực hành Tin học';
            const grade = item.className ? item.className.replace(/\D/g, '') : '';
            const lLower = lName.toLowerCase();

            // Clean lesson name mapping for Tin 7 per week
            if (grade === '7' || (item.className && item.className.startsWith('7'))) {
              const weekNum = Number(item.week);
              const ppctNum = Number(item.ppctPeriod);
              if (weekNum === 6 || lLower.includes('quản lý dữ liệu') || ((ppctNum === 3 || ppctNum === 4) && !lLower.includes('mạng xã hội'))) {
                lName = 'Bài 3. Quản lý dữ liệu trong máy tính';
              } else if (weekNum === 7 || lLower.includes('mạng xã hội') || ppctNum === 6) {
                lName = 'Bài 4. Mạng xã hội và trao đổi thông tin';
              } else if (weekNum === 8 || lLower.includes('bảng tính') || ppctNum === 8) {
                lName = 'Bài 6. Làm quen với phần mềm bảng tính';
              }
            }

            return {
              id: `ai_entry_${item.week}_${item.period}_${idx}`,
              week: Number(item.week) || 1,
              dayOfWeek: item.dayOfWeek || 'Thứ hai',
              date: item.date || '',
              period: item.period || 1,
              session: (item.session === 'Chiều' ? 'Chiều' : 'Sáng') as 'Sáng' | 'Chiều',
              className: item.className || '',
              subject: 'Tin học',
              ppctPeriod: item.ppctPeriod || item.period,
              lessonName: lName,
              equipmentUsed: `${roomConfig.totalComputers} máy học sinh, 01 máy chủ, máy chiếu`,
              roomConditionBefore: item.roomConditionBefore || 'Tốt',
              roomConditionAfter: item.roomConditionAfter || 'Tốt',
              teacherName: item.teacherName || roomConfig.teacherInCharge,
              teacherSignature: signatureUrl || undefined,
              campus: getCampusForClass(item.className, item.campus, roomConfig),
              notes: item.notes || '',
            };
          })
          .filter((e: DiaryEntry) => {
            const lLower = (e.lessonName || '').toLowerCase();
            // Reject Múa dân gian / Tuyên Quang / Công nghệ / Mạng điện / Non-Tin titles 100%
            if (
              lLower.includes('múa') || 
              lLower.includes('dân gian') || 
              lLower.includes('tuyên quang') || 
              lLower.includes('nghệ thuật') ||
              lLower.includes('công nghệ') ||
              lLower.includes('mạng điện') ||
              lLower.includes('thiết kế mạng điện') ||
              lLower.includes('trồng trọt') ||
              lLower.includes('chăn nuôi')
            ) {
              return false;
            }
            // Reject pure theory lessons (e.g. "Bài 2. Thông tin trong môi trường số", "Bài 3. Thông tin trong máy tính", "Bài 1. Thế giới kỹ thuật số")
            if (
              lLower.includes('thông tin trong môi trường số') ||
              lLower.includes('thông tin trong máy tính') ||
              lLower.includes('thế giới kỹ thuật số') ||
              lLower.includes('tiết 1 - lt') ||
              lLower.includes('(tiết 1 - lt)') ||
              lLower.includes('(lt)') ||
              lLower.includes('ứng xử trên mạng') ||
              lLower.includes('lược sử công cụ')
            ) {
              return false;
            }
            // BẮT BUỘC 1: Chỉ giữ lại duy nhất bộ môn Tin học!
            if (!isTinHocSubject(e.subject, e.lessonName, undefined, `${e.subject} ${e.lessonName}`)) {
              return false;
            }
            // BẮT BUỘC 2: Tuần 5 chưa có tiết thực hành môn Tin 7!
            const grade = e.className ? e.className.replace(/\D/g, '') : '';
            if (e.week === 5 && (grade === '7' || e.className?.startsWith('7'))) {
              return false;
            }
            return true;
          });

        return {
          success: true,
          source: 'gemini_ai',
          entries: mappedEntries,
          message: `Trí tuệ nhân tạo Gemini đã phân tích và tạo ${mappedEntries.length} tiết thực hành chuẩn xác!`,
        };
      }
    }
  } catch (e) {
    console.warn('AI API call fallback to local rule-based engine:', e);
  }

  // Fallback to local pedagogical rule engine
  const localEntries = generateDiaryEntries(tinLBGItems, ppctList, roomConfig, signatureUrl);
  return {
    success: true,
    source: 'local_engine',
    entries: localEntries,
    message: `Đã phân tích đối soát chính xác theo quy chuẩn sư phạm (${localEntries.filter(e => e.className && !e.notes?.includes('Không có tiết')).length} tiết thực hành).`,
  };
}

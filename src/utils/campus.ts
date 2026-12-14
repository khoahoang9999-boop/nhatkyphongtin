import { CampusConfig, CampusId, DiaryEntry, LBGItem, RoomConfig } from '../types';

export interface CampusMeta {
  id: CampusId;
  name: string;
  shortName: string;
  roomName: string;
  classSummary: string;
  badgeText: string;
  filePrefix: string;
  classRules: string;
}

export const CAMPUS_CONFIGS: Record<string, CampusMeta> = {
  tan_loan: {
    id: 'tan_loan',
    name: 'Điểm trường chính Tân Loan',
    shortName: 'Điểm chính Tân Loan',
    roomName: 'Phòng Tin - Điểm chính Tân Loan',
    classSummary: 'Khối 6 (6A, 6B, 6C, 6D) • Khối 7, 8, 9 (A, B, C)',
    badgeText: '6A-6D • 7,8,9 A-C',
    filePrefix: 'Diem_Chinh_Tan_Loan',
    classRules: '6A-D, 7-9 A-C',
  },
  viet_thanh: {
    id: 'viet_thanh',
    name: 'Điểm trường Việt Thành',
    shortName: 'Điểm Việt Thành',
    roomName: 'Phòng Tin - Điểm Việt Thành',
    classSummary: 'Khối 6 (6E) • Khối 7, 8, 9 (D, E)',
    badgeText: '6E • 7,8,9 D-E',
    filePrefix: 'Diem_Viet_Thanh',
    classRules: '6E, 7-9 D-E',
  },
};

export function slugifyCampusFilePrefix(name: string, fallback = 'Diem_Truong'): string {
  const cleaned = (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

export function isLegacyTanLoanConfig(roomConfig?: RoomConfig, entries?: DiaryEntry[]): boolean {
  if (!roomConfig) return false;
  if (typeof roomConfig.hasMultipleCampuses === 'boolean') return false;
  const schoolLower = (roomConfig.schoolName || '').toLowerCase();
  const hasLegacyRooms = Boolean(roomConfig.tanLoanRoomName?.trim() || roomConfig.vietThanhRoomName?.trim());
  const hasTanLoanName = schoolLower.includes('tân loan') || schoolLower.includes('tan loan');
  const hasLegacyVietThanhEntries = Boolean(entries?.some((e) => e.campus === 'viet_thanh'));
  return hasLegacyRooms || hasTanLoanName || hasLegacyVietThanhEntries;
}

export function buildLegacyTanLoanCampusConfigs(roomConfig?: RoomConfig): CampusConfig[] {
  return [
    {
      id: 'tan_loan',
      name: 'Điểm trường chính Tân Loan',
      roomName: roomConfig?.tanLoanRoomName?.trim() || `${roomConfig?.roomName || 'Phòng Tin học'} - Điểm chính Tân Loan`,
      classRules: '6A-D, 7-9 A-C',
    },
    {
      id: 'viet_thanh',
      name: 'Điểm trường Việt Thành',
      roomName: roomConfig?.vietThanhRoomName?.trim() || `${roomConfig?.roomName || 'Phòng Tin học'} - Điểm Việt Thành`,
      classRules: '6E, 7-9 D-E',
    },
  ];
}

export function buildDefaultStarterCampuses(roomConfig?: RoomConfig): CampusConfig[] {
  if (isLegacyTanLoanConfig(roomConfig)) {
    return buildLegacyTanLoanCampusConfigs(roomConfig);
  }
  const baseRoom = roomConfig?.roomName?.trim() || 'Phòng Tin học';
  return [
    {
      id: 'campus_1',
      name: 'Điểm trường chính',
      roomName: `${baseRoom} - Điểm chính`,
      classRules: '',
    },
    {
      id: 'campus_2',
      name: 'Điểm trường lẻ 1',
      roomName: `${baseRoom} - Điểm lẻ 1`,
      classRules: '',
    },
  ];
}

export function hasMultipleCampusesEnabled(roomConfig?: RoomConfig, entries?: DiaryEntry[]): boolean {
  if (!roomConfig) return false;
  if (roomConfig.hasMultipleCampuses === false) return false;
  if (roomConfig.hasMultipleCampuses === true) {
    return Array.isArray(roomConfig.campuses) && roomConfig.campuses.length >= 2;
  }
  return isLegacyTanLoanConfig(roomConfig, entries);
}

function toCampusMeta(c: CampusConfig, roomConfig?: RoomConfig): CampusMeta {
  const name = c.name?.trim() || 'Điểm trường';
  const rules = c.classRules?.trim() || '';
  const shortName = name.replace(/^Điểm trường\s+/i, 'Điểm ').trim() || name;
  return {
    id: c.id,
    name,
    shortName,
    roomName: c.roomName?.trim() || `${roomConfig?.roomName || 'PHÒNG TIN HỌC'} - ${shortName}`,
    classSummary: rules ? `Các lớp: ${rules}` : 'Phân công theo lịch dạy / chọn tay',
    badgeText: rules || shortName,
    filePrefix: slugifyCampusFilePrefix(name),
    classRules: rules,
  };
}

export function getEffectiveCampuses(roomConfig?: RoomConfig, entries?: DiaryEntry[]): CampusMeta[] {
  if (!roomConfig || !hasMultipleCampusesEnabled(roomConfig, entries)) {
    const singleRoom = roomConfig?.roomName?.trim() || 'PHÒNG BỘ MÔN TIN HỌC';
    const school = roomConfig?.schoolName?.trim() || 'Trường chính';
    return [
      {
        id: 'main',
        name: school,
        shortName: singleRoom,
        roomName: singleRoom,
        classSummary: 'Tất cả các lớp toàn trường',
        badgeText: 'Toàn trường',
        filePrefix: 'So_Nhat_Ky',
        classRules: '',
      },
    ];
  }

  if (Array.isArray(roomConfig.campuses) && roomConfig.campuses.length > 0) {
    return roomConfig.campuses.map((c) => toCampusMeta(c, roomConfig));
  }

  return buildLegacyTanLoanCampusConfigs(roomConfig).map((c) => toCampusMeta(c, roomConfig));
}

export function getCampusMeta(roomConfig: RoomConfig | undefined, campusId?: CampusId, entries?: DiaryEntry[]): CampusMeta {
  const list = getEffectiveCampuses(roomConfig, entries);
  if (campusId) {
    const found = list.find((c) => c.id === campusId);
    if (found) return found;
  }
  if (campusId && CAMPUS_CONFIGS[campusId]) {
    return CAMPUS_CONFIGS[campusId];
  }
  return list[0];
}

function expandSectionRange(startChar: string, endChar: string): string[] {
  const s = startChar.toUpperCase().charCodeAt(0);
  const e = endChar.toUpperCase().charCodeAt(0);
  if (s > e || e - s > 20) return [startChar.toUpperCase(), endChar.toUpperCase()];
  const out: string[] = [];
  for (let code = s; code <= e; code++) {
    out.push(String.fromCharCode(code));
  }
  return out;
}

/**
 * Check whether a class name (e.g. "6E", "Lớp 7A1", "Tin 8D") matches a flexible classRules string
 * Supports patterns like:
 * - "6A-D" or "6A-6D"
 * - "7-9 A-C" or "7-9 A,B,C"
 * - "6E, 7D, 7E, 8D, 8E, 9D, 9E"
 * - "10A1, 10A2"
 * - "Khối 6"
 */
export function matchesClassRules(className: string, rules: string): boolean {
  const rawClass = (className || '').trim().toUpperCase();
  const rawRules = (rules || '').trim().toUpperCase();
  if (!rawClass || !rawRules) return false;

  const clsMatch = rawClass.match(/(\d+)\s*([A-Z])(\d*)/);
  const clsGrade = clsMatch ? clsMatch[1] : (rawClass.match(/(\d+)/)?.[1] || '');
  const clsSection = clsMatch ? clsMatch[2] : '';
  const clsCompact = clsMatch ? `${clsMatch[1]}${clsMatch[2]}${clsMatch[3] || ''}` : rawClass;

  // Split by comma or semicolon (or bullet)
  const tokens = rawRules.split(/[,;•]+/).map((t) => t.trim()).filter(Boolean);

  for (const token of tokens) {
    // 1. Multi-grade + section range: e.g. "7-9 A-C" or "7-9 D-E" or "7-9 A B C"
    const multiGradeSecRange = token.match(/^(\d+)\s*-\s*(\d+)\s+([A-Z])\s*-\s*([A-Z])$/);
    if (multiGradeSecRange && clsGrade && clsSection) {
      const gStart = parseInt(multiGradeSecRange[1], 10);
      const gEnd = parseInt(multiGradeSecRange[2], 10);
      const gNum = parseInt(clsGrade, 10);
      const sections = expandSectionRange(multiGradeSecRange[3], multiGradeSecRange[4]);
      if (gNum >= gStart && gNum <= gEnd && sections.includes(clsSection)) {
        return true;
      }
      continue;
    }

    // 2. Multi-grade + explicit section letters: e.g. "7-9 A B C" or "7-9 D/E"
    const multiGradeSecList = token.match(/^(\d+)\s*-\s*(\d+)\s+([A-Z](?:[\s/]+[A-Z])*)$/);
    if (multiGradeSecList && clsGrade && clsSection) {
      const gStart = parseInt(multiGradeSecList[1], 10);
      const gEnd = parseInt(multiGradeSecList[2], 10);
      const gNum = parseInt(clsGrade, 10);
      const sections = multiGradeSecList[3].split(/[\s/]+/).filter(Boolean);
      if (gNum >= gStart && gNum <= gEnd && sections.includes(clsSection)) {
        return true;
      }
      continue;
    }

    // 3. Single grade + section range: e.g. "6A-D" or "6A-6D" or "6 A-D"
    const singleGradeRange = token.match(/^(\d+)\s*([A-Z])\s*-\s*(?:\d+\s*)?([A-Z])$/);
    if (singleGradeRange && clsGrade && clsSection) {
      const g = singleGradeRange[1];
      const sections = expandSectionRange(singleGradeRange[2], singleGradeRange[3]);
      if (clsGrade === g && sections.includes(clsSection)) {
        return true;
      }
      continue;
    }

    // 4. Exact/numbered class token: e.g. "6E", "10A1", "7D"
    const cleanToken = token.replace(/^LỚP\s+/, '').replace(/\s+/g, '');
    if (/^\d+[A-Z]\d*$/.test(cleanToken)) {
      if (clsCompact === cleanToken || clsCompact.startsWith(cleanToken)) {
        return true;
      }
      continue;
    }

    // 5. Grade-only token: e.g. "KHỐI 6" or "6"
    const gradeOnly = token.match(/^(?:KHỐI|KHOI)?\s*(\d+)$/);
    if (gradeOnly && clsGrade === gradeOnly[1]) {
      return true;
    }

    // 6. Substring fallback
    if (rawClass.includes(cleanToken)) {
      return true;
    }
  }

  return false;
}

/**
 * Determine which campus a class belongs to based on school configuration.
 * - If school has NO multi-campus split -> always returns 'main'.
 * - If school has multiple configured campuses -> matches explicitCampus, campus name, or classRules.
 */
export function getCampusForClass(
  className?: string,
  explicitCampus?: CampusId,
  roomConfig?: RoomConfig,
  entries?: DiaryEntry[]
): CampusId {
  if (roomConfig && !hasMultipleCampusesEnabled(roomConfig, entries)) {
    return 'main';
  }

  if (roomConfig && hasMultipleCampusesEnabled(roomConfig, entries)) {
    const campuses = getEffectiveCampuses(roomConfig, entries);
    if (explicitCampus && campuses.some((c) => c.id === explicitCampus)) {
      return explicitCampus;
    }

    const raw = (className || '').trim().toUpperCase();
    if (raw) {
      for (const c of campuses) {
        const shortKeyword = c.shortName.replace(/^ĐIỂM\s+/i, '').trim().toUpperCase();
        if (shortKeyword && raw.includes(shortKeyword)) {
          return c.id;
        }
        if (c.classRules && matchesClassRules(raw, c.classRules)) {
          return c.id;
        }
      }
    }

    return campuses[0]?.id || 'main';
  }

  // Legacy fallback when called without roomConfig
  if (explicitCampus === 'tan_loan' || explicitCampus === 'viet_thanh') {
    return explicitCampus;
  }

  const raw = (className || '').trim().toUpperCase();
  if (!raw) return 'tan_loan';

  if (raw.includes('VIỆT THÀNH') || raw.includes('VIET THANH')) {
    return 'viet_thanh';
  }
  if (raw.includes('TÂN LOAN') || raw.includes('TAN LOAN')) {
    return 'tan_loan';
  }

  const match = raw.match(/(\d+)\s*([A-Z])/);
  if (match) {
    const grade = match[1];
    const section = match[2];

    if (grade === '6') {
      if (section === 'A' || section === 'B' || section === 'C' || section === 'D') {
        return 'tan_loan';
      }
      return 'viet_thanh';
    }

    if (grade === '7' || grade === '8' || grade === '9') {
      if (section === 'A' || section === 'B' || section === 'C') {
        return 'tan_loan';
      }
      return 'viet_thanh';
    }

    if (section === 'D' || section === 'E') {
      return 'viet_thanh';
    }
    return 'tan_loan';
  }

  return 'tan_loan';
}

export function isPracticalEntry(entry: DiaryEntry): boolean {
  return Boolean(
    entry &&
    entry.className &&
    !entry.className.includes('Tuần học lý thuyết') &&
    !entry.notes?.includes('Không có tiết')
  );
}

/**
 * Filter diary entries belonging to a specific campus logbook
 */
export function filterEntriesByCampus(
  entries: DiaryEntry[],
  campus: CampusId,
  roomConfig?: RoomConfig
): DiaryEntry[] {
  if (roomConfig && !hasMultipleCampusesEnabled(roomConfig, entries)) {
    return entries.filter(isPracticalEntry);
  }
  return entries.filter((e) => {
    if (!isPracticalEntry(e)) return false;
    return getCampusForClass(e.className, e.campus, roomConfig, entries) === campus;
  });
}

/**
 * Get the configured room label for a campus
 */
export function getCampusRoomName(roomConfig: RoomConfig, campus: CampusId): string {
  const meta = getCampusMeta(roomConfig, campus);
  if (meta?.roomName) return meta.roomName;
  if (campus === 'tan_loan') {
    return roomConfig.tanLoanRoomName?.trim() || `${roomConfig.roomName || 'PHÒNG TIN HỌC'} - Điểm chính Tân Loan`;
  }
  if (campus === 'viet_thanh') {
    return roomConfig.vietThanhRoomName?.trim() || `${roomConfig.roomName || 'PHÒNG TIN HỌC'} - Điểm Việt Thành`;
  }
  return roomConfig.roomName || 'PHÒNG BỘ MÔN TIN HỌC';
}

/**
 * Build a map of { weekNumber: sampleDateStr } across all entries and LBG items
 */
export function buildWeekDateHints(entries: DiaryEntry[], lbgItems?: LBGItem[]): Record<number, string> {
  const hints: Record<number, string> = {};

  entries.forEach((e) => {
    if (e.week && e.date && !hints[e.week] && /\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/.test(e.date)) {
      hints[e.week] = e.date;
    }
  });

  if (lbgItems && lbgItems.length > 0) {
    lbgItems.forEach((item) => {
      if (item.week && item.date && !hints[item.week] && /\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/.test(item.date)) {
        hints[item.week] = item.date;
      }
    });
  }

  return hints;
}

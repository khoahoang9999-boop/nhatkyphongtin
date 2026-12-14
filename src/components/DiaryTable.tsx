import React, { useState } from 'react';
import { CampusId, DiaryEntry, RoomConfig, TeacherProfile } from '../types';
import { buildWeeklyGrid, normalizeDayNumber, normalizeDayOfWeek } from '../utils/pdfExport';
import {
  filterEntriesByCampus,
  getCampusForClass,
  getCampusMeta,
  getCampusRoomName,
  getEffectiveCampuses,
  hasMultipleCampusesEnabled,
  isPracticalEntry,
} from '../utils/campus';
import { 
  Calendar, 
  Edit3, 
  Trash2,
  ChevronLeft, 
  ChevronRight, 
  FolderArchive,
  BookOpen,
  Building2,
  Lock
} from 'lucide-react';

interface DiaryTableProps {
  entries: DiaryEntry[];
  roomConfig: RoomConfig;
  signatureUrl: string | null;
  signaturesMap?: { [key: string]: string | null | undefined };
  teachersList?: TeacherProfile[];
  onUpdateEntry: (updatedEntry: DiaryEntry) => void;
  selectedWeek: number | 'ALL';
  onSelectWeek: (week: number | 'ALL') => void;
  startWeek?: number;
  endWeek?: number;
  selectedTeacherFilter?: string;
  onSelectTeacherFilter?: (filter: string) => void;
  onOpenArchiveModal?: () => void;
  activeCampus: CampusId;
  onChangeCampus: (campus: CampusId) => void;
  weekDateHints?: Record<number, string>;
  isAdmin?: boolean;
  currentTeacherId?: string;
  currentTeacherName?: string;
}

export const DiaryTable: React.FC<DiaryTableProps> = ({
  entries,
  roomConfig,
  signatureUrl,
  signaturesMap,
  teachersList = [],
  onUpdateEntry,
  selectedWeek,
  onSelectWeek,
  startWeek = roomConfig.startWeek || 1,
  endWeek = roomConfig.endWeek || 20,
  selectedTeacherFilter = 'ALL',
  onSelectTeacherFilter,
  onOpenArchiveModal,
  activeCampus,
  onChangeCampus,
  weekDateHints,
  isAdmin = true,
  currentTeacherId,
  currentTeacherName,
}) => {
  const [activeWeek, setActiveWeek] = useState<number>(startWeek);
  const [editingRow, setEditingRow] = useState<any | null>(null);

  const myTeacherProfile = teachersList.find(
    (t) =>
      (currentTeacherId && t.id === currentTeacherId) ||
      (currentTeacherName && t.name?.trim().toLowerCase() === currentTeacherName.trim().toLowerCase())
  );
  const effectiveMyTeacherName = myTeacherProfile?.name || currentTeacherName || '';

  const canEditGridRow = (r: any): boolean => {
    if (isAdmin) return true;
    if (!r.className) return true;
    if (currentTeacherId && r.teacherId && r.teacherId === currentTeacherId) return true;
    const rowTeacher = String(r.teacherName || '').trim().toLowerCase();
    if (effectiveMyTeacherName && rowTeacher === effectiveMyTeacherName.trim().toLowerCase()) return true;
    if (currentTeacherName && rowTeacher === currentTeacherName.trim().toLowerCase()) return true;
    return false;
  };

  // Generate range of weeks from startWeek to endWeek, merged with existing entry weeks
  const entryWeeks = entries.map((e) => e.week);
  const minW = Math.min(startWeek, ...(entryWeeks.length ? entryWeeks : [startWeek]));
  const maxW = Math.max(endWeek, ...(entryWeeks.length ? entryWeeks : [endWeek]));
  
  const displayWeeks: number[] = [];
  for (let w = minW; w <= maxW; w++) {
    displayWeeks.push(w);
  }

  const currentWeek = selectedWeek === 'ALL' ? activeWeek : selectedWeek;

  // Filter entries if teacher filter active
  const displayEntries = selectedTeacherFilter === 'ALL'
    ? entries
    : entries.filter((e) => {
        const targetTeacher = teachersList.find((t) => t.id === selectedTeacherFilter);
        if (targetTeacher) {
          return (
            e.teacherId === targetTeacher.id ||
            (targetTeacher.name && e.teacherName?.toLowerCase() === targetTeacher.name.toLowerCase())
          );
        }
        if (selectedTeacherFilter === 'gv2') {
          return e.teacherId === 'gv2' || (roomConfig.secondTeacherName && e.teacherName?.toLowerCase() === roomConfig.secondTeacherName?.toLowerCase());
        }
        return e.teacherId === 'gv1' || (!e.teacherId && e.teacherName?.toLowerCase() !== roomConfig.secondTeacherName?.toLowerCase());
      });

  // Separate into configured campuses (or single unified book if no multi-campus split)
  const isMultiCampus = hasMultipleCampusesEnabled(roomConfig, displayEntries);
  const effectiveCampuses = getEffectiveCampuses(roomConfig, displayEntries);
  const resolvedActiveCampus = effectiveCampuses.some((c) => c.id === activeCampus)
    ? activeCampus
    : effectiveCampuses[0].id;
  const campusEntries = isMultiCampus
    ? filterEntriesByCampus(displayEntries, resolvedActiveCampus, roomConfig)
    : displayEntries.filter(isPracticalEntry);
  const activeCampusMeta = getCampusMeta(roomConfig, resolvedActiveCampus, displayEntries);

  // Build the official grid for the selected week and active campus book
  const { rows, weekDates } = buildWeeklyGrid(
    currentWeek,
    campusEntries,
    roomConfig,
    signatureUrl,
    signaturesMap,
    weekDateHints
  );

  const fromDate = weekDates['2'] || (rows.find((r) => r.date)?.date) || '';
  const toDate = weekDates['6'] || weekDates['5'] || '';
  const displayToDate = toDate || (fromDate ? rows[rows.length - 1]?.date || '' : '');

  const practicalCountInWeek = rows.filter((r) => r.className && r.className !== 'Tuần học lý thuyết' && r.lessonName).length;
  const totalPracticalAllWeeks = campusEntries.length;

  const handlePrevWeek = () => {
    const idx = displayWeeks.indexOf(currentWeek);
    if (idx > 0) {
      const prev = displayWeeks[idx - 1];
      setActiveWeek(prev);
      onSelectWeek(prev);
    }
  };

  const handleNextWeek = () => {
    const idx = displayWeeks.indexOf(currentWeek);
    if (idx < displayWeeks.length - 1) {
      const next = displayWeeks[idx + 1];
      setActiveWeek(next);
      onSelectWeek(next);
    }
  };

  const handleSaveRowEdit = () => {
    if (!editingRow) return;

    const rowDayNum = normalizeDayNumber(editingRow.dayNumber || editingRow.dayOfWeek);
    const targetCampus: CampusId = isMultiCampus
      ? editingRow.campus || getCampusForClass(editingRow.className, resolvedActiveCampus, roomConfig, entries)
      : 'main';

    // Find if an entry already exists for this slot within the same campus logbook
    const existing = entries.find((e) => {
      const eDayNum = normalizeDayNumber(e.dayOfWeek);
      const eCampus = isMultiCampus ? getCampusForClass(e.className, e.campus, roomConfig, entries) : 'main';
      return (
        e.week === currentWeek &&
        eDayNum === rowDayNum &&
        e.session === editingRow.session &&
        Number(e.period) === Number(editingRow.period) &&
        eCampus === targetCampus
      );
    });

    const matchedTeacher = !isAdmin
      ? myTeacherProfile
      : teachersList.find(
          (t) => t.name?.toLowerCase() === (editingRow.teacherName || '').toLowerCase()
        );
    const isGv2 =
      matchedTeacher?.id === 'gv2' ||
      (Boolean(roomConfig.secondTeacherName) &&
        editingRow.teacherName?.toLowerCase() === roomConfig.secondTeacherName?.toLowerCase());
    const resolvedTeacherId = !isAdmin
      ? (currentTeacherId || matchedTeacher?.id || 'gv1')
      : (matchedTeacher?.id || (isGv2 ? 'gv2' : 'gv1'));
    const resolvedTeacherName = !isAdmin
      ? (effectiveMyTeacherName || editingRow.teacherName || roomConfig.teacherInCharge)
      : (editingRow.teacherName || roomConfig.teacherInCharge);
    const teacherSig =
      matchedTeacher?.signatureUrl ||
      (resolvedTeacherId && signaturesMap?.[resolvedTeacherId]) ||
      (resolvedTeacherName && signaturesMap?.[resolvedTeacherName.trim().toLowerCase()]) ||
      undefined;

    const effectiveDate = editingRow.date || weekDates[rowDayNum] || fromDate || '';
    const stdDay = normalizeDayOfWeek(editingRow.dayOfWeek || rowDayNum);
    const parsedPpct = editingRow.ppctPeriod 
      ? (parseInt(String(editingRow.ppctPeriod), 10) || editingRow.ppctPeriod) 
      : Number(editingRow.period);

    const updatedEntry: DiaryEntry = {
      id: existing ? existing.id : `diary_w${currentWeek}_d${rowDayNum}_${editingRow.session}_p${editingRow.period}_${targetCampus}`,
      week: currentWeek,
      dayOfWeek: stdDay,
      date: effectiveDate,
      period: Number(editingRow.period) || 1,
      session: editingRow.session,
      className: editingRow.className || '',
      subject: 'Tin học',
      ppctPeriod: parsedPpct,
      lessonName: editingRow.lessonName || '',
      equipmentUsed: `${roomConfig.totalComputers} máy học sinh, máy chiếu`,
      roomConditionBefore: editingRow.conditionBefore || 'Tốt',
      roomConditionAfter: editingRow.conditionAfter || 'Tốt',
      teacherName: resolvedTeacherName,
      teacherId: resolvedTeacherId,
      teacherSignature: teacherSig,
      campus: targetCampus,
      notes: editingRow.note || '',
    };

    onUpdateEntry(updatedEntry);
    setEditingRow(null);
  };

  const handleClearRow = (r: any) => {
    const rowDayNum = normalizeDayNumber(r.dayNumber || r.dayOfWeek);
    const stdDay = normalizeDayOfWeek(r.dayOfWeek || rowDayNum);
    const effectiveDate = r.date || weekDates[rowDayNum] || fromDate || '';

    // Find if an entry already exists for this slot in the active campus
    const existing = entries.find((e) => {
      const eDayNum = normalizeDayNumber(e.dayOfWeek);
      const eCampus = isMultiCampus ? getCampusForClass(e.className, e.campus, roomConfig, entries) : 'main';
      return (
        e.week === currentWeek &&
        eDayNum === rowDayNum &&
        e.session === r.session &&
        Number(e.period) === Number(r.period) &&
        eCampus === resolvedActiveCampus
      );
    });

    const clearedEntry: DiaryEntry = {
      id: existing ? existing.id : `diary_w${currentWeek}_d${rowDayNum}_${r.session}_p${r.period}_${resolvedActiveCampus}`,
      week: currentWeek,
      dayOfWeek: stdDay,
      date: effectiveDate,
      period: Number(r.period) || 1,
      session: r.session,
      className: '',
      subject: 'Tin học',
      ppctPeriod: '',
      lessonName: '',
      equipmentUsed: '',
      roomConditionBefore: '',
      roomConditionAfter: '',
      teacherName: '',
      teacherId: existing?.teacherId || currentTeacherId || 'gv1',
      teacherSignature: undefined,
      campus: resolvedActiveCampus,
      notes: '',
    };

    onUpdateEntry(clearedEntry);
  };

  return (
    <div className="w-full bg-white rounded-xl shadow-xs border border-slate-200">
      {/* Sticky Top Tabs & Controls above the Logbook Preview */}
      <div className="sticky top-[110px] z-20 rounded-t-xl overflow-hidden shadow-sm bg-white print:static print:shadow-none">
        {/* Multi-Campus Book Switcher Bar (Only shown if school configured multiple điểm trường) */}
        {isMultiCampus && (
          <div className="p-3 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border-b border-slate-800">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 text-white shrink-0">
              <div className="p-1.5 rounded-lg bg-white/10 text-amber-300">
                <BookOpen className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
                  Chọn Quyển Sổ Nhật Ký Theo Điểm Trường
                </div>
                <div className="text-[11px] text-slate-300">
                  Phân tách tự động thành {effectiveCampuses.length} quyển sổ riêng biệt
                </div>
              </div>
            </div>

            <div className={`grid grid-cols-1 ${effectiveCampuses.length >= 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-2 flex-1 max-w-3xl`}>
              {effectiveCampuses.map((meta, idx) => {
                const isSelected = resolvedActiveCampus === meta.id;
                const count = filterEntriesByCampus(displayEntries, meta.id, roomConfig).length;

                return (
                  <button
                    key={meta.id}
                    type="button"
                    onClick={() => onChangeCampus(meta.id)}
                    className={`text-left p-2 sm:px-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-2 ${
                      isSelected
                        ? idx % 2 === 0
                          ? 'bg-blue-600 border-blue-300 text-white shadow-lg ring-2 ring-blue-300/40'
                          : 'bg-teal-600 border-teal-300 text-white shadow-lg ring-2 ring-teal-300/40'
                        : 'bg-white/10 border-white/15 text-slate-200 hover:bg-white/20'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="text-xs font-bold truncate">
                          Quyển {idx + 1}: {meta.name}
                        </span>
                      </div>
                      <div className={`text-[11px] mt-0.5 truncate ${isSelected ? 'text-white/90' : 'text-slate-300'}`}>
                        {meta.classSummary}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold shrink-0 ${
                        isSelected ? 'bg-white text-slate-900' : 'bg-slate-800 text-amber-300'
                      }`}
                    >
                      {count} tiết
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Week Selector Toolbar */}
      <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        
        {/* Left: Week Navigation Tabs */}
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-blue-600" />
            Tuần:
          </span>

          {/* Prev week */}
          <button
            onClick={handlePrevWeek}
            disabled={displayWeeks.indexOf(currentWeek) <= 0}
            className="p-1 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition"
            title="Tuần trước"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          {/* Quick Dropdown / Buttons */}
          <select
            value={currentWeek}
            onChange={(e) => {
              const val = parseInt(e.target.value, 10);
              setActiveWeek(val);
              onSelectWeek(val);
            }}
            className="text-xs font-bold text-blue-900 bg-white border border-slate-300 rounded-lg px-2.5 py-1 focus:ring-2 focus:ring-blue-500 focus:outline-none cursor-pointer"
          >
            {displayWeeks.map((w) => (
              <option key={w} value={w}>
                Tuần {w}
              </option>
            ))}
          </select>

          {/* Next week */}
          <button
            onClick={handleNextWeek}
            disabled={displayWeeks.indexOf(currentWeek) >= displayWeeks.length - 1}
            className="p-1 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition"
            title="Tuần kế tiếp"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Middle Stats & Teacher Filter */}
        <div className="flex flex-wrap items-center gap-3">
          {onSelectTeacherFilter && (
            <div className="flex items-center gap-1 bg-white border border-slate-300 rounded-lg p-0.5 text-xs flex-wrap">
              <button
                type="button"
                onClick={() => onSelectTeacherFilter('ALL')}
                className={`px-2 py-0.5 rounded text-[11px] font-bold transition cursor-pointer ${
                  selectedTeacherFilter === 'ALL'
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tất cả GV
              </button>
              {teachersList.length > 0 ? (
                teachersList.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onSelectTeacherFilter(t.id)}
                    className={`px-2 py-0.5 rounded text-[11px] font-bold transition cursor-pointer truncate max-w-32 ${
                      selectedTeacherFilter === t.id
                        ? 'bg-blue-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title={`Chỉ ${t.name}`}
                  >
                    {t.name}
                  </button>
                ))
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onSelectTeacherFilter('gv1')}
                    className={`px-2 py-0.5 rounded text-[11px] font-bold transition cursor-pointer truncate max-w-28 ${
                      selectedTeacherFilter === 'gv1'
                        ? 'bg-blue-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    GV 1: {roomConfig.teacherInCharge}
                  </button>
                  {roomConfig.secondTeacherName && (
                    <button
                      type="button"
                      onClick={() => onSelectTeacherFilter('gv2')}
                      className={`px-2 py-0.5 rounded text-[11px] font-bold transition cursor-pointer truncate max-w-28 ${
                        selectedTeacherFilter === 'gv2'
                          ? 'bg-purple-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      GV 2: {roomConfig.secondTeacherName}
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          <div className="text-xs text-slate-600 hidden md:flex items-center gap-2">
            <span>Tiết TH Tuần {currentWeek}: <strong className="text-blue-700">{practicalCountInWeek}</strong></span>
            <span>•</span>
            <span>Tổng: <strong className="text-emerald-700">{totalPracticalAllWeeks}</strong> tiết</span>
          </div>
        </div>

        {/* Right Archive */}
        <div className="flex items-center gap-2">
          {onOpenArchiveModal && (
            <button
              onClick={onOpenArchiveModal}
              className="py-1.5 px-3 rounded-lg text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 flex items-center gap-1.5 transition shadow-2xs cursor-pointer"
              title="Lấy dữ liệu đã lưu của tuần hoặc tháng để khôi phục lại ngay"
            >
              <FolderArchive className="w-3.5 h-3.5 text-indigo-600" />
              <span>Lấy dữ liệu đã lưu</span>
            </button>
          )}
        </div>
      </div>
      </div>

      {/* Official Standard Sheet Container (Landscape View) - Full width edge-to-edge */}
      <div className="p-1 sm:p-2.5 w-full print:p-0 font-times">
        
        {/* Header exact match to PDF */}
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4 pb-2 border-b-2 border-slate-900 font-times">
          <div className="text-left min-w-[190px]">
            <div className="font-bold text-sm sm:text-base text-slate-900 uppercase tracking-wide">
              TUẦN: {currentWeek}
            </div>
            {fromDate && (
              <div className="text-[13px] text-slate-900 font-normal mt-0.5">
                (Từ ngày: <strong className="font-bold">{fromDate}</strong> Đến ngày: <strong className="font-bold">{displayToDate || fromDate}</strong>)
              </div>
            )}
          </div>
          <div className="text-center font-bold text-base sm:text-xl text-slate-900 uppercase tracking-wider">
            NHẬT KÝ PHÒNG TIN HỌC
          </div>
          <div className="text-right min-w-[190px]">
            {isMultiCampus ? (
              <>
                <div className="font-bold text-xs sm:text-sm uppercase text-blue-900">
                  {activeCampusMeta.name}
                </div>
                <div className="text-[11px] text-slate-700 font-semibold mt-0.5">
                  {getCampusRoomName(roomConfig, resolvedActiveCampus)}
                  {activeCampusMeta.badgeText ? ` (${activeCampusMeta.badgeText})` : ''}
                </div>
              </>
            ) : (
              <>
                <div className="font-bold text-xs sm:text-sm uppercase text-blue-900">
                  {roomConfig.roomName || 'PHÒNG BỘ MÔN TIN HỌC'}
                </div>
                <div className="text-[11px] text-slate-700 font-semibold mt-0.5">
                  {roomConfig.schoolName}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Exact 9-Column Standard Table */}
        <div className="overflow-x-auto w-full">
          <table className="w-full border-collapse border-2 border-slate-900 text-xs font-times">
            <thead>
              <tr className="bg-slate-100 text-slate-900 text-center font-bold border-b-2 border-slate-900">
                <th className="border border-slate-800 py-2.5 px-2 w-24 leading-tight text-[11px]">
                  Thứ, ngày,<br />tháng, năm
                </th>
                <th className="border border-slate-800 py-2.5 px-2 w-16 leading-tight text-[11px]">
                  Buổi
                </th>
                <th className="border border-slate-800 py-2.5 px-1.5 w-14 leading-tight text-[11px]">
                  Tiết theo<br />TKB
                </th>
                <th className="border border-slate-800 py-2.5 px-2 w-16 leading-tight text-[11px]">
                  Lớp
                </th>
                <th className="border border-slate-800 py-2.5 px-2 w-16 leading-tight text-[11px]">
                  Tiết theo<br />PPCT
                </th>
                <th className="border border-slate-800 py-2.5 px-2.5 min-w-[200px] leading-tight text-[11px]">
                  Tên đầu bài, nội dung
                </th>
                <th className="border border-slate-800 py-2.5 px-1.5 w-16 min-w-[68px] leading-tight text-[11px] text-center">
                  Tình trạng<br />trước SD
                </th>
                <th className="border border-slate-800 py-2.5 px-1.5 w-16 min-w-[68px] leading-tight text-[11px] text-center">
                  Tình trạng<br />sau SD
                </th>
                <th className="border border-slate-800 py-2.5 px-2.5 w-48 min-w-[180px] leading-tight text-[11px] text-center whitespace-nowrap">
                  Giáo viên dạy
                </th>
                <th className="border border-slate-800 py-2 px-1.5 w-14 print:hidden text-[11px] font-bold text-center">
                  Sửa / Xóa
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, idx) => {
                const isDayFirstRow = idx % 8 === 0;
                const isMorningFirstRow = idx % 8 === 0;
                const isAfternoonFirstRow = idx % 8 === 5;
                const isDayEnd = (idx + 1) % 8 === 0;
                const isHasData = Boolean(r.className);

                return (
                  <tr
                    key={`${r.dayNumber}_${r.session}_${r.period}`}
                    className={`transition-colors ${
                      isHasData ? 'bg-blue-50/40 hover:bg-blue-50/70 font-medium' : 'hover:bg-slate-50'
                    } border-b border-slate-700`}
                  >
                    {/* Cột 1: Thứ, ngày, tháng, năm (Merged 8 hàng: Thứ ở trên, Ngày ở dưới) */}
                    {isDayFirstRow && (
                      <td
                        rowSpan={8}
                        className="border border-slate-700 text-center font-bold text-slate-900 align-middle bg-white px-2 leading-tight"
                      >
                        <div className="flex flex-col items-center justify-center py-2">
                          <span className="text-base font-bold text-slate-900 leading-none mb-1.5">{r.dayNumber}</span>
                          <div className="w-full border-t border-slate-400 my-1"></div>
                          <span className="text-[11px] font-bold text-slate-900 tracking-tight leading-none mt-1">{r.date || '...'}</span>
                        </div>
                      </td>
                    )}

                    {/* Cột 2: Buổi (Merged: Sáng 5 hàng, Chiều 3 hàng) */}
                    {isMorningFirstRow && (
                      <td
                        rowSpan={5}
                        className="border border-slate-700 text-center font-semibold text-slate-800 align-middle bg-white text-[13px]"
                      >
                        Sáng
                      </td>
                    )}
                    {isAfternoonFirstRow && (
                      <td
                        rowSpan={3}
                        className="border border-slate-700 text-center font-semibold text-slate-800 align-middle bg-white text-[13px]"
                      >
                        Chiều
                      </td>
                    )}

                    {/* Cột 3: Tiết theo TKB */}
                    <td className="border border-slate-700 text-center font-medium py-2 text-[13px]">
                      {r.period}
                    </td>

                    {/* Cột 4: Lớp */}
                    <td className="border border-slate-700 text-center font-bold text-blue-900 py-2 text-[13px]">
                      {r.className}
                    </td>

                    {/* Cột 5: Tiết theo PPCT */}
                    <td className="border border-slate-700 text-center py-2 font-medium text-[13px]">
                      {r.ppctPeriod}
                    </td>

                    {/* Cột 6: Tên đầu bài, nội dung (Tự động xuống dòng và mở rộng hàng) */}
                    <td className="border border-slate-700 px-3 py-2 text-left leading-relaxed break-words whitespace-normal text-[13px]">
                      {r.lessonName}
                    </td>

                    {/* Cột 7: Tình trạng trước */}
                    <td className="border border-slate-700 text-center font-medium px-1.5 py-2 text-slate-800 text-[13px] w-16 min-w-[68px]">
                      {r.conditionBefore}
                    </td>

                    {/* Cột 8: Tình trạng sau */}
                    <td className="border border-slate-700 text-center font-medium px-1.5 py-2 text-slate-800 text-[13px] w-16 min-w-[68px]">
                      {r.conditionAfter}
                    </td>

                    {/* Cột 9: Giáo viên dạy & Chữ ký */}
                    <td className="border border-slate-700 text-center px-2.5 py-1.5 text-[13px] whitespace-nowrap w-48 min-w-[180px]">
                      {r.teacherName && (
                        <div className="flex flex-col items-start justify-center pl-3 gap-0.5">
                          {r.className !== 'Tuần học lý thuyết' && r.signatureUrl && isHasData && (
                            <img
                              src={r.signatureUrl}
                              alt="Ký"
                              className="h-12 w-auto max-w-[150px] object-contain my-0.5 filter contrast-200 brightness-75 ml-1"
                            />
                          )}
                          <span className="font-bold text-slate-900 text-[13px] whitespace-nowrap block text-left">
                            {r.teacherName}
                          </span>
                        </div>
                      )}
                    </td>

                    {/* Nút Sửa / Xóa nhanh */}
                    <td className="border border-slate-700 text-center p-1 print:hidden whitespace-nowrap">
                      {canEditGridRow(r) ? (
                        <div className="flex items-center justify-center gap-1">
                          <button
                            onClick={() =>
                              setEditingRow({
                                ...r,
                                campus: resolvedActiveCampus,
                                teacherName: !isAdmin ? (effectiveMyTeacherName || r.teacherName) : r.teacherName,
                              })
                            }
                            className="p-1.5 rounded text-blue-600 hover:text-blue-800 hover:bg-blue-50 transition cursor-pointer"
                            title="Chỉnh sửa thông tin hàng này"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleClearRow(r)}
                            className="p-1.5 rounded text-red-500 hover:text-red-700 hover:bg-red-50 transition cursor-pointer"
                            title="Xóa tất cả thông tin hàng này cho nhanh"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span
                          className="inline-flex items-center justify-center p-1.5 text-slate-400"
                          title={`Tiết dạy của ${r.teacherName || 'giáo viên khác'} — bạn không có quyền chỉnh sửa`}
                        >
                          <Lock className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Footer right under the table */}
        <div className="mt-2.5 flex items-center justify-between text-xs font-semibold text-slate-800 font-times">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              Giáo viên phụ trách: <span className="font-bold text-slate-900">{roomConfig.teacherInCharge || 'Hoàng Văn Đình Khoa'}</span>
            </div>
            {roomConfig.secondTeacherName && (
              <div className="text-slate-700">
                | Giáo viên bộ môn: <span className="font-bold text-slate-900">{roomConfig.secondTeacherName}</span>
              </div>
            )}
          </div>
        </div>

      </div>

      {/* Edit Modal for a single grid cell */}
      {editingRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
            <h4 className="text-sm font-bold text-slate-900 px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center gap-2 shrink-0">
              <Edit3 className="w-4 h-4 text-blue-600" />
              Sửa thông tin: Thứ {editingRow.dayNumber} - {editingRow.session} - Tiết {editingRow.period}
            </h4>

            <div className="p-5 space-y-3 text-xs overflow-y-auto flex-1">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Lớp</label>
                  <input
                    type="text"
                    value={editingRow.className}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditingRow({
                        ...editingRow,
                        className: val,
                        campus: isMultiCampus
                          ? val.trim()
                            ? getCampusForClass(val, undefined, roomConfig, entries)
                            : editingRow.campus || resolvedActiveCampus
                          : 'main',
                      });
                    }}
                    placeholder="VD: 6A, 7B, 8C"
                    className="w-full px-2.5 py-1.5 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tiết theo PPCT</label>
                  <input
                    type="text"
                    value={editingRow.ppctPeriod}
                    onChange={(e) => setEditingRow({ ...editingRow, ppctPeriod: e.target.value })}
                    placeholder="VD: 5"
                    className="w-full px-2.5 py-1.5 border rounded-lg"
                  />
                </div>
              </div>

              {isMultiCampus && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Điểm trường (Quyển sổ)</label>
                  <select
                    value={editingRow.campus || resolvedActiveCampus}
                    onChange={(e) => setEditingRow({ ...editingRow, campus: e.target.value as CampusId })}
                    className="w-full px-2.5 py-1.5 border rounded-lg bg-white font-semibold text-slate-800"
                  >
                    {effectiveCampuses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.classRules ? `(${c.classRules})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tên đầu bài, nội dung</label>
                <textarea
                  value={editingRow.lessonName}
                  onChange={(e) => setEditingRow({ ...editingRow, lessonName: e.target.value })}
                  rows={2}
                  className="w-full px-2.5 py-1.5 border rounded-lg"
                  placeholder="VD: Bài 3. Thực hành: Đánh giá chất lượng thông tin"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tình trạng trước</label>
                  <input
                    type="text"
                    value={editingRow.conditionBefore}
                    onChange={(e) => setEditingRow({ ...editingRow, conditionBefore: e.target.value })}
                    className="w-full px-2.5 py-1.5 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tình trạng sau</label>
                  <input
                    type="text"
                    value={editingRow.conditionAfter}
                    onChange={(e) => setEditingRow({ ...editingRow, conditionAfter: e.target.value })}
                    className="w-full px-2.5 py-1.5 border rounded-lg"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block font-semibold text-slate-700">
                    {isAdmin ? 'Giáo viên dạy (Từ Danh sách Tab 1)' : 'Giáo viên dạy (Tài khoản của bạn)'}
                  </label>
                  {isAdmin && (
                    <div className="flex flex-wrap items-center gap-1">
                      {teachersList && teachersList.length > 0 ? (
                        teachersList.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setEditingRow({ ...editingRow, teacherName: t.name })}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold border cursor-pointer ${
                              editingRow.teacherName === t.name
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {t.name}
                          </button>
                        ))
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setEditingRow({ ...editingRow, teacherName: roomConfig.teacherInCharge })}
                            className="px-1.5 py-0.5 rounded text-[10px] bg-blue-50 text-blue-700 border border-blue-200 cursor-pointer"
                          >
                            GV 1
                          </button>
                          {roomConfig.secondTeacherName && (
                            <button
                              type="button"
                              onClick={() => setEditingRow({ ...editingRow, teacherName: roomConfig.secondTeacherName })}
                              className="px-1.5 py-0.5 rounded text-[10px] bg-purple-50 text-purple-700 border border-purple-200 cursor-pointer"
                            >
                              GV 2
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
                {isAdmin ? (
                  <select
                    value={editingRow.teacherName || ''}
                    onChange={(e) => setEditingRow({ ...editingRow, teacherName: e.target.value })}
                    className="w-full px-2.5 py-1.5 border rounded-lg bg-white font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  >
                    <option value="">-- Chọn Giáo viên từ Tab 1 --</option>
                    {teachersList && teachersList.length > 0 ? (
                      teachersList.map((t) => (
                        <option key={t.id} value={t.name}>
                          {t.name} ({t.role || 'Giáo viên'})
                        </option>
                      ))
                    ) : (
                      <>
                        <option value={roomConfig.teacherInCharge}>{roomConfig.teacherInCharge} (GV Phụ trách)</option>
                        {roomConfig.secondTeacherName && (
                          <option value={roomConfig.secondTeacherName}>{roomConfig.secondTeacherName} (GV Bộ môn)</option>
                        )}
                      </>
                    )}
                  </select>
                ) : (
                  <div className="w-full px-2.5 py-1.5 border rounded-lg bg-slate-100 font-bold text-slate-800 flex items-center justify-between">
                    <span>{effectiveMyTeacherName || editingRow.teacherName}</span>
                    <Lock className="w-3.5 h-3.5 text-slate-500" />
                  </div>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Ghi chú</label>
                <input
                  type="text"
                  value={editingRow.note}
                  onChange={(e) => setEditingRow({ ...editingRow, note: e.target.value })}
                  className="w-full px-2.5 py-1.5 border rounded-lg"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (editingRow) {
                    handleClearRow(editingRow);
                    setEditingRow(null);
                  }
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-red-600 hover:bg-red-50 border border-red-200 rounded-lg transition cursor-pointer font-medium"
                title="Xóa toàn bộ thông tin hàng này"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa thông tin hàng</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setEditingRow(null)}
                  className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  onClick={handleSaveRowEdit}
                  className="px-4 py-1.5 text-xs bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 cursor-pointer shadow-xs"
                >
                  Lưu thay đổi
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

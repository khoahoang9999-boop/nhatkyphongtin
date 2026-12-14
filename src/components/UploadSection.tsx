import React, { useState } from 'react';
import {
  FileDown,
  Sliders,
  Lock,
  Building2,
} from 'lucide-react';
import { CampusId, DiaryEntry, PPCTLesson, RoomConfig, TeacherProfile } from '../types';
import {
  filterEntriesByCampus,
  getEffectiveCampuses,
  hasMultipleCampusesEnabled,
} from '../utils/campus';

interface UploadSectionProps {
  teachersRoster: TeacherProfile[];
  roomConfig: RoomConfig;
  diaryEntries: DiaryEntry[];
  onOpenConfig?: () => void;
  onOpenArchive?: () => void;
  ppctFileName: string | null;
  ppctList: PPCTLesson[];
  onAnalyzeAI?: () => void;
  onExportPDF: (
    fromWeek?: number,
    toWeek?: number,
    teacherFilter?: string,
    campus?: CampusId | 'BOTH'
  ) => void;
  activeCampus: CampusId;
  onChangeCampus: (campus: CampusId) => void;
  isProcessing: boolean;
  isAIAnalyzing?: boolean;
  startWeek: number;
  endWeek: number;
  onChangeWeekRange: (start: number, end: number) => void;
  onSwitchToTeachersTab?: () => void;
  isAdmin?: boolean;
}

export const UploadSection: React.FC<UploadSectionProps> = ({
  teachersRoster = [],
  roomConfig,
  diaryEntries = [],
  onExportPDF,
  activeCampus,
  onChangeCampus,
  isProcessing,
  isAIAnalyzing = false,
  startWeek,
  endWeek,
  onChangeWeekRange,
  isAdmin = true,
}) => {
  const [pdfTeacherScope, setPdfTeacherScope] = useState<string>('ALL');

  const isMultiCampus = hasMultipleCampusesEnabled(roomConfig, diaryEntries);
  const effectiveCampuses = getEffectiveCampuses(roomConfig, diaryEntries);
  const resolvedActiveCampus = effectiveCampuses.some((c) => c.id === activeCampus)
    ? activeCampus
    : effectiveCampuses[0].id;

  const campusCounts = effectiveCampuses.map((c) => ({
    campus: c,
    count: filterEntriesByCampus(diaryEntries, c.id, roomConfig).length,
  }));
  const totalPracticalCount = campusCounts.reduce((sum, item) => sum + item.count, 0);

  return (
    <div className="relative z-10 bg-white rounded-2xl shadow-sm border border-slate-200 p-3 w-full space-y-3 transition-all">
      {/* 1. Card: Xuất file PDF Sổ Nhật Ký (2 điểm trường / Phòng Tin Học) */}
      <div className="rounded-xl p-3 bg-gradient-to-br from-indigo-900 via-blue-900 to-slate-900 text-white shadow-md border border-indigo-800/50 space-y-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="p-1 rounded-lg bg-white/10 text-amber-300 shrink-0 inline-flex items-center justify-center">
              <FileDown className="w-3.5 h-3.5" />
            </span>
            <h4 className="text-[11px] xl:text-[12px] font-bold text-white leading-tight tracking-tight whitespace-nowrap truncate">
              {isMultiCampus
                ? `Xuất file PDF Sổ Nhật Ký (${effectiveCampuses.length} điểm trường)`
                : 'Xuất file PDF Sổ Nhật Ký Phòng Tin Học'}
            </h4>
          </div>
          <p className="text-[9.5px] xl:text-[10.5px] text-blue-200 leading-tight tracking-tight whitespace-nowrap truncate">
            Tổng {totalPracticalCount} tiết thực hành • Khổ A4 ngang • Tuần {startWeek} → {endWeek}
          </p>
        </div>

        {isMultiCampus && (
          <div className="grid grid-cols-1 gap-1.5">
            {campusCounts.map(({ campus, count }) => (
              <div
                key={campus.id}
                className="bg-white/10 border border-white/15 rounded-lg px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Building2 className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span className="text-blue-100 font-semibold truncate">{campus.shortName}</span>
                </div>
                <span className="text-amber-300 font-extrabold shrink-0">{count} tiết</span>
              </div>
            ))}
          </div>
        )}

        <div>
          <label className="block text-[10px] uppercase tracking-wider text-blue-200 font-bold mb-1">
            Phạm vi Giáo viên xuất PDF
          </label>
          <select
            value={pdfTeacherScope}
            onChange={(e) => setPdfTeacherScope(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-white text-slate-900 font-bold text-xs focus:ring-2 focus:ring-amber-400 focus:outline-none cursor-pointer"
          >
            <option value="ALL">Tất cả Giáo viên ({teachersRoster.length} GV)</option>
            {teachersRoster.map((t) => (
              <option key={t.id} value={t.id}>
                Chỉ {t.name} ({t.role || 'GV'})
              </option>
            ))}
          </select>
        </div>

        {isMultiCampus ? (
          <div className="space-y-2">
            <div className="grid grid-cols-1 gap-1.5">
              {effectiveCampuses.map((c, idx) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onChangeCampus(c.id);
                    onExportPDF(startWeek, endWeek, pdfTeacherScope, c.id);
                  }}
                  disabled={isProcessing || isAIAnalyzing}
                  className={`w-full py-2 px-3 rounded-xl text-xs font-bold text-white flex items-center justify-center gap-1.5 transition shadow-sm active:scale-95 cursor-pointer disabled:opacity-50 ${
                    idx % 2 === 0
                      ? 'bg-blue-500 hover:bg-blue-400'
                      : 'bg-teal-500 hover:bg-teal-400'
                  }`}
                >
                  <FileDown className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">PDF {c.shortName}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => onExportPDF(startWeek, endWeek, pdfTeacherScope, 'BOTH')}
              disabled={isProcessing || isAIAnalyzing}
              className="w-full py-2.5 px-3.5 rounded-xl text-xs font-bold bg-gradient-to-r from-amber-400 to-amber-300 hover:from-amber-300 hover:to-yellow-300 text-slate-950 flex items-center justify-center gap-1.5 transition shadow-md active:scale-95 cursor-pointer disabled:opacity-50"
            >
              <FileDown className="w-4 h-4 text-slate-950 shrink-0" />
              <span>Tải cả {effectiveCampuses.length} quyển PDF</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onExportPDF(startWeek, endWeek, pdfTeacherScope, resolvedActiveCampus)}
            disabled={isProcessing || isAIAnalyzing}
            className="w-full py-2.5 px-4 rounded-xl text-xs font-bold bg-gradient-to-r from-amber-400 to-amber-300 hover:from-amber-300 hover:to-yellow-300 text-slate-950 flex items-center justify-center gap-1.5 transition shadow-md active:scale-95 cursor-pointer disabled:opacity-50"
          >
            <FileDown className="w-4 h-4 text-slate-950 shrink-0" />
            <span>Tải PDF (Tuần {startWeek} - {endWeek})</span>
          </button>
        )}
      </div>

      {/* 3. Phạm vi tuần tạo sổ */}
      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 uppercase tracking-wide">
          <Sliders className="w-3.5 h-3.5 text-blue-600" />
          <span>Phạm vi tuần tạo sổ</span>
        </div>

        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
          <div className={`flex items-center justify-between gap-1 bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs ${!isAdmin ? 'opacity-70' : ''}`}>
            <span className="text-slate-500 font-medium text-[11px]">Từ:</span>
            <input
              type="number"
              min={1}
              max={endWeek}
              value={startWeek}
              disabled={!isAdmin}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10) || 1;
                onChangeWeekRange(val, endWeek);
              }}
              onWheel={(e) => (e.target as HTMLInputElement).blur()}
              className="w-10 text-center font-bold text-blue-800 focus:outline-none text-xs disabled:cursor-not-allowed"
            />
          </div>

          <span className="text-slate-400 font-bold text-xs">→</span>

          <div className={`flex items-center justify-between gap-1 bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs ${!isAdmin ? 'opacity-70' : ''}`}>
            <span className="text-slate-500 font-medium text-[11px]">Đến:</span>
            <input
              type="number"
              min={startWeek}
              max={50}
              value={endWeek}
              disabled={!isAdmin}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10) || startWeek;
                onChangeWeekRange(startWeek, val);
              }}
              onWheel={(e) => (e.target as HTMLInputElement).blur()}
              className="w-10 text-center font-bold text-blue-800 focus:outline-none text-xs disabled:cursor-not-allowed"
            />
          </div>
        </div>

        {isAdmin ? (
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => onChangeWeekRange(1, 20)}
              className={`px-2 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                startWeek === 1 && endWeek === 20
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'bg-white text-slate-700 hover:bg-slate-200 border border-slate-300'
              }`}
            >
              Tuần 1 - 20
            </button>
            <button
              onClick={() => onChangeWeekRange(1, 18)}
              className={`px-2 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                startWeek === 1 && endWeek === 18
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'bg-white text-slate-700 hover:bg-slate-200 border border-slate-300'
              }`}
            >
              Học kỳ I (1-18)
            </button>
            <button
              onClick={() => onChangeWeekRange(19, 35)}
              className={`px-2 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                startWeek === 19 && endWeek === 35
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'bg-white text-slate-700 hover:bg-slate-200 border border-slate-300'
              }`}
            >
              Học kỳ II (19-35)
            </button>
            <button
              onClick={() => onChangeWeekRange(1, 35)}
              className={`px-2 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                startWeek === 1 && endWeek === 35
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'bg-white text-slate-700 hover:bg-slate-200 border border-slate-300'
              }`}
            >
              Cả năm (1-35)
            </button>
          </div>
        ) : (
          <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
            <Lock className="w-3 h-3 shrink-0" />
            Phạm vi tuần do Admin thiết lập
          </span>
        )}
      </div>
    </div>
  );
};

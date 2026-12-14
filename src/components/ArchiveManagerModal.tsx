import React, { useState, useEffect, useRef } from 'react';
import { 
  Archive, 
  Download, 
  Upload, 
  RotateCcw, 
  Trash2, 
  Calendar, 
  CheckCircle2, 
  FolderArchive, 
  Clock, 
  User, 
  Layers, 
  FileText, 
  X,
  AlertCircle
} from 'lucide-react';
import { DiaryArchiveRecord, DiaryEntry, RoomConfig, TeacherProfile, PPCTLesson } from '../types';
import { 
  loadArchiveRecords, 
  saveArchiveRecord, 
  deleteArchiveRecord, 
  createSchoolBackup,
  restoreSchoolBackup,
  applyManualOverrides,
  saveDiaryEntries,
  saveRoomConfig,
  saveTeacherProfile
} from '../utils/storage';

interface ArchiveManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  roomConfig: RoomConfig;
  teacher1: TeacherProfile;
  teacher2: TeacherProfile;
  ppctList: PPCTLesson[];
  ppctFileName: string | null;
  diaryEntries: DiaryEntry[];
  currentWeek: number;
  onRestoreEntries: (entries: DiaryEntry[], noteMessage: string) => void;
  onRestoreFullBackup?: (backup: any) => void;
  inline?: boolean;
}

export const ArchiveManagerModal: React.FC<ArchiveManagerModalProps> = ({
  isOpen,
  onClose,
  roomConfig,
  teacher1,
  teacher2,
  ppctList,
  ppctFileName,
  diaryEntries,
  currentWeek,
  onRestoreEntries,
  inline = false,
}) => {
  const [archives, setArchives] = useState<DiaryArchiveRecord[]>([]);
  const [activeTab, setActiveTab] = useState<'save' | 'list'>('list');
  const [filterType, setFilterType] = useState<'all' | 'week' | 'month' | 'year'>('all');
  
  // Save form states
  const [saveType, setSaveType] = useState<'week' | 'month' | 'year'>('week');
  const [selectedSaveWeek, setSelectedSaveWeek] = useState<number>(currentWeek || 1);
  const [selectedSaveMonth, setSelectedSaveMonth] = useState<number>(9);
  const [archiveTitle, setArchiveTitle] = useState<string>('');
  const [archiveNote, setArchiveNote] = useState<string>('');
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen || inline) {
      loadArchives();
      updateDefaultTitle(saveType, selectedSaveWeek, selectedSaveMonth);
    }
  }, [isOpen, inline, saveType, selectedSaveWeek, selectedSaveMonth]);

  const loadArchives = () => {
    const list = loadArchiveRecords();
    setArchives(list);
  };

  const showMsg = (message: string, type: 'success' | 'error' = 'success') => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 4000);
  };

  const updateDefaultTitle = (type: 'week' | 'month' | 'year', w: number, m: number) => {
    const year = roomConfig.academicYear || '2025 - 2026';
    if (type === 'week') {
      setArchiveTitle(`Nhật ký phòng Tin học - Tuần ${w} (${year})`);
    } else if (type === 'month') {
      setArchiveTitle(`Nhật ký phòng Tin học - Tháng ${m} (${year})`);
    } else {
      setArchiveTitle(`Hồ sơ lưu trữ toàn bộ Sổ Nhật ký (${year})`);
    }
  };

  if (!isOpen && !inline) return null;

  // Handle saving current state as an archive record
  const handleSaveArchive = () => {
    if (!archiveTitle.trim()) {
      showMsg('Vui lòng nhập tên bản lưu trữ!', 'error');
      return;
    }

    let targetEntries: DiaryEntry[] = [];
    if (saveType === 'week') {
      targetEntries = diaryEntries.filter((e) => e.week === selectedSaveWeek);
      if (targetEntries.length === 0) {
        showMsg(`Tuần ${selectedSaveWeek} hiện chưa có dữ liệu tiết thực hành nào. Đã lưu bản ghi rỗng.`, 'success');
      }
    } else if (saveType === 'month') {
      // Month estimation based on week ranges:
      // Tháng 9: Tuần 1-4, Tháng 10: Tuần 5-8, Tháng 11: Tuần 9-12, Tháng 12: Tuần 13-16, Tháng 1: Tuần 17-20...
      const monthWeekMap: { [m: number]: number[] } = {
        9: [1, 2, 3, 4],
        10: [5, 6, 7, 8],
        11: [9, 10, 11, 12],
        12: [13, 14, 15, 16],
        1: [17, 18, 19, 20],
        2: [21, 22, 23, 24],
        3: [25, 26, 27, 28],
        4: [29, 30, 31, 32],
        5: [33, 34, 35],
      };
      const allowedWeeks = monthWeekMap[selectedSaveMonth] || [];
      targetEntries = diaryEntries.filter((e) => allowedWeeks.includes(e.week));
    } else {
      targetEntries = [...diaryEntries];
    }

    const practicalCount = targetEntries.filter((e) => e.className && !e.notes?.includes('Không có tiết')).length;

    const newRecord: DiaryArchiveRecord = {
      id: `archive_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      title: archiveTitle.trim(),
      archiveType: saveType,
      targetWeek: saveType === 'week' ? selectedSaveWeek : undefined,
      targetMonth: saveType === 'month' ? selectedSaveMonth : undefined,
      academicYear: roomConfig.academicYear || '2025 - 2026',
      semester: roomConfig.semester || 'Học kỳ I',
      createdAt: new Date().toISOString(),
      entriesCount: targetEntries.length,
      practicalCount: practicalCount,
      roomConfig: { ...roomConfig },
      teacher1: { ...teacher1 },
      teacher2: { ...teacher2 },
      entries: targetEntries,
      note: archiveNote.trim() || undefined,
    };

    saveArchiveRecord(newRecord);
    loadArchives();
    showMsg(`Đã lưu trữ thành công "${newRecord.title}" vào kho dữ liệu lâu dài.`);
    setActiveTab('list');
  };

  // Restore archive record
  const handleRestoreRecord = (record: DiaryArchiveRecord) => {
    if (!record || !record.entries) return;

    if (record.archiveType === 'week' && record.targetWeek !== undefined) {
      // Replace only this week's entries, keeping other weeks intact
      const targetW = record.targetWeek;
      const otherWeeks = diaryEntries.filter((e) => e.week !== targetW);
      const merged = [...otherWeeks, ...record.entries];
      onRestoreEntries(merged, `Đã khôi phục thành công dữ liệu Tuần ${targetW} từ bản lưu "${record.title}".`);
    } else if (record.archiveType === 'month' && record.targetMonth !== undefined) {
      // Replace weeks in this month
      const restoredWeeks = new Set(record.entries.map((e) => e.week));
      const otherWeeks = diaryEntries.filter((e) => !restoredWeeks.has(e.week));
      const merged = [...otherWeeks, ...record.entries];
      onRestoreEntries(merged, `Đã khôi phục thành công dữ liệu Tháng ${record.targetMonth} từ bản lưu "${record.title}".`);
    } else {
      // Full year restore
      onRestoreEntries(record.entries, `Đã khôi phục toàn bộ sổ nhật ký từ bản lưu "${record.title}".`);
    }

    onClose();
  };

  // Delete archive
  const handleDeleteArchive = (id: string, title: string) => {
    if (window.confirm(`Bạn có chắc chắn muốn xóa bản lưu "${title}"?`)) {
      deleteArchiveRecord(id);
      loadArchives();
      showMsg(`Đã xóa bản lưu "${title}".`);
    }
  };

  // Export full backup JSON for inspection over multiple years
  const handleExportJSON = () => {
    const backup = createSchoolBackup(
      roomConfig,
      teacher1,
      teacher2,
      ppctList,
      ppctFileName,
      diaryEntries
    );
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(backup, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    const sanitizedYear = (roomConfig.academicYear || '2025_2026').replace(/\s+/g, '_');
    downloadAnchor.setAttribute('download', `Ho_So_Luu_Tru_Nhat_Ky_Tin_Hoc_${sanitizedYear}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    showMsg('Đã xuất tệp sao lưu dữ liệu kiểm tra nhiều năm (.json) thành công.');
  };

  // Import full backup JSON
  const handleImportJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const content = event.target?.result as string;
        const backup = JSON.parse(content);
        const ok = restoreSchoolBackup(backup);
        if (ok && backup.diaryEntries) {
          onRestoreEntries(backup.diaryEntries, `Đã nhập và khôi phục thành công hồ sơ từ tệp sao lưu "${file.name}"!`);
          onClose();
        } else {
          showMsg('Tệp sao lưu không đúng định dạng hồ sơ Nhật ký phòng Tin học.', 'error');
        }
      } catch (err) {
        console.error(err);
        showMsg('Lỗi khi đọc tệp sao lưu. Vui lòng kiểm tra lại.', 'error');
      }
    };
    reader.readAsText(file);
  };

  const filteredArchives = archives.filter((r) => {
    if (filterType === 'all') return true;
    return r.archiveType === filterType;
  });

  const innerCard = (
    <div className={inline ? "bg-white rounded-2xl shadow-md border border-slate-200 w-full flex flex-col overflow-hidden" : "bg-white rounded-2xl shadow-2xl max-w-2xl w-full border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden"}>
      
      {/* Header */}
      <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-blue-100 text-blue-700 rounded-lg">
            <FolderArchive className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-slate-900 text-base">
              Kho Lưu Trữ &amp; Khôi Phục Dữ Liệu Nhật Ký
            </h3>
            <p className="text-xs text-slate-500">
              Lưu trữ theo Tuần, Tháng, Năm học phục vụ lưu hồ sơ và kiểm tra nhiều năm
            </p>
          </div>
        </div>
        {!inline && (
          <button 
            onClick={onClose} 
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Notification Banner */}
      {notification && (
        <div className={`px-6 py-2.5 text-xs font-semibold flex items-center gap-2 ${
          notification.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-b border-emerald-200' : 'bg-red-50 text-red-800 border-b border-red-200'
        }`}>
          <CheckCircle2 className="w-4 h-4" />
          {notification.message}
        </div>
      )}

      {/* Tab Navigation */}
      <div className="flex border-b border-slate-200 px-6 bg-white gap-6">
        <button
          onClick={() => setActiveTab('list')}
          className={`py-3 text-xs font-bold border-b-2 transition cursor-pointer flex items-center gap-2 ${
            activeTab === 'list' 
              ? 'border-blue-600 text-blue-600' 
              : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          <Clock className="w-4 h-4" />
          Bản lưu trữ đã tạo ({archives.length})
        </button>
        <button
          onClick={() => setActiveTab('save')}
          className={`py-3 text-xs font-bold border-b-2 transition cursor-pointer flex items-center gap-2 ${
            activeTab === 'save' 
              ? 'border-blue-600 text-blue-600' 
              : 'border-transparent text-slate-500 hover:text-slate-700'
          }`}
        >
          <Archive className="w-4 h-4" />
          Tạo bản lưu mới
        </button>
      </div>

      {/* Body */}
      <div className="p-6 overflow-y-auto flex-1 text-slate-800">
        
        {/* TAB 1: LIST ARCHIVES */}
        {activeTab === 'list' && (
          <div>
            {/* Filter Pills */}
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-lg text-xs font-medium">
                <button
                  onClick={() => setFilterType('all')}
                  className={`px-2.5 py-1 rounded-md transition ${filterType === 'all' ? 'bg-white shadow-xs font-bold text-blue-600' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  Tất cả ({archives.length})
                </button>
                <button
                  onClick={() => setFilterType('week')}
                  className={`px-2.5 py-1 rounded-md transition ${filterType === 'week' ? 'bg-white shadow-xs font-bold text-blue-600' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  Theo Tuần
                </button>
                <button
                  onClick={() => setFilterType('month')}
                  className={`px-2.5 py-1 rounded-md transition ${filterType === 'month' ? 'bg-white shadow-xs font-bold text-blue-600' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  Theo Tháng
                </button>
                <button
                  onClick={() => setFilterType('year')}
                  className={`px-2.5 py-1 rounded-md transition ${filterType === 'year' ? 'bg-white shadow-xs font-bold text-blue-600' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  Cả Năm
                </button>
              </div>

              <button
                onClick={() => setActiveTab('save')}
                className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-semibold hover:bg-blue-700 transition flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Archive className="w-3.5 h-3.5" />
                + Lưu dữ liệu hiện tại
              </button>
            </div>

            {filteredArchives.length === 0 ? (
              <div className="text-center py-12 border-2 border-dashed border-slate-200 rounded-xl bg-slate-50">
                <FolderArchive className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-700">Chưa có bản lưu trữ nào trong kho</p>
                <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                  Bạn có thể lưu dữ liệu của từng tuần, từng tháng hoặc toàn bộ năm học để dễ dàng khôi phục lại khi cần kiểm tra.
                </p>
                <button
                  onClick={() => setActiveTab('save')}
                  className="mt-4 px-4 py-2 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 transition"
                >
                  Lưu trữ tuần hoặc tháng hiện tại ngay
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredArchives.map((arc) => {
                  const formattedDate = new Date(arc.createdAt).toLocaleString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    day: '2-digit',
                    month: '2-digit',
                    year: 'numeric'
                  });

                  return (
                    <div 
                      key={arc.id}
                      className="p-3.5 bg-white border border-slate-200 rounded-xl hover:border-blue-300 hover:shadow-xs transition flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                            arc.archiveType === 'week' 
                              ? 'bg-blue-100 text-blue-800' 
                              : arc.archiveType === 'month' 
                              ? 'bg-amber-100 text-amber-800' 
                              : 'bg-purple-100 text-purple-800'
                          }`}>
                            {arc.archiveType === 'week' ? `Tuần ${arc.targetWeek}` : arc.archiveType === 'month' ? `Tháng ${arc.targetMonth}` : 'Cả năm'}
                          </span>
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {arc.title}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3 text-slate-400" />
                            {formattedDate}
                          </span>
                          <span>•</span>
                          <span className="font-medium text-slate-700">
                            {arc.practicalCount} tiết thực hành ({arc.entriesCount} bản ghi)
                          </span>
                          <span>•</span>
                          <span>
                            {arc.roomConfig?.schoolName || roomConfig.schoolName}
                          </span>
                        </div>

                        {arc.note && (
                          <p className="text-[11px] text-slate-500 mt-1 italic line-clamp-1">
                            Ghi chú: {arc.note}
                          </p>
                        )}
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleRestoreRecord(arc)}
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold transition flex items-center gap-1 cursor-pointer shadow-xs"
                          title="Khôi phục dữ liệu tuần hoặc tháng này vào sổ hiện tại"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Khôi phục ngay
                        </button>
                        <button
                          onClick={() => handleDeleteArchive(arc.id, arc.title)}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition cursor-pointer"
                          title="Xóa bản lưu này"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: CREATE ARCHIVE */}
        {activeTab === 'save' && (
          <div className="space-y-4">
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-900 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Cơ chế lưu trữ vĩnh viễn nhiều năm</p>
                <p className="text-blue-800 text-[11px] mt-0.5 leading-relaxed">
                  Dữ liệu sau khi lưu trữ sẽ được giữ lại trong kho lưu trữ an toàn. Khi bạn cần xem lại hoặc kiểm tra sổ nhật ký của tuần hay tháng nào, chỉ cần nhấn <strong>"Khôi phục ngay"</strong> là toàn bộ nội dung đã sửa đổi sẽ hiển thị nguyên vẹn.
                </p>
              </div>
            </div>

            {/* Scope Selector */}
            <div>
              <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider mb-1.5">
                1. Chọn phạm vi lưu trữ
              </label>
              <div className="grid grid-cols-3 gap-3">
                <label 
                  onClick={() => setSaveType('week')}
                  className={`border rounded-xl p-3 cursor-pointer flex flex-col transition ${
                    saveType === 'week' ? 'border-blue-600 bg-blue-50/50 ring-2 ring-blue-500/20' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <span className="font-bold text-xs text-slate-900">Theo Tuần</span>
                  <span className="text-[11px] text-slate-500 mt-0.5">Lưu riêng 1 tuần cụ thể</span>
                </label>
                <label 
                  onClick={() => setSaveType('month')}
                  className={`border rounded-xl p-3 cursor-pointer flex flex-col transition ${
                    saveType === 'month' ? 'border-blue-600 bg-blue-50/50 ring-2 ring-blue-500/20' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <span className="font-bold text-xs text-slate-900">Theo Tháng</span>
                  <span className="text-[11px] text-slate-500 mt-0.5">Lưu các tuần trong tháng</span>
                </label>
                <label 
                  onClick={() => setSaveType('year')}
                  className={`border rounded-xl p-3 cursor-pointer flex flex-col transition ${
                    saveType === 'year' ? 'border-blue-600 bg-blue-50/50 ring-2 ring-blue-500/20' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <span className="font-bold text-xs text-slate-900">Cả Năm / Học kỳ</span>
                  <span className="text-[11px] text-slate-500 mt-0.5">Lưu toàn bộ sổ nhật ký</span>
                </label>
              </div>
            </div>

            {/* Specific Week or Month Selector */}
            {saveType === 'week' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Chọn tuần cần lưu:
                </label>
                <select
                  value={selectedSaveWeek}
                  onChange={(e) => setSelectedSaveWeek(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {Array.from({ length: 35 }, (_, i) => i + 1).map((w) => (
                    <option key={w} value={w}>
                      Tuần {w} {w === currentWeek ? '(Đang xem trên màn hình)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {saveType === 'month' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Chọn tháng cần lưu:
                </label>
                <select
                  value={selectedSaveMonth}
                  onChange={(e) => setSelectedSaveMonth(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {[9, 10, 11, 12, 1, 2, 3, 4, 5].map((m) => (
                    <option key={m} value={m}>
                      Tháng {m} {m <= 5 ? `(Năm sau)` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Title & Notes */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tên bản lưu trữ:
              </label>
              <input
                type="text"
                value={archiveTitle}
                onChange={(e) => setArchiveTitle(e.target.value)}
                placeholder="Nhập tên mô tả bản lưu..."
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Ghi chú kiểm tra (tùy chọn):
              </label>
              <input
                type="text"
                value={archiveNote}
                onChange={(e) => setArchiveNote(e.target.value)}
                placeholder="VD: Đã ký duyệt đầy đủ, kiểm tra chuyên môn học kỳ 1"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="pt-2 flex justify-end gap-3">
              <button
                onClick={() => setActiveTab('list')}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition"
              >
                Hủy
              </button>
              <button
                onClick={handleSaveArchive}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg transition shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Archive className="w-4 h-4" />
                Lưu vào Kho Lưu Trữ
              </button>
            </div>
          </div>
        )}

      </div>

      {/* Footer */}
      <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-500">
        <div>
          Năm học: <span className="font-bold text-slate-800">{roomConfig.academicYear}</span> ({roomConfig.semester})
        </div>
        {!inline && (
          <button
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            Đóng
          </button>
        )}
      </div>

    </div>
  );

  if (inline) {
    return <div className="w-full">{innerCard}</div>;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
      {innerCard}
    </div>
  );
};

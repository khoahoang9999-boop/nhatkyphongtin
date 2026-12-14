import React, { useState, useRef } from 'react';
import { CampusConfig, RoomConfig } from '../types';
import {
  buildDefaultStarterCampuses,
  buildLegacyTanLoanCampusConfigs,
  hasMultipleCampusesEnabled,
} from '../utils/campus';
import { X, Building2, Save, Plus, Trash2, MapPin } from 'lucide-react';

interface ConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: RoomConfig;
  onSave: (newConfig: RoomConfig) => void;
}

function normalizeConfigForForm(cfg: RoomConfig): RoomConfig {
  const multi = hasMultipleCampusesEnabled(cfg);
  const campuses = multi
    ? cfg.campuses && cfg.campuses.length > 0
      ? cfg.campuses
      : buildLegacyTanLoanCampusConfigs(cfg)
    : cfg.campuses || [];
  return {
    ...cfg,
    hasMultipleCampuses: multi,
    campuses,
  };
}

export const ConfigModal: React.FC<ConfigModalProps> = ({ isOpen, onClose, config, onSave }) => {
  const [formData, setFormData] = useState<RoomConfig>(() => normalizeConfigForForm(config));
  const wasOpenRef = useRef<boolean>(false);

  // Sync state only when modal opens (never reset mid-typing on background sync)
  React.useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setFormData(normalizeConfigForForm(config));
    }
    wasOpenRef.current = isOpen;
  }, [config, isOpen]);

  if (!isOpen) return null;

  const campuses = formData.campuses || [];
  const isMultiCampus = Boolean(formData.hasMultipleCampuses);

  const handleToggleMultiCampus = (checked: boolean) => {
    if (checked) {
      const nextCampuses =
        campuses.length >= 2 ? campuses : buildDefaultStarterCampuses(formData);
      setFormData({
        ...formData,
        hasMultipleCampuses: true,
        campuses: nextCampuses,
      });
    } else {
      setFormData({
        ...formData,
        hasMultipleCampuses: false,
      });
    }
  };

  const handleUpdateCampus = (idx: number, field: keyof CampusConfig, value: string) => {
    const next = campuses.map((c, i) => (i === idx ? { ...c, [field]: value } : c));
    setFormData({ ...formData, campuses: next });
  };

  const handleAddCampus = () => {
    const nextIdx = campuses.length + 1;
    const baseRoom = formData.roomName?.trim() || 'Phòng Tin học';
    const newCampus: CampusConfig = {
      id: `campus_${Date.now()}_${nextIdx}`,
      name: `Điểm trường ${nextIdx}`,
      roomName: `${baseRoom} - Điểm ${nextIdx}`,
      classRules: '',
    };
    setFormData({
      ...formData,
      hasMultipleCampuses: true,
      campuses: [...campuses, newCampus],
    });
  };

  const handleRemoveCampus = (idx: number) => {
    if (campuses.length <= 1) return;
    const next = campuses.filter((_, i) => i !== idx);
    setFormData({
      ...formData,
      campuses: next,
      hasMultipleCampuses: next.length >= 2 ? formData.hasMultipleCampuses : false,
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedCampuses = isMultiCampus
      ? campuses
          .map((c, idx) => ({
            ...c,
            name: c.name.trim() || `Điểm trường ${idx + 1}`,
            roomName:
              c.roomName.trim() ||
              `${formData.roomName.trim() || 'Phòng Tin học'} - Điểm ${idx + 1}`,
            classRules: c.classRules.trim(),
          }))
      : formData.campuses || [];

    const tanLoan = cleanedCampuses.find((c) => c.id === 'tan_loan');
    const vietThanh = cleanedCampuses.find((c) => c.id === 'viet_thanh');

    onSave({
      ...formData,
      schoolName: formData.schoolName.trim() || config.schoolName,
      deptName: formData.deptName.trim() || config.deptName,
      roomName: formData.roomName.trim() || config.roomName,
      hasMultipleCampuses: isMultiCampus && cleanedCampuses.length >= 2,
      campuses: cleanedCampuses,
      ...(tanLoan ? { tanLoanRoomName: tanLoan.roomName } : {}),
      ...(vietThanh ? { vietThanhRoomName: vietThanh.roomName } : {}),
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4 animate-fade-in">
      <div className="bg-white rounded-xl shadow-2xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
        <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between shrink-0">
          <div className="flex items-center space-x-2">
            <Building2 className="w-5 h-5 text-blue-400" />
            <h3 className="font-semibold text-sm sm:text-base">Cấu hình thông tin trường &amp; phòng Tin học</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white rounded-lg p-1 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1">
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Tên trường
              </label>
              <input
                type="text"
                value={formData.schoolName}
                onChange={(e) => setFormData({ ...formData, schoolName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Tổ bộ môn
              </label>
              <input
                type="text"
                value={formData.deptName}
                onChange={(e) => setFormData({ ...formData, deptName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Tên phòng máy chung
                </label>
                <input
                  type="text"
                  value={formData.roomName}
                  onChange={(e) => setFormData({ ...formData, roomName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Số lượng máy tính
                </label>
                <input
                  type="number"
                  value={formData.totalComputers}
                  onChange={(e) => setFormData({ ...formData, totalComputers: parseInt(e.target.value, 10) || 0 })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  min={1}
                  required
                />
              </div>
            </div>

            {/* Optional Multi-Campus Declaration */}
            <div className="bg-indigo-50/50 p-3.5 rounded-xl border border-indigo-200 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={isMultiCampus}
                    onChange={(e) => handleToggleMultiCampus(e.target.checked)}
                    className="mt-0.5 w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-indigo-600" />
                      Trường có nhiều điểm trường (tách riêng sổ theo điểm)
                    </span>
                    <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                      Bỏ chọn nếu trường chỉ học tại 1 cơ sở duy nhất. Tích chọn nếu trường có từ 2 điểm trường trở lên và cần tách sổ nhật ký riêng.
                    </p>
                  </div>
                </label>

                {isMultiCampus && (
                  <button
                    type="button"
                    onClick={handleAddCampus}
                    className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-1 shrink-0 cursor-pointer shadow-2xs transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm điểm</span>
                  </button>
                )}
              </div>

              {isMultiCampus && (
                <div className="space-y-2.5 pt-1">
                  {campuses.map((c, idx) => (
                    <div
                      key={c.id}
                      className="bg-white p-3 rounded-lg border border-indigo-200/80 space-y-2 shadow-2xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-800">
                          Điểm trường {idx + 1}
                        </span>
                        {campuses.length > 2 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveCampus(idx)}
                            className="text-slate-400 hover:text-red-600 p-0.5 rounded cursor-pointer transition"
                            title="Xóa điểm trường này"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                            Tên điểm trường
                          </label>
                          <input
                            type="text"
                            value={c.name}
                            onChange={(e) => handleUpdateCampus(idx, 'name', e.target.value)}
                            placeholder={idx === 0 ? 'VD: Điểm trường chính' : `VD: Điểm trường ${idx + 1}`}
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                            required={isMultiCampus}
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                            Tên phòng máy tại điểm
                          </label>
                          <input
                            type="text"
                            value={c.roomName}
                            onChange={(e) => handleUpdateCampus(idx, 'roomName', e.target.value)}
                            placeholder="VD: Phòng Tin học - Điểm chính"
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">
                          Các lớp học tại điểm trường này (tùy chọn để tự phân loại)
                        </label>
                        <input
                          type="text"
                          value={c.classRules}
                          onChange={(e) => handleUpdateCampus(idx, 'classRules', e.target.value)}
                          placeholder={idx === 0 ? 'VD: 6A-D, 7-9 A-C (hoặc để trống nếu chọn tay)' : 'VD: 6E, 7-9 D-E'}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-none font-mono"
                        />
                      </div>
                    </div>
                  ))}
                  <p className="text-[10px] text-indigo-800/80 italic">
                    Mẹo phân lớp tự động: Nhập dạng <code className="bg-white px-1 rounded border">6A-D, 7-9 A-C</code> hoặc danh sách lớp cách nhau bằng dấu phẩy <code className="bg-white px-1 rounded border">6E, 7D, 7E</code>. Lớp không khớp sẽ mặc định vào Điểm trường 1.
                  </p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Năm học
                </label>
                <input
                  type="text"
                  value={formData.academicYear}
                  onChange={(e) => setFormData({ ...formData, academicYear: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  placeholder="2026 - 2027"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Học kỳ
                </label>
                <select
                  value={formData.semester}
                  onChange={(e) => setFormData({ ...formData, semester: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none bg-white"
                >
                  <option value="Học kỳ I">Học kỳ I</option>
                  <option value="Học kỳ II">Học kỳ II</option>
                  <option value="Cả năm">Cả năm</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Tạo từ Tuần
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={formData.startWeek || 1}
                  onChange={(e) => setFormData({ ...formData, startWeek: parseInt(e.target.value, 10) || 1 })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none bg-white font-bold text-blue-900"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Đến Tuần
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={formData.endWeek || 20}
                  onChange={(e) => setFormData({ ...formData, endWeek: parseInt(e.target.value, 10) || 20 })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none bg-white font-bold text-blue-900"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 bg-blue-50/50 p-3 rounded-lg border border-blue-200">
              <div>
                <label className="block text-xs font-semibold text-slate-800 uppercase tracking-wider mb-1">
                  Giáo viên 1 (Phụ trách phòng máy)
                </label>
                <input
                  type="text"
                  value={formData.teacherInCharge}
                  onChange={(e) => setFormData({ ...formData, teacherInCharge: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none bg-white font-medium"
                  placeholder="Hoàng Văn Đình Khoa"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-800 uppercase tracking-wider mb-1">
                  Giáo viên 2 (Cùng dạy môn Tin)
                </label>
                <input
                  type="text"
                  value={formData.secondTeacherName || ''}
                  onChange={(e) => setFormData({ ...formData, secondTeacherName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none bg-white font-medium"
                  placeholder="Nguyễn Thị Mai"
                />
              </div>
            </div>
          </div>

          <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
            <div className="text-[11px] text-emerald-700 font-medium hidden sm:flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block animate-pulse"></span>
              <span>Tự động lưu &amp; đồng bộ cấu hình</span>
            </div>
            <div className="flex items-center space-x-2.5 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-200 rounded-lg transition cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-bold bg-blue-600 hover:bg-blue-700 text-white rounded-lg flex items-center space-x-1.5 transition shadow-xs cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>Lưu cấu hình</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

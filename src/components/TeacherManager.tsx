import React, { useState, useRef } from 'react';
import { TeacherProfile, RoomConfig, PPCTLesson } from '../types';
import { makeSignatureBold } from '../utils/pdfExport';
import { compressImageBase64 } from '../utils/storage';
import { 
  Users, 
  UserPlus, 
  PenTool, 
  Upload, 
  Trash2, 
  Edit3, 
  Check, 
  X, 
  CheckCircle2, 
  FileSpreadsheet, 
  Shield, 
  Sparkles, 
  Phone, 
  Mail, 
  BookOpen, 
  RotateCcw,
  Image as ImageIcon,
  ClipboardList,
  Layers,
  CheckCheck,
  CheckSquare,
  Square,
  Wand2
} from 'lucide-react';

export interface BatchTeacherItem {
  id: string;
  name: string;
  subject: string;
  role: string;
  selected: boolean;
  isDuplicate: boolean;
}

interface TeacherManagerProps {
  teachers: TeacherProfile[];
  onUpdateTeachers: (updatedTeachers: TeacherProfile[]) => void;
  roomConfig: RoomConfig;
  onUpdateRoomConfig: (updatedConfig: RoomConfig) => void;
  onUploadLBGForTeacher: (teacherId: string, file: File) => void;
  onClearLBGForTeacher: (teacherId: string) => void;
  ppctFileName?: string | null;
  ppctList?: PPCTLesson[];
  onUploadPPCT?: (file: File) => void;
  onClearPPCT?: () => void;
  isProcessing?: boolean;
  showNotification: (message: string, type?: 'success' | 'info' | 'error') => void;
  onSwitchToPlannerTab: () => void;
  isAdmin?: boolean;
  hasSchoolSession?: boolean;
  onOpenPersonnelModal?: () => void;
  currentTeacherId?: string;
  currentTeacherName?: string;
}

export const TeacherManager: React.FC<TeacherManagerProps> = ({
  teachers,
  onUpdateTeachers,
  roomConfig,
  onUpdateRoomConfig,
  onUploadLBGForTeacher,
  onClearLBGForTeacher,
  ppctFileName = null,
  ppctList = [],
  onUploadPPCT,
  onClearPPCT,
  isProcessing = false,
  showNotification,
  onSwitchToPlannerTab,
  isAdmin = true,
  hasSchoolSession = false,
  onOpenPersonnelModal,
  currentTeacherId,
  currentTeacherName,
}) => {
  const ppctInputRef = useRef<HTMLInputElement | null>(null);
  const canEditTeacher = (t: TeacherProfile): boolean => {
    if (isAdmin) return true;
    if (currentTeacherId && t.id === currentTeacherId) return true;
    if (currentTeacherName && t.name?.toLowerCase() === currentTeacherName.toLowerCase()) return true;
    return false;
  };
  // Modal states
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingTeacher, setEditingTeacher] = useState<TeacherProfile | null>(null);
  
  // Batch Paste Modal state
  const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);
  const [batchText, setBatchText] = useState('');
  const [batchSubject, setBatchSubject] = useState('Tin học');
  const [batchRole, setBatchRole] = useState('Giáo viên bộ môn');
  const [batchItems, setBatchItems] = useState<BatchTeacherItem[]>([]);

  // Drawing Canvas Signature state
  const [drawingTeacherId, setDrawingTeacherId] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);

  // Form states for Add / Edit Teacher
  const [formData, setFormData] = useState({
    name: '',
    role: 'Giáo viên bộ môn',
    subject: 'Tin học',
    email: '',
    phone: '',
  });

  // Parse batch text into batchItems array
  const handleParseBatchText = (text: string) => {
    setBatchText(text);
    const lines = text
      .split('\n')
      .map((s) => s.replace(/^[\d\s.\-/•*]+/, '').trim())
      .filter((s) => s.length >= 2);

    const existingNames = new Set(teachers.map((t) => t.name.toLowerCase()));
    
    // Preserve custom edits on existing names if user edited subject/role previously
    const currentMap = new Map(batchItems.map((item) => [item.name.toLowerCase(), item]));

    const newItems: BatchTeacherItem[] = lines.map((name, idx) => {
      const lower = name.toLowerCase();
      const isDup = existingNames.has(lower);
      const prev = currentMap.get(lower);

      if (prev) {
        return {
          ...prev,
          name,
          isDuplicate: isDup,
        };
      }

      return {
        id: `batch_item_${idx}_${Date.now()}`,
        name,
        subject: batchSubject,
        role: batchRole,
        selected: !isDup,
        isDuplicate: isDup,
      };
    });

    setBatchItems(newItems);
  };

  // Toggle select all batch items
  const handleToggleSelectAll = (select: boolean) => {
    setBatchItems((prev) =>
      prev.map((item) => ({
        ...item,
        selected: select,
      }))
    );
  };

  // Toggle single batch item
  const handleToggleItemSelect = (id: string) => {
    setBatchItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, selected: !item.selected } : item))
    );
  };

  // Apply common batch subject & role to all currently selected items
  const handleApplyBatchToSelected = () => {
    const selectedCount = batchItems.filter((i) => i.selected).length;
    if (selectedCount === 0) {
      showNotification('Vui lòng tích chọn ít nhất 1 Giáo viên trong danh sách bên dưới.', 'error');
      return;
    }

    setBatchItems((prev) =>
      prev.map((item) => {
        if (item.selected) {
          return {
            ...item,
            subject: batchSubject,
            role: batchRole,
          };
        }
        return item;
      })
    );

    showNotification(`Đã áp dụng Môn "${batchSubject}" và Vai trò "${batchRole}" cho ${selectedCount} Giáo viên được chọn!`);
  };

  // Update batch item field
  const handleUpdateBatchItem = (id: string, field: 'subject' | 'role' | 'name', value: string) => {
    setBatchItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, [field]: value } : item))
    );
  };

  // Remove single batch item
  const handleRemoveBatchItem = (id: string) => {
    setBatchItems((prev) => prev.filter((item) => item.id !== id));
  };

  // Final confirmation to add selected teachers
  const handleBatchImportSelected = () => {
    const selectedItems = batchItems.filter((item) => item.selected && item.name.trim().length >= 2);

    if (selectedItems.length === 0) {
      showNotification('Chưa có Giáo viên nào được chọn để thêm vào danh sách.', 'error');
      return;
    }

    const newTeachers: TeacherProfile[] = selectedItems.map((item, idx) => ({
      id: `gv_batch_${Date.now()}_${idx}`,
      name: item.name.trim(),
      role: item.role,
      subject: item.subject,
      lbgFileName: null,
      lbgItems: [],
      signatureUrl: null,
    }));

    const updated = [...teachers, ...newTeachers];
    onUpdateTeachers(updated);
    setIsBatchModalOpen(false);
    setBatchText('');
    setBatchItems([]);
    showNotification(`Đã thêm thành công ${newTeachers.length} Giáo viên được chọn vào Sổ!`);
  };

  // Handle opening add teacher modal
  const handleOpenAddModal = () => {
    setFormData({
      name: '',
      role: 'Giáo viên bộ môn',
      subject: 'Tin học',
      email: '',
      phone: '',
    });
    setIsAddModalOpen(true);
  };

  // Handle saving new teacher
  const handleAddTeacher = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      showNotification('Vui lòng nhập họ và tên Giáo viên.', 'error');
      return;
    }

    const newId = `gv_${Date.now()}`;
    const newTeacher: TeacherProfile = {
      id: newId,
      name: formData.name.trim(),
      role: formData.role,
      subject: formData.subject,
      email: formData.email,
      phone: formData.phone,
      lbgFileName: null,
      lbgItems: [],
      signatureUrl: null,
    };

    const updated = [...teachers, newTeacher];
    onUpdateTeachers(updated);
    setIsAddModalOpen(false);
    showNotification(`Đã thêm thành công Giáo viên ${newTeacher.name} vào danh sách!`);
  };

  // Handle opening edit modal
  const handleOpenEditModal = (t: TeacherProfile) => {
    setEditingTeacher(t);
    setFormData({
      name: t.name,
      role: t.role || (t.id === 'gv1' ? 'Giáo viên phụ trách phòng' : 'Giáo viên bộ môn'),
      subject: t.subject || 'Tin học',
      email: t.email || '',
      phone: t.phone || '',
    });
  };

  // Handle saving edited teacher
  const handleSaveEditTeacher = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTeacher) return;
    if (!formData.name.trim()) {
      showNotification('Vui lòng nhập họ và tên Giáo viên.', 'error');
      return;
    }

    const updatedName = formData.name.trim();

    const updated = teachers.map((t) => {
      if (t.id === editingTeacher.id) {
        return {
          ...t,
          name: updatedName,
          role: formData.role,
          subject: formData.subject,
          email: formData.email,
          phone: formData.phone,
        };
      }
      return t;
    });

    // Sync roomConfig if editing primary or secondary teacher
    const nextConfig = { ...roomConfig };
    if (editingTeacher.id === 'gv1') {
      nextConfig.teacherInCharge = updatedName;
    } else if (editingTeacher.id === 'gv2') {
      nextConfig.secondTeacherName = updatedName;
    }
    onUpdateRoomConfig(nextConfig);

    onUpdateTeachers(updated);
    setEditingTeacher(null);
    showNotification(`Đã cập nhật thông tin Giáo viên ${updatedName}.`);
  };

  // Handle deleting a teacher
  const handleDeleteTeacher = (teacherId: string, teacherName: string) => {
    if (teachers.length <= 1) {
      showNotification('Danh sách phải có ít nhất 1 Giáo viên.', 'error');
      return;
    }
    if (confirm(`Bạn có chắc chắn muốn xóa Giáo viên "${teacherName}" khỏi danh sách?`)) {
      const updated = teachers.filter((t) => t.id !== teacherId);
      onUpdateTeachers(updated);
      showNotification(`Đã xóa Giáo viên ${teacherName} khỏi danh sách.`);
    }
  };

  // Handle uploading signature image for a teacher
  const handleUploadSignatureFile = (teacherId: string, file: File) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      const rawBase64 = e.target?.result as string;
      if (rawBase64) {
        const compressed = await compressImageBase64(rawBase64, 320, 120);
        const bolded = await makeSignatureBold(compressed);
        
        const updated = teachers.map((t) => {
          if (t.id === teacherId) {
            return { ...t, signatureUrl: bolded };
          }
          return t;
        });
        onUpdateTeachers(updated);
        showNotification('Đã tải lên và làm đậm chữ ký thành công!');
      }
    };
    reader.readAsDataURL(file);
  };

  // Handle clearing signature
  const handleClearSignature = (teacherId: string, name: string) => {
    const updated = teachers.map((t) => {
      if (t.id === teacherId) {
        return { ...t, signatureUrl: null };
      }
      return t;
    });
    onUpdateTeachers(updated);
    showNotification(`Đã xóa chữ ký của Giáo viên ${name}.`);
  };

  // Signature Canvas Drawing Logic
  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    setIsDrawing(true);
    const rect = canvas.getBoundingClientRect();
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;

    ctx.beginPath();
    ctx.moveTo(clientX - rect.left, clientY - rect.top);
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;

    ctx.lineTo(clientX - rect.left, clientY - rect.top);
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  };

  const stopDrawing = () => {
    setIsDrawing(false);
  };

  const handleClearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  };

  const handleSaveDrawnSignature = async () => {
    if (!drawingTeacherId || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const rawDataUrl = canvas.toDataURL('image/png');
    const bolded = await makeSignatureBold(rawDataUrl);

    const updated = teachers.map((t) => {
      if (t.id === drawingTeacherId) {
        return { ...t, signatureUrl: bolded };
      }
      return t;
    });

    onUpdateTeachers(updated);
    setDrawingTeacherId(null);
    showNotification('Đã lưu vĩnh viễn chữ ký số vẽ trực tiếp!');
  };

  // Set as primary teacher in charge
  const handleSetPrimaryTeacher = (teacherId: string, name: string) => {
    const nextConfig = { ...roomConfig, teacherInCharge: name };
    onUpdateRoomConfig(nextConfig);
    showNotification(`Đã thiết lập ${name} làm Giáo viên phụ trách phòng máy.`);
  };

  return (
    <div className="w-full space-y-6">
      
      {/* Top Banner & Actions */}
      <div className="bg-white rounded-2xl p-5 shadow-xs border border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-5 h-5 text-blue-600" />
            Quản lý Danh sách Giáo viên & Chữ ký số (Tab 1)
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            Nhập danh sách giáo viên, tải hoặc vẽ chữ ký số, nạp Lịch báo giảng và Phân phối chương trình (Phụ lục 3). Toàn bộ thông tin sẽ tự động liên kết với Tab 2.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin ? (
            <>
              {onOpenPersonnelModal && (
                <button
                  type="button"
                  onClick={onOpenPersonnelModal}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-2 shadow-md shadow-emerald-500/20 cursor-pointer transition"
                  title={
                    hasSchoolSession
                      ? 'Mở cửa sổ Quản lý Nhân sự & Cấp tài khoản đăng nhập cho Giáo viên'
                      : 'Đăng nhập / Tạo không gian trường để cấp tài khoản cho Giáo viên'
                  }
                >
                  <Shield className="w-4 h-4" />
                  <span>Quản lý Nhân sự &amp; Cấp TK</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsBatchModalOpen(true)}
                className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs flex items-center gap-2 shadow-md shadow-purple-500/20 cursor-pointer transition"
              >
                <ClipboardList className="w-4 h-4" />
                <span>Dán 1 loạt danh sách GV</span>
              </button>

              <button
                type="button"
                onClick={handleOpenAddModal}
                className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-2 shadow-md shadow-blue-500/20 cursor-pointer transition"
              >
                <UserPlus className="w-4 h-4" />
                <span>Thêm 1 Giáo viên</span>
              </button>
            </>
          ) : (
            <span className="px-3 py-2 rounded-xl bg-indigo-50 text-indigo-800 border border-indigo-200 text-xs font-semibold">
              Quyền Giáo viên: Chỉ chỉnh sửa chữ ký và LBG của riêng bạn
            </span>
          )}

        </div>
      </div>

      {/* Shared Phân phối chương trình (Phụ lục 3) Card in Tab 1 */}
      {onUploadPPCT && (
        <div
          className={`rounded-2xl px-5 py-3.5 shadow-xs border flex flex-wrap items-center justify-between gap-3 ${
            ppctFileName
              ? 'bg-emerald-50/70 border-emerald-200'
              : 'bg-white border-dashed border-slate-300'
          }`}
        >
          <input
            ref={ppctInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                onUploadPPCT(f);
                e.target.value = '';
              }
            }}
          />

          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-emerald-600 text-white shadow-xs shrink-0">
              <BookOpen className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                  Phân phối chương trình dùng chung (Phụ lục 3)
                </h3>
                {ppctFileName ? (
                  <span className="text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-md flex items-center gap-1 border border-emerald-200">
                    <Check className="w-3 h-3" />
                    {ppctList.length} tiết
                  </span>
                ) : (
                  <span className="text-[11px] font-bold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-md">
                    Chưa nạp PPCT
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-600 truncate mt-0.5">
                {ppctFileName
                  ? `📄 ${ppctFileName} — Tự động đối soát bài dạy & tiết thực hành phòng máy cho tất cả Giáo viên`
                  : 'Tải tệp Excel Phụ lục 3 để tự động chuẩn hóa tên bài và lọc tiết thực hành phòng máy'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isAdmin ? (
              <>
                <button
                  type="button"
                  onClick={() => ppctInputRef.current?.click()}
                  disabled={isProcessing}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 flex items-center gap-1.5 cursor-pointer transition shadow-2xs disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{ppctFileName ? 'Thay thế PPCT' : 'Tải tệp PPCT (Phụ lục 3)'}</span>
                </button>
                {ppctFileName && onClearPPCT && (
                  <button
                    type="button"
                    onClick={onClearPPCT}
                    className="p-2 rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 border border-slate-200 bg-white transition cursor-pointer"
                    title="Xóa PPCT hiện tại"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </>
            ) : (
              <span className="px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-600">
                Do Quản trị viên trường quản lý
              </span>
            )}
          </div>
        </div>
      )}

      {/* Teachers Roster Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {teachers.map((teacher, index) => {
          const isPrimary = roomConfig.teacherInCharge?.toLowerCase() === teacher.name?.toLowerCase();
          const hasSignature = Boolean(teacher.signatureUrl);
          const hasLBG = Boolean(teacher.lbgItems && teacher.lbgItems.length > 0);
          const canEditThis = canEditTeacher(teacher);
          const isSelfCard = !isAdmin && canEditThis;

          return (
            <div
              key={teacher.id}
              className={`bg-white rounded-2xl border transition-all duration-200 overflow-hidden shadow-xs hover:shadow-md flex flex-col justify-between ${
                isSelfCard
                  ? 'border-indigo-500 ring-2 ring-indigo-500/15'
                  : isPrimary
                  ? 'border-blue-500 ring-2 ring-blue-500/10'
                  : 'border-slate-200'
              }`}
            >
              {/* Card Header */}
              <div className="p-4 bg-slate-50 border-b border-slate-100 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm shadow-2xs ${
                    index === 0 ? 'bg-blue-600 text-white' : index === 1 ? 'bg-emerald-600 text-white' : 'bg-slate-700 text-white'
                  }`}>
                    {teacher.name ? teacher.name.charAt(0).toUpperCase() : 'G'}
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 text-sm flex items-center gap-1.5 flex-wrap">
                      {teacher.name}
                      {isPrimary && (
                        <span className="bg-blue-100 text-blue-800 text-[10px] font-bold px-2 py-0.5 rounded-full border border-blue-200">
                          Phụ trách
                        </span>
                      )}
                      {isSelfCard && (
                        <span className="bg-indigo-100 text-indigo-800 text-[10px] font-bold px-2 py-0.5 rounded-full border border-indigo-200">
                          Hồ sơ của bạn
                        </span>
                      )}
                    </h3>
                    <p className="text-xs text-slate-500 font-medium">
                      {teacher.role || 'Giáo viên bộ môn'} • {teacher.subject || 'Tin học'}
                    </p>
                  </div>
                </div>

                {/* Edit / Delete */}
                <div className="flex items-center gap-1">
                  {canEditThis && (
                    <button
                      onClick={() => handleOpenEditModal(teacher)}
                      className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                      title="Sửa thông tin Giáo viên"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                  )}
                  {isAdmin && (
                    <button
                      onClick={() => handleDeleteTeacher(teacher.id, teacher.name)}
                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition cursor-pointer"
                      title="Xóa Giáo viên này"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Card Body */}
              <div className="p-4 space-y-4 flex-1">
                
                {/* LBG Status & Upload */}
                <div className="bg-slate-50/80 rounded-xl p-3 border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-700 flex items-center gap-1.5">
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                      Lịch báo giảng (LBG):
                    </span>
                    {hasLBG ? (
                      <span className="text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-md flex items-center gap-1">
                        <Check className="w-3 h-3" />
                        {teacher.lbgItems?.length} tiết
                      </span>
                    ) : (
                      <span className="text-[11px] font-bold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-md">
                        Chưa nạp LBG
                      </span>
                    )}
                  </div>

                  {teacher.lbgFileName && (
                    <p className="text-[11px] text-slate-600 truncate font-mono">
                      📄 {teacher.lbgFileName}
                    </p>
                  )}

                  {canEditThis ? (
                    <div className="flex items-center gap-2 pt-1">
                      <label className="flex-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition shadow-2xs">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{hasLBG ? 'Đổi tệp LBG khác' : 'Tải tệp LBG (Excel/PDF)'}</span>
                        <input
                          type="file"
                          accept=".xlsx, .xls, .pdf"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) onUploadLBGForTeacher(teacher.id, file);
                          }}
                          className="hidden"
                        />
                      </label>

                      {hasLBG && (
                        <button
                          type="button"
                          onClick={() => onClearLBGForTeacher(teacher.id)}
                          className="p-1.5 text-red-600 hover:bg-red-100 rounded-lg transition cursor-pointer"
                          title="Xóa LBG của giáo viên này"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-400 italic pt-1">
                      Chỉ {teacher.name} hoặc Quản trị viên mới cập nhật được
                    </div>
                  )}
                </div>

                {/* Signature Preview & Actions */}
                <div className="bg-slate-50/80 rounded-xl p-3 border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-700 flex items-center gap-1.5">
                      <PenTool className="w-3.5 h-3.5 text-blue-600" />
                      Chữ ký số Giáo viên:
                    </span>
                    {hasSignature ? (
                      <span className="text-[11px] font-bold text-blue-700 bg-blue-100 px-2 py-0.5 rounded-md flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" />
                        Đã nạp chữ ký
                      </span>
                    ) : (
                      <span className="text-[11px] font-bold text-slate-500 bg-slate-200 px-2 py-0.5 rounded-md">
                        Chưa có chữ ký
                      </span>
                    )}
                  </div>

                  {/* Signature Image Box */}
                  <div className="h-20 bg-white rounded-lg border border-slate-200 flex items-center justify-center p-2 relative group overflow-hidden">
                    {hasSignature ? (
                      <img
                        src={teacher.signatureUrl!}
                        alt={`Chữ ký ${teacher.name}`}
                        className="max-h-16 w-auto object-contain filter contrast-200 brightness-75"
                      />
                    ) : (
                      <div className="text-center text-slate-400 text-xs flex flex-col items-center gap-1">
                        <ImageIcon className="w-5 h-5 opacity-40" />
                        <span>Chưa nạp hình ảnh chữ ký</span>
                      </div>
                    )}
                  </div>

                  {canEditThis && (
                    <>
                      {/* Upload / Draw Buttons */}
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <label className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition shadow-2xs">
                          <Upload className="w-3 h-3" />
                          <span>Tải ảnh chữ ký</span>
                          <input
                            type="file"
                            accept="image/png, image/jpeg, image/jpg, image/svg+xml"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) handleUploadSignatureFile(teacher.id, file);
                            }}
                            className="hidden"
                          />
                        </label>

                        <button
                          type="button"
                          onClick={() => setDrawingTeacherId(teacher.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-bold flex items-center justify-center gap-1 transition cursor-pointer"
                        >
                          <PenTool className="w-3 h-3 text-amber-400" />
                          <span>Vẽ trực tiếp</span>
                        </button>
                      </div>

                      {hasSignature && (
                        <button
                          type="button"
                          onClick={() => handleClearSignature(teacher.id, teacher.name)}
                          className="w-full text-center text-[11px] text-red-600 hover:underline pt-1 block cursor-pointer font-medium"
                        >
                          Xóa chữ ký hiện tại
                        </button>
                      )}
                    </>
                  )}
                </div>

              </div>

              {/* Card Footer */}
              <div className="p-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-xs">
                {!isPrimary ? (
                  isAdmin ? (
                    <button
                      type="button"
                      onClick={() => handleSetPrimaryTeacher(teacher.id, teacher.name)}
                      className="text-blue-600 hover:text-blue-800 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <Shield className="w-3.5 h-3.5" />
                      <span>Gán làm Phụ trách phòng</span>
                    </button>
                  ) : (
                    <span className="text-slate-400 text-[11px]">Thành viên tổ bộ môn</span>
                  )
                ) : (
                  <span className="text-emerald-700 font-bold text-[11px] flex items-center gap-1">
                    <Check className="w-3.5 h-3.5" />
                    Đang phụ trách chính
                  </span>
                )}
              </div>

            </div>
          );
        })}
      </div>

      {/* Add Teacher Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
            <div className="flex items-center justify-between border-b px-5 py-3.5 shrink-0">
              <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-blue-600" />
                Thêm Giáo viên mới vào Sổ
              </h3>
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddTeacher} className="flex flex-col flex-1 min-h-0 text-xs">
              <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Họ và tên Giáo viên <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="VD: Nguyễn Văn A"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Vai trò / Chức danh</label>
                  <select
                    value={formData.role}
                    onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  >
                    <option value="Giáo viên bộ môn">Giáo viên bộ môn</option>
                    <option value="Giáo viên phụ trách phòng">Giáo viên phụ trách phòng</option>
                    <option value="Tổ trưởng chuyên môn">Tổ trưởng chuyên môn</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Môn giảng dạy</label>
                  <input
                    type="text"
                    value={formData.subject}
                    onChange={(e) => setFormData({ ...formData, subject: e.target.value })}
                    placeholder="Tin học"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Số điện thoại</label>
                  <input
                    type="text"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    placeholder="0912..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Email liên hệ</label>
                  <input
                    type="email"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    placeholder="gv@edu.vn"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              </div>
              <div className="flex items-center justify-end gap-3 px-5 py-3.5 border-t bg-slate-50 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  Hủy bỏ
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer shadow-md shadow-blue-500/20"
                >
                  Thêm Giáo viên
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Teacher Modal */}
      {editingTeacher && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
            <div className="flex items-center justify-between border-b px-5 py-3.5 shrink-0">
              <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-blue-600" />
                Sửa thông tin Giáo viên
              </h3>
              <button
                onClick={() => setEditingTeacher(null)}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEditTeacher} className="flex flex-col flex-1 min-h-0 text-xs">
              <div className="p-5 space-y-4 overflow-y-auto flex-1">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Họ và tên Giáo viên</label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Vai trò</label>
                    <select
                      value={formData.role}
                      onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    >
                      <option value="Giáo viên bộ môn">Giáo viên bộ môn</option>
                      <option value="Giáo viên phụ trách phòng">Giáo viên phụ trách phòng</option>
                      <option value="Tổ trưởng chuyên môn">Tổ trưởng chuyên môn</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Môn giảng dạy</label>
                    <input
                      type="text"
                      value={formData.subject}
                      onChange={(e) => setFormData({ ...formData, subject: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 px-5 py-3.5 border-t bg-slate-50 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditingTeacher(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  Hủy bỏ
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer shadow-md shadow-blue-500/20"
                >
                  Lưu thay đổi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Interactive Signature Drawing Modal */}
      {drawingTeacherId && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 border border-slate-200">
            <div className="flex items-center justify-between border-b pb-3 mb-4">
              <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
                <PenTool className="w-5 h-5 text-amber-500" />
                Vẽ chữ ký trực tiếp trên màn hình
              </h3>
              <button
                onClick={() => setDrawingTeacherId(null)}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-600 mb-3">
              Dùng chuột hoặc ngón tay (trên màn hình cảm ứng) để ký trực tiếp vào khung trắng bên dưới.
            </p>

            {/* Canvas Frame */}
            <div className="border-2 border-dashed border-slate-300 rounded-xl p-1 bg-slate-50 relative">
              <canvas
                ref={canvasRef}
                width={360}
                height={160}
                onMouseDown={startDrawing}
                onMouseMove={draw}
                onMouseUp={stopDrawing}
                onMouseLeave={stopDrawing}
                onTouchStart={startDrawing}
                onTouchMove={draw}
                onTouchEnd={stopDrawing}
                className="w-full h-40 bg-white rounded-lg cursor-crosshair touch-none"
              />
            </div>

            <div className="flex items-center justify-between pt-4 mt-2 border-t">
              <button
                type="button"
                onClick={handleClearCanvas}
                className="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Xóa vẽ lại</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDrawingTeacherId(null)}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={handleSaveDrawnSignature}
                  className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs cursor-pointer shadow-md shadow-blue-500/20"
                >
                  Lưu chữ ký số
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* Batch Paste Teacher Roster Modal */}
      {isBatchModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
            <div className="flex items-center justify-between border-b px-5 py-3.5 shrink-0">
              <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
                <ClipboardList className="w-5 h-5 text-purple-600" />
                Dán 1 loạt danh sách Giáo viên & Cấu hình mặc định
              </h3>
              <button
                onClick={() => setIsBatchModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs overflow-y-auto flex-1">
              {/* Common Batch Configuration */}
              <div className="bg-purple-50/70 p-3 rounded-xl border border-purple-200 space-y-3">
                <span className="font-bold text-purple-900 block text-xs flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-purple-600" />
                  Cấu hình thông tin chung cho cả danh sách dán:
                </span>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Môn giảng dạy chung</label>
                    <input
                      type="text"
                      value={batchSubject}
                      onChange={(e) => setBatchSubject(e.target.value)}
                      placeholder="Tin học"
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-purple-500 focus:outline-none font-medium"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Vai trò chung</label>
                    <select
                      value={batchRole}
                      onChange={(e) => setBatchRole(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-purple-500 focus:outline-none font-medium"
                    >
                      <option value="Giáo viên bộ môn">Giáo viên bộ môn</option>
                      <option value="Giáo viên phụ trách phòng">Giáo viên phụ trách phòng</option>
                      <option value="Tổ trưởng chuyên môn">Tổ trưởng chuyên môn</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Textarea for pasting list */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Dán danh sách họ và tên Giáo viên (mỗi giáo viên 1 dòng) <span className="text-red-500">*</span>
                </label>
                <textarea
                  value={batchText}
                  onChange={(e) => handleParseBatchText(e.target.value)}
                  rows={4}
                  placeholder={`Dán danh sách copy từ Excel, Word hoặc văn bản...\nVí dụ:\nHoàng Văn Đình Khoa\nNguyễn Thị Mai\nTrần Văn B\nLê Thị C`}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono text-xs focus:ring-2 focus:ring-purple-500 focus:outline-none"
                />
              </div>

              {/* Batch Configuration Bar & Apply to Selected */}
              <div className="bg-purple-50/80 p-3 rounded-xl border border-purple-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-purple-900 text-xs flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-purple-600" />
                    Thiết lập Môn & Vai trò hàng loạt:
                  </span>
                  <button
                    type="button"
                    onClick={handleApplyBatchToSelected}
                    className="px-3 py-1 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-bold text-[11px] flex items-center gap-1.5 shadow-2xs cursor-pointer transition"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>Áp dụng cho các GV tích chọn</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Môn giảng dạy chung</label>
                    <input
                      type="text"
                      value={batchSubject}
                      onChange={(e) => setBatchSubject(e.target.value)}
                      placeholder="Tin học"
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-purple-500 focus:outline-none font-medium"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Vai trò chung</label>
                    <select
                      value={batchRole}
                      onChange={(e) => setBatchRole(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-purple-500 focus:outline-none font-medium"
                    >
                      <option value="Giáo viên bộ môn">Giáo viên bộ môn</option>
                      <option value="Giáo viên phụ trách phòng">Giáo viên phụ trách phòng</option>
                      <option value="Tổ trưởng chuyên môn">Tổ trưởng chuyên môn</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Interactive Parsed Teacher Items List */}
              {batchItems.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-700 px-1">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleSelectAll(batchItems.some((i) => !i.selected))}
                        className="text-purple-700 hover:text-purple-900 font-bold flex items-center gap-1 cursor-pointer"
                      >
                        {batchItems.every((i) => i.selected) ? (
                          <CheckSquare className="w-4 h-4 text-purple-600" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400" />
                        )}
                        <span>Chọn tất cả ({batchItems.length})</span>
                      </button>
                    </div>

                    <span className="text-slate-600">
                      Đã chọn: <strong className="text-purple-700">{batchItems.filter((i) => i.selected).length}</strong> / {batchItems.length} giáo viên
                    </span>
                  </div>

                  <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
                    {batchItems.map((item) => (
                      <div
                        key={item.id}
                        className={`p-2.5 flex items-center justify-between gap-3 text-xs transition ${
                          item.selected ? 'bg-purple-50/40' : 'bg-white opacity-70'
                        }`}
                      >
                        {/* Checkbox & Name */}
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            onChange={() => handleToggleItemSelect(item.id)}
                            className="w-4 h-4 text-purple-600 rounded border-slate-300 focus:ring-purple-500 cursor-pointer"
                          />
                          <div className="flex-1 min-w-0">
                            <input
                              type="text"
                              value={item.name}
                              onChange={(e) => handleUpdateBatchItem(item.id, 'name', e.target.value)}
                              className="w-full px-2 py-1 border border-transparent hover:border-slate-300 focus:border-purple-500 rounded font-bold text-slate-900 focus:outline-none"
                            />
                            {item.isDuplicate && (
                              <span className="text-[10px] text-amber-700 bg-amber-100 font-bold px-1.5 py-0.5 rounded ml-1">
                                Đã có trong Sổ
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Subject & Role */}
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={item.subject}
                            onChange={(e) => handleUpdateBatchItem(item.id, 'subject', e.target.value)}
                            placeholder="Môn"
                            className="w-24 px-2 py-1 border border-slate-200 rounded text-[11px] focus:ring-1 focus:ring-purple-500 focus:outline-none"
                          />
                          <select
                            value={item.role}
                            onChange={(e) => handleUpdateBatchItem(item.id, 'role', e.target.value)}
                            className="w-28 px-2 py-1 border border-slate-200 rounded text-[11px] focus:ring-1 focus:ring-purple-500 focus:outline-none"
                          >
                            <option value="Giáo viên bộ môn">GV bộ môn</option>
                            <option value="Giáo viên phụ trách phòng">GV phụ trách</option>
                            <option value="Tổ trưởng chuyên môn">Tổ trưởng</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => handleRemoveBatchItem(item.id)}
                            className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                            title="Xóa khỏi danh sách"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            </div>
            <div className="flex items-center justify-end gap-3 px-5 py-3.5 border-t bg-slate-50 shrink-0 text-xs">
              <button
                type="button"
                onClick={() => setIsBatchModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={handleBatchImportSelected}
                disabled={batchItems.filter((i) => i.selected).length === 0}
                className="px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white font-bold cursor-pointer shadow-md shadow-purple-500/20"
              >
                Thêm {batchItems.filter((i) => i.selected).length} Giáo viên đã chọn vào Sổ
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

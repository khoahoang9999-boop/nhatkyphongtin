import React from 'react';
import type { User } from 'firebase/auth';
import { RoomConfig, SchoolAuthSession } from '../types';
import { Settings, Building2, LogIn, Shield, UserCheck, Cloud } from 'lucide-react';

interface HeaderProps {
  config: RoomConfig;
  onOpenConfig: () => void;
  firebaseUser?: User | null;
  onConnectFirebase?: () => void;
  session?: SchoolAuthSession | null;
  onOpenAuthModal?: () => void;
}

export const Header: React.FC<HeaderProps> = ({ 
  config, 
  onOpenConfig,
  firebaseUser,
  onConnectFirebase,
  session,
  onOpenAuthModal,
}) => {
  const isAdmin = Boolean(session && session.member.role === 'admin');

  return (
    <header className="bg-white border-b border-slate-200 w-full md:h-[58px] flex items-center">
      <div className="w-full px-2 sm:px-4 py-2 flex flex-col md:flex-row md:items-center md:justify-between gap-2">
        
        {/* Branding & App Title */}
        <div className="flex items-center space-x-3">
          <img
            src="/icon-192.png"
            alt="Nhật Ký Sử Dụng Phòng Tin Học"
            referrerPolicy="no-referrer"
            className="w-10 h-10 rounded-xl shadow-xs shrink-0 object-cover"
          />
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                Nhật Ký Sử Dụng Phòng Tin Học
              </h1>
              {session && (
                <span className="hidden sm:inline-block text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-200 px-2 py-0.5 rounded-full">
                  Năm học {config.academicYear}
                </span>
              )}
              {session ? (
                <span
                  className="inline-flex items-center gap-1 text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full"
                  title={`Mã không gian trường: ${session.schoolId}`}
                >
                  <Building2 className="w-3 h-3 text-emerald-600" />
                  <span>Sổ Trường Cloud</span>
                </span>
              ) : (
                <span className="hidden lg:inline-block text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded-full">
                  Chưa đăng nhập
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
              {session ? (
                <>
                  <span>{config.schoolName}</span>
                  <span>•</span>
                  <span className="font-semibold text-slate-700">{config.roomName}</span>
                </>
              ) : (
                <span>Vui lòng đăng nhập tài khoản Quản trị nhà trường hoặc Giáo viên</span>
              )}
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Firebase Cloud Status Indicator (shown once connected) */}
          {firebaseUser && (
            <span
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200"
              title={
                firebaseUser.email
                  ? `Firebase Cloud đang kết nối (${firebaseUser.email})`
                  : 'Đang dùng chung kết nối Firebase của nhà trường (không cần tài khoản Google cá nhân)'
              }
            >
              <Cloud className="w-3.5 h-3.5 text-emerald-600" />
              <span>{firebaseUser.isAnonymous ? 'Firebase Trường ✓' : 'Firebase ✓'}</span>
            </span>
          )}

          {/* School Admin / Teacher Account Button */}
          {onOpenAuthModal && (
            session ? (
              <button
                type="button"
                onClick={onOpenAuthModal}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer shadow-2xs ${
                  session.member.role === 'admin'
                    ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300'
                    : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border-indigo-200'
                }`}
                title="Tài khoản nhà trường / giáo viên đang đăng nhập (bấm để đổi ảnh đại diện hoặc quản lý tài khoản)"
              >
                {session.member.avatarUrl ? (
                  <img
                    src={session.member.avatarUrl}
                    alt={session.member.displayName}
                    className="w-6 h-6 rounded-full object-cover border border-white shadow-2xs shrink-0"
                  />
                ) : session.member.role === 'admin' ? (
                  <Shield className="w-4 h-4 text-amber-600 shrink-0" />
                ) : (
                  <UserCheck className="w-4 h-4 text-indigo-600 shrink-0" />
                )}
                <span className="whitespace-nowrap">{session.member.displayName}</span>
                <span className="text-[10px] opacity-80 whitespace-nowrap">
                  ({session.member.role === 'admin' ? 'Admin' : 'GV'})
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenAuthModal}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white transition shadow-xs cursor-pointer"
                title="Đăng nhập tài khoản Quản trị nhà trường hoặc Giáo viên"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Đăng nhập TK Trường / GV</span>
              </button>
            )
          )}

          {/* Room Settings */}
          {isAdmin && (
            <button
              onClick={onOpenConfig}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 hover:text-blue-700 hover:bg-slate-100 border border-slate-300 transition shadow-2xs cursor-pointer"
              title="Cài đặt thông tin trường / phòng máy / điểm trường"
            >
              <Settings className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden sm:inline">Cài đặt phòng</span>
            </button>
          )}
        </div>

      </div>
    </header>
  );
};

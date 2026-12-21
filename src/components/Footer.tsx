import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText } from 'lucide-react';
import { useSiteSettings } from '../lib/siteSettings';
import { TermsModal } from './TermsModal';

export function Footer() {
  const { settings: siteSettings } = useSiteSettings();
  const [openTermsRole, setOpenTermsRole] = useState<'STUDENT' | 'MENTOR' | null>(null);

  return (
    <>
      <footer className="bg-white border-t border-slate-200 mt-20">
        <div
          aria-hidden="true"
          className="h-1 w-full bg-gradient-to-r from-sky-600 via-sky-400 to-amber-500"
        />
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
            <div className="md:col-span-5">
              <Link
                to="/"
                className="inline-flex items-center gap-2.5 text-slate-900 font-extrabold text-lg tracking-tight"
              >
                <span
                  aria-hidden="true"
                  className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-gradient-to-br from-sky-600 to-sky-400 text-white text-xs font-bold shadow-sm shadow-sky-600/20"
                >
                  K
                </span>
                <span className="font-[family-name:var(--font-display)]">KEMNHAUHOC</span>
              </Link>
              <p className="mt-3 text-sm text-slate-600 leading-relaxed max-w-md">
                {siteSettings.footerDescription}
              </p>
              {(siteSettings.supportHotline.trim() || siteSettings.supportEmail.trim()) && (
                <div className="mt-3 space-y-1 text-xs text-slate-600">
                  {siteSettings.supportHotline.trim() && (
                    <p>
                      Hotline / Zalo:{' '}
                      <span className="font-mono font-semibold text-slate-900">
                        {siteSettings.supportHotline}
                      </span>
                    </p>
                  )}
                  {siteSettings.supportEmail.trim() && (
                    <p>
                      Email hỗ trợ:{' '}
                      <span className="font-medium text-slate-900">
                        {siteSettings.supportEmail}
                      </span>
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="md:col-span-4">
              <h3 className="text-sm font-semibold text-slate-900">Khám phá nhanh</h3>
              <ul className="mt-3 space-y-2 text-sm text-slate-600">
                <li>
                  <Link to="/lessons" className="hover:text-sky-700 transition-colors">
                    Danh mục bài học Khối 10–12
                  </Link>
                </li>
                <li>
                  <Link to="/packages" className="hover:text-sky-700 transition-colors">
                    Gói học tiết kiệm 5 / 10 / 20 buổi
                  </Link>
                </li>
                <li>
                  <Link to="/study-station" className="hover:text-sky-700 transition-colors">
                    Trạm tự học đêm khuya
                  </Link>
                </li>
                <li>
                  <Link to="/mini-quiz" className="hover:text-sky-700 transition-colors">
                    Đấu trường Mini-Quiz 21h
                  </Link>
                </li>
                <li>
                  <Link to="/my-schedule" className="hover:text-sky-700 transition-colors">
                    Lịch học của tôi
                  </Link>
                </li>
              </ul>
            </div>

            <div className="md:col-span-3 space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Tài khoản & Cổng thông tin</h3>
                <ul className="mt-3 space-y-2 text-sm text-slate-600">
                  <li>
                    <Link to="/register?role=STUDENT" className="hover:text-sky-700 transition-colors">
                      Đăng ký Học sinh
                    </Link>
                  </li>
                  <li>
                    <Link to="/register?role=PARENT" className="hover:text-sky-700 transition-colors">
                      Đăng ký Phụ huynh học sinh
                    </Link>
                  </li>
                  <li>
                    <Link to="/register?role=MENTOR" className="hover:text-sky-700 transition-colors">
                      Đăng ký trở thành Mentor
                    </Link>
                  </li>
                </ul>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-slate-900">Điều khoản & Quy định</h3>
                <ul className="mt-2.5 space-y-2 text-sm text-slate-600">
                  <li>
                    <button
                      type="button"
                      onClick={() => setOpenTermsRole('STUDENT')}
                      className="inline-flex items-center gap-1.5 text-left hover:text-sky-700 transition-colors"
                    >
                      <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>Điều khoản & Quy định Học sinh</span>
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={() => setOpenTermsRole('MENTOR')}
                      className="inline-flex items-center gap-1.5 text-left hover:text-sky-700 transition-colors"
                    >
                      <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>Điều khoản & Quy định Mentor</span>
                    </button>
                  </li>
                </ul>
              </div>
            </div>
          </div>

          <div className="mt-10 pt-6 border-t border-slate-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-500">
            <p>© {new Date().getFullYear()} KEMNHAUHOC — Kèm Nhau Học. Bảo lưu mọi quyền.</p>
            <p>{siteSettings.footerBottomNote}</p>
          </div>
        </div>
      </footer>

      <TermsModal
        open={openTermsRole !== null}
        role={openTermsRole ?? 'STUDENT'}
        content={
          openTermsRole === 'MENTOR'
            ? siteSettings.mentorTermsContent
            : siteSettings.studentTermsContent
        }
        updatedAt={siteSettings.termsUpdatedAt}
        onClose={() => setOpenTermsRole(null)}
      />
    </>
  );
}

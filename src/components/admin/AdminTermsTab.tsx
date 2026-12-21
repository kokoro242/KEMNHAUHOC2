import { useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { Eye, FileText, GraduationCap, Loader2, RotateCcw, Save, UserCheck } from 'lucide-react';
import { DEFAULT_SITE_SETTINGS, type SiteSettings } from '../../lib/siteSettings';
import { TermsModal } from '../TermsModal';

interface AdminTermsTabProps {
  form: SiteSettings;
  setForm: Dispatch<SetStateAction<SiteSettings>>;
  savingSettings: boolean;
  onSaveTerms: (e: FormEvent) => void;
}

export function AdminTermsTab({
  form,
  setForm,
  savingSettings,
  onSaveTerms,
}: AdminTermsTabProps) {
  const [previewRole, setPreviewRole] = useState<'STUDENT' | 'MENTOR' | null>(null);

  const formattedUpdatedAt = form.termsUpdatedAt
    ? (() => {
        const parsed = new Date(form.termsUpdatedAt);
        if (Number.isNaN(parsed.getTime())) return form.termsUpdatedAt;
        return new Intl.DateTimeFormat('vi-VN', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(parsed);
      })()
    : null;

  return (
    <>
      <form onSubmit={onSaveTerms} className="space-y-5">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 flex items-center justify-center shrink-0 mt-0.5">
                <FileText className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Quản lý Điều khoản & Quy định đăng ký
                </h3>
                <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                  Chỉnh sửa trực tiếp nội dung quy định bên dưới bằng văn bản thường (xuống dòng sẽ
                  được giữ nguyên). Khi Học sinh hoặc Mentor bấm vào chữ &ldquo;Điều khoản &amp; Quy
                  định&rdquo; trên trang Đăng ký, nội dung mới nhất này sẽ hiển thị ngay lập tức.
                </p>
                {formattedUpdatedAt && (
                  <p className="text-[11px] font-medium text-slate-500 mt-1">
                    Lưu gần nhất: <span className="tabular-nums">{formattedUpdatedAt}</span>
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Ô nhập văn bản 1: Điều khoản dành cho Học sinh */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="admin-student-terms"
                className="inline-flex items-center gap-2 text-sm font-bold text-slate-900"
              >
                <GraduationCap className="w-4 h-4 text-sky-600 shrink-0" />
                <span>1. Điều khoản &amp; Quy định dành cho Học sinh</span>
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewRole('STUDENT')}
                  className="inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors"
                >
                  <Eye className="w-3.5 h-3.5 text-sky-600" />
                  <span>Xem trước</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      studentTermsContent: DEFAULT_SITE_SETTINGS.studentTermsContent,
                    }))
                  }
                  className="inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Mẫu mặc định</span>
                </button>
              </div>
            </div>

            <textarea
              id="admin-student-terms"
              rows={11}
              required
              value={form.studentTermsContent}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, studentTermsContent: e.target.value }))
              }
              placeholder="Nhập các điều khoản và quy định mà Học sinh phải tuân theo khi đăng ký tài khoản..."
              className="w-full p-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 leading-relaxed placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15 resize-y"
            />
            <p className="text-xs text-slate-500 text-right tabular-nums">
              {form.studentTermsContent.length} ký tự
            </p>
          </div>

          {/* Ô nhập văn bản 2: Điều khoản dành cho Mentor */}
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="admin-mentor-terms"
                className="inline-flex items-center gap-2 text-sm font-bold text-slate-900"
              >
                <UserCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>2. Điều khoản &amp; Quy định dành cho Mentor</span>
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewRole('MENTOR')}
                  className="inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors"
                >
                  <Eye className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Xem trước</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      mentorTermsContent: DEFAULT_SITE_SETTINGS.mentorTermsContent,
                    }))
                  }
                  className="inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Mẫu mặc định</span>
                </button>
              </div>
            </div>

            <textarea
              id="admin-mentor-terms"
              rows={12}
              required
              value={form.mentorTermsContent}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, mentorTermsContent: e.target.value }))
              }
              placeholder="Nhập các điều khoản và quy định mà Mentor phải tuân theo khi đăng ký tài khoản..."
              className="w-full p-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 leading-relaxed placeholder:text-slate-400 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15 resize-y"
            />
            <p className="text-xs text-slate-500 text-right tabular-nums">
              {form.mentorTermsContent.length} ký tự
            </p>
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100">
            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-2 min-h-11 px-6 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
            >
              {savingSettings ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span>{savingSettings ? 'Đang lưu quy định...' : 'Lưu Điều khoản & Quy định'}</span>
            </button>
          </div>
        </div>
      </form>

      <TermsModal
        open={previewRole !== null}
        role={previewRole ?? 'STUDENT'}
        content={
          previewRole === 'MENTOR' ? form.mentorTermsContent : form.studentTermsContent
        }
        updatedAt={form.termsUpdatedAt}
        onClose={() => setPreviewRole(null)}
      />
    </>
  );
}

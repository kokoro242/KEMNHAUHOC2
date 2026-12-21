import { useEffect } from 'react';
import { CheckCircle2, FileText, X } from 'lucide-react';

interface TermsModalProps {
  open: boolean;
  role: 'STUDENT' | 'MENTOR';
  content: string;
  updatedAt?: string;
  onClose: () => void;
  onAccept?: () => void;
}

export function TermsModal({
  open,
  role,
  content,
  updatedAt,
  onClose,
  onAccept,
}: TermsModalProps) {
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const title =
    role === 'MENTOR'
      ? 'Điều khoản & Quy định dành cho Mentor'
      : 'Điều khoản & Quy định dành cho Học sinh';

  const subtitle =
    role === 'MENTOR'
      ? 'Vui lòng đọc kỹ các quy định về độ tuổi, an toàn trực tuyến, lịch dạy và thù lao trước khi đăng ký.'
      : 'Vui lòng đọc kỹ các quy định về tài khoản, đặt lịch, thanh toán và nội quy buổi học trước khi đăng ký.';

  const formattedUpdatedAt = updatedAt
    ? (() => {
        const parsed = new Date(updatedAt);
        if (Number.isNaN(parsed.getTime())) return updatedAt;
        return new Intl.DateTimeFormat('vi-VN', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        }).format(parsed);
      })()
    : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="terms-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-2xl max-h-[85vh] bg-white border border-slate-200 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 sm:px-6 sm:py-5 border-b border-slate-200 bg-slate-50/80 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-sky-100 text-sky-700 border border-sky-200 flex items-center justify-center shrink-0 mt-0.5">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="terms-modal-title"
                className="text-base sm:text-lg font-bold text-slate-900 leading-snug"
              >
                {title}
              </h2>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">{subtitle}</p>
              {formattedUpdatedAt && (
                <p className="mt-1 text-[11px] font-medium text-slate-500">
                  Cập nhật lần cuối: <span className="tabular-nums">{formattedUpdatedAt}</span>
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại điều khoản"
            className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-900 inline-flex items-center justify-center shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="px-5 py-5 sm:px-6 overflow-y-auto flex-1">
          <div className="text-sm text-slate-800 leading-relaxed whitespace-pre-line break-words">
            {content.trim() || 'Chưa có nội dung điều khoản quy định.'}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-4 sm:px-6 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition-colors"
          >
            Đóng
          </button>

          {onAccept && (
            <button
              type="button"
              onClick={() => {
                onAccept();
                onClose();
              }}
              className="inline-flex items-center gap-2 min-h-10 px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold transition-colors"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Tôi đã đọc & Đồng ý</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

import { useState } from 'react';
import { ChevronLeft, ChevronRight, MessageSquareQuote, Star } from 'lucide-react';
import { formatVietnameseDate } from '../lib/utils';
import type { TestimonialItem } from '../types/database';

interface TestimonialsSectionProps {
  testimonials: TestimonialItem[];
  loading: boolean;
}

const PAGE_SIZE = 3;

export function TestimonialsSection({ testimonials, loading }: TestimonialsSectionProps) {
  const [page, setPage] = useState(0);

  const totalPages = Math.max(1, Math.ceil(testimonials.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const visibleItems = testimonials.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  return (
    <section aria-labelledby="testimonials-heading" className="pt-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-sky-700">Đánh giá thực tế đã được kiểm duyệt</p>
          <h2 id="testimonials-heading" className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Lời cảm ơn gửi tới đội ngũ Mentor
          </h2>
        </div>

        {totalPages > 1 && (
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-xs tabular-nums text-slate-500 mr-1">
              {safePage + 1}/{totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((prev) => (prev - 1 + totalPages) % totalPages)}
              aria-label="Trang lời cảm ơn trước"
              className="inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setPage((prev) => (prev + 1) % totalPages)}
              aria-label="Trang lời cảm ơn tiếp theo"
              className="inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {loading ? (
        <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-6">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
              <div className="h-4 w-28 bg-slate-100 rounded animate-pulse" />
              <div className="h-16 w-full bg-slate-100 rounded animate-pulse" />
              <div className="h-3.5 w-36 bg-slate-100 rounded animate-pulse" />
            </div>
          ))}
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="mt-6 bg-white border border-slate-200 rounded-2xl p-8 text-center">
          <MessageSquareQuote className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="mt-3 text-base font-semibold text-slate-900">
            Chưa có lời cảm ơn công khai nào
          </h3>
          <p className="mt-1 text-sm text-slate-600 max-w-lg mx-auto">
            Các đánh giá 1–5 sao và lời cảm ơn từ Học sinh/Phụ huynh sau mỗi buổi học hoàn thành sẽ hiển thị tại đây ngay khi Admin phê duyệt.
          </p>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-6">
          {visibleItems.map((item) => (
            <article
              key={item.id}
              className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between hover:-translate-y-0.5 hover:border-sky-200 hover:shadow-md hover:shadow-sky-900/5 transition-all duration-200"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div
                    className="inline-flex items-center gap-1"
                    aria-label={`Đánh giá ${item.rating} trên 5 sao`}
                  >
                    {Array.from({ length: 5 }).map((_, starIdx) => (
                      <Star
                        key={starIdx}
                        className={`w-4 h-4 ${
                          starIdx < item.rating
                            ? 'text-amber-500 fill-amber-400'
                            : 'text-slate-200 fill-slate-200'
                        }`}
                      />
                    ))}
                  </div>
                  <span className="font-mono text-xs font-semibold tabular-nums text-slate-700">
                    {item.rating}.0 / 5
                  </span>
                </div>

                <blockquote className="mt-4 text-sm text-slate-700 leading-relaxed">
                  “{item.content}”
                </blockquote>
              </div>

              <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span className="font-medium text-slate-700">Học sinh / Phụ huynh đã học</span>
                <time dateTime={item.created_at} className="tabular-nums">
                  {formatVietnameseDate(item.created_at)}
                </time>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

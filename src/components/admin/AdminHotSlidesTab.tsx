import { type ChangeEvent, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Image as ImageIcon, Loader2, Plus, Save, Trash2, Upload } from 'lucide-react';
import type { SiteSettings } from '../../lib/siteSettings';

export interface AdminLessonSlideRow {
  id: string;
  title: string;
  slug: string;
  thumbnail_url: string | null;
  is_hot: boolean;
  hot_order: number | null;
  completed_count: number;
  subject: { name: string } | null;
  grade: { name: string } | null;
}

interface AdminHotSlidesTabProps {
  form: SiteSettings;
  setForm: React.Dispatch<React.SetStateAction<SiteSettings>>;
  savingSettings: boolean;
  onSaveSettings: (e: FormEvent) => void;
  hotSlides: AdminLessonSlideRow[];
  nonHotLessons: AdminLessonSlideRow[];
  loadingLessons: boolean;
  uploadingSlideId: string | null;
  updatingSlideId: string | null;
  selectedAddLessonId: string;
  setSelectedAddLessonId: (id: string) => void;
  onUploadSlideCover: (lessonId: string, e: ChangeEvent<HTMLInputElement>) => void;
  onMoveSlide: (index: number, direction: -1 | 1) => void;
  onRemoveFromSlides: (lessonId: string) => void;
  onAddLessonToSlides: () => void;
}

export function AdminHotSlidesTab({
  form,
  setForm,
  savingSettings,
  onSaveSettings,
  hotSlides,
  nonHotLessons,
  loadingLessons,
  uploadingSlideId,
  updatingSlideId,
  selectedAddLessonId,
  setSelectedAddLessonId,
  onUploadSlideCover,
  onMoveSlide,
  onRemoveFromSlides,
  onAddLessonToSlides,
}: AdminHotSlidesTabProps) {
  return (
    <div className="space-y-5">
      <form onSubmit={onSaveSettings} className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">Tùy chỉnh hiển thị Slide Trang chủ</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Đổi tên nhãn góc trên Slide (VD: "Bài học được học nhiều") và tốc độ tự động trượt.
            </p>
          </div>
          <button
            type="submit"
            disabled={savingSettings}
            className="inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold"
          >
            {savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>Lưu cài đặt Slide</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="hot-slide-label" className="block text-sm font-medium text-slate-700 mb-1.5">
              Nhãn hiển thị trên Slide
            </label>
            <input
              id="hot-slide-label"
              type="text"
              value={form.hotSlideLabel}
              onChange={(e) => setForm((prev) => ({ ...prev, hotSlideLabel: e.target.value }))}
              placeholder="VD: Bài học được học nhiều"
              className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
            />
          </div>

          <div>
            <label htmlFor="hot-slide-interval" className="block text-sm font-medium text-slate-700 mb-1.5">
              Thời gian tự động chuyển Slide (giây)
            </label>
            <input
              id="hot-slide-interval"
              type="number"
              min={2}
              max={30}
              value={form.hotSlideIntervalSec}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  hotSlideIntervalSec: Math.max(2, Math.min(30, Number(e.target.value) || 5)),
                }))
              }
              className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white font-mono text-sm text-slate-900 focus:outline-none focus:border-sky-600"
            />
          </div>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Danh sách ảnh Slide "Bài học được học nhiều" đang chạy
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Bấm <strong>Đổi ảnh Slide</strong> để tải ảnh mới trực tiếp từ máy tính — thay đổi sẽ hiện ngay trên Trang chủ.
            </p>
          </div>

          {nonHotLessons.length > 0 && (
            <div className="flex items-center gap-2">
              <select
                value={selectedAddLessonId}
                onChange={(e) => setSelectedAddLessonId(e.target.value)}
                className="h-10 max-w-xs px-3 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:border-sky-600"
              >
                <option value="">-- Chọn bài học để đưa lên Slide --</option>
                {nonHotLessons.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title} {item.grade ? `(${item.grade.name})` : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedAddLessonId || updatingSlideId === selectedAddLessonId}
                onClick={onAddLessonToSlides}
                className="inline-flex items-center gap-1.5 min-h-10 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm vào Slide</span>
              </button>
            </div>
          )}
        </div>

        {loadingLessons ? (
          <div className="py-10 flex items-center justify-center gap-2 text-slate-500 text-sm">
            <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
            <span>Đang tải danh sách Slide...</span>
          </div>
        ) : hotSlides.length === 0 ? (
          <div className="p-8 rounded-xl border border-dashed border-slate-300 text-center text-sm text-slate-500">
            Chưa có bài học nào được bật làm Slide Hot. Hãy chọn bài học ở ô phía trên để đưa lên Slide Trang chủ.
          </div>
        ) : (
          <div className="space-y-3">
            {hotSlides.map((slide, idx) => (
              <div
                key={slide.id}
                className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center gap-4"
              >
                <div className="w-full sm:w-44 h-28 rounded-lg overflow-hidden bg-slate-200 border border-slate-200 shrink-0 flex items-center justify-center">
                  {slide.thumbnail_url ? (
                    <img
                      src={slide.thumbnail_url}
                      alt={slide.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center text-slate-400 text-xs">
                      <ImageIcon className="w-6 h-6 mb-1" />
                      <span>Chưa có ảnh bìa</span>
                    </div>
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono font-bold text-sky-700">Slide #{idx + 1}</span>
                    {slide.subject && (
                      <>
                        <span>·</span>
                        <span className="font-semibold text-slate-700">{slide.subject.name}</span>
                      </>
                    )}
                    {slide.grade && (
                      <>
                        <span>·</span>
                        <span>{slide.grade.name}</span>
                      </>
                    )}
                    <span>·</span>
                    <span className="font-mono tabular-nums">
                      {slide.completed_count.toLocaleString('vi-VN')} lượt học
                    </span>
                  </div>
                  <h4 className="mt-1 text-sm sm:text-base font-bold text-slate-900 truncate">
                    {slide.title}
                  </h4>
                  <p className="mt-0.5 text-xs text-slate-500 font-mono truncate">
                    /lessons/{slide.slug}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <label className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer transition-colors">
                    {uploadingSlideId === slide.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>{uploadingSlideId === slide.id ? 'Đang tải...' : 'Đổi ảnh Slide'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => onUploadSlideCover(slide.id, e)}
                      disabled={uploadingSlideId === slide.id}
                      className="hidden"
                    />
                  </label>

                  <button
                    type="button"
                    disabled={idx === 0 || updatingSlideId === slide.id}
                    onClick={() => onMoveSlide(idx, -1)}
                    aria-label="Đưa Slide lên trên"
                    className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-700"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    disabled={idx === hotSlides.length - 1 || updatingSlideId === slide.id}
                    onClick={() => onMoveSlide(idx, 1)}
                    aria-label="Đưa Slide xuống dưới"
                    className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-700"
                  >
                    <ArrowDown className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    disabled={updatingSlideId === slide.id}
                    onClick={() => onRemoveFromSlides(slide.id)}
                    aria-label="Gỡ khỏi Slide"
                    className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

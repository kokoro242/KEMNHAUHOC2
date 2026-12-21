import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Flame,
  LayoutTemplate,
  Loader2,
  Music2,
  QrCode,
  RotateCcw,
  Save,
  Upload,
} from 'lucide-react';
import {
  DEFAULT_SITE_SETTINGS,
  fetchSiteSettings,
  saveSiteSettings,
  SITE_SETTINGS_EVENT,
  type SiteSettings,
} from '../../lib/siteSettings';
import { extractSupabaseError, supabase } from '../../lib/supabase';
import { AdminHotSlidesTab, type AdminLessonSlideRow } from './AdminHotSlidesTab';
import { AdminPaymentQrTab } from './AdminPaymentQrTab';
import { AdminStudyMusicTab } from './AdminStudyMusicTab';
import { AdminTermsTab } from './AdminTermsTab';

type SettingsTab = 'payment_qr' | 'hot_slides' | 'study_music' | 'terms_policies' | 'homepage_footer';

export function AdminSiteSettingsSection() {
  const [activeTab, setActiveTab] = useState<SettingsTab>('payment_qr');
  const [form, setForm] = useState<SiteSettings>(DEFAULT_SITE_SETTINGS);
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);

  const [uploadingQr, setUploadingQr] = useState(false);
  const [uploadingTierKey, setUploadingTierKey] = useState<string | null>(null);
  const [uploadingHero, setUploadingHero] = useState(false);

  const [lessons, setLessons] = useState<AdminLessonSlideRow[]>([]);
  const [loadingLessons, setLoadingLessons] = useState(false);
  const [uploadingSlideId, setUploadingSlideId] = useState<string | null>(null);
  const [updatingSlideId, setUpdatingSlideId] = useState<string | null>(null);
  const [selectedAddLessonId, setSelectedAddLessonId] = useState('');

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadSettings = useCallback(async () => {
    setLoadingSettings(true);
    const res = await fetchSiteSettings();
    setForm(res.settings);
    setLoadingSettings(false);
  }, []);

  const loadLessonsForSlides = useCallback(async () => {
    if (!supabase) return;
    setLoadingLessons(true);
    const { data, error } = await supabase
      .from('lessons')
      .select(
        'id, title, slug, thumbnail_url, is_hot, hot_order, completed_count, subject:subjects(name), grade:grades(name)'
      )
      .order('is_hot', { ascending: false })
      .order('hot_order', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: false });

    setLoadingLessons(false);
    if (error) {
      setFeedback({
        type: 'error',
        text: `Không thể tải danh sách bài học Slide: ${extractSupabaseError('lessons', error).message}`,
      });
      return;
    }

    if (data) {
      const normalized = (data as Array<Record<string, unknown>>).map((row) => {
        const subjectRaw = Array.isArray(row.subject) ? row.subject[0] : row.subject;
        const gradeRaw = Array.isArray(row.grade) ? row.grade[0] : row.grade;
        return {
          id: String(row.id),
          title: String(row.title ?? ''),
          slug: String(row.slug ?? ''),
          thumbnail_url: typeof row.thumbnail_url === 'string' ? row.thumbnail_url : null,
          is_hot: Boolean(row.is_hot),
          hot_order: row.hot_order !== null && row.hot_order !== undefined ? Number(row.hot_order) : null,
          completed_count: Number(row.completed_count ?? 0),
          subject: subjectRaw && typeof subjectRaw === 'object' ? (subjectRaw as { name: string }) : null,
          grade: gradeRaw && typeof gradeRaw === 'object' ? (gradeRaw as { name: string }) : null,
        };
      });
      setLessons(normalized);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
    void loadLessonsForSlides();

    const handleSettingsSynced = (event: Event) => {
      const detail = (event as CustomEvent<SiteSettings>).detail;
      if (!detail) return;
      setForm((prev) => ({
        ...prev,
        coinExchangeCoinsRequired: detail.coinExchangeCoinsRequired,
        coinExchangeDiscountVnd: detail.coinExchangeDiscountVnd,
      }));
    };

    window.addEventListener(SITE_SETTINGS_EVENT, handleSettingsSynced);
    return () => {
      window.removeEventListener(SITE_SETTINGS_EVENT, handleSettingsSynced);
    };
  }, [loadLessonsForSlides, loadSettings]);

  const hotSlides = useMemo(
    () =>
      lessons
        .filter((l) => l.is_hot)
        .sort((a, b) => (a.hot_order ?? 999) - (b.hot_order ?? 999)),
    [lessons]
  );

  const nonHotLessons = useMemo(() => lessons.filter((l) => !l.is_hot), [lessons]);

  const uploadToPublicBucket = async (file: File, folder: string): Promise<string | null> => {
    if (!supabase) {
      setFeedback({ type: 'error', text: 'Hệ thống lưu trữ ảnh đang tạm gián đoạn. Vui lòng thử lại sau.' });
      return null;
    }
    if (file.size > 5 * 1024 * 1024) {
      setFeedback({ type: 'error', text: 'Ảnh quá lớn. Vui lòng chọn ảnh dung lượng tối đa 5MB.' });
      return null;
    }

    const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '');
    const filePath = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from('lesson-covers')
      .upload(filePath, file, { upsert: true });

    if (uploadError) {
      setFeedback({
        type: 'error',
        text: `Không thể tải ảnh lên hệ thống: ${extractSupabaseError('storage', uploadError).message}`,
      });
      return null;
    }

    const { data: urlData } = supabase.storage.from('lesson-covers').getPublicUrl(filePath);
    return urlData.publicUrl;
  };

  const handleUploadQrImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFeedback(null);
    setUploadingQr(true);
    const url = await uploadToPublicBucket(file, 'site-settings/qr');
    setUploadingQr(false);

    if (url) {
      setForm((prev) => ({ ...prev, qrMode: 'CUSTOM_IMAGE', customQrImageUrl: url }));
      setFeedback({
        type: 'success',
        text: 'Đã tải ảnh QR mặc định mới lên! Hãy bấm "Lưu cài đặt QR thanh toán" để áp dụng.',
      });
    }
  };

  const handleUploadTierQrImage = async (tierKey: string, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFeedback(null);
    setUploadingTierKey(tierKey);
    const url = await uploadToPublicBucket(file, `site-settings/qr-tiers`);
    setUploadingTierKey(null);

    if (url) {
      setForm((prev) => ({
        ...prev,
        qrMode: 'CUSTOM_IMAGE',
        customQrByTier: {
          ...(prev.customQrByTier ?? {}),
          [tierKey]: url,
        },
      }));
      setFeedback({
        type: 'success',
        text: 'Đã tải ảnh QR riêng cho mẫu đơn! Hãy bấm "Lưu cài đặt QR thanh toán" để áp dụng.',
      });
    }
  };

  const handleUploadHeroImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFeedback(null);
    setUploadingHero(true);
    const url = await uploadToPublicBucket(file, 'site-settings/hero');
    setUploadingHero(false);

    if (url) {
      setForm((prev) => ({ ...prev, heroImageUrl: url }));
      setFeedback({
        type: 'success',
        text: 'Đã tải ảnh bìa Trang chủ! Hãy bấm "Lưu nội dung Trang chủ & Footer" để áp dụng.',
      });
    }
  };

  const handleUploadSlideCover = async (lessonId: string, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !supabase) return;

    setFeedback(null);
    setUploadingSlideId(lessonId);
    const url = await uploadToPublicBucket(file, 'slides');
    if (!url) {
      setUploadingSlideId(null);
      return;
    }

    const { error } = await supabase.from('lessons').update({ thumbnail_url: url }).eq('id', lessonId);
    setUploadingSlideId(null);

    if (error) {
      setFeedback({
        type: 'error',
        text: `Đã tải ảnh nhưng chưa lưu được vào bài học: ${extractSupabaseError('lessons', error).message}`,
      });
      return;
    }

    setLessons((prev) => prev.map((item) => (item.id === lessonId ? { ...item, thumbnail_url: url } : item)));
    setFeedback({
      type: 'success',
      text: 'Đã cập nhật ảnh Slide mới thành công! Ảnh đã hiển thị ngay trên Trang chủ.',
    });
  };

  const handleMoveSlide = async (index: number, direction: -1 | 1) => {
    const client = supabase;
    if (!client) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= hotSlides.length) return;

    const reordered = [...hotSlides];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    setUpdatingSlideId(moved.id);
    setFeedback(null);

    const results = await Promise.all(
      reordered.map((item, idx) => client.from('lessons').update({ hot_order: idx + 1 }).eq('id', item.id))
    );
    setUpdatingSlideId(null);

    const failed = results.find((r) => r.error);
    if (failed?.error) {
      setFeedback({
        type: 'error',
        text: `Không thể đổi thứ tự Slide: ${extractSupabaseError('lessons', failed.error).message}`,
      });
      return;
    }

    const orderMap = new Map(reordered.map((item, idx) => [item.id, idx + 1]));
    setLessons((prev) =>
      prev.map((item) =>
        orderMap.has(item.id) ? { ...item, hot_order: orderMap.get(item.id) ?? item.hot_order } : item
      )
    );
    setFeedback({ type: 'success', text: 'Đã cập nhật thứ tự chạy Slide Trang chủ.' });
  };

  const handleRemoveFromSlides = async (lessonId: string) => {
    if (!supabase) return;
    setUpdatingSlideId(lessonId);
    setFeedback(null);

    const { error } = await supabase.from('lessons').update({ is_hot: false }).eq('id', lessonId);
    setUpdatingSlideId(null);

    if (error) {
      setFeedback({
        type: 'error',
        text: `Không thể gỡ bài học khỏi Slide: ${extractSupabaseError('lessons', error).message}`,
      });
      return;
    }

    setLessons((prev) => prev.map((item) => (item.id === lessonId ? { ...item, is_hot: false } : item)));
    setFeedback({ type: 'success', text: 'Đã gỡ bài học khỏi Slide Bài học Hot trên Trang chủ.' });
  };

  const handleAddLessonToSlides = async () => {
    if (!supabase || !selectedAddLessonId) return;
    setUpdatingSlideId(selectedAddLessonId);
    setFeedback(null);

    const nextOrder = hotSlides.length + 1;
    const { error } = await supabase
      .from('lessons')
      .update({ is_hot: true, hot_order: nextOrder })
      .eq('id', selectedAddLessonId);
    setUpdatingSlideId(null);

    if (error) {
      setFeedback({
        type: 'error',
        text: `Không thể đưa bài học lên Slide: ${extractSupabaseError('lessons', error).message}`,
      });
      return;
    }

    setLessons((prev) =>
      prev.map((item) =>
        item.id === selectedAddLessonId ? { ...item, is_hot: true, hot_order: nextOrder } : item
      )
    );
    setSelectedAddLessonId('');
    setFeedback({
      type: 'success',
      text: 'Đã thêm bài học vào Slide Trang chủ! Bạn có thể bấm "Đổi ảnh Slide" ngay bên dưới.',
    });
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const hasAnyCustomQr =
      Boolean(form.customQrImageUrl.trim()) ||
      Object.values(form.customQrByTier ?? {}).some((url) => Boolean(url && url.trim()));

    if (form.qrMode === 'CUSTOM_IMAGE' && !hasAnyCustomQr) {
      setFeedback({
        type: 'error',
        text: 'Bạn đang chọn "Dùng ảnh QR tải lên" nhưng chưa tải ảnh QR chung hoặc ảnh QR riêng cho từng mẫu đơn.',
      });
      return;
    }

    setSavingSettings(true);
    const res = await saveSiteSettings(form);
    setSavingSettings(false);

    if (res.savedToSupabase) {
      setFeedback({
        type: 'success',
        text: 'Đã lưu Cài đặt Trang chủ & QR thanh toán! Toàn bộ người dùng sẽ thấy thông tin mới ngay lập tức.',
      });
    } else {
      setFeedback({
        type: 'error',
        text: `Đã lưu tạm trên trình duyệt nhưng chưa đồng bộ được lên hệ thống${res.errorMessage ? `: ${res.errorMessage}` : '. Vui lòng thử lại sau.'}`,
      });
    }
  };

  const handleSaveTerms = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!form.studentTermsContent.trim() || !form.mentorTermsContent.trim()) {
      setFeedback({
        type: 'error',
        text: 'Vui lòng nhập đầy đủ nội dung Điều khoản & Quy định cho cả Học sinh và Mentor.',
      });
      return;
    }

    const updatedForm: SiteSettings = {
      ...form,
      termsUpdatedAt: new Date().toISOString(),
    };
    setForm(updatedForm);

    setSavingSettings(true);
    const res = await saveSiteSettings(updatedForm);
    setSavingSettings(false);

    if (res.savedToSupabase) {
      setFeedback({
        type: 'success',
        text: 'Đã cập nhật Điều khoản & Quy định mới! Học sinh và Mentor đăng ký sẽ thấy ngay quy định mới.',
      });
    } else {
      setFeedback({
        type: 'error',
        text: `Đã lưu tạm quy định trên trình duyệt nhưng chưa đồng bộ được lên hệ thống${res.errorMessage ? `: ${res.errorMessage}` : '. Vui lòng thử lại sau.'}`,
      });
    }
  };

  if (loadingSettings) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-12 flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin text-sky-600" />
        <span className="text-sm">Đang tải cài đặt Trang chủ & QR thanh toán...</span>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Tabs */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">Cài đặt Trang chủ & QR thanh toán</h2>
            <p className="mt-1 text-sm text-slate-600">
              Cập nhật mã QR / tài khoản nhận học phí, thay ảnh Slide Bài học được học nhiều và tùy chỉnh nội dung Trang chủ & Chân trang.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setForm({ ...DEFAULT_SITE_SETTINGS });
              setFeedback({
                type: 'success',
                text: 'Đã khôi phục giá trị mặc định trên biểu mẫu. Bấm nút Lưu để áp dụng.',
              });
            }}
            className="inline-flex items-center gap-1.5 min-h-10 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Khôi phục mặc định</span>
          </button>
        </div>

        <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={() => setActiveTab('payment_qr')}
            className={`inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
              activeTab === 'payment_qr'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <QrCode className="w-4 h-4" />
            <span>QR & Tài khoản thanh toán</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('hot_slides')}
            className={`inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
              activeTab === 'hot_slides'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Flame className="w-4 h-4" />
            <span>Slide Bài học Hot ({hotSlides.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('study_music')}
            className={`inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
              activeTab === 'study_music'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Music2 className="w-4 h-4" />
            <span>Nhạc Trạm tự học ({form.studyMusicTracks.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('terms_policies')}
            className={`inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
              activeTab === 'terms_policies'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>Điều khoản &amp; Quy định</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('homepage_footer')}
            className={`inline-flex items-center gap-2 min-h-10 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
              activeTab === 'homepage_footer'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <LayoutTemplate className="w-4 h-4" />
            <span>Nội dung Trang chủ & Footer</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`p-4 rounded-xl border text-sm flex items-start gap-2.5 ${
            feedback.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {activeTab === 'payment_qr' && (
        <AdminPaymentQrTab
          form={form}
          setForm={setForm}
          savingSettings={savingSettings}
          uploadingQr={uploadingQr}
          uploadingTierKey={uploadingTierKey}
          onUploadQrImage={(e) => void handleUploadQrImage(e)}
          onUploadTierQrImage={(tierKey, e) => void handleUploadTierQrImage(tierKey, e)}
          onSaveSettings={handleSaveSettings}
        />
      )}

      {activeTab === 'hot_slides' && (
        <AdminHotSlidesTab
          form={form}
          setForm={setForm}
          savingSettings={savingSettings}
          onSaveSettings={handleSaveSettings}
          hotSlides={hotSlides}
          nonHotLessons={nonHotLessons}
          loadingLessons={loadingLessons}
          uploadingSlideId={uploadingSlideId}
          updatingSlideId={updatingSlideId}
          selectedAddLessonId={selectedAddLessonId}
          setSelectedAddLessonId={setSelectedAddLessonId}
          onUploadSlideCover={(id, e) => void handleUploadSlideCover(id, e)}
          onMoveSlide={(idx, dir) => void handleMoveSlide(idx, dir)}
          onRemoveFromSlides={(id) => void handleRemoveFromSlides(id)}
          onAddLessonToSlides={() => void handleAddLessonToSlides()}
        />
      )}

      {activeTab === 'study_music' && (
        <AdminStudyMusicTab
          form={form}
          setForm={setForm}
          savingSettings={savingSettings}
          onSaveSettings={handleSaveSettings}
          onFeedback={setFeedback}
        />
      )}

      {activeTab === 'terms_policies' && (
        <AdminTermsTab
          form={form}
          setForm={setForm}
          savingSettings={savingSettings}
          onSaveTerms={(e) => void handleSaveTerms(e)}
        />
      )}

      {activeTab === 'homepage_footer' && (
        <form onSubmit={handleSaveSettings} className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Thông báo nổi bật đầu Trang chủ</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Hiển thị thanh thông báo ngắn phía trên cùng Trang chủ (ưu đãi, lịch Mini-Quiz 21h...).
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.announcementEnabled}
                  onChange={(e) => setForm((prev) => ({ ...prev, announcementEnabled: e.target.checked }))}
                  className="w-4 h-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                />
                <span>Bật thông báo</span>
              </label>
            </div>
            <input
              type="text"
              value={form.announcementText}
              onChange={(e) => setForm((prev) => ({ ...prev, announcementText: e.target.value }))}
              placeholder="VD: Khai giảng ưu đãi giảm 10.000đ buổi đầu tiên · Mini-Quiz 21h tối nay thưởng +5 xu!"
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">Banner Hero mặc định của Trang chủ</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Hiển thị khi Trang chủ chưa có bài học Hot nào được bật làm Slide.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="hero-badge" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Dòng nhãn phụ phía trên
                </label>
                <input
                  id="hero-badge"
                  type="text"
                  value={form.heroBadge}
                  onChange={(e) => setForm((prev) => ({ ...prev, heroBadge: e.target.value }))}
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
                />
              </div>

              <div>
                <label htmlFor="hero-title" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Tiêu đề chính
                </label>
                <input
                  id="hero-title"
                  type="text"
                  value={form.heroTitle}
                  onChange={(e) => setForm((prev) => ({ ...prev, heroTitle: e.target.value }))}
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
                />
              </div>
            </div>

            <div>
              <label htmlFor="hero-desc" className="block text-sm font-medium text-slate-700 mb-1.5">
                Đoạn mô tả giới thiệu
              </label>
              <textarea
                id="hero-desc"
                rows={3}
                value={form.heroDescription}
                onChange={(e) => setForm((prev) => ({ ...prev, heroDescription: e.target.value }))}
                className="w-full p-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
              />
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="hero-image-url" className="text-sm font-medium text-slate-700">
                  Ảnh bìa Hero mặc định (tùy chọn)
                </label>
                <label className="inline-flex items-center gap-1.5 min-h-9 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer">
                  {uploadingHero ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>{uploadingHero ? 'Đang tải...' : 'Tải ảnh Hero'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => void handleUploadHeroImage(e)}
                    disabled={uploadingHero}
                    className="hidden"
                  />
                </label>
              </div>
              <input
                id="hero-image-url"
                type="url"
                value={form.heroImageUrl}
                onChange={(e) => setForm((prev) => ({ ...prev, heroImageUrl: e.target.value }))}
                placeholder="https://..."
                className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
              />
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">Thông tin Chân trang (Footer) & Liên hệ</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Hiển thị ở phần cuối tất cả các trang trên website KEMNHAUHOC.
              </p>
            </div>

            <div>
              <label htmlFor="footer-desc" className="block text-sm font-medium text-slate-700 mb-1.5">
                Giới thiệu ngắn về KEMNHAUHOC
              </label>
              <textarea
                id="footer-desc"
                rows={2}
                value={form.footerDescription}
                onChange={(e) => setForm((prev) => ({ ...prev, footerDescription: e.target.value }))}
                className="w-full p-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="support-hotline" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Hotline / Zalo hỗ trợ (tùy chọn)
                </label>
                <input
                  id="support-hotline"
                  type="text"
                  value={form.supportHotline}
                  onChange={(e) => setForm((prev) => ({ ...prev, supportHotline: e.target.value }))}
                  placeholder="VD: 0912 345 678"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
                />
              </div>

              <div>
                <label htmlFor="support-email" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Email hỗ trợ (tùy chọn)
                </label>
                <input
                  id="support-email"
                  type="email"
                  value={form.supportEmail}
                  onChange={(e) => setForm((prev) => ({ ...prev, supportEmail: e.target.value }))}
                  placeholder="VD: hotro@kemnhauhoc.vn"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
                />
              </div>
            </div>

            <div>
              <label htmlFor="footer-bottom" className="block text-sm font-medium text-slate-700 mb-1.5">
                Dòng ghi chú cuối chân trang
              </label>
              <input
                id="footer-bottom"
                type="text"
                value={form.footerBottomNote}
                onChange={(e) => setForm((prev) => ({ ...prev, footerBottomNote: e.target.value }))}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
              />
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex items-center gap-2 min-h-11 px-6 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
              >
                {savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                <span>{savingSettings ? 'Đang lưu...' : 'Lưu nội dung Trang chủ & Footer'}</span>
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}

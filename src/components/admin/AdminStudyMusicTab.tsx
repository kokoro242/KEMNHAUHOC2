import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Check,
  Eye,
  EyeOff,
  Headphones,
  Loader2,
  Music2,
  Plus,
  Save,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import type { SiteSettings, StudyMusicTrack } from '../../lib/siteSettings';
import { extractSupabaseError, supabase } from '../../lib/supabase';

interface AdminStudyMusicTabProps {
  form: SiteSettings;
  setForm: React.Dispatch<React.SetStateAction<SiteSettings>>;
  savingSettings: boolean;
  onSaveSettings: (e: FormEvent) => void;
  onFeedback: (fb: { type: 'success' | 'error'; text: string } | null) => void;
}

const MAX_AUDIO_SIZE_BYTES = 20 * 1024 * 1024; // 20MB

export function AdminStudyMusicTab({
  form,
  setForm,
  savingSettings,
  onSaveSettings,
  onFeedback,
}: AdminStudyMusicTabProps) {
  const [newTitle, setNewTitle] = useState('');
  const [newSubtitle, setNewSubtitle] = useState('');
  const [newAudioUrl, setNewAudioUrl] = useState('');
  const [uploadingAudio, setUploadingAudio] = useState(false);

  const handleUploadAudioFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    onFeedback(null);

    if (!supabase) {
      onFeedback({ type: 'error', text: 'Hệ thống lưu trữ đang tạm gián đoạn. Vui lòng thử lại sau.' });
      return;
    }

    if (file.size > MAX_AUDIO_SIZE_BYTES) {
      onFeedback({
        type: 'error',
        text: 'File nhạc quá lớn (tối đa 20MB). Hãy nén file MP3 nhẹ hơn hoặc dán link URL trực tiếp.',
      });
      return;
    }

    const ext = (file.name.split('.').pop() || 'mp3').toLowerCase().replace(/[^a-z0-9]/g, '');
    const filePath = `site-settings/study-audio/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    setUploadingAudio(true);

    // Ưu tiên bucket study-audio; nếu chưa tạo bucket này thì fallback sang bucket công khai lesson-covers
    let uploadedBucket: 'study-audio' | 'lesson-covers' = 'study-audio';
    let uploadRes = await supabase.storage
      .from('study-audio')
      .upload(filePath, file, { upsert: true, contentType: file.type || 'audio/mpeg' });

    if (uploadRes.error) {
      uploadedBucket = 'lesson-covers';
      uploadRes = await supabase.storage
        .from('lesson-covers')
        .upload(filePath, file, { upsert: true, contentType: file.type || 'audio/mpeg' });
    }

    setUploadingAudio(false);

    if (uploadRes.error) {
      onFeedback({
        type: 'error',
        text: `Không thể tải file nhạc lên hệ thống (${extractSupabaseError('storage', uploadRes.error).message}). Bạn có thể thử lại hoặc dán trực tiếp đường dẫn file MP3 vào ô bên dưới.`,
      });
      return;
    }

    const { data: urlData } = supabase.storage.from(uploadedBucket).getPublicUrl(filePath);
    setNewAudioUrl(urlData.publicUrl);
    if (!newTitle.trim()) {
      const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      setNewTitle(baseName || 'Nhạc nền Trạm tự học');
    }
    onFeedback({
      type: 'success',
      text: 'Đã tải file nhạc lên thành công! Kiểm tra tên bài rồi bấm "Thêm vào danh sách" và "Lưu cài đặt Nhạc".',
    });
  };

  const handleAddTrack = () => {
    onFeedback(null);
    const title = newTitle.trim();
    const audioUrl = newAudioUrl.trim();

    if (!title) {
      onFeedback({ type: 'error', text: 'Vui lòng nhập tên bản nhạc.' });
      return;
    }
    if (!audioUrl || !/^https?:\/\/.+/i.test(audioUrl)) {
      onFeedback({
        type: 'error',
        text: 'Vui lòng tải file nhạc lên hoặc nhập đường dẫn URL hợp lệ (bắt đầu bằng https://).',
      });
      return;
    }

    const created: StudyMusicTrack = {
      id: `custom-${Date.now()}`,
      title,
      subtitle: newSubtitle.trim() || 'Nhạc nền Trạm tự học',
      audioUrl,
      enabled: true,
    };

    setForm((prev) => ({
      ...prev,
      studyMusicTracks: [...prev.studyMusicTracks, created],
      studyMusicDefaultTrackId:
        prev.studyMusicTracks.length === 0 ? created.id : prev.studyMusicDefaultTrackId,
    }));

    setNewTitle('');
    setNewSubtitle('');
    setNewAudioUrl('');
    onFeedback({
      type: 'success',
      text: `Đã thêm "${created.title}" vào danh sách. Hãy bấm "Lưu cài đặt Nhạc Trạm tự học" để áp dụng cho học sinh.`,
    });
  };

  const handleToggleTrack = (trackId: string) => {
    setForm((prev) => ({
      ...prev,
      studyMusicTracks: prev.studyMusicTracks.map((t) =>
        t.id === trackId ? { ...t, enabled: !t.enabled } : t
      ),
    }));
  };

  const handleRemoveTrack = (trackId: string) => {
    setForm((prev) => {
      const remaining = prev.studyMusicTracks.filter((t) => t.id !== trackId);
      const nextDefault =
        prev.studyMusicDefaultTrackId === trackId
          ? remaining.find((t) => t.enabled)?.id ?? 'lofi-rain'
          : prev.studyMusicDefaultTrackId;
      return {
        ...prev,
        studyMusicTracks: remaining,
        studyMusicDefaultTrackId: nextDefault,
      };
    });
  };

  const handleSetDefault = (trackId: string) => {
    setForm((prev) => ({
      ...prev,
      studyMusicDefaultTrackId: trackId,
    }));
  };

  return (
    <form onSubmit={onSaveSettings} className="space-y-5">
      {/* Add New Audio Track */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Thêm file nhạc nền cho Trạm tự học đêm khuya
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Tải trực tiếp file MP3 / WAV / OGG (tối đa 20MB) hoặc dán link âm thanh công khai để học sinh chọn nghe khi học Pomodoro.
            </p>
          </div>

          <label className="inline-flex items-center gap-1.5 min-h-10 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer transition-colors">
            {uploadingAudio ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            <span>{uploadingAudio ? 'Đang tải file nhạc...' : 'Tải file MP3/WAV từ máy'}</span>
            <input
              type="file"
              accept="audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/mp4,audio/aac,.mp3,.wav,.ogg,.m4a"
              onChange={(e) => void handleUploadAudioFile(e)}
              disabled={uploadingAudio}
              className="hidden"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="music-title" className="block text-sm font-medium text-slate-700 mb-1.5">
              Tên bản nhạc hiển thị
            </label>
            <input
              id="music-title"
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="VD: Piano Lofi Đêm Khuya"
              className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
            />
          </div>

          <div>
            <label htmlFor="music-subtitle" className="block text-sm font-medium text-slate-700 mb-1.5">
              Mô tả ngắn
            </label>
            <input
              id="music-subtitle"
              type="text"
              value={newSubtitle}
              onChange={(e) => setNewSubtitle(e.target.value)}
              placeholder="VD: Nhạc không lời nhẹ nhàng giúp tập trung"
              className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
          <div className="flex-1">
            <label htmlFor="music-url" className="block text-sm font-medium text-slate-700 mb-1.5">
              Đường dẫn file nhạc (URL trực tiếp)
            </label>
            <input
              id="music-url"
              type="url"
              value={newAudioUrl}
              onChange={(e) => setNewAudioUrl(e.target.value)}
              placeholder="https://.../lofi-study.mp3"
              className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-sky-600"
            />
          </div>

          <button
            type="button"
            onClick={handleAddTrack}
            className="inline-flex items-center justify-center gap-1.5 min-h-11 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold whitespace-nowrap shrink-0 transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Thêm vào danh sách</span>
          </button>
        </div>
      </div>

      {/* Track List & Built-in Synth Options */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Danh sách nhạc của Admin ({form.studyMusicTracks.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Nghe thử trực tiếp từng file, chọn bản nhạc mặc định hoặc tạm ẩn khỏi Trạm tự học.
            </p>
          </div>

          <button
            type="submit"
            disabled={savingSettings}
            className="inline-flex items-center gap-2 min-h-10 px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
          >
            {savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>{savingSettings ? 'Đang lưu...' : 'Lưu cài đặt Nhạc Trạm tự học'}</span>
          </button>
        </div>

        {form.studyMusicTracks.length === 0 ? (
          <div className="p-8 rounded-xl border border-dashed border-slate-300 text-center space-y-2">
            <Music2 className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="text-sm font-medium text-slate-700">Chưa có file nhạc tùy chỉnh nào</p>
            <p className="text-xs text-slate-500">
              Hiện Trạm tự học đang phát 3 chế độ âm thanh tổng hợp mặc định (Nhạc Lofi, Tiếng mưa đêm, Lofi + Mưa).
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {form.studyMusicTracks.map((track) => {
              const isDefault = form.studyMusicDefaultTrackId === track.id;
              return (
                <div
                  key={track.id}
                  className={`p-4 rounded-xl border space-y-3 ${
                    track.enabled
                      ? 'border-slate-200 bg-slate-50/70'
                      : 'border-slate-200 bg-slate-100/70 opacity-75'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Headphones className="w-4 h-4 text-sky-600 shrink-0" />
                        <h4 className="text-sm font-bold text-slate-900 truncate">{track.title}</h4>
                        {isDefault && (
                          <span className="text-xs font-semibold text-amber-700">· Mặc định</span>
                        )}
                        {!track.enabled && (
                          <span className="text-xs font-semibold text-slate-500">· Đang ẩn</span>
                        )}
                      </div>
                      {track.subtitle && (
                        <p className="text-xs text-slate-600 mt-0.5">{track.subtitle}</p>
                      )}
                      <p className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                        {track.audioUrl}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleSetDefault(track.id)}
                        disabled={isDefault || !track.enabled}
                        className={`inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                          isDefault
                            ? 'border-amber-300 bg-amber-50 text-amber-800'
                            : 'border-slate-200 bg-white hover:bg-slate-100 text-slate-700 disabled:opacity-40'
                        }`}
                      >
                        {isDefault ? <Check className="w-3.5 h-3.5" /> : <Star className="w-3.5 h-3.5" />}
                        <span>{isDefault ? 'Đang là mặc định' : 'Đặt mặc định'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleToggleTrack(track.id)}
                        className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700"
                      >
                        {track.enabled ? (
                          <>
                            <EyeOff className="w-3.5 h-3.5" />
                            <span>Ẩn</span>
                          </>
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5" />
                            <span>Hiện</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRemoveTrack(track.id)}
                        aria-label={`Xóa bản nhạc ${track.title}`}
                        className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Inline HTML5 audio preview */}
                  <audio controls preload="none" src={track.audioUrl} className="w-full h-9" />
                </div>
              );
            })}
          </div>
        )}

        {/* Built-in synthesizer fallback control */}
        <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <label className="inline-flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={form.studyMusicAllowBuiltin}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, studyMusicAllowBuiltin: e.target.checked }))
              }
              className="mt-1 w-4 h-4 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
            />
            <span>
              <strong className="font-semibold text-slate-900">
                Giữ kèm 3 âm thanh tổng hợp mặc định (Lofi, Tiếng mưa đêm, Lofi + Mưa)
              </strong>
              <span className="block text-xs text-slate-500 mt-0.5">
                Nếu bỏ chọn và bạn đã thêm nhạc riêng, Trạm tự học sẽ chỉ hiển thị danh sách file nhạc của bạn.
              </span>
            </span>
          </label>
        </div>
      </div>
    </form>
  );
}

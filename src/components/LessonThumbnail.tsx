import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import { getSubjectFallbackCover } from '../lib/lessonMedia';

interface LessonThumbnailProps {
  src?: string | null;
  alt: string;
  subjectCode?: string | null;
  className?: string;
}

export function LessonThumbnail({
  src,
  alt,
  subjectCode,
  className = 'w-full h-full object-cover',
}: LessonThumbnailProps) {
  const localFallback = getSubjectFallbackCover(subjectCode);
  const [stage, setStage] = useState<'primary' | 'fallback' | 'placeholder'>(
    src && src.trim().length > 0 ? 'primary' : 'fallback'
  );

  if (stage === 'placeholder') {
    return (
      <div
        role="img"
        aria-label={alt}
        className="w-full h-full bg-gradient-to-br from-sky-50 via-slate-100 to-slate-200 flex flex-col items-center justify-center p-6 text-center"
      >
        <BookOpen className="w-8 h-8 text-sky-600 mb-2" />
        <span className="text-xs font-medium text-slate-600 line-clamp-2 max-w-[20ch]">
          {alt}
        </span>
      </div>
    );
  }

  const activeSrc = stage === 'primary' && src ? src : localFallback;

  return (
    <img
      src={activeSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => {
        setStage((prev) => (prev === 'primary' ? 'fallback' : 'placeholder'));
      }}
      className={className}
    />
  );
}

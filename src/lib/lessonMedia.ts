export const SUBJECT_COVER_MAP: Record<string, string> = {
  MATH: '/src/assets/images/lesson_math_calculus_1796916784524.jpg',
  ENG: '/src/assets/images/lesson_english_mastery_1796916774583.jpg',
  PHY: '/src/assets/images/lesson_physics_waves_1796916773376.jpg',
  CHEM: '/src/assets/images/lesson_chemistry_atoms_1796916774811.jpg',
  LIT: '/src/assets/images/lesson_english_mastery_1796916774583.jpg',
  BIO: '/src/assets/images/lesson_chemistry_atoms_1796916774811.jpg',
  IT: '/src/assets/images/lesson_math_calculus_1796916784524.jpg',
};

export const DEFAULT_LESSON_COVER =
  '/src/assets/images/lesson_math_calculus_1796916784524.jpg';

export function getSubjectFallbackCover(subjectCode?: string | null): string {
  if (!subjectCode) return DEFAULT_LESSON_COVER;
  return SUBJECT_COVER_MAP[subjectCode.toUpperCase()] ?? DEFAULT_LESSON_COVER;
}

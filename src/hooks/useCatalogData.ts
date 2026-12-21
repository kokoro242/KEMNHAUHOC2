import { useCallback, useEffect, useState } from 'react';
import {
  extractSupabaseError,
  isSupabaseConfigured,
  supabase,
  type SupabaseErrorDetail,
} from '../lib/supabase';
import type {
  Grade,
  LessonWithRelations,
  Subject,
  TestimonialItem,
} from '../types/database';

interface CatalogState {
  grades: Grade[];
  subjects: Subject[];
  lessons: LessonWithRelations[];
  testimonials: TestimonialItem[];
  loading: boolean;
  error: string | null;
  errorDetails: SupabaseErrorDetail[];
  refetch: () => Promise<void>;
}

interface RawLessonRow {
  id: string;
  subject_id: number;
  grade_id: number;
  title: string;
  slug: string;
  objectives: string | null;
  description: string | null;
  thumbnail_url: string | null;
  sample_video_url: string | null;
  duration_minutes: number;
  base_price: number;
  is_hot: boolean;
  hot_order: number | null;
  is_featured: boolean;
  completed_count: number;
  is_active: boolean;
  subject:
    | { id: number; code: string; name: string; slug: string }
    | { id: number; code: string; name: string; slug: string }[]
    | null;
  grade:
    | { id: number; grade_number: number; name: string }
    | { id: number; grade_number: number; name: string }[]
    | null;
}

export function useCatalogData(): CatalogState {
  const [grades, setGrades] = useState<Grade[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [lessons, setLessons] = useState<LessonWithRelations[]>([]);
  const [testimonials, setTestimonials] = useState<TestimonialItem[]>([]);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [error, setError] = useState<string | null>(null);
  const [errorDetails, setErrorDetails] = useState<SupabaseErrorDetail[]>([]);

  const fetchData = useCallback(async () => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    setErrorDetails([]);

    try {
      const [
        gradesRes,
        subjectsRes,
        lessonsRes,
        mentorLessonsRes,
        approvedMentorsRes,
        testimonialsRes,
      ] = await Promise.all([
        supabase
          .from('grades')
          .select('id, grade_number, name, is_active, display_order')
          .eq('is_active', true)
          .order('display_order', { ascending: true }),
        supabase
          .from('subjects')
          .select('id, code, name, slug, icon, display_order, is_active')
          .eq('is_active', true)
          .order('display_order', { ascending: true }),
        supabase
          .from('lessons')
          .select(
            `
              id, subject_id, grade_id, title, slug, objectives, description,
              thumbnail_url, sample_video_url, duration_minutes, base_price,
              is_hot, hot_order, is_featured, completed_count, is_active,
              subject:subjects(id, code, name, slug),
              grade:grades(id, grade_number, name)
            `
          )
          .eq('is_active', true)
          .order('completed_count', { ascending: false }),
        supabase
          .from('mentor_lessons')
          .select('lesson_id, mentor_id')
          .eq('is_active', true),
        supabase
          .from('mentor_profiles')
          .select('user_id')
          .eq('approval_status', 'APPROVED'),
        supabase
          .from('testimonials')
          .select('id, booking_id, author_id, mentor_id, rating, content, is_approved, is_featured, created_at')
          .eq('is_approved', true)
          .order('is_featured', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(12),
      ]);

      const collectedErrors: SupabaseErrorDetail[] = [];
      if (gradesRes.error) collectedErrors.push(extractSupabaseError('grades', gradesRes.error));
      if (subjectsRes.error) collectedErrors.push(extractSupabaseError('subjects', subjectsRes.error));
      if (lessonsRes.error) collectedErrors.push(extractSupabaseError('lessons', lessonsRes.error));
      if (mentorLessonsRes.error) {
        collectedErrors.push(extractSupabaseError('mentor_lessons', mentorLessonsRes.error));
      }
      if (testimonialsRes.error) {
        collectedErrors.push(extractSupabaseError('testimonials', testimonialsRes.error));
      }

      if (collectedErrors.length > 0) {
        setErrorDetails(collectedErrors);
        setError(collectedErrors.map((e) => `[${e.source}] ${e.message}`).join(' | '));
      }

      const approvedMentorIds = !approvedMentorsRes.error && approvedMentorsRes.data
        ? new Set((approvedMentorsRes.data as Array<{ user_id: string }>).map((m) => m.user_id))
        : null;

      const mentorSetMap = new Map<string, Set<string>>();
      if (!mentorLessonsRes.error && mentorLessonsRes.data) {
        for (const row of mentorLessonsRes.data as Array<{ lesson_id: string; mentor_id: string }>) {
          if (approvedMentorIds && !approvedMentorIds.has(row.mentor_id)) continue;
          let set = mentorSetMap.get(row.lesson_id);
          if (!set) {
            set = new Set<string>();
            mentorSetMap.set(row.lesson_id, set);
          }
          set.add(row.mentor_id);
        }
      }
      const mentorCountMap = new Map<string, number>();
      mentorSetMap.forEach((set, lessonId) => {
        mentorCountMap.set(lessonId, set.size);
      });

      const activeGrades = (gradesRes.data ?? []) as Grade[];
      const activeSubjects = (subjectsRes.data ?? []) as Subject[];
      const activeGradeIds = !gradesRes.error ? new Set(activeGrades.map((g) => g.id)) : null;
      const activeSubjectIds = !subjectsRes.error ? new Set(activeSubjects.map((s) => s.id)) : null;

      const normalizedLessons: LessonWithRelations[] = ((lessonsRes.data ?? []) as RawLessonRow[])
        .filter((row) => {
          if (activeGradeIds && !activeGradeIds.has(row.grade_id)) return false;
          if (activeSubjectIds && !activeSubjectIds.has(row.subject_id)) return false;
          return true;
        })
        .map((row) => {
          const subjectObj = Array.isArray(row.subject) ? row.subject[0] ?? null : row.subject;
          const gradeObj = Array.isArray(row.grade) ? row.grade[0] ?? null : row.grade;
          return {
            id: row.id,
            subject_id: row.subject_id,
            grade_id: row.grade_id,
            title: row.title,
            slug: row.slug,
            objectives: row.objectives,
            description: row.description,
            thumbnail_url: row.thumbnail_url,
            sample_video_url: row.sample_video_url,
            duration_minutes: row.duration_minutes,
            base_price: row.base_price,
            is_hot: row.is_hot,
            hot_order: row.hot_order,
            is_featured: row.is_featured,
            completed_count: row.completed_count,
            is_active: row.is_active,
            subject: subjectObj,
            grade: gradeObj,
            mentor_count: mentorCountMap.get(row.id) ?? 0,
          };
        });

      setGrades(activeGrades);
      setSubjects(activeSubjects);
      setLessons(normalizedLessons);
      setTestimonials(
        !testimonialsRes.error && testimonialsRes.data
          ? (testimonialsRes.data as TestimonialItem[])
          : []
      );
    } catch (err) {
      const detail = extractSupabaseError('network', err);
      setErrorDetails([detail]);
      setError(detail.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  return {
    grades,
    subjects,
    lessons,
    testimonials,
    loading,
    error,
    errorDetails,
    refetch: fetchData,
  };
}

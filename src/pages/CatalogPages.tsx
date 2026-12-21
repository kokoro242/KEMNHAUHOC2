import { LessonExplorer } from '../components/LessonExplorer';
import { useCatalogData } from '../hooks/useCatalogData';

export { PackagesPage } from './PackagesPage';
export { MySchedulePage } from './MySchedulePage';

export function LessonsCatalogPage() {
  const { grades, subjects, lessons, loading } = useCatalogData();

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-10">
      <LessonExplorer
        grades={grades}
        subjects={subjects}
        lessons={lessons}
        loading={loading}
        title="Danh mục toàn bộ bài học Khối 10 – 12"
      />
    </main>
  );
}

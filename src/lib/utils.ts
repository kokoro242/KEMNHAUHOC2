import type { UserRole } from '../types/database';

/**
 * Chuẩn hóa chuỗi tiếng Việt (bỏ dấu & chuyển chữ thường)
 * để tìm kiếm chính xác cả khi nhập có dấu lẫn không dấu.
 */
export function normalizeVietnamese(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

/**
 * Tính chính xác số tuổi theo ngày sinh dương lịch (YYYY-MM-DD).
 */
export function calculateAge(dateOfBirth: string): number | null {
  if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
    return null;
  }

  const [yearStr, monthStr, dayStr] = dateOfBirth.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (!year || !month || !day) return null;

  const today = new Date();
  const birthDate = new Date(year, month - 1, day);
  if (Number.isNaN(birthDate.getTime()) || birthDate > today) {
    return null;
  }

  let age = today.getFullYear() - birthDate.getFullYear();
  const monthDiff = today.getMonth() - birthDate.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
    age -= 1;
  }
  return age;
}

export function isUnder18Date(dateOfBirth: string): boolean {
  const age = calculateAge(dateOfBirth);
  return age !== null && age < 18;
}

export function formatVND(amount: number): string {
  return `${new Intl.NumberFormat('vi-VN').format(amount)}đ`;
}

export function formatVietnameseDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

/**
 * Chuyển đổi link YouTube (watch, youtu.be, shorts, embed) sang URL nhúng an toàn.
 */
export function getYouTubeEmbedUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl);
    let videoId = '';

    if (url.hostname.includes('youtu.be')) {
      videoId = url.pathname.replace('/', '').split('/')[0];
    } else if (url.pathname.startsWith('/embed/')) {
      videoId = url.pathname.split('/embed/')[1]?.split('/')[0] ?? '';
    } else if (url.pathname.startsWith('/shorts/')) {
      videoId = url.pathname.split('/shorts/')[1]?.split('/')[0] ?? '';
    } else {
      videoId = url.searchParams.get('v') ?? '';
    }

    if (!videoId || !/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
      return null;
    }

    return `https://www.youtube-nocookie.com/embed/${videoId}?rel=0`;
  } catch {
    return null;
  }
}

export function getRoleDefaultRoute(role: UserRole): string {
  switch (role) {
    case 'STUDENT':
      return '/my-schedule';
    case 'PARENT':
      return '/parent';
    case 'MENTOR':
      return '/mentor';
    case 'ADMIN':
      return '/admin';
    default:
      return '/';
  }
}

export function getRoleLabel(role: UserRole): string {
  switch (role) {
    case 'STUDENT':
      return 'Học sinh';
    case 'PARENT':
      return 'Phụ huynh học sinh';
    case 'MENTOR':
      return 'Mentor';
    case 'ADMIN':
      return 'Quản trị viên';
    default:
      return role;
  }
}

export type UserRole = 'STUDENT' | 'PARENT' | 'MENTOR' | 'ADMIN';

export type PublicSignupRole = Exclude<UserRole, 'ADMIN'>;

export type AdminLevel = 1 | 2;

export type AdminPermissionKey =
  | 'overview'
  | 'catalog'
  | 'mentors'
  | 'bookings'
  | 'packages'
  | 'community'
  | 'settings'
  | 'accounts';

export interface UserProfile {
  id: string;
  role: UserRole;
  admin_level?: AdminLevel | null;
  admin_permissions?: AdminPermissionKey[] | null;
  full_name: string;
  email: string;
  phone: string | null;
  date_of_birth: string | null;
  avatar_url: string | null;
  grade_id: number | null;
  coin_balance: number;
  wallet_balance: number;
  status: 'ACTIVE' | 'INACTIVE' | 'BANNED';
  created_at: string;
  updated_at: string;
}

export interface Subject {
  id: number;
  code: string;
  name: string;
  slug: string;
  icon: string | null;
  display_order: number;
  is_active: boolean;
}

export interface Grade {
  id: number;
  grade_number: number;
  name: string;
  is_active: boolean;
  display_order: number;
}

export interface Lesson {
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
}

export interface LessonWithRelations extends Lesson {
  subject: Pick<Subject, 'id' | 'code' | 'name' | 'slug'> | null;
  grade: Pick<Grade, 'id' | 'grade_number' | 'name'> | null;
  mentor_count: number;
}

export interface CoursePackage {
  id: string;
  code: string;
  name: string;
  description: string | null;
  total_sessions: number;
  original_price: number;
  sale_price: number;
  validity_days: number;
  is_featured: boolean;
  is_active: boolean;
  display_order: number;
}

export interface TestimonialItem {
  id: string;
  booking_id: string | null;
  author_id: string;
  mentor_id: string;
  rating: number;
  content: string;
  is_approved: boolean;
  is_featured: boolean;
  created_at: string;
}

export interface BookingSummary {
  id: string;
  booking_code: string;
  booking_date: string;
  start_time: string;
  end_time: string;
  status:
    | 'PENDING_PAYMENT'
    | 'PENDING_MENTOR'
    | 'CONFIRMED'
    | 'COMPLETED'
    | 'REJECTED_OR_EXPIRED'
    | 'CANCELLED';
  final_price: number;
  meeting_url: string | null;
  lesson?: {
    title: string;
    slug: string;
  } | null;
}

export interface AvailableMentor {
  mentor_id: string;
  full_name: string;
  avatar_url: string | null;
  school_or_org: string;
  achievements: string | null;
  bio: string | null;
  preferred_platform: 'ZOOM' | 'GOOGLE_MEET' | 'BOTH';
  rating_avg: number;
  total_completed: number;
  is_under_18: boolean;
  max_sessions_per_day: number;
  sessions_today_count: number;
  is_daily_full: boolean;
}

export interface CreateBookingResult {
  booking_id: string;
  booking_code: string;
  transfer_code: string;
  payment_transaction_id: string | null;
  lesson_title: string;
  booking_date: string;
  start_time: string;
  end_time: string;
  payment_method: 'SINGLE_QR' | 'PACKAGE' | 'WALLET';
  base_price: number;
  discount_type: 'NONE' | 'VOUCHER' | 'COINS_100';
  discount_amount: number;
  final_price: number;
  status: BookingSummary['status'];
  payment_deadline_at: string | null;
  mentor_deadline_at: string | null;
  meeting_url?: string | null;
  meeting_platform?: 'ZOOM' | 'GOOGLE_MEET' | null;
}

export interface ActiveUserPackage {
  id: string;
  remaining_sessions: number;
  total_sessions: number;
  expires_at: string | null;
  package_name: string;
}

export interface LinkedStudent {
  id: string;
  full_name: string;
  email: string;
  coin_balance: number;
  wallet_balance?: number;
}

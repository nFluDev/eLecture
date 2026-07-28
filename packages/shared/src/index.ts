// ---------------------------------------------------------------------------
// AkademiQ shared types, DTO contracts and constants.
// UI language is Turkish; identifiers are English (see project.md §18).
// ---------------------------------------------------------------------------

// ----- Roles -----

export const MEMBERSHIP_ROLES = ['ADMIN', 'EDITOR', 'MEMBER', 'PARTICIPANT'] as const;
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

export const ROLE_LABELS_TR: Record<MembershipRole, string> = {
  ADMIN: 'Yönetici',
  EDITOR: 'Editör',
  MEMBER: 'Üye',
  PARTICIPANT: 'Katılımcı',
};

/** Roles that MANAGE university data (import, builder, members — §4). */
export const DATA_ROLES: readonly MembershipRole[] = ['ADMIN', 'EDITOR'];

/** Roles that may VIEW published dashboards/comparison (member included). */
export const VIEW_ROLES: readonly MembershipRole[] = ['ADMIN', 'EDITOR', 'MEMBER'];

// ----- Auth DTOs -----

export interface RegisterRequest {
  email: string;
  password: string;
  passwordConfirm: string;
  firstName: string;
  lastName: string;
  /** University chosen at self-signup; creates a join request after verify. */
  universityId?: string;
  /** Invitation token — binds the account to the inviting university. */
  inviteToken?: string;
  termsAccepted: boolean;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface AuthTokensResponse {
  accessToken: string;
  user: CurrentUser;
}

export interface CurrentUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  emailVerifiedAt: string | null;
  photoUrl: string | null;
  memberships: MembershipSummary[];
}

export interface MembershipSummary {
  universityId: string;
  universityName: string;
  role: MembershipRole;
  /** KIDR editor entitlement of this university (project.md §7.1). */
  kidrEnabled: boolean;
}

export interface ForgotPasswordRequest {
  email: string;
}

export interface ResetPasswordRequest {
  token: string;
  password: string;
  passwordConfirm: string;
}

export interface VerifyEmailRequest {
  token: string;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  password: string;
  passwordConfirm: string;
}

// ----- Universities -----

export interface UniversityListItem {
  id: string;
  name: string;
  slug: string;
}

// ----- Notifications -----

export const NOTIFICATION_TYPES = [
  'MEMBERSHIP_APPROVED',
  'MEMBERSHIP_REJECTED',
  'MEMBERSHIP_ADDED',
  'JOIN_REQUEST_RECEIVED',
  'ROLE_CHANGED',
  'INVITATION_ACCEPTED',
  'CALL_INCOMING',
  'CALL_MISSED',
  'CALL_ENDED',
  'RECORDING_READY',
  'RECORDING_SHARED',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

// ----- API misc -----

export interface ApiError {
  statusCode: number;
  message: string | string[];
  error?: string;
}

/** Header that carries the active university context on every request. */
export const UNIVERSITY_HEADER = 'x-university-id';

// ----- Validation constants (shared by web forms and api validators) -----

export const PASSWORD_MIN_LENGTH = 8;
export const NAME_MAX_LENGTH = 100;
export const EMAIL_MAX_LENGTH = 254;

// ----- Members / invitations / join requests (phase 1) -----

export interface MemberItem {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  role: MembershipRole;
  photoUrl: string | null;
  createdAt: string;
}

export interface InviteMemberRequest {
  email: string;
  /** Only admins may invite as EDITOR; defaults to PARTICIPANT. */
  role?: Extract<MembershipRole, 'EDITOR' | 'PARTICIPANT'>;
}

export interface InvitationItem {
  id: string;
  email: string;
  role: MembershipRole;
  status: 'PENDING' | 'ACCEPTED' | 'CANCELLED' | 'EXPIRED';
  expiresAt: string;
  createdAt: string;
}

export interface JoinRequestItem {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: string;
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
  };
}

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export interface UpdateProfileRequest {
  firstName: string;
  lastName: string;
}

export interface PhotoItem {
  id: string;
  url: string;
  active: boolean;
  createdAt: string;
}

// ----- University DB & import (phase 2) -----

export interface UniversityDbStatus {
  configured: boolean;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  /** Redacted display form, e.g. postgres://user:***@host:5432/db */
  displayUrl: string | null;
}

export interface DbTableInfo {
  name: string;
  rowCount: number;
}

export interface DbTablePage {
  columns: string[];
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  pageSize: number;
}

export type ImportFileStatus = 'PENDING' | 'DONE' | 'FAILED' | 'SKIPPED';

export interface ImportFileResult {
  name: string;
  table: string | null;
  rows: number;
  status: ImportFileStatus;
  error?: string;
}

export interface ImportBatchItem {
  id: string;
  sourceName: string;
  status: 'PENDING' | 'EXTRACTING' | 'CONVERTING' | 'WRITING' | 'COMPLETED' | 'FAILED';
  totalRows: number;
  files: ImportFileResult[];
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

// ----- Dashboard data binding (phase 3) — the heart of the project -----

export type QueryAgg = 'sum' | 'avg' | 'min' | 'max' | 'count';
export type FilterOp = 'eq' | 'neq' | 'in' | 'like' | 'gte' | 'lte';

export interface QuerySelect {
  column: string;
  agg?: QueryAgg;
  alias?: string;
  /** Cast TEXT column to numeric at query time (project.md §20). */
  castNumeric?: boolean;
}

export interface QueryFilter {
  column: string;
  op: FilterOp;
  value: string | string[];
  castNumeric?: boolean;
}

export interface QueryOrder {
  column: string;
  dir: 'asc' | 'desc';
  castNumeric?: boolean;
}

/**
 * Safe query definition stored with each card. Raw SQL is never stored nor
 * accepted from the client; the server validates this definition against the
 * live table/column allow-list and compiles a parameterized query.
 */
export interface QueryDef {
  table: string;
  select: QuerySelect[];
  groupBy?: string[];
  filters?: QueryFilter[];
  orderBy?: QueryOrder[];
  limit?: number;
}

export interface QueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
}

export const CARD_TYPES = [
  'KPI',
  'CHART',
  'TABLE',
  'HOME_WELCOME',
  'HOME_HIGHLIGHT',
  'COMPARE_KPI',
  'COMPARE_DELTA',
  'COMPARE_TREND',
] as const;
export type CardType = (typeof CARD_TYPES)[number];

export const CHART_MODES = ['bar', 'line', 'area', 'pie', 'scatter'] as const;
export type ChartMode = (typeof CHART_MODES)[number];

export const CHART_MODE_LABELS_TR: Record<ChartMode, string> = {
  bar: 'Çubuk',
  line: 'Çizgi',
  area: 'Alan',
  pie: 'Pasta',
  scatter: 'Dağılım',
};

export interface CardLayout {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** High-resolution builder grid (project.md §11). */
export const GRID_COLUMNS = 48;
export const GRID_ROW_HEIGHT = 24;

export interface DashboardCardItem {
  id: string;
  type: CardType;
  title: string;
  queryDef: QueryDef | null;
  layout: CardLayout;
  options: Record<string, unknown> | null;
  order: number;
}

export interface DashboardCategoryItem {
  id: string;
  name: string;
  kind: 'HOME' | 'COMPARE' | 'CUSTOM';
  order: number;
  cards: DashboardCardItem[];
}

export interface DashboardTemplateItem {
  id: string;
  name: string;
  /** Sistem üretimi varsayılan şablon: silinemez ve elle düzenlenemez. */
  isDefault: boolean;
  isPublished: boolean;
  publishedVersion: number;
  categories: DashboardCategoryItem[];
  updatedAt: string;
}

// ----- KIDR (phases 4 & 6) -----

export interface KidrSection {
  code: string; // "A", "A.1", "B.2.1", or "RAW" for unparsed reports
  title: string;
  text: string;
}

export interface KidrReportItem {
  id: string;
  universityName: string;
  year: number;
  sections: KidrSection[];
  fetchedAt: string;
}

export interface KidrReportListItem {
  id: string;
  universityName: string;
  year: number;
  sectionCount: number;
}

// ----- KIDR template structure (YÖKAK standard A/B/C/D, project.md §7.2) -----

export interface KidrTemplateSection {
  code: string;
  title: string;
  /** What this section should cover — used by the AI to write in place. */
  hint: string;
}

export const KIDR_TEMPLATE: KidrTemplateSection[] = [
  { code: 'A', title: 'LİDERLİK, YÖNETİM VE KALİTE', hint: 'Kurumun liderlik, yönetişim ve kalite güvencesi sistemi genel çerçevesi.' },
  { code: 'A.1', title: 'Liderlik ve Kalite', hint: 'Kalite güvencesi kültürü, liderlik yaklaşımı, iç kalite güvencesi mekanizmaları.' },
  { code: 'A.2', title: 'Misyon ve Stratejik Amaçlar', hint: 'Misyon, vizyon, stratejik plan, hedefler ve performans göstergeleri.' },
  { code: 'A.3', title: 'Yönetim Sistemleri', hint: 'İnsan kaynakları, finansal kaynaklar, süreç yönetimi ve bilgi yönetim sistemleri.' },
  { code: 'A.4', title: 'Paydaş Katılımı', hint: 'İç ve dış paydaşların karar alma süreçlerine katılımı, geri bildirim mekanizmaları.' },
  { code: 'A.5', title: 'Uluslararasılaşma', hint: 'Uluslararasılaşma stratejisi, politikaları, kaynakları ve performansı.' },
  { code: 'B', title: 'EĞİTİM VE ÖĞRETİM', hint: 'Eğitim-öğretim süreçlerinin genel çerçevesi.' },
  { code: 'B.1', title: 'Program Tasarımı, Değerlendirmesi ve Güncellenmesi', hint: 'Program tasarım süreçleri, program çıktıları, ölçme-değerlendirme, akreditasyon.' },
  { code: 'B.2', title: 'Programların Yürütülmesi', hint: 'Öğrenci merkezli öğrenme, öğretim yöntemleri, ölçme uygulamaları, öğrenci kabulü.' },
  { code: 'B.3', title: 'Öğrenme Kaynakları ve Akademik Destek Hizmetleri', hint: 'Kütüphane, derslikler, laboratuvarlar, rehberlik, engelsiz üniversite hizmetleri.' },
  { code: 'B.4', title: 'Öğretim Kadrosu', hint: 'Akademik kadronun yetkinliği, atama-yükseltme kriterleri, eğiticilerin eğitimi.' },
  { code: 'C', title: 'ARAŞTIRMA VE GELİŞTİRME', hint: 'Araştırma-geliştirme süreçlerinin genel çerçevesi.' },
  { code: 'C.1', title: 'Araştırma Süreçlerinin Yönetimi ve Araştırma Kaynakları', hint: 'Araştırma stratejisi, altyapı, laboratuvarlar, merkezler, kaynak yönetimi.' },
  { code: 'C.2', title: 'Araştırma Yetkinliği, İş Birlikleri ve Destekler', hint: 'Araştırmacı yetkinlikleri, ulusal/uluslararası iş birlikleri, proje destekleri.' },
  { code: 'C.3', title: 'Araştırma Performansı', hint: 'Yayınlar, atıflar, projeler, patentler ve araştırma performans göstergeleri.' },
  { code: 'D', title: 'TOPLUMSAL KATKI', hint: 'Toplumsal katkı süreçlerinin genel çerçevesi.' },
  { code: 'D.1', title: 'Toplumsal Katkı Süreçlerinin Yönetimi ve Kaynakları', hint: 'Toplumsal katkı stratejisi, sosyal sorumluluk projeleri, sürekli eğitim.' },
  { code: 'D.2', title: 'Toplumsal Katkı Performansı', hint: 'Toplumsal katkı faaliyetlerinin izlenmesi ve performans sonuçları.' },
  { code: 'SONUC', title: 'SONUÇ VE DEĞERLENDİRME', hint: 'Güçlü yönler, iyileşmeye açık yönler ve genel değerlendirme.' },
];

// ----- Calls / recordings (phase 5) -----

export const CALL_MAX_PARTICIPANTS_DEFAULT = 8;

export interface RecordingItem {
  id: string;
  title: string;
  sizeBytes: number;
  duration: number | null;
  createdAt: string;
  ownerId: string;
  ownerName: string;
  shared: boolean;
}

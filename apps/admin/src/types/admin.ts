export type StaffRole =
  "super_admin" | "hr_manager" | "marketing" | "branch_manager" | "rewards_ops";

export type AdminSectionId =
  | "dashboard"
  | "staff"
  | "site_settings"
  | "audit_logs"
  | "branches"
  | "announcements"
  | "brands"
  | "events"
  | "careers"
  | "applications"
  | "promotions"
  | "rewards_pickup";

export interface RoleAssignment {
  id?: number;
  role: StaffRole;
  branch_id: number | null;
  branch_slug?: string | null;
  branch_name?: string | null;
  pickup_store_id: number | null;
  pickup_store_slug?: string | null;
  pickup_store_name?: string | null;
}

export interface StaffUser {
  id: number;
  clerk_user_id: string | null;
  email: string;
  full_name: string;
  active: boolean;
  status: "active" | "invited" | "deactivated";
  clerk_invitation_id?: string | null;
  invited_at: string | null;
  mfa_required: boolean;
  mfa_verified_at: string | null;
  deactivated_at: string | null;
  roles: RoleAssignment[];
  created_at: string;
  updated_at: string;
}

export interface BranchRef {
  id: number;
  slug: string;
  name: string;
  territory_code: string;
  timezone: string;
}

export interface PickupStoreRef {
  id: number;
  slug: string;
  name: string;
  village: string;
}

export interface AdminMeResponse {
  staff_user: StaffUser;
  mfa_required: boolean;
  mfa_verified: boolean;
  permitted_sections: AdminSectionId[];
}

export interface StaffUsersListResponse {
  staff_users: StaffUser[];
  branches: BranchRef[];
  pickup_stores: PickupStoreRef[];
}

export interface AuditLogEntry {
  id: number;
  actor_staff_user_id: number | null;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string;
  metadata_json: Record<string, unknown>;
  request_id: string | null;
  created_at: string;
}

export interface AuditLogsResponse {
  audit_logs: AuditLogEntry[];
  pagination: {
    page: number;
    per_page: number;
    total_count: number;
    total_pages: number;
  };
}

export interface RoleAssignmentInput {
  role: StaffRole;
  branch_id: number | null;
  pickup_store_id: number | null;
}

export interface AdminSiteSettings {
  id: number;
  age_gate_copy_version: number;
  hero_eyebrow: string;
  hero_headline: string;
  hero_subheadline: string;
  hero_then_label: string;
  hero_now_label: string;
  hero_then_media_id: number | null;
  hero_now_media_id: number | null;
  responsible_drinking_notice: string;
  current_guam_bridge_copy: string;
  terms_markdown: string;
  privacy_markdown: string;
  applicant_privacy_notice: string;
  footer_greeting: string;
  updated_by_staff_user_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface AdminSiteSettingsUpdateInput {
  age_gate_copy_version?: number;
  hero_eyebrow?: string;
  hero_headline?: string;
  hero_subheadline?: string;
  hero_then_label?: string;
  hero_now_label?: string;
  responsible_drinking_notice?: string;
  current_guam_bridge_copy?: string;
  terms_markdown?: string;
  privacy_markdown?: string;
  applicant_privacy_notice?: string;
  footer_greeting?: string;
}

export interface HoursRow {
  days: string;
  hours: string;
}

export interface BranchHoursSchedule {
  warehouse?: HoursRow[];
  office?: HoursRow[];
  [key: string]: HoursRow[] | undefined;
}

export interface AdminServiceMarket {
  id: number;
  slug: string;
  name: string;
  region_group: "fsm" | "marshall_islands";
  description: string | null;
  active: boolean;
}

export interface AdminBranch {
  id: number;
  slug: string;
  name: string;
  territory_code: string;
  timezone: string;
  address: string | null;
  map_url: string | null;
  phone: string | null;
  contact_email: string | null;
  hours_json: BranchHoursSchedule;
  external_consumer_url: string | null;
  external_consumer_label: string | null;
  crest_media_id: number | null;
  hero_media_id: number | null;
  description: string | null;
  sort_order: number;
  active: boolean;
  service_markets: AdminServiceMarket[];
  created_at: string;
  updated_at: string;
}

export interface AdminBranchesResponse {
  branches: AdminBranch[];
  can_manage_all_branches: boolean;
}

export interface AdminBranchUpdateInput {
  name?: string;
  timezone?: string;
  address?: string | null;
  map_url?: string | null;
  phone?: string | null;
  contact_email?: string | null;
  hours_json?: BranchHoursSchedule;
  external_consumer_url?: string | null;
  external_consumer_label?: string | null;
  description?: string | null;
}

export interface AdminAnnouncement {
  id: number;
  title: string;
  body: string;
  cta_label: string | null;
  cta_url: string | null;
  branch_id: number | null;
  branch_slug: string | null;
  branch_name: string | null;
  timezone: string;
  starts_at: string;
  ends_at: string | null;
  active: boolean;
  status: "live" | "scheduled" | "expired" | "inactive";
  created_at: string;
  updated_at: string;
}

export interface AdminAnnouncementsResponse {
  announcements: AdminAnnouncement[];
  branches?: BranchRef[];
  can_manage_global: boolean;
}

export interface AdminAnnouncementInput {
  title: string;
  body: string;
  cta_label?: string | null;
  cta_url?: string | null;
  branch_id: number | null;
  timezone: string;
  starts_at: string;
  ends_at?: string | null;
  active: boolean;
}

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  super_admin: "Super Admin",
  hr_manager: "HR Manager",
  marketing: "Marketing",
  branch_manager: "Branch Manager",
  rewards_ops: "Rewards Pickup Ops",
};

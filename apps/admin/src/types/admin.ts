export type StaffRole =
  "super_admin" | "hr_manager" | "marketing" | "branch_manager" | "rewards_ops";

export type AdminSectionId =
  | "dashboard"
  | "staff"
  | "audit_logs"
  | "branches"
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

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  super_admin: "Super Admin",
  hr_manager: "HR Manager",
  marketing: "Marketing",
  branch_manager: "Branch Manager",
  rewards_ops: "Rewards Pickup Ops",
};

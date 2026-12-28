export type AdminSectionId =
  | "dashboard"
  | "staff"
  | "roles"
  | "homepage"
  | "site_settings"
  | "audit_logs"
  | "branches"
  | "announcements"
  | "inquiries"
  | "brands"
  | "history"
  | "leadership"
  | "contact_desks"
  | "events"
  | "this_week"
  | "careers"
  | "applications"
  | "promotions"
  | "rewards_report"
  | "rewards_qr"
  | "rewards_shop"
  | "rewards_pickup"
  | "members"
  | "messages"
  | "media"
  | "notifications";

/** A permission key from the API's code catalog, e.g. "ambros.brands" or "inquiries". */
export type PermissionKey = string;
export type PermissionLevel = "view" | "manage";
export type PermissionScopeType = "global" | "branch" | "store";

/** Where one level of one permission applies: everywhere, or listed branches / stores. */
export interface PermissionScopeSet {
  all: boolean;
  branch_ids: number[];
  pickup_store_ids: number[];
}

/** /admin/me `permissions`: view and manage scopes, separately per key (spec §3a). */
export type PermissionMap = Record<
  PermissionKey,
  { view: PermissionScopeSet; manage: PermissionScopeSet }
>;

export type AssignmentScopeKind = "all" | "branch" | "store";

export interface RoleAssignment {
  id?: number;
  role_id: number;
  role_slug: string;
  role_name: string;
  is_owner: boolean;
  scope: AssignmentScopeKind;
  branch_id: number | null;
  branch_slug?: string | null;
  branch_name?: string | null;
  pickup_store_id: number | null;
  pickup_store_slug?: string | null;
  pickup_store_name?: string | null;
}

export interface AccessSummaryEntry {
  key: PermissionKey;
  label: string;
  scope: string | null;
}

/** Plain-language description of someone's access (Person screen, Preview as role). */
export interface AccessSummary {
  owner: boolean;
  sentences: string[];
  can_edit: AccessSummaryEntry[];
  can_view: AccessSummaryEntry[];
  hidden_areas: string[];
  mfa_required: boolean;
  /** The Owner's "Require two-step sign-in" switch at the time of the response. */
  mfa_enforced?: boolean;
  /** The one sentence about two-step sign-in (required, turned off, or none). */
  mfa_note?: string | null;
}

/** Owner-only staff security switches (one row). */
export interface StaffSecuritySettings {
  require_staff_mfa: boolean;
  updated_at: string | null;
  updated_by: { id: number; full_name: string } | null;
  /** The permissions the catalog marks sensitive; Owner is always covered too. */
  sensitive_permissions: { key: PermissionKey; label: string; noun: string }[];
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
  is_owner?: boolean;
  roles: RoleAssignment[];
  access_summary?: AccessSummary;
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
  is_owner?: boolean;
  permitted_sections: AdminSectionId[];
  permissions?: PermissionMap;
  /** Owners only: active Owners right now (the admin warns below two). */
  active_owner_count?: number;
  /** The API's PLATFORM_MODE ("preview" on the test site, "production" live). */
  platform_mode?: string;
  /** True until this person closes the Overview's welcome card (slice SI1). */
  first_sign_in?: boolean;
  /** Who to ask for help: the Owner who invited them, or another Owner. Null for a lone Owner. */
  help_contact?: { name: string; email: string } | null;
}

/** A role as the staff screens pick it (built-in or custom). */
/** GET /admin/overview: a count is missing when this person can't see that list. */
export type OverviewCountKey =
  | "new_inquiries"
  | "assigned_to_me"
  | "new_applications"
  | "pickups_today"
  | "photos_to_clear"
  | "announcements_ending_soon"
  | "low_stock_items"
  | "sold_out_items"
  | "events_to_review"
  | "failed_alerts"
  | "stale_invites";

/** The staff alert emails an Owner chooses recipients for (slice N1a). */
export type NotificationAlertKind = "new_inquiry" | "new_application";

/** One address on the "Who gets emails" screen. Null team or island means "every". */
export interface NotificationRecipient {
  id: number;
  alert_kind: NotificationAlertKind;
  team: string | null;
  team_label: string | null;
  branch_id: number | null;
  branch_name: string | null;
  email: string;
  created_at: string;
}

/** An alert email that failed (or never left the queue) in the last week. */
export interface NotificationProblem {
  id: number;
  /** inquiry_assigned: the email to the person an inquiry was given to (slice I1). */
  alert_kind: NotificationAlertKind | "inquiry_assigned";
  subject_id: number;
  reference: string | null;
  branch_name: string | null;
  problem_code: string;
  /** Plain words from the API: what happened and what to do. */
  problem: string;
  attempts: number;
  created_at: string;
}

/** Who one island's next email goes to, and why. Inquiries group the teams that share a route. */
export interface NotificationRouteGroup {
  /** Team names this group covers; empty means every team (or, for applications, no teams). */
  teams: string[];
  addresses: string[];
  source: string;
  /** Plain words: "Set for every island", "The island's contact email…", "Nobody, so…". */
  reason: string;
}

export interface NotificationIslandRoute {
  branch_id: number;
  branch_name: string;
  groups: NotificationRouteGroup[];
}

export interface NotificationRecipientsResponse {
  recipients: NotificationRecipient[];
  branches: Array<{ id: number; name: string }>;
  /** "Where emails go now": the server's real routing, one row per active island. */
  routes: Record<NotificationAlertKind, NotificationIslandRoute[]>;
  teams: Array<{ key: string; label: string }>;
  problems: NotificationProblem[];
  last_delivered_at: Partial<Record<NotificationAlertKind, string>>;
  /** The test site sends every email to the test inbox instead. */
  test_site: boolean;
}

export interface NotificationRecipientInput {
  alert_kind: NotificationAlertKind;
  team: string | null;
  branch_id: number | null;
  email: string;
}

export interface AdminOverviewResponse {
  counts: Partial<Record<OverviewCountKey, number>>;
  /**
   * "Needs you now" (slice O1): only work this person can act on, counted over the islands where
   * they can make changes. Missing when they can't act on it.
   */
  needs?: Partial<Record<OverviewCountKey, number>>;
  ending_soon_days: number;
  low_stock_at: number;
}

export interface StaffRoleOption {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  built_in: boolean;
  is_owner: boolean;
  permissions: Record<PermissionKey, PermissionLevel>;
}

export interface StaffUsersListResponse {
  staff_users: StaffUser[];
  roles: StaffRoleOption[];
  catalog?: PermissionCatalog;
  active_owner_count: number;
  /** Owners only: the "Require two-step sign-in" switch. */
  staff_security?: StaffSecuritySettings;
  branches: BranchRef[];
  pickup_stores: PickupStoreRef[];
}

export interface CatalogPermission {
  key: PermissionKey;
  area: string;
  label: string;
  scope: PermissionScopeType;
  levels: PermissionLevel[];
  sensitive: boolean;
}

export interface PermissionCatalog {
  areas: { slug: string; label: string }[];
  permissions: CatalogPermission[];
}

export interface StaffRoleHolder {
  assignment_id: number;
  staff_user_id: number;
  full_name: string;
  active: boolean;
  scope: AssignmentScopeKind;
  branch_id: number | null;
  branch_name: string | null;
  pickup_store_id: number | null;
  pickup_store_name: string | null;
}

export interface AdminStaffRole extends StaffRoleOption {
  default_permissions: Record<PermissionKey, PermissionLevel> | null;
  holders: StaffRoleHolder[];
}

export interface StaffRolesResponse {
  staff_roles: AdminStaffRole[];
  catalog: PermissionCatalog;
  /** Whether two-step sign-in is on; while it's off, sensitive permissions don't need it. */
  staff_security?: { require_staff_mfa: boolean };
  branches: { id: number; slug: string; name: string }[];
  pickup_stores: { id: number; slug: string; name: string }[];
}

export interface StaffRoleInput {
  name?: string;
  description?: string | null;
  permissions?: Record<PermissionKey, PermissionLevel>;
  copy_from_role_id?: number;
}

export interface StaffRolePreview {
  read_only: true;
  role: { id: number; slug: string; name: string };
  scope: { kind: AssignmentScopeKind; branch_id: number | null; pickup_store_id: number | null };
  permitted_sections: AdminSectionId[];
  permissions: PermissionMap;
  mfa_required: boolean;
  access_summary: AccessSummary;
  dropped_by_scope: PermissionKey[];
}

export type AuditAreaKey =
  "staff" | "ambros" | "current" | "careers" | "inquiries" | "rewards" | "system";

/** One Activity log entry: the stored fields plus the API's plain sentence (read time only). */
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
  /** "Sam Example added the brand Island Lager". */
  summary: string;
  actor: { kind: "staff" | "system" | "member" | "unknown"; name: string; staff_user_id?: number };
  area: { key: AuditAreaKey; label: string };
  /** Done by the system on a schedule or during setup, not by a person. */
  automatic: boolean;
  known_action: boolean;
}

export interface AuditLogsResponse {
  audit_logs: AuditLogEntry[];
  pagination: {
    page: number;
    per_page: number;
    total_count: number;
    total_pages: number;
  };
  filters: {
    people: { id: number; name: string }[];
    areas: { key: AuditAreaKey; label: string }[];
  };
}

/** Server-side filters for the Activity log. Dates are Guam calendar days (YYYY-MM-DD). */
export interface AuditLogQuery {
  page?: number;
  perPage?: number;
  /** A staff user id, "system" (Automatic) or "member" (a Rewards member). */
  actor?: string;
  area?: AuditAreaKey;
  from?: string;
  to?: string;
  includeAutomatic?: boolean;
}

export interface RoleAssignmentInput {
  role_id: number;
  branch_id: number | null;
  pickup_store_id: number | null;
}

/** /admin/site_settings: legal copy and compliance settings (`admin.site_settings`). */
export interface AdminLegalSettings {
  id: number;
  age_gate_copy_version: number;
  /** When an Owner last asked visitors to confirm their age again (null: never). */
  age_gate_last_asked_at?: string | null;
  responsible_drinking_notice: string;
  terms_markdown: string;
  privacy_markdown: string;
  applicant_privacy_notice: string;
  /** Set by the server; a new one each time the applicant notice's words change (slice L1). */
  applicant_notice_version: string;
  current_terms_markdown: string;
  current_privacy_markdown: string;
  current_official_rules_markdown: string;
  /** When each text's words last changed (null: not known). */
  terms_updated_at: string | null;
  privacy_updated_at: string | null;
  applicant_privacy_notice_updated_at: string | null;
  current_terms_updated_at: string | null;
  current_privacy_updated_at: string | null;
  current_official_rules_updated_at: string | null;
  /** LC-18: the equal opportunity statement on Careers, every apply page and the printout. */
  eeo_statement?: string;
  /** How applicants ask for an accommodation (null: the headquarters phone is shown). */
  accommodation_contact?: string | null;
  /** What applicants see right now for the contact. */
  accommodation_contact_line?: string;
  /** Current Guam's member support contact as saved (null: not set). */
  current_support_email?: string | null;
  current_support_phone?: string | null;
  current_support_label?: string | null;
  /** What members see: the saved contact, or the island's public inbox while the email is empty. */
  member_support?: AdminMemberSupport;
  updated_by_staff_user_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface AdminLegalSettingsUpdateInput {
  age_gate_copy_version?: number;
  responsible_drinking_notice?: string;
  terms_markdown?: string;
  privacy_markdown?: string;
  applicant_privacy_notice?: string;
  current_terms_markdown?: string;
  current_privacy_markdown?: string;
  current_official_rules_markdown?: string;
  eeo_statement?: string;
  accommodation_contact?: string | null;
  current_support_email?: string | null;
  current_support_phone?: string | null;
  current_support_label?: string | null;
}

/** Current Guam's member support contact, as members see it. */
export interface AdminMemberSupport {
  email: string;
  phone: string | null;
  label: string | null;
}

/** /admin/homepage: the Ambros homepage (`ambros.homepage`). */
export interface AdminHomepageSettings {
  id: number;
  hero_eyebrow: string;
  hero_headline: string;
  hero_subheadline: string;
  hero_then_label: string;
  hero_now_label: string;
  hero_then_media_id: number | null;
  hero_now_media_id: number | null;
  hero_then_media?: AdminMosaicMediaRef | null;
  hero_now_media?: AdminMosaicMediaRef | null;
  hero_mosaic_target_media_id?: number | null;
  hero_mosaic_target_media?: AdminMosaicMediaRef | null;
  hero_mosaic_tiles?: AdminHeroMosaicTile[];
  brands_door_media_id?: number | null;
  brands_door_media?: AdminMosaicMediaRef | null;
  team_media_id?: number | null;
  hero_mosaic_caption?: string | null;
  team_media_caption?: string | null;
  team_media?: AdminMosaicMediaRef | null;
  footer_greeting: string;
  /** Slice W2: the "Then and now" words, the four company cards and the founder story photos. */
  then_now_heading?: string;
  then_now_lede?: string;
  then_caption_title?: string;
  then_caption_text?: string;
  now_caption_title?: string;
  now_caption_text?: string;
  company_cards?: AdminCompanyCard[];
  founder_media_id?: number | null;
  founder_media?: AdminMosaicMediaRef | null;
  founder_family_media_id?: number | null;
  founder_family_media?: AdminMosaicMediaRef | null;
  updated_by_staff_user_id: number | null;
  created_at: string;
  updated_at: string;
}

/** One of the four island company cards (the companies are fixed; staff edit the words). */
export interface AdminCompanyCard {
  branch_slug: string;
  name: string;
  detail: string;
  label: string;
}

export interface AdminHomepageUpdateInput {
  hero_then_media_id?: number | null;
  hero_now_media_id?: number | null;
  hero_mosaic_target_media_id?: number | null;
  hero_mosaic_tiles?: AdminHeroMosaicTileInput[];
  brands_door_media_id?: number | null;
  team_media_id?: number | null;
  hero_mosaic_caption?: string | null;
  team_media_caption?: string | null;
  hero_eyebrow?: string;
  hero_headline?: string;
  hero_subheadline?: string;
  hero_then_label?: string;
  hero_now_label?: string;
  footer_greeting?: string;
  then_now_heading?: string;
  then_now_lede?: string;
  then_caption_title?: string;
  then_caption_text?: string;
  now_caption_title?: string;
  now_caption_text?: string;
  company_cards?: AdminCompanyCard[];
  founder_media_id?: number | null;
  founder_family_media_id?: number | null;
}

/** The whole singleton record (used by fixtures); each endpoint returns only its half. */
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
  hero_mosaic_target_media_id?: number | null;
  hero_mosaic_target_media?: AdminMosaicMediaRef | null;
  hero_mosaic_tiles?: AdminHeroMosaicTile[];
  brands_door_media_id?: number | null;
  brands_door_media?: AdminMosaicMediaRef | null;
  team_media_id?: number | null;
  hero_mosaic_caption?: string | null;
  team_media_caption?: string | null;
  team_media?: AdminMosaicMediaRef | null;
  responsible_drinking_notice: string;
  /** Shown nowhere since slice W2 (no screen edits it); the column stays for the seed bundle. */
  current_guam_bridge_copy?: string;
  then_now_heading?: string;
  then_now_lede?: string;
  then_caption_title?: string;
  then_caption_text?: string;
  now_caption_title?: string;
  now_caption_text?: string;
  company_cards?: AdminCompanyCard[];
  founder_media_id?: number | null;
  founder_media?: AdminMosaicMediaRef | null;
  founder_family_media_id?: number | null;
  founder_family_media?: AdminMosaicMediaRef | null;
  terms_markdown: string;
  privacy_markdown: string;
  applicant_privacy_notice: string;
  applicant_notice_version?: string;
  current_terms_markdown?: string;
  current_privacy_markdown?: string;
  current_official_rules_markdown?: string;
  footer_greeting: string;
  updated_by_staff_user_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface AdminMosaicMediaRef {
  id: number;
  object_key: string;
  url: string | null;
  alt_text: string;
  license_status: MediaLicenseStatus;
  usage_scope: MediaUsageScope;
  depicts_alcohol_or_tobacco: boolean;
  needs_supplier_clearance: boolean;
  shows_minors?: boolean;
  serveable_in_current_mode: boolean;
  mosaic_safe?: boolean;
  open_page_safe?: boolean;
  /** Slice M-Rights: the live site won't show it until it's approved. */
  waiting_for_approval?: boolean;
}

export interface AdminHeroMosaicTile {
  id: number;
  media_asset_id: number;
  focal_point: string | null;
  sort_order: number;
  media_asset: AdminMosaicMediaRef;
}

export interface AdminHeroMosaicTileInput {
  media_asset_id: number;
  focal_point: string | null;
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
  /** The saved photos, as the islands API returns them (view-only staff see these). */
  crest_media?: AdminMosaicMediaRef | null;
  hero_media?: AdminMosaicMediaRef | null;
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
  hero_media_id?: number | null;
  crest_media_id?: number | null;
}

export interface AdminAnnouncement {
  /** The public website shows it right now (API PublicVisibility); drives "See it on the website". */
  publicly_visible?: boolean;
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
  /** Branches the person can write announcements for (the `manage` scope). */
  manageable_branches?: BranchRef[];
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

export type MediaLicenseStatus = "placeholder" | "needs_rights" | "licensed" | "ambros_official";
export type MediaUsageScope =
  "open_corporate" | "gated_alcohol" | "archival_corporate" | "current_guam";

export interface AdminMediaAsset {
  id: number;
  object_key: string;
  public_url: string | null;
  url: string | null;
  alt_text: string;
  license_status: MediaLicenseStatus;
  depicts_alcohol_or_tobacco: boolean;
  needs_supplier_clearance: boolean;
  shows_minors?: boolean;
  usage_scope: MediaUsageScope;
  serveable_in_current_mode: boolean;
  mosaic_safe?: boolean;
  created_at: string;
  updated_at: string;
}

/** A photo as the Photos screen reads it (slice M2): the library row with its upload state. */
export type MediaStatus = "processing" | "ready" | "refused" | "archived";

export interface LibraryPhoto extends AdminMediaAsset {
  status: MediaStatus;
  thumb_url: string | null;
  variants: { thumb: string | null; medium: string | null; large: string | null };
  focal_point: string | null;
  credit: string | null;
  width: number | null;
  height: number | null;
  refusal_reason: string | null;
  shows_minors: boolean;
  cleared_for_live: boolean;
  /** Slice M-Rights: the live site won't show it until the Owner or a marketing lead approves it. */
  waiting_for_approval?: boolean;
  /** "Supplier photo, approved": when, who recorded it (their name) and how it came in. */
  supplier_approved_at?: string | null;
  supplier_approved_by?: string | null;
  supplier_approval_note?: string | null;
  archived_at: string | null;
}

/** The approval queue's size (slice M-Rights), for the Overview and the Photos screen. */
export interface MediaApprovalQueue {
  /** Finished photos waiting for approval. */
  waiting: number;
  /** Those already chosen for a record (each keeps its record hidden until approved). */
  on_records: number;
}

/** Every photo spot the API knows (MediaSlots): the PhotoPicker asks for one of them. */
export type MediaSlotKey =
  | "homepage"
  | "founder"
  | "leadership"
  | "history"
  | "history_photo"
  | "community"
  | "event"
  | "event_21"
  | "island_hero"
  | "island_crest"
  | "brand"
  | "promotion_hero"
  | "reward_item";

export interface PhotoPickerQuery {
  slot: MediaSlotKey;
  /** Island slots: the island the photo is for (its manager may choose). */
  branchId?: number | null;
  /** Brand slot: the saved brand, and the kind the form has chosen (it may differ, or be new). */
  brandId?: number | null;
  brandCategoryId?: number | null;
  /** The photo the form already shows, so its thumbnail comes back even when the list leaves it out. */
  includeId?: number | null;
  q?: string;
}

/** One photo in a picker: eligible for the slot, or not, with its plain reasons. */
export interface PhotoPickerOption {
  id: number;
  alt_text: string;
  thumb_url: string | null;
  url: string | null;
  focal_point: string | null;
  width: number | null;
  height: number | null;
  eligible: boolean;
  reasons: string[];
  /** Slice M-Rights: the live site won't show it until it's approved. */
  waiting_for_approval?: boolean;
  /** Production: it fits only while the record stays hidden. */
  hidden_only?: boolean;
}

export interface PhotoPickerResponse {
  slot: MediaSlotKey;
  label: string;
  options: PhotoPickerOption[];
  access: { manage_library: boolean; clear_rights: boolean };
}

/** A spot this person may upload into when they don't manage the library (island slots list islands). */
export interface MediaUploadSlot {
  key: string;
  label: string;
  branches?: { id: number; name: string }[];
}

/** What the Photos screen may offer this person. The API checks every request again. */
export interface MediaLibraryAccess {
  view_library: boolean;
  manage_library: boolean;
  clear_rights: boolean;
  can_upload: boolean;
  upload_slots: MediaUploadSlot[];
  /** "Can be used on" places, for the filter. */
  places: { key: string; label: string }[];
}

export interface MediaLibraryQuery {
  page?: number;
  perPage?: number;
  q?: string;
  /** "current" (not archived), "all", one status, or "not_cleared" (ready, not cleared). */
  status?: MediaStatus | "current" | "all" | "not_cleared";
  place?: string;
  showsAlcohol?: boolean;
  waitingOnSupplier?: boolean;
  mine?: boolean;
}

export interface MediaLibraryResponse {
  media_assets: LibraryPhoto[];
  meta: { page: number; per_page: number; total: number };
  access: MediaLibraryAccess;
}

export interface MediaUsage {
  slot: string;
  label: string;
  section: string;
  record_type: string;
  record_id: number;
  allowed: boolean;
  /** The record is hidden from the public (slice M-Rights). */
  hidden?: boolean;
}

export interface MediaPlaceEligibility {
  key: string;
  label: string;
  allowed: boolean;
  reasons: string[];
}

export interface MediaPhotoDetail {
  media_asset: LibraryPhoto;
  usages: MediaUsage[];
  can_be_used_on: MediaPlaceEligibility[];
}

/** The answers a photo carries (alt text and the classification questions). */
export interface MediaAnswersInput {
  alt_text?: string;
  credit?: string | null;
  focal_point?: string | null;
  license_status?: MediaLicenseStatus;
  usage_scope?: MediaUsageScope;
  depicts_alcohol_or_tobacco?: boolean;
  needs_supplier_clearance?: boolean;
  shows_minors?: boolean;
  /** "Supplier photo, approved" (slice M-Rights; media.rights only), with an optional note. */
  supplier_approved?: boolean;
  supplier_approval_note?: string | null;
}

export type MediaUploadStatus = "pending" | "processing" | "ready" | "refused" | "expired";

export interface MediaUploadState {
  id: string;
  purpose: "create" | "replace";
  status: MediaUploadStatus;
  refusal_reason: string | null;
  media_asset_id: number | null;
  /** When the presigned upload stops being accepted (then a new one starts). */
  expires_at?: string;
}

export interface MediaUploadStartInput {
  purpose: "create" | "replace";
  filename: string;
  contentType: string;
  byteSize: number;
  slot?: string;
  branchId?: number;
  brandId?: number;
  /** The kind staff are giving the brand (new, or changing), pinned for the upload check. */
  brandCategoryId?: number;
  mediaAssetId?: number;
}

/** The upload question a slot conflict is filed under (slice M-Q0); null when no answer fixes it. */
export type MediaQuestionKey = "minors" | "alcohol" | "tobacco" | "site" | "owner";

/** One reason the answers don't fit the spot, from POST /admin/media_uploads/check. */
export interface MediaSlotConflict {
  question: MediaQuestionKey | null;
  message: string;
  reasons: string[];
  /**
   * Slice M-Rights: not a refusal. The photo only waits for approval, so it can go on a record
   * that stays hidden until it's approved.
   */
  hold?: boolean;
}

export interface MediaUploadCheckInput {
  slot: string;
  branchId?: number | null;
  brandId?: number | null;
  brandCategoryId?: number | null;
  answers: MediaAnswersInput;
}

export interface MediaUploadCheckResponse {
  slot: string;
  conflicts: MediaSlotConflict[];
}

/** Extra finalize choices: keep a photo that can't go in its spot in Photos only (slice M-Q0). */
export interface MediaUploadFinalizeOptions {
  keepInPhotos?: boolean;
}

/** The presigned POST: the form fields go first, the file last. */
export interface MediaStorageTarget {
  url: string;
  fields: Record<string, string>;
}

export interface MediaUploadStartResponse {
  media_upload: MediaUploadState;
  upload: MediaStorageTarget;
}

export interface MediaUploadPollResponse {
  media_upload: MediaUploadState;
  media_asset: LibraryPhoto | null;
}

/** The upload tray's one status request for a batch (slice M-Q1): the person's own uploads only. */
export interface MediaUploadBatchResponse {
  media_uploads: MediaUploadPollResponse[];
}

export interface AdminMilestoneMedia {
  id: number;
  object_key: string;
  url: string | null;
  alt_text: string;
  license_status: MediaLicenseStatus;
  usage_scope: MediaUsageScope;
}

export interface AdminHistoryMilestone {
  id: number;
  year_label: string;
  era_slug: string;
  stop_location: string;
  title: string;
  body: string;
  media_id: number | null;
  media: AdminMilestoneMedia | null;
  /** p1.14 small milestone photo: open-safe media only (422 otherwise). */
  photo_media_id?: number | null;
  photo?: AdminOpenPagePhoto | null;
  /** p1.14 up to three verified facts (sister-company stops). */
  facts?: string[];
  /** Slice W3: where the stop lights up on the History map (null: not on the map). */
  map_stop?: HistoryMapStop | null;
  /** Slice W3: the big number on the stop's card (null: the year) and the words under it. */
  big_number?: string | null;
  big_number_caption?: string | null;
  sort_order: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

/** The map places a history stop can have (HistoryMilestone::MAP_STOPS). */
export type HistoryMapStop =
  | "east_hagatna"
  | "asan"
  | "tamuning"
  | "anigua"
  | "harmon"
  | "guam_island_wide"
  | "micronesia"
  | "saipan"
  | "palau"
  | "american_samoa"
  | "harmon_american_samoa"
  | "all_islands";

export interface AdminHistoryMilestoneInput {
  year_label?: string;
  /** Made by the API from the year and title for a new stop; staff never type it. */
  era_slug?: string;
  stop_location?: string;
  title?: string;
  body?: string;
  media_id?: number | null;
  photo_media_id?: number | null;
  facts?: string[];
  map_stop?: HistoryMapStop | null;
  big_number?: string | null;
  big_number_caption?: string | null;
  active?: boolean;
}

/** A photo attached to an open-page slot, with whether it still passes the open-page rule. */
export interface AdminOpenPagePhoto {
  id: number;
  object_key: string;
  url: string | null;
  alt_text: string;
  open_page_safe: boolean;
  open_page_refusal_reasons: string[];
}

export interface AdminLeadershipProfile {
  id: number;
  slug: string;
  name: string;
  title: string;
  generation_label: string | null;
  photo_media_id: number | null;
  photo: AdminOpenPagePhoto | null;
  position: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AdminLeadershipProfileInput {
  slug?: string;
  name?: string;
  title?: string;
  generation_label?: string | null;
  photo_media_id?: number | null;
  active?: boolean;
}

export interface AdminContactDesk {
  id: number;
  slug: string;
  name: string;
  branch_id: number;
  branch: { slug: string; name: string; territory_code: string } | null;
  brand_category_slugs: string[];
  description: string | null;
  hours_text: string | null;
  phone: string | null;
  whatsapp_e164: string | null;
  email: string | null;
  uses_main_line: boolean;
  main_line_phone: string | null;
  display_contact_name: string | null;
  is_demo_placeholder: boolean;
  position: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AdminContactDeskInput {
  slug?: string;
  name?: string;
  branch_id?: number;
  brand_category_slugs?: string[];
  description?: string | null;
  hours_text?: string | null;
  phone?: string | null;
  whatsapp_e164?: string | null;
  email?: string | null;
  uses_main_line?: boolean;
  display_contact_name?: string | null;
  is_demo_placeholder?: boolean;
  active?: boolean;
}

export interface AdminContactDesksResponse {
  contact_desks: AdminContactDesk[];
  branches: { id: number; slug: string; name: string; phone: string | null }[];
  brand_categories: { slug: string; name: string; regulated_category: boolean }[];
  can_manage_all_branches: boolean;
}

export interface AdminHistoryMilestonesResponse {
  history_milestones: AdminHistoryMilestone[];
}

/** A record's chosen photo as an admin list shows it (slice W1). */
export interface AdminListThumbMedia {
  id: number;
  url: string | null;
  thumb_url: string | null;
  alt_text: string;
  /** Slice M-Rights: the live site won't show it until it's approved. */
  waiting_for_approval?: boolean;
}

export interface AdminCommunityInitiative {
  id: number;
  slug: string;
  title: string;
  metric_highlight: string | null;
  body: string;
  media_id: number | null;
  /** The list thumbnail (null without a photo). */
  media?: AdminListThumbMedia | null;
  sort_order: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AdminCommunityInitiativeInput {
  slug?: string;
  title?: string;
  metric_highlight?: string | null;
  body?: string;
  media_id?: number | null;
  active?: boolean;
}

export type EventSiteScope = "ambros" | "current" | "both";
export type EventSourceKind = "curated" | "hafapass" | "hafagolf";

export interface AdminCuratedEvent {
  /** Where the public sees it right now: Ambros's event page, Current's Events list. */
  public_on?: { ambros: boolean; current: boolean };
  id: number;
  slug: string;
  title: string;
  site_scope: EventSiteScope;
  timezone: string;
  starts_at: string;
  ends_at: string | null;
  venue: string | null;
  summary: string;
  rules_pdf_url: string | null;
  partner_link_url: string | null;
  source_kind: EventSourceKind;
  age_gate_21: boolean;
  no_alcohol_served?: boolean | null;
  branch_id: number | null;
  branch_name?: string | null;
  media_id: number | null;
  /** The list thumbnail (null without a photo). */
  media?: AdminListThumbMedia | null;
  is_sample: boolean;
  active: boolean;
  giveaway?: boolean;
  created_at: string;
  updated_at: string;
}

export interface AdminCuratedEventInput {
  slug?: string;
  title?: string;
  site_scope?: EventSiteScope;
  timezone?: string;
  starts_at?: string;
  ends_at?: string | null;
  venue?: string | null;
  summary?: string;
  rules_pdf_url?: string | null;
  partner_link_url?: string | null;
  source_kind?: EventSourceKind;
  age_gate_21?: boolean;
  no_alcohol_served?: boolean | null;
  branch_id?: number | null;
  media_id?: number | null;
  is_sample?: boolean;
  active?: boolean;
  giveaway?: boolean;
}

export interface AdminCuratedEventsResponse {
  curated_events: AdminCuratedEvent[];
  branches: BranchRef[];
}

/** A polled HåfaPass event waiting for curation (p2.02). Never public until promoted. */
export type EventCandidateStatus = "candidate" | "ignored" | "promoted";

export interface AdminEventCandidate {
  id: number;
  source: "hafapass";
  external_id: string;
  status: EventCandidateStatus;
  title: string | null;
  slug: string | null;
  starts_at: string | null;
  ends_at: string | null;
  venue: string | null;
  summary: string | null;
  category_label: string | null;
  organizer_name: string | null;
  price_from_cents: number | null;
  age_restriction: string | null;
  adults_only: boolean;
  hafapass_url: string | null;
  synced_at: string;
  decided_at: string | null;
  curated_event: {
    id: number;
    slug: string;
    active: boolean;
    partner_link_url: string | null;
  } | null;
}

export interface AdminEventCandidatesResponse {
  event_candidates: AdminEventCandidate[];
  counts: Partial<Record<EventCandidateStatus, number>>;
  feed: { configured: boolean; web_base_url: string | null; last_synced_at: string | null };
  can_manage: boolean;
}

export interface AdminEventCandidatePromoteInput {
  /** A pasted HåfaPass `/go/:code` link; blank uses the event page with UTM tags. */
  partner_link_url?: string;
  age_gate_21?: boolean;
  giveaway?: boolean;
}

export interface AdminOutboundClickRow {
  curated_event_id: number;
  title: string;
  slug: string;
  source_kind: EventSourceKind;
  starts_at: string;
  active: boolean;
  is_sample: boolean;
  destination_url: string | null;
  clicks_total: number;
  clicks_last_7_days: number;
  last_clicked_at: string | null;
}

export type BrandDivisionSlug =
  "beer" | "wine" | "liquor" | "non-alcoholic" | "sweets-snacks" | "tobacco" | "specialty-other";

export interface AdminBrandCategory {
  id: number;
  slug: BrandDivisionSlug;
  name: string;
  description: string | null;
  regulated_category: boolean;
  sort_order: number;
  active: boolean;
  brand_count?: number;
  created_at?: string;
  updated_at?: string;
}

export interface AdminBrandMediaRef {
  id: number;
  object_key: string;
  url: string | null;
  /** The small size for list rows. */
  thumb_url?: string | null;
  alt_text: string;
  license_status: MediaLicenseStatus;
  usage_scope: MediaUsageScope;
  depicts_alcohol_or_tobacco: boolean;
  /** Slice M-Rights: the live site won't show it until it's approved. */
  waiting_for_approval?: boolean;
}

export interface AdminBrand {
  /** The public website shows it right now (API PublicVisibility); drives "See it on the website". */
  publicly_visible?: boolean;
  id: number;
  brand_category_id: number;
  category_slug: BrandDivisionSlug;
  category_name: string;
  regulated_category: boolean;
  slug: string;
  name: string;
  supplier_name: string | null;
  brand_family_id: string | null;
  summary: string | null;
  tasting_notes: string | null;
  is_tobacco_corporate_only: boolean;
  /** Beer, wine or liquor: may use gated_alcohol imagery on the brands pages (spec v8 §4.0). */
  alcohol_brand?: boolean;
  logo_media_asset_id: number | null;
  logo_media: AdminBrandMediaRef | null;
  hero_media_asset_id: number | null;
  hero_media: AdminBrandMediaRef | null;
  new_until: string | null;
  is_new_arrival: boolean;
  territory_slugs: string[];
  service_market_ids: number[];
  external_url: string | null;
  featured: boolean;
  sort_order: number;
  active: boolean;
  is_sample: boolean;
  created_at: string;
  updated_at: string;
}

export interface AdminBrandInput {
  brand_category_id?: number;
  slug?: string;
  name?: string;
  supplier_name?: string | null;
  brand_family_id?: string | null;
  summary?: string | null;
  tasting_notes?: string | null;
  is_tobacco_corporate_only?: boolean;
  logo_media_asset_id?: number | null;
  hero_media_asset_id?: number | null;
  new_until?: string | null;
  territory_slugs?: string[];
  service_market_ids?: number[];
  external_url?: string | null;
  featured?: boolean;
  active?: boolean;
}

export interface AdminBrandsServiceMarketRef {
  id: number;
  slug: string;
  name: string;
  region_group: "fsm" | "marshall_islands";
}

export interface AdminBrandsResponse {
  brands: AdminBrand[];
  brand_categories: AdminBrandCategory[];
  branches: BranchRef[];
  service_markets: AdminBrandsServiceMarketRef[];
  guam_date: string;
}

export type InquiryKind =
  "new_account" | "bulk_event" | "sponsorship" | "brand_partner" | "general";

/** spam: "not a real inquiry". It leaves the New count and the open lists. */
export type InquiryStatus = "new" | "assigned" | "closed" | "spam";

/** How a closed inquiry ended. Approved and Declined are for sponsorship requests. */
export type InquiryClosingOutcome = "done" | "approved" | "declined" | "referred";

/** The list filter: one status, or "open" (New and Assigned), or "all" (everything but spam). */
export type InquiryStatusFilter = InquiryStatus | "open" | "all";

/** The tab: assigned to me, nobody has it, or everyone's. */
export type InquiryTab = "mine" | "unassigned" | "all";

export interface AdminAssignableStaffRef {
  id: number;
  full_name: string;
  can_manage_all_branches?: boolean;
  branch_ids?: number[];
}

/** One note on an inquiry's timeline. Notes are never edited. */
export interface AdminInquiryNote {
  id: number;
  body: string;
  /** "imported": moved from the old single notes box. */
  source: "staff" | "imported" | "legacy_tab";
  author_staff_user_id: number | null;
  author_name: string | null;
  created_at: string;
}

export interface AdminInquiry {
  id: number;
  public_reference: string;
  kind: InquiryKind;
  kind_label: string;
  assigned_team: string;
  assigned_team_label: string;
  branch_id: number;
  branch_slug: string;
  branch_name: string;
  /** Null once the details are removed, 24 months after closing (LC-19). */
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  organization_name: string | null;
  message: string | null;
  details_json: Record<string, string | number | boolean | null>;
  attested_21_plus: boolean;
  is_individual_team_request: boolean;
  status: InquiryStatus;
  closing_outcome: InquiryClosingOutcome | null;
  /** LC-19: when it was closed or marked spam, when its details go, and when they went. */
  closed_at?: string | null;
  /** How long details are kept after closing (INQUIRY_RETENTION_MONTHS, at least 24). */
  retention_months?: number;
  details_removed_after?: string | null;
  anonymized_at?: string | null;
  legal_hold?: boolean;
  legal_hold_at?: string | null;
  legal_hold_reason?: string | null;
  assigned_to_staff_user_id: number | null;
  assigned_to_staff_user_name: string | null;
  notes: AdminInquiryNote[];
  is_sample: boolean;
  created_at: string;
  updated_at: string;
}

export interface AdminInquiriesCounts {
  /** Everything but spam. */
  total: number;
  open?: number;
  new: number;
  assigned: number;
  closed: number;
  spam?: number;
  individual_team_requests: number;
}

/** Open inquiries (New or Assigned) in each tab. */
export interface AdminInquiriesTabCounts {
  mine: number;
  unassigned: number;
  all: number;
}

export interface AdminInquiriesMeta {
  page: number;
  per_page: number;
  total_count: number;
  total_pages: number;
  sort?: "oldest" | "newest";
  /** limited: only the newest scan_limit inquiries were searched by name, email and phone. */
  search?: { query: string; scan_limit: number; limited: boolean } | null;
}

export interface AdminInquiriesFilters {
  status?: InquiryStatusFilter | "";
  kind?: InquiryKind | "";
  branch_id?: number | "";
  individual_team_only?: boolean;
  /** "me" or "none" (nobody has it); left out for everyone's. */
  assigned_to?: "me" | "none" | "";
  /** Name, business, email, phone or reference. */
  q?: string;
  sort?: "oldest" | "newest" | "";
  page?: number;
  per_page?: number;
}

export interface AdminInquiriesResponse {
  inquiries: AdminInquiry[];
  branches: BranchRef[];
  assignable_staff: AdminAssignableStaffRef[];
  can_view_all_branches: boolean;
  meta: AdminInquiriesMeta;
  counts: AdminInquiriesCounts;
  tab_counts?: AdminInquiriesTabCounts;
}

export interface AdminInquiryUpdateInput {
  status?: InquiryStatus;
  assigned_to_staff_user_id?: number | null;
  closing_outcome?: InquiryClosingOutcome | null;
  /** LC-19: keep its details past 24 months while a legal matter needs them. */
  legal_hold?: boolean;
  legal_hold_reason?: string | null;
}

/** The printable summary for a sales rep (each print is recorded in the activity log). */
export interface AdminInquiryHandoff {
  public_reference: string;
  kind_label: string;
  assigned_team_label: string;
  branch_name: string;
  contact_name: string;
  organization_name: string | null;
  contact_email: string;
  contact_phone: string | null;
  details_json: Record<string, string | number | boolean | null>;
  message: string;
  assigned_to_staff_user_name: string | null;
  created_at: string;
  printed_at: string;
  printed_by: string;
}

export type CareerFieldType =
  "text" | "textarea" | "select" | "checkbox" | "yes_no" | "number" | "date_month_year";

export interface CareerFieldDefinition {
  key: string;
  label: string;
  field_type: CareerFieldType;
  required: boolean;
  help_text?: string;
  options?: string[];
  section?: string;
}

export interface AdminApplicationFormTemplate {
  /** Jobs using this form ("Used by 2 jobs"). */
  jobs_count?: number;
  /** Open or draft jobs using it: while above 0 the form can't be deleted. */
  active_jobs_count?: number;
  id: number;
  branch_id: number | null;
  branch_slug: string | null;
  branch_name: string | null;
  slug: string;
  name: string;
  description: string | null;
  fields_json: CareerFieldDefinition[];
  /** LC-17: questions saved before a rule refused them, to fix. */
  flagged_questions?: FlaggedQuestion[];
  active: boolean;
  created_at: string;
  updated_at: string;
}

/** A saved question today's rules don't allow (LC-17); `reason` is the sentence to show. */
export interface FlaggedQuestion {
  key: string;
  label: string;
  reason: string;
  /** On a job: its own question, or one from its form. */
  source?: "job" | "form";
}

export interface AdminApplicationFormTemplateInput {
  branch_id?: number | null;
  slug?: string;
  name?: string;
  description?: string | null;
  fields_json?: CareerFieldDefinition[];
  active?: boolean;
}

export interface AdminApplicationFormTemplatesResponse {
  application_form_templates: AdminApplicationFormTemplate[];
  branches: BranchRef[];
  /** Branches the person can write templates for (the `manage` scope). */
  manageable_branches?: BranchRef[];
  can_manage_global: boolean;
}

export type JobEmploymentType = "full_time" | "part_time" | "seasonal" | "temporary";
export type JobPostingStatus = "draft" | "open" | "closed";

export interface AdminJobTemplateRef {
  id: number;
  slug: string;
  name: string;
  branch_id: number | null;
}

export interface AdminJobPosting {
  /** The public website shows it right now (API PublicVisibility); drives "See it on the website". */
  publicly_visible?: boolean;
  /** Everyone who applied, and how many of them are still New. */
  applications_count?: number;
  new_applications_count?: number;
  id: number;
  branch_id: number;
  branch_slug: string;
  branch_name: string;
  application_form_template_id: number | null;
  application_form_template_name: string | null;
  slug: string;
  title: string;
  department: string | null;
  employment_type: JobEmploymentType;
  location_label: string | null;
  summary: string;
  responsibilities: string | null;
  qualifications: string | null;
  compensation_note: string | null;
  custom_fields_json: CareerFieldDefinition[];
  printable_pdf_url: string | null;
  application_pdf_url: string;
  status: JobPostingStatus;
  published_at: string | null;
  closes_at: string | null;
  /** When it was last closed (kept 12 months after, if it was ever public). */
  closed_at?: string | null;
  flagged_questions?: FlaggedQuestion[];
  sort_order: number;
  is_sample: boolean;
  created_at: string;
  updated_at: string;
}

export interface AdminJobPostingInput {
  branch_id?: number;
  application_form_template_id?: number | null;
  slug?: string;
  title?: string;
  department?: string | null;
  employment_type?: JobEmploymentType;
  location_label?: string | null;
  summary?: string;
  responsibilities?: string | null;
  qualifications?: string | null;
  compensation_note?: string | null;
  custom_fields_json?: CareerFieldDefinition[];
  printable_pdf_url?: string | null;
  status?: JobPostingStatus;
  closes_at?: string | null;
  sort_order?: number;
}

export interface AdminJobPostingsResponse {
  job_postings: AdminJobPosting[];
  branches: BranchRef[];
  templates: AdminJobTemplateRef[];
  can_manage_all_branches: boolean;
}

export type JobApplicationStatus = "new" | "reviewing" | "interview" | "closed";

export interface AdminJobApplicationAnswer {
  key: string;
  label: string;
  field_type: string;
  required: boolean;
  help_text?: string | null;
  section?: string | null;
  options?: string[] | null;
  answer: string | number | boolean | null;
}

export interface AdminJobApplicationDocument {
  id: number;
  filename: string;
  content_type: string;
  byte_size: number;
  uploaded_at: string;
}

export interface AdminJobApplicationDocumentDownload {
  download_url: string;
  expires_in: number;
  filename: string;
  content_type: string;
  byte_size: number;
  content_disposition: string;
}

export interface AdminJobApplication {
  id: number;
  public_reference: string;
  job_posting_id: number;
  job_slug: string;
  job_title: string;
  branch_id: number;
  branch_slug: string;
  branch_name: string;
  applicant_full_name: string;
  applicant_email: string;
  applicant_phone: string;
  applicant_address: string | null;
  answers_json: AdminJobApplicationAnswer[];
  consent_attested: boolean;
  consent_attested_at: string;
  privacy_notice_version: string;
  /** Slice C5: online through the apply page, or a paper form HR added. */
  source?: JobApplicationSource;
  /** Who added a paper application. */
  entered_by_name?: string | null;
  status: JobApplicationStatus;
  /** LC-16: how a closed application ended, and when that was decided. */
  closed_reason?: JobApplicationClosedReason | null;
  decided_at?: string | null;
  internal_notes: string | null;
  retain_until: string;
  legal_hold: boolean;
  legal_hold_at: string | null;
  legal_hold_reason: string | null;
  reviewed_by_staff_user_id: number | null;
  reviewed_by_name: string | null;
  documents?: AdminJobApplicationDocument[];
  created_at: string;
  updated_at: string;
}

export type JobApplicationSource = "online" | "paper";
export type JobApplicationClosedReason = "hired" | "not_selected" | "withdrew";

/** What HR types into a walk-in's paper application (slice C5). */
export interface AdminPaperApplicationForm {
  job: { id: number; title: string; branch_id: number; branch_name: string };
  fields: CareerFieldDefinition[];
  /** The current applicant notice version: the default for "version on the printed form". */
  privacy_notice_version: string;
}

export interface AdminPaperApplicationInput {
  job_posting_id: number;
  applicant_full_name: string;
  applicant_email: string;
  applicant_phone: string;
  applicant_address?: string | null;
  answers: Record<string, string | boolean>;
  notice_signed: boolean;
  privacy_notice_version: string;
  scan_upload_tokens: string[];
}

export interface AdminPaperScanUploadResponse {
  upload_token: string;
  filename: string;
  content_type: string;
  upload: MediaStorageTarget;
}

export interface AdminJobApplicationUpdateInput {
  status?: JobApplicationStatus;
  closed_reason?: JobApplicationClosedReason | null;
  internal_notes?: string | null;
  legal_hold?: boolean;
  legal_hold_reason?: string | null;
}

export interface AdminJobApplicationsMeta {
  page: number;
  per_page: number;
  total_count: number;
  total_pages: number;
  /** Set when a name search ran: `limited` means only the newest `scan_limit` were searched. */
  search?: { query: string; scan_limit: number; limited: boolean } | null;
}

/** A job to filter applications by: every job on the islands the person reviews. */
export interface AdminJobApplicationJobRef {
  id: number;
  title: string;
  status: JobPostingStatus;
  branch_id: number;
  branch_name: string;
}

export interface AdminJobApplicationsResponse {
  job_applications: AdminJobApplication[];
  jobs?: AdminJobApplicationJobRef[];
  meta?: AdminJobApplicationsMeta;
}

export type AdminRewardQrBatchStatus = "active" | "expired" | "void";

/** pdf: print it here. csv: a file of links and codes for a print shop. */
export type AdminRewardQrPrintFormat = "pdf" | "csv";

/**
 * The batch's one-time card file. queued: still being made. ready: waiting for its one download.
 * downloaded: done. deleted: 24 hours passed (or the batch was voided) before anyone downloaded it.
 * failed: it couldn't be made; the batch has no codes.
 */
export type AdminRewardQrPrintStatus = "queued" | "ready" | "downloaded" | "deleted" | "failed";

export interface AdminRewardQrBatch {
  id: number;
  public_reference: string;
  label: string;
  /** Where the batch went. */
  note: string | null;
  brand: { id: number; name: string; slug: string };
  points_value: number;
  codes_count: number;
  claimed_count: number;
  points_issued: number;
  claims_last_7_days: number;
  last_claimed_at: string | null;
  status: AdminRewardQrBatchStatus;
  print_format: AdminRewardQrPrintFormat;
  print_status: AdminRewardQrPrintStatus;
  print_file_expires_at: string | null;
  print_downloaded_at: string | null;
  print_downloaded_by: string | null;
  expires_at: string;
  expires_on: string;
  /** The latest last day the batch can be moved to (two years after it was made). */
  latest_expires_on: string;
  pdf_generated_at: string | null;
  voided_at: string | null;
  created_at: string;
}

export interface AdminRewardQrBatchesResponse {
  reward_qr_batches: AdminRewardQrBatch[];
  eligible_brands: { id: number; name: string; slug: string }[];
  /** False for view-only staff: no create, sample, note, last-day, download or void. */
  can_manage?: boolean;
  limits: {
    codes_count: { min: number; max: number };
    /** A printable PDF holds fewer cards than a print-shop CSV. */
    pdf_codes_count?: { max: number };
    points_value: { min: number; max: number };
    note?: { max: number };
    file_hours?: number;
  };
}

export interface AdminRewardQrBatchInput {
  brand_id: number;
  label: string;
  note?: string;
  points_value: number;
  codes_count: number;
  print_format: AdminRewardQrPrintFormat;
  /** Guam date (YYYY-MM-DD); cards work through the end of that day in Pacific/Guam. */
  expires_on: string;
}

/** The batch is queued; its card file is made in the background (print_status). */
export interface AdminRewardQrBatchCreateResponse {
  reward_qr_batch: AdminRewardQrBatch;
}

export interface AdminRewardQrProofInput {
  brand_id: number;
  points_value: number;
  expires_on: string;
}

/** One sample card that can't be claimed, to check the printer. */
export interface AdminRewardQrProofResponse {
  pdf: { filename: string; content_type: "application/pdf"; base64: string };
}

/** The one signed link to the card file. It works for `expires_in` seconds. */
export interface AdminRewardQrDownloadResponse {
  download_url: string;
  filename: string;
  content_type: string;
  expires_in: number;
  reward_qr_batch: AdminRewardQrBatch;
}

/** Current Guam promotions (p2.03). */
export interface AdminPromotionBrand {
  id: number;
  name: string;
  slug: string;
  category_slug: string | null;
  brand_family_id: string | null;
}

export interface AdminPromotionMedia {
  id: number;
  alt_text: string;
  usage_scope: string;
  license_status: string;
  depicts_alcohol_or_tobacco: boolean;
  needs_supplier_clearance: boolean;
  url: string | null;
  /** The small size for list rows. */
  thumb_url?: string | null;
}

export interface AdminPromotionOg {
  title: string;
  description: string;
  image_url: string | null;
  image_alt: string;
  default_card: boolean;
}

export interface AdminPromotion {
  /** The public website shows it right now (API PublicVisibility); drives "See it on the website". */
  publicly_visible?: boolean;
  id: number;
  slug: string;
  title: string;
  summary: string;
  kicker: string;
  timezone: string;
  starts_at: string;
  ends_at: string;
  status: "live" | "scheduled" | "ended" | "inactive";
  hero_media_id: number | null;
  hero_media: AdminPromotionMedia | null;
  official_rules_markdown: string;
  sase_amoe_instructions: string;
  og_image_approved: boolean;
  og: AdminPromotionOg;
  is_raffle_demo: boolean;
  active: boolean;
  is_sample: boolean;
  brand_ids: number[];
  brands: AdminPromotionBrand[];
  /** Slice N3: members who tapped "Notify me", waiting or told once it started. */
  notify_me?: AdminNotifyMeCounts;
  created_at: string;
  updated_at: string;
}

/**
 * Slice N3: "Notify me" on a promotion or shop item. `waiting`: not told yet; `told`: got the notice
 * once it started or was back in stock; `emailed`: of those, how many got the email too.
 */
export interface AdminNotifyMeCounts {
  waiting: number;
  told: number;
  emailed: number;
}

export interface AdminPromotionComplianceTemplate {
  version: string;
  placeholders: string[];
  /** What {{mailing_address}} becomes: the Guam headquarters mailing address, or where to find it. */
  mailing_address_placeholder: string;
  official_rules_markdown: string;
  sase_amoe_instructions: string;
}

export interface AdminPromotionsResponse {
  promotions: AdminPromotion[];
  eligible_brands: AdminPromotionBrand[];
  hero_media_options: AdminPromotionMedia[];
  compliance_template: AdminPromotionComplianceTemplate;
  can_manage: boolean;
}

export interface AdminPromotionInput {
  slug: string;
  title: string;
  summary: string;
  timezone: string;
  starts_at: string;
  ends_at: string;
  hero_media_id: number | null;
  official_rules_markdown: string;
  sase_amoe_instructions: string;
  og_image_approved: boolean;
  is_raffle_demo: boolean;
  active: boolean;
  brand_ids: number[];
}

/** p2.06 Rewards shop (current.rewards_catalog). */
export interface AdminRewardItem {
  id: number;
  slug: string;
  title: string;
  short_name: string;
  description: string | null;
  kind: "merch" | "raffle";
  /** The category's web address (stable across renames), as members' links use it. */
  category: string;
  also_in: string[];
  /** Slice C1-Shop: the category and the extra categories by id (what the editor saves). */
  category_id?: number;
  also_in_ids?: number[];
  /** False when its category is hidden: members find it on Current's "All" row only. */
  category_active?: boolean;
  brand_id: number | null;
  /** `active` false: the brand was turned off since; the editor still offers it, marked inactive. */
  brand: { id: number; name: string; slug: string; active?: boolean } | null;
  points_cost: number;
  sizes: string[];
  stock_qty: number;
  out_of_stock: boolean;
  per_member_limit: number | null;
  draw_at: string | null;
  official_rules_url: string | null;
  sase_amoe_instructions: string | null;
  entries_open: boolean | null;
  is_new: boolean;
  on_ladder: boolean;
  image_path: string | null;
  image_alt: string | null;
  media_id: number | null;
  /** A lifestyle photo that fills the tile (true) or a cut-out on a flat tile (false). */
  image_framed: boolean;
  /** The photo as the member app gets it: `url` is null when there's none it may show. */
  image: { path: string | null; url: string | null; alt: string; framed: boolean };
  position: number;
  active: boolean;
  is_sample: boolean;
  raffle_notice: string | null;
  /** LC-25: staff confirmed it isn't alcohol, an alcohol voucher, or tobacco or nicotine. */
  prize_content_attested: boolean;
  /** Whether Current Guam's shop shows it now (shown, and not a sample in production). */
  publicly_visible?: boolean;
  /** Slice R5: what members did with it (the list sends it; a single save may too). */
  activity?: AdminRewardItemActivity;
  /** Slice N3: members who tapped "Notify me", waiting or told once it was back in stock. */
  notify_me?: AdminNotifyMeCounts;
  updated_at: string;
}

/**
 * What members did with an item. `redeemed`: pickups waiting or collected (not cancelled, expired
 * or no-show); `waiting`: still to be collected; `entries`/`entrants`: a prize drawing's entries.
 */
export interface AdminRewardItemActivity {
  redeemed: number;
  waiting: number;
  picked_up: number;
  entries: number;
  entrants: number;
}

export interface AdminRewardItemInput {
  slug: string;
  title: string;
  short_name: string;
  description: string | null;
  kind: "merch" | "raffle";
  /** The category's id. A prize drawing leaves it out: the server uses Prize drawings. */
  category_id?: number | null;
  brand_id: number | null;
  points_cost: number;
  stock_qty: number;
  per_member_limit: number | null;
  sizes: string[];
  draw_at: string | null;
  official_rules_url: string | null;
  sase_amoe_instructions: string | null;
  image_path: string | null;
  media_id?: number | null;
  image_alt: string | null;
  /** The item's updated_at when the form opened; a stale save gets 409 stale_item. */
  expected_updated_at?: string;
  is_new: boolean;
  on_ladder: boolean;
  active: boolean;
  /** Extra Shop all categories by id (merch only). */
  also_in_ids?: number[];
  image_framed?: boolean;
  prize_content_attested?: boolean;
}

/** POST /admin/reward_items/:id/restock: the item after a relative +N / −N stock change. */
export interface AdminRewardItemRestockResponse {
  reward_item: AdminRewardItem;
  change: number;
  stock_before: number;
  /** A retry of a request key that already applied: the first answer, nothing changed again. */
  replayed?: boolean;
}

/** Why a restock moved the stock (the API's fixed list); "other" needs a note. */
export interface AdminRestockReason {
  reason: string;
  note?: string;
}

export interface AdminRewardItemsResponse {
  reward_items: AdminRewardItem[];
  eligible_brands: { id: number; name: string; slug: string }[];
  /** Every shop category in order, hidden ones too. */
  categories: AdminRewardCategoryOption[];
  /** Whether this person can add brands (the editor's "Manage brands" link). */
  can_manage_brands?: boolean;
  /** The restock form's "Why?" choices, in order. */
  restock_reasons?: { id: string; label: string }[];
  raffle_notice: string;
  points_per_pack?: number | null;
  /** The Overview's "running low" number: items at or under it are highlighted. */
  low_stock_at?: number;
  /** The description's limit (one or two sentences). */
  description_max?: number;
  /** The LC-25 sentence staff tick. */
  prize_attestation_text?: string;
  /** True in production, where an item can't show until staff tick the prize check. */
  prize_check_required?: boolean;
  /** Stores members can book now (PickupStore.bookable), for the preview's "one of 7 stores". */
  bookable_store_count?: number;
  /** "preview" or "production": production drops a drawing's demo notice once its rules are set. */
  platform_mode?: string;
  can_manage: boolean;
}

/** A shop category as the item editor and list use it. */
export interface AdminRewardCategoryOption {
  id: number;
  slug: string;
  name: string;
  /** False: hidden from members (its items show under All). */
  active: boolean;
  /** Prize drawings, the built-in category: only prize drawings use it. */
  system: boolean;
}

/** Slice C1-Shop: a shop category in the Categories panel. */
export interface AdminRewardCategory extends AdminRewardCategoryOption {
  sort_order: number;
  /** Items using it, as their category or under "Also show it under". */
  item_count: number;
  /** In use or built in: it can be hidden but not deleted. */
  in_use: boolean;
  updated_at: string;
}

export interface AdminRewardCategoriesResponse {
  reward_categories: AdminRewardCategory[];
  can_manage: boolean;
}

export interface AdminPickupStore {
  id: number;
  slug: string;
  name: string;
  village: string;
  address: string | null;
  hours_text: string | null;
  pickup_slots?: { start: string; end: string }[];
  pickup_windows?: { id: string; label: string }[];
  pickup_weekdays: number[];
  sort_order: number;
  active: boolean;
  /** Slice R5: pickups waiting there now, and the active counter staff assigned to it. */
  waiting_pickups?: number;
  staff_count?: number;
  /** Has pickups or staff, so it can only be hidden, never deleted. */
  in_use?: boolean;
  /** Slice R4: the most visits one pickup time takes (null: no limit), and days it's closed. */
  visit_window_capacity?: number | null;
  closed_dates?: string[];
}

/** The server makes a new store's web address (slug) from its name; staff never type it. */
export type AdminPickupStoreInput = Pick<
  AdminPickupStore,
  | "name"
  | "village"
  | "address"
  | "pickup_slots"
  | "pickup_weekdays"
  | "active"
  | "visit_window_capacity"
  | "closed_dates"
>;

export interface AdminPickupStoresResponse {
  pickup_stores: AdminPickupStore[];
  can_manage: boolean;
}

/** current.redemptions oversight: a masked member reference only, never phone or email. */
export interface AdminRewardRedemption {
  id: number;
  confirmation_code: string;
  kind: "pickup" | "raffle_entry";
  status: "pending_pickup" | "fulfilled" | "cancelled" | "expired" | "entered" | "no_show";
  member_reference: string;
  item: { id: number; slug: string; title: string; image?: AdminStaffPhoto };
  selected_size: string | null;
  entries: number;
  points_spent: number;
  pickup_store: { id: number; name: string } | null;
  pickup_date: string | null;
  pickup_window_label: string | null;
  expires_at: string | null;
  cancelled_at: string | null;
  cancel_source: string | null;
  expired_at: string | null;
  collected_at?: string | null;
  no_show_at?: string | null;
  /** Internal: when the warehouse marked it sent to the store. Members never see this. */
  dispatched_at?: string | null;
  /** Slice D1: a drawing winner's free prize pickup (no points or stock come back on a cancel). */
  prize?: boolean;
  created_at: string;
}

/** An item photo on the staff screens: `url` (a chosen photo) or an older `path` on Current's site. */
export interface AdminStaffPhoto {
  url: string | null;
  path: string | null;
  alt: string;
}

export type AdminRewardRedemptionStatus = AdminRewardRedemption["status"];

/** Slice D1: one winner of a prize drawing. The member shows as a masked code only. */
export interface AdminDrawingWinner {
  id: number;
  /** Which prize (1, 2, …) when a drawing has more than one winner. */
  position: number;
  /** won: the current winner; redrawn: someone else was drawn instead; void: called off. */
  status: "won" | "redrawn" | "void";
  member_reference: string;
  member_status: string | null;
  /** The winner's own entries in this drawing, and everyone's at the draw. */
  member_entries: number;
  pool_total: number;
  drawn_at: string;
  drawn_by: string | null;
  claim_by: string;
  claim_open: boolean;
  prize_pickup: {
    confirmation_code: string;
    status: AdminRewardRedemptionStatus;
    store_name: string | null;
    pickup_date: string | null;
    pickup_window_label: string | null;
  } | null;
  /** The optional "You won" email: none (no email on their account), queued, delivered, failed, skipped. */
  email: "none" | "queued" | "delivered" | "failed" | "skipped";
  redrawn_at: string | null;
  redrawn_by: string | null;
  redraw_reason: "did_not_claim" | "not_eligible" | null;
  /** Why they couldn't win (staff's own words; required for not_eligible). */
  redraw_note: string | null;
  replaces_winner_id: number | null;
}

export interface AdminDrawing {
  id: number;
  title: string;
  active: boolean;
  draw_at: string | null;
  draw_due: boolean;
  called_off_at: string | null;
  entries_total: number;
  members_count: number;
  /** Members who can win: not paused or closed. */
  eligible_members_count: number;
  refunded_entries_count: number;
  /** A called-off drawing's entries not refunded yet ("Finish refunding"). */
  entries_left_to_refund: number;
  points_cost: number;
  drawn: boolean;
  winners: AdminDrawingWinner[];
}

export interface AdminCallOffResponse {
  drawing: AdminDrawing;
  refunded_entries: number;
  refunded_points: number;
  /** Entries still to refund; a big drawing finishes in the background. */
  remaining_entries: number;
  finishing_in_background: boolean;
}

export interface AdminDrawingsResponse {
  drawings: AdminDrawing[];
  /** The next page of older drawings, or null. */
  next_page: number | null;
  can_manage: boolean;
  claim_days: number;
  max_winners: number;
}

/** The Pickups list's filters (slice R5). Dates are Guam days, YYYY-MM-DD, by booked date. */
export interface AdminRewardRedemptionFilters {
  status?: string;
  q?: string;
  item_id?: number | null;
  store_id?: number | null;
  from?: string;
  to?: string;
  /** An exact member code, CGR-XXXXXXXXXX. */
  member?: string;
  cursor?: string | null;
}

export interface AdminRewardRedemptionsResponse {
  reward_redemptions: AdminRewardRedemption[];
  can_manage: boolean;
  /** The next page's cursor; null on the last page. */
  next_cursor?: string | null;
  /** Rows per status under the other filters, for the status chips. */
  status_counts?: Partial<Record<AdminRewardRedemptionStatus, number>>;
  /** First page only: the item and store filter choices. */
  filter_items?: { id: number; title: string; kind: "merch" | "raffle" }[];
  filter_stores?: { id: number; name: string }[];
  platform_mode?: string;
}

/** One item and size on the warehouse pick list, for one store. */
export interface AdminPickListLine {
  item: { id: number; title: string; image: AdminStaffPhoto };
  size: string | null;
  count: number;
  sent_count: number;
  waiting_count: number;
  pickup_dates: string[];
  /** The pickups not sent yet, and the ones already sent. */
  waiting_ids: number[];
  sent_ids: number[];
  last_sent_at: string | null;
}

export interface AdminPickListStore {
  store: { id: number; name: string; village: string | null };
  total: number;
  sent: number;
  lines: AdminPickListLine[];
}

/** GET /admin/reward_pick_list: "To send to stores". */
export interface AdminPickListResponse {
  from: string;
  to: string;
  today: string;
  stores: AdminPickListStore[];
  store_choices: { id: number; name: string }[];
  can_mark_sent: boolean;
  platform_mode?: string;
}

/** One pickup at the Rewards pickup desk (p2.07): only what the counter needs. */
export interface PickupDeskPickup {
  id: number;
  confirmation_code: string;
  status: "pending_pickup" | "fulfilled" | "cancelled" | "expired" | "no_show";
  /** Masked, for example "CGR-•••••3XQ". Never a phone number or email. */
  member_reference: string;
  item_title: string;
  /** Slice D1: a prize drawing winner's prize (no points were spent). */
  prize?: boolean;
  /** Slice R5: the item's photo, to match it on the shelf. */
  item_image?: AdminStaffPhoto;
  /** When the warehouse sent it to this store (null: not sent yet). */
  dispatched_at?: string | null;
  selected_size: string | null;
  pickup_store: { id: number; name: string } | null;
  pickup_date: string | null;
  pickup_window_label: string | null;
  pickup_window_ends_at: string | null;
  /** True once the pickup window has ended (no-show allowed without a warning). */
  window_over: boolean;
  expires_at: string | null;
  collected_at: string | null;
  collected_by: string | null;
  no_show_at: string | null;
  no_show_by: string | null;
  cancelled_at: string | null;
  expired_at: string | null;
  /** Slice R4: the booked window's id, and when a missed visit was marked (points held). */
  pickup_window?: string | null;
  visit_missed_at?: string | null;
}

export interface PickupDeskStore {
  id: number;
  name: string;
  village: string | null;
  active: boolean;
}

export interface PickupDeskResponse {
  stores: PickupDeskStore[];
  /** True when the person works exactly one store (it's shown, not picked). */
  store_fixed: boolean;
  store_id: number | null;
  /** Today's date in Guam, YYYY-MM-DD. */
  today: string;
  pending?: PickupDeskPickup[];
  done_today?: PickupDeskPickup[];
  /** Slice R4: "hold" keeps a missed visit's points until staff rebook or return them. */
  missed_visit_policy?: "hold" | "refund";
  platform_mode?: string;
}

export type PickupDeskLookup = { storeId: number | null } & (
  { code: string; phone?: never } | { phone: string; code?: never }
);

export interface PickupDeskActionResponse {
  pickup: PickupDeskPickup;
  replayed: boolean;
}

/** Members (slice M1): exactly one exact identifier. The phone number is never sent back. */
export type MemberLookupInput =
  { phone: string } | { member_code: string } | { pickup_code: string };

/** A looked-up member. `id` is a short-lived token for this staff member, not the account id. */
export interface AdminMember {
  id: string;
  /** Masked, for example "CGR-•••••3XQ". */
  member_reference: string;
  /** Masked, for example "•••-•••-0123". */
  phone_masked: string | null;
  status: "active" | "suspended" | "pending_verification" | "closed";
  status_label: string;
  joined_at: string;
  points_balance: number;
  /** From QR cards. */
  points_earned: number;
  /** On pickups and drawing entries (a positive number). */
  points_spent: number;
  /** Given back for cancelled, missed or expired pickups. */
  points_returned: number;
  /** Slice M2: the sum of staff adjustments, either sign. */
  points_adjusted: number;
  /** Pickups still waiting to be collected. */
  waiting_pickups: number;
  /** Set while the account is paused. */
  suspension: { suspended_at: string; reason: string; by: string | null } | null;
  /** Slice N2: marketing texts and emails, read-only. Never the phone number or email itself. */
  consent?: AdminMemberConsent;
}

/** One channel's marketing status, as the senders see it (MarketingEligibility). */
export interface AdminMemberConsentChannel {
  /** The member's own switch. */
  opted_in: boolean;
  /** Whether a send would go out now (on, active, 21+, not unsubscribed). */
  sendable: boolean;
  /** In words: "On", "Off", "Off: this contact unsubscribed", "No email on file"... */
  status_label: string;
  /** When they turned it on, or null. */
  since: string | null;
}

export interface AdminMemberConsentEvent {
  id: number;
  channel: "sms" | "email";
  action: "opt_in" | "opt_out";
  source: string;
  /** "When they joined", "In the app", "Unsubscribe link", "By staff"... */
  source_label: string;
  /** Names the exact words they agreed to; null for an opt-out. */
  consent_text_version: string | null;
  /** True for a row from another account (open or closed) with the same phone or email. */
  other_account: boolean;
  occurred_at: string;
}

export interface AdminMemberConsent {
  sms: AdminMemberConsentChannel;
  email: AdminMemberConsentChannel;
  email_on_file: boolean;
  email_verified: boolean;
  /** Newest first, at most 50. */
  history: AdminMemberConsentEvent[];
}

/** Slice M2: why staff changed a member's points (the server's fixed list). */
export type MemberAdjustmentReason =
  "lost_or_damaged_card" | "scan_failed" | "goodwill" | "correction" | "other";

export interface MemberAdjustmentInput {
  points: number;
  reason: MemberAdjustmentReason;
  note: string;
  /** One per dialog, so a double tap saves once. */
  request_key: string;
}

/** One line of a member's points history, newest first. */
export interface AdminMemberLedgerRow {
  id: number;
  kind: "qr_claim" | "legacy_code_claim" | "redemption" | "redemption_refund" | "staff_adjustment";
  /** Positive for points in, negative for points spent. */
  points: number;
  /** Plain words: "Scanned a Synthetic Lager card", "Points returned: no-show". */
  description: string;
  brand: string | null;
  batch_label: string | null;
  pickup_code: string | null;
  redemption_id: number | null;
  /** A staff adjustment's reason, staff note and who made it (slice M2). */
  adjustment?: { reason: MemberAdjustmentReason; note: string; by: string | null } | null;
  created_at: string;
}

/** One pickup or drawing entry on a member's page. */
export interface AdminMemberRedemption {
  id: number;
  confirmation_code: string;
  kind: "pickup" | "raffle_entry";
  status: AdminRewardRedemptionStatus;
  item_title: string;
  selected_size: string | null;
  entries: number;
  points_spent: number;
  pickup_store: { id: number; name: string } | null;
  pickup_date: string | null;
  pickup_window_label: string | null;
  expires_at: string | null;
  created_at: string;
  collected_at: string | null;
  collected_by: string | null;
  no_show_at: string | null;
  no_show_by: string | null;
  cancelled_at: string | null;
  cancel_source: "consumer" | "staff" | null;
  cancelled_by: string | null;
  expired_at: string | null;
}

/** GET /admin/members/:id: the member and the first page of each list. */
export interface AdminMemberDetail {
  member: AdminMember;
  ledger: AdminMemberLedgerRow[];
  ledger_next: string | null;
  redemptions: AdminMemberRedemption[];
  redemptions_next: string | null;
}

/* ---- Member emails (slice N4) ------------------------------------------------------------- */

export type CampaignStatus =
  "draft" | "awaiting_approval" | "approved" | "scheduled" | "sending" | "sent" | "stopped";

export type CampaignSegmentKind =
  | "all_opted_in"
  | "island"
  | "drawing_entrants"
  | "redeemed_recently"
  | "notify_waiting"
  | "inactive"
  | "list";

/** Who a campaign goes to, as the server stores it (CampaignSegment). */
export interface CampaignSegment {
  kind: CampaignSegmentKind;
  branch_id?: number | null;
  reward_item_id?: number | null;
  days?: number | null;
  target_type?: "promotion" | "reward_item" | null;
  target_id?: number | null;
  member_list_id?: number | null;
}

export interface AdminCampaign {
  id: number;
  subject: string;
  preheader: string | null;
  body_markdown: string;
  segment: CampaignSegment;
  /** "Members on Guam Headquarters" */
  segment_words: string;
  status: CampaignStatus;
  status_words: string;
  lock_version: number;
  created_by: string | null;
  last_edited_by: string | null;
  submitted_by: string | null;
  submitted_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  scheduled_for: string | null;
  send_started_at: string | null;
  sent_at: string | null;
  stopped_at: string | null;
  created_at: string;
  updated_at: string;
  /** This person wrote, changed or submitted it (so can't approve it unless they're an Owner). */
  you_wrote_it: boolean;
  counts: { total: number; waiting: number; sent: number; skipped: number; failed: number };
}

/** GET /email_campaigns/:id: what happened to a campaign, from sending and Resend's webhook. */
export interface AdminCampaignReport {
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  unsubscribed: number;
  bounced: number;
  complained: number;
  failed: number;
  waiting: number;
  skipped: number;
  skipped_by_reason: Array<{ reason: string; words: string; count: number }>;
}

export interface AdminCampaignsResponse {
  campaigns: AdminCampaign[];
  can_manage: boolean;
  can_approve: boolean;
  is_owner: boolean;
  can_self_approve?: boolean;
  /** At most one campaign per member per this many days. */
  cap_days: number;
}

export interface AdminCampaignInput {
  subject: string;
  preheader: string;
  body_markdown: string;
  segment: CampaignSegment;
}

export interface AdminCampaignOptions {
  islands: Array<{ id: number; name: string }>;
  drawings: Array<{ id: number; title: string }>;
  notify_targets: Array<{
    target_type: "promotion" | "reward_item";
    target_id: number;
    title: string;
    waiting: number;
  }>;
  lists: Array<{ id: number; name: string; matched_count: number }>;
}

export interface AdminCampaignPreview {
  subject: string;
  html: string;
  text: string;
  address_missing: boolean;
}

export interface AdminSegmentPreview {
  count: number;
  eligible_count: number;
  /** Masked member codes ("CGR-•••••3XQ"), never a phone or email. */
  sample: string[];
  not_eligible: Array<{ reason: string; words: string; count: number }>;
  words: string;
}

export interface AdminMemberList {
  id: number;
  name: string;
  rows_total: number;
  matched_count: number;
  refused: Array<{ reason: string; words: string; count: number }>;
  created_by: string | null;
  created_at: string;
}

export interface AdminMemberListsResponse {
  lists: AdminMemberList[];
  can_manage: boolean;
  max_rows: number;
}

/** GET /admin/rewards_report (slice TB-dash): counts and totals only, never a member. */
export interface AdminRewardsReportWeek {
  week_starts_on: string;
  this_week: boolean;
  scans: number;
  points_issued: number;
}

export interface AdminRewardsReportBatch {
  id: number;
  label: string;
  brand: string | null;
  cards: number;
  points_each: number;
  claimed: number;
  claimed_this_week: number;
  status: "live" | "expired" | "voided";
  created_at: string;
}

export interface AdminRewardsReportPromotion {
  id: number;
  title: string;
  starts_at: string;
  ends_at: string;
  status: "running" | "upcoming" | "ended" | "hidden";
  claims: number;
  members: number;
}

export interface AdminRewardsReportDrawing {
  id: number;
  title: string;
  draw_at: string | null;
  status: "open" | "waiting_to_draw" | "hidden" | "drawn" | "called_off";
  entries: number;
  members: number;
}

export interface AdminRewardsReport {
  generated_at: string;
  week_starts_on: string;
  members: { total: number; paused: number; new_this_week: number };
  active: { last_30_days: number; last_90_days: number };
  points_outstanding: number;
  weeks: AdminRewardsReportWeek[];
  /** Only for people who can see QR batches. */
  batches?: AdminRewardsReportBatch[];
  promotions: AdminRewardsReportPromotion[];
  pickups_this_week: { booked: number; collected: number; no_show: number; waiting_now: number };
  drawings: AdminRewardsReportDrawing[];
  can_export_members: boolean;
  /** The daily points limit; null means none. */
  daily_points_cap: number | null;
}

/** GET/PATCH /admin/reward_rules: the optional daily points limit (null means none). */
export interface AdminRewardRules {
  rewards_daily_points_cap: number | null;
  /** Slice R4: the store visit rules (see StoreVisitRulesPanel). */
  rewards_visit_window_minutes?: number;
  rewards_visit_days_ahead?: number;
  rewards_visit_same_day?: boolean;
  rewards_visit_lead_minutes?: number;
  rewards_missed_visit_policy?: "hold" | "refund";
  updated_at: string;
}

import type {
  AdminAnnouncement,
  AdminAnnouncementInput,
  AdminAnnouncementsResponse,
  AdminApplicationFormTemplate,
  AdminApplicationFormTemplateInput,
  AdminApplicationFormTemplatesResponse,
  AdminBranch,
  AdminBranchesResponse,
  AdminBranchUpdateInput,
  AdminBrand,
  AdminBrandCategory,
  AdminBrandInput,
  AdminBrandsResponse,
  AdminCommunityInitiative,
  AdminCommunityInitiativeInput,
  AdminContactDesk,
  AdminContactDeskInput,
  AdminContactDesksResponse,
  AdminLeadershipProfile,
  AdminOverviewResponse,
  AdminLeadershipProfileInput,
  AdminCuratedEvent,
  AdminCuratedEventInput,
  AdminCuratedEventsResponse,
  AdminEventCandidate,
  AdminEventCandidatePromoteInput,
  AdminEventCandidatesResponse,
  AdminOutboundClickRow,
  EventCandidateStatus,
  AdminHistoryMilestone,
  AdminHistoryMilestoneInput,
  AdminHistoryMilestonesResponse,
  AdminInquiriesFilters,
  AdminInquiriesResponse,
  AdminInquiry,
  AdminInquiryHandoff,
  AdminInquiryNote,
  AdminInquiryUpdateInput,
  AdminJobApplication,
  AdminJobApplicationDocumentDownload,
  AdminJobApplicationsResponse,
  AdminJobApplicationUpdateInput,
  AdminPaperApplicationForm,
  AdminPaperApplicationInput,
  AdminPaperScanUploadResponse,
  AdminJobPosting,
  AdminJobPostingInput,
  AdminJobPostingsResponse,
  AdminMeResponse,
  LibraryPhoto,
  MediaAnswersInput,
  MediaApprovalQueue,
  MediaLibraryQuery,
  MediaLibraryResponse,
  MediaPhotoDetail,
  MediaStorageTarget,
  MediaUploadCheckInput,
  MediaUploadBatchResponse,
  MediaUploadCheckResponse,
  MediaUploadFinalizeOptions,
  MediaUploadPollResponse,
  MediaUploadStartInput,
  MediaUploadStartResponse,
  PhotoPickerQuery,
  PhotoPickerResponse,
  AdminRewardQrBatch,
  AdminRewardQrBatchCreateResponse,
  AdminRewardQrBatchesResponse,
  AdminRewardQrBatchInput,
  AdminRewardQrDownloadResponse,
  AdminRewardRules,
  AdminRewardsReport,
  AdminRewardQrProofInput,
  AdminRewardQrProofResponse,
  AdminPromotion,
  AdminPromotionInput,
  AdminPromotionsResponse,
  AdminPickupStore,
  AdminPickupStoreInput,
  AdminPickupStoresResponse,
  AdminRewardCategoriesResponse,
  AdminRewardCategory,
  AdminRewardItem,
  AdminRewardItemInput,
  AdminRestockReason,
  AdminRewardItemRestockResponse,
  AdminRewardItemsResponse,
  AdminRewardRedemption,
  AdminDrawing,
  AdminDrawingsResponse,
  AdminCampaign,
  AdminCampaignInput,
  AdminCampaignOptions,
  AdminCampaignPreview,
  AdminCampaignReport,
  AdminCampaignsResponse,
  AdminMemberList,
  AdminMemberListsResponse,
  AdminSegmentPreview,
  CampaignSegment,
  AdminCallOffResponse,
  AdminRewardRedemptionFilters,
  AdminRewardRedemptionsResponse,
  AdminPickListResponse,
  PickupDeskActionResponse,
  PickupDeskLookup,
  PickupDeskPickup,
  PickupDeskResponse,
  AdminMemberDetail,
  AdminMemberLedgerRow,
  AdminMemberRedemption,
  MemberAdjustmentInput,
  MemberLookupInput,
  AdminHomepageSettings,
  AdminHomepageUpdateInput,
  AdminLegalSettings,
  AdminLegalSettingsUpdateInput,
  AdminStaffRole,
  AuditLogQuery,
  AuditLogsResponse,
  RoleAssignmentInput,
  StaffRoleInput,
  StaffRolePreview,
  StaffRolesResponse,
  StaffSecuritySettings,
  NotificationRecipient,
  NotificationRecipientInput,
  NotificationRecipientsResponse,
  StaffUser,
  StaffUsersListResponse,
} from "../types/admin";
import type { StoreVisitDays, StoreVisitRebookResponse, VisitRulesInput } from "../types/visits";

/** The API's code for "this request needs two-step sign-in" (any admin request, spec §3a). */
export const STAFF_MFA_REQUIRED_CODE = "staff_mfa_required";

export type MfaRequiredListener = (error: AdminApiError) => void;

export class AdminApiError extends Error {
  readonly status: number;
  readonly error: string;
  readonly code: string;
  readonly details?: Record<string, string[]>;

  constructor(params: {
    status: number;
    error: string;
    code: string;
    message: string;
    details?: Record<string, string[]>;
  }) {
    super(params.message);
    this.name = "AdminApiError";
    this.status = params.status;
    this.error = params.error;
    this.code = params.code;
    this.details = params.details;
  }
}

export interface AdminDownloadedDocumentBlob {
  blob: Blob;
  filename: string;
  contentType: string;
}

export type TokenProvider = () => Promise<string | null>;

/** The Pickups list's filters as a query string (empty filters left out). */
export function redemptionQuery(filters: AdminRewardRedemptionFilters): string {
  const params = new URLSearchParams();
  if (filters.status) params.set("status", filters.status);
  if (filters.q) params.set("q", filters.q);
  if (filters.item_id) params.set("item_id", String(filters.item_id));
  if (filters.store_id) params.set("store_id", String(filters.store_id));
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.member) params.set("member", filters.member);
  if (filters.cursor) params.set("cursor", filters.cursor);
  return params.toString();
}

/** The code a storage upload fails with when the person stopped it (not a real error). */
export const UPLOAD_ABORTED_CODE = "upload_aborted";
/** Long enough for a 25 MB photo on slow store Wi-Fi; a stalled upload still ends. */
export const STORAGE_UPLOAD_TIMEOUT_MS = 10 * 60_000;

/**
 * The browser's half of a photo upload: a multipart POST of the presigned fields, then the file,
 * straight to storage (never through the API). XMLHttpRequest, because fetch can't report upload
 * progress. `signal` stops it (Cancel, closing the dialog, leaving the screen). Any failure is one
 * plain sentence.
 */
export function sendToStorage(
  target: MediaStorageTarget,
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
  timeoutMs: number = STORAGE_UPLOAD_TIMEOUT_MS,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const failure = (code: string, message: string) =>
      new AdminApiError({ status: 0, error: "upload_failed", code, message });
    const aborted = () =>
      failure(UPLOAD_ABORTED_CODE, "The upload was stopped. Nothing was saved.");
    if (signal?.aborted) {
      reject(aborted());
      return;
    }
    const form = new FormData();
    Object.entries(target.fields).forEach(([key, value]) => form.append(key, value));
    form.append("file", file);
    const xhr = new XMLHttpRequest();
    const stop = () => xhr.abort();
    const finish = () => signal?.removeEventListener("abort", stop);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      finish();
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(1);
        resolve();
      } else {
        reject(
          failure(
            "storage_upload_failed",
            "The photo didn't finish uploading. Check your connection and try again.",
          ),
        );
      }
    };
    xhr.onerror = () => {
      finish();
      reject(
        failure(
          "storage_upload_failed",
          "The photo didn't finish uploading. Check your connection and try again.",
        ),
      );
    };
    xhr.onabort = () => {
      finish();
      reject(aborted());
    };
    xhr.ontimeout = () => {
      finish();
      reject(
        failure(
          "storage_upload_timeout",
          "The upload took too long. Check your connection, then try again.",
        ),
      );
    };
    signal?.addEventListener("abort", stop, { once: true });
    xhr.open("POST", target.url);
    xhr.timeout = timeoutMs;
    xhr.send(form);
  });
}

export interface AdminApiClient {
  /**
   * Calls the listener whenever any request answers 403 `staff_mfa_required`, so the shell can
   * send the person to the two-step prompt from any screen. Returns an unsubscribe function.
   */
  subscribeMfaRequired?: (listener: MfaRequiredListener) => () => void;
  getMe: () => Promise<AdminMeResponse>;
  /** The Overview's task counts: only the ones this person may see (slice F0). */
  getOverview: () => Promise<AdminOverviewResponse>;
  /** The person closed the Overview's welcome card (slice SI1). The server stamps the time. */
  markWelcomeSeen?: () => Promise<unknown>;
  listStaffUsers: () => Promise<StaffUsersListResponse>;
  /** `expectedAssignments` are the roles the Owner confirmed; the API refuses if they changed. */
  reactivateStaffUser: (
    id: number,
    expectedAssignments: RoleAssignmentInput[],
  ) => Promise<{ staff_user: StaffUser }>;
  listStaffRoles: () => Promise<StaffRolesResponse>;
  getStaffSecuritySettings: () => Promise<{ staff_security_settings: StaffSecuritySettings }>;
  updateStaffSecuritySettings: (payload: {
    require_staff_mfa: boolean;
  }) => Promise<{ staff_security_settings: StaffSecuritySettings }>;
  /** Owner-only "Who gets emails" (slice N1a). */
  listNotificationRecipients: () => Promise<NotificationRecipientsResponse>;
  createNotificationRecipient: (
    payload: NotificationRecipientInput,
  ) => Promise<{ recipient: NotificationRecipient }>;
  deleteNotificationRecipient: (id: number) => Promise<unknown>;
  /** Sends one test email now; `test_site` means it went to the test inbox. */
  sendNotificationTest: (id: number) => Promise<{ sent: boolean; test_site: boolean }>;
  createStaffRole: (payload: StaffRoleInput) => Promise<{ staff_role: AdminStaffRole }>;
  updateStaffRole: (id: number, payload: StaffRoleInput) => Promise<{ staff_role: AdminStaffRole }>;
  resetStaffRole: (id: number) => Promise<{ staff_role: AdminStaffRole }>;
  deleteStaffRole: (id: number) => Promise<{ deleted: boolean; id: number }>;
  previewStaffRole: (
    id: number,
    scope?: { branch_id?: number | null; pickup_store_id?: number | null },
  ) => Promise<{ preview: StaffRolePreview }>;
  getHomepage: () => Promise<{ homepage: AdminHomepageSettings }>;
  updateHomepage: (
    payload: AdminHomepageUpdateInput,
  ) => Promise<{ homepage: AdminHomepageSettings }>;
  createStaffUser: (payload: {
    email: string;
    full_name: string;
    role_assignments: RoleAssignmentInput[];
  }) => Promise<{ staff_user: StaffUser }>;
  updateStaffUser: (
    id: number,
    payload: {
      full_name?: string;
      role_assignments?: RoleAssignmentInput[];
    },
  ) => Promise<{ staff_user: StaffUser }>;
  resendInvite: (id: number) => Promise<{ staff_user: StaffUser }>;
  deactivateStaffUser: (id: number) => Promise<{ staff_user: StaffUser }>;
  listAuditLogs: (query?: AuditLogQuery) => Promise<AuditLogsResponse>;
  getSiteSettings: () => Promise<{ site_settings: AdminLegalSettings }>;
  updateSiteSettings: (
    payload: AdminLegalSettingsUpdateInput,
  ) => Promise<{ site_settings: AdminLegalSettings }>;
  listBranches: () => Promise<AdminBranchesResponse>;
  updateBranch: (id: number, payload: AdminBranchUpdateInput) => Promise<{ branch: AdminBranch }>;
  listAnnouncements: () => Promise<AdminAnnouncementsResponse>;
  createAnnouncement: (
    payload: AdminAnnouncementInput,
  ) => Promise<{ announcement: AdminAnnouncement }>;
  updateAnnouncement: (
    id: number,
    payload: Partial<AdminAnnouncementInput>,
  ) => Promise<{ announcement: AdminAnnouncement }>;
  deleteAnnouncement: (id: number) => Promise<{ deleted: boolean; id: number }>;
  listCommunityInitiatives: () => Promise<{ community_initiatives: AdminCommunityInitiative[] }>;
  createCommunityInitiative: (
    payload: AdminCommunityInitiativeInput,
  ) => Promise<{ community_initiative: AdminCommunityInitiative }>;
  updateCommunityInitiative: (
    id: number,
    payload: AdminCommunityInitiativeInput,
  ) => Promise<{ community_initiative: AdminCommunityInitiative }>;
  deleteCommunityInitiative: (id: number) => Promise<{ deleted: boolean; id: number }>;
  /**
   * Saves a new order in one request. `expectedIds` is the order the screen showed; the API
   * answers 409 `list_changed` if the list changed meanwhile. Same for the other `reorder*` calls.
   */
  reorderCommunityInitiatives: (
    ids: number[],
    expectedIds: number[],
  ) => Promise<{ community_initiatives: AdminCommunityInitiative[] }>;
  listCuratedEvents: () => Promise<AdminCuratedEventsResponse>;
  createCuratedEvent: (
    payload: AdminCuratedEventInput,
  ) => Promise<{ curated_event: AdminCuratedEvent }>;
  updateCuratedEvent: (
    id: number,
    payload: AdminCuratedEventInput,
  ) => Promise<{ curated_event: AdminCuratedEvent }>;
  deleteCuratedEvent: (id: number) => Promise<{ deleted: boolean; id: number }>;
  listEventCandidates: (
    status?: EventCandidateStatus | "all",
  ) => Promise<AdminEventCandidatesResponse>;
  promoteEventCandidate: (
    id: number,
    payload: AdminEventCandidatePromoteInput,
  ) => Promise<{
    event_candidate: AdminEventCandidate;
    curated_event: { id: number; slug: string };
  }>;
  ignoreEventCandidate: (id: number) => Promise<{ event_candidate: AdminEventCandidate }>;
  listOutboundClicks: () => Promise<{ outbound_clicks: AdminOutboundClickRow[] }>;
  listHistoryMilestones: () => Promise<AdminHistoryMilestonesResponse>;
  /** One slot's photos for the PhotoPicker (slice M3): eligible first, the rest with reasons. */
  getPhotoPicker: (query: PhotoPickerQuery) => Promise<PhotoPickerResponse>;
  /** The Photos screen (slice M2): one page of the library, and what this person may do. */
  listLibraryPhotos: (query: MediaLibraryQuery) => Promise<MediaLibraryResponse>;
  getLibraryPhoto: (id: number) => Promise<MediaPhotoDetail>;
  /** How many photos wait for approval (slice M-Rights): the Photos screen and the Overview. */
  getMediaApprovalQueue: () => Promise<MediaApprovalQueue>;
  updateLibraryPhoto: (
    id: number,
    answers: MediaAnswersInput,
  ) => Promise<{ media_asset: LibraryPhoto }>;
  archiveLibraryPhoto: (id: number) => Promise<{ media_asset: LibraryPhoto }>;
  /** `signal` stops the request when the person cancels or closes the upload. */
  startMediaUpload: (
    input: MediaUploadStartInput,
    signal?: AbortSignal,
  ) => Promise<MediaUploadStartResponse>;
  /** Sends the file straight to storage with the presigned POST; reports progress from 0 to 1. */
  sendFileToStorage: (
    target: MediaStorageTarget,
    file: File,
    onProgress: (fraction: number) => void,
    signal?: AbortSignal,
  ) => Promise<void>;
  /**
   * Sends the answers. A spot's upload whose answers don't fit is refused (`slot_conflict`) unless
   * `keepInPhotos` says staff chose to save it to Photos only.
   */
  finalizeMediaUpload: (
    uploadId: string,
    answers: MediaAnswersInput,
    options?: MediaUploadFinalizeOptions,
  ) => Promise<MediaUploadPollResponse>;
  /** Would these answers fit this spot? Asked while staff answer, before anything uploads. */
  checkMediaUpload: (
    input: MediaUploadCheckInput,
    signal?: AbortSignal,
  ) => Promise<MediaUploadCheckResponse>;
  getMediaUpload: (uploadId: string) => Promise<MediaUploadPollResponse>;
  /** The status of up to 50 of this person's own uploads at once (the upload tray's poll). */
  getMediaUploads: (uploadIds: string[]) => Promise<MediaUploadBatchResponse>;
  createHistoryMilestone: (
    payload: AdminHistoryMilestoneInput,
  ) => Promise<{ history_milestone: AdminHistoryMilestone }>;
  updateHistoryMilestone: (
    id: number,
    payload: AdminHistoryMilestoneInput,
  ) => Promise<{ history_milestone: AdminHistoryMilestone }>;
  deleteHistoryMilestone: (id: number) => Promise<{ deleted: boolean; id: number }>;
  reorderHistoryMilestones: (
    ids: number[],
    expectedIds: number[],
  ) => Promise<AdminHistoryMilestonesResponse>;
  listLeadershipProfiles: () => Promise<{ leadership_profiles: AdminLeadershipProfile[] }>;
  createLeadershipProfile: (
    payload: AdminLeadershipProfileInput,
  ) => Promise<{ leadership_profile: AdminLeadershipProfile }>;
  updateLeadershipProfile: (
    id: number,
    payload: AdminLeadershipProfileInput,
  ) => Promise<{ leadership_profile: AdminLeadershipProfile }>;
  deleteLeadershipProfile: (id: number) => Promise<{ deleted: boolean; id: number }>;
  reorderLeadershipProfiles: (
    ids: number[],
    expectedIds: number[],
  ) => Promise<{ leadership_profiles: AdminLeadershipProfile[] }>;
  listContactDesks: () => Promise<AdminContactDesksResponse>;
  createContactDesk: (
    payload: AdminContactDeskInput,
  ) => Promise<{ contact_desk: AdminContactDesk }>;
  updateContactDesk: (
    id: number,
    payload: AdminContactDeskInput,
  ) => Promise<{ contact_desk: AdminContactDesk }>;
  deleteContactDesk: (id: number) => Promise<{ deleted: boolean; id: number }>;
  /** One island's desks, in their new order. */
  reorderContactDesks: (
    branchId: number,
    ids: number[],
    expectedIds: number[],
  ) => Promise<{ branch_id: number; contact_desks: AdminContactDesk[] }>;
  listBrands: (options?: { category?: string; q?: string }) => Promise<AdminBrandsResponse>;
  createBrand: (payload: AdminBrandInput) => Promise<{ brand: AdminBrand }>;
  updateBrand: (id: number, payload: AdminBrandInput) => Promise<{ brand: AdminBrand }>;
  deleteBrand: (id: number) => Promise<{ deleted: boolean; id: number }>;
  listBrandCategories: () => Promise<{ brand_categories: AdminBrandCategory[] }>;
  updateBrandCategory: (
    id: number,
    payload: { name?: string; description?: string | null; sort_order?: number; active?: boolean },
  ) => Promise<{ brand_category: AdminBrandCategory }>;
  listInquiries: (filters?: AdminInquiriesFilters) => Promise<AdminInquiriesResponse>;
  getInquiry: (id: number) => Promise<{ inquiry: AdminInquiry }>;
  updateInquiry: (
    id: number,
    payload: AdminInquiryUpdateInput,
  ) => Promise<{
    inquiry: AdminInquiry;
    /** The "given to you" email was queued. */ assignee_alert_queued?: boolean;
  }>;
  /** Adds one note to the inquiry's timeline (notes are never edited). */
  addInquiryNote: (
    id: number,
    body: string,
  ) => Promise<{ note: AdminInquiryNote; inquiry: AdminInquiry }>;
  /** The printable summary for a sales rep; the API records each print in the activity log. */
  printInquiryHandoff: (id: number) => Promise<{ handoff: AdminInquiryHandoff }>;
  listApplicationFormTemplates: () => Promise<AdminApplicationFormTemplatesResponse>;
  createApplicationFormTemplate: (
    payload: AdminApplicationFormTemplateInput,
  ) => Promise<{ application_form_template: AdminApplicationFormTemplate }>;
  updateApplicationFormTemplate: (
    id: number,
    payload: AdminApplicationFormTemplateInput,
  ) => Promise<{ application_form_template: AdminApplicationFormTemplate }>;
  deleteApplicationFormTemplate: (id: number) => Promise<{ deleted: boolean; id: number }>;
  listJobPostings: () => Promise<AdminJobPostingsResponse>;
  createJobPosting: (payload: AdminJobPostingInput) => Promise<{ job_posting: AdminJobPosting }>;
  updateJobPosting: (
    id: number,
    payload: AdminJobPostingInput,
  ) => Promise<{ job_posting: AdminJobPosting }>;
  deleteJobPosting: (id: number) => Promise<{ deleted: boolean; id: number }>;
  /** "Make a copy": the same job as a new draft. */
  duplicateJobPosting: (id: number) => Promise<{ job_posting: AdminJobPosting }>;
  listJobApplications: (options?: {
    status?: string;
    ref?: string;
    /** A name or reference, searched on the server across every application the person can see. */
    q?: string;
    jobPostingId?: number;
    /** "paper" or "online" (slice C5). */
    source?: string;
    page?: number;
    perPage?: number;
  }) => Promise<AdminJobApplicationsResponse>;
  /** The printable blank application for a job (slice C4), as a file to save. */
  downloadJobApplicationPdf: (jobId: number, slug: string) => Promise<AdminDownloadedDocumentBlob>;
  /** A walk-in's paper application (slice C5): the job's questions to type answers into. */
  getPaperApplicationForm: (jobId: number) => Promise<AdminPaperApplicationForm>;
  /** A presigned upload to the private bucket for a scan of the filled form. */
  startPaperScanUpload: (
    jobId: number,
    file: { filename: string; contentType: string; byteSize: number },
  ) => Promise<AdminPaperScanUploadResponse>;
  createPaperApplication: (payload: AdminPaperApplicationInput) => Promise<{
    job_application: { id: number; public_reference: string; documents_count: number };
  }>;
  updateJobApplication: (
    id: number,
    payload: AdminJobApplicationUpdateInput,
  ) => Promise<{ job_application: AdminJobApplication }>;
  getJobApplicationDocumentDownload: (
    applicationId: number,
    documentId: number,
  ) => Promise<AdminJobApplicationDocumentDownload>;
  downloadJobApplicationDocument: (
    applicationId: number,
    documentId: number,
    fallbackFilename?: string,
  ) => Promise<AdminDownloadedDocumentBlob>;
  listRewardQrBatches: () => Promise<AdminRewardQrBatchesResponse>;
  createRewardQrBatch: (
    payload: AdminRewardQrBatchInput,
  ) => Promise<AdminRewardQrBatchCreateResponse>;
  voidRewardQrBatch: (id: number) => Promise<{ reward_qr_batch: AdminRewardQrBatch }>;
  proofRewardQrCard: (payload: AdminRewardQrProofInput) => Promise<AdminRewardQrProofResponse>;
  updateRewardQrBatchNote: (
    id: number,
    note: string,
  ) => Promise<{ reward_qr_batch: AdminRewardQrBatch }>;
  extendRewardQrBatch: (
    id: number,
    expiresOn: string,
  ) => Promise<{ reward_qr_batch: AdminRewardQrBatch }>;
  downloadRewardQrBatchFile: (id: number) => Promise<AdminRewardQrDownloadResponse>;
  listPromotions: () => Promise<AdminPromotionsResponse>;
  createPromotion: (payload: AdminPromotionInput) => Promise<{ promotion: AdminPromotion }>;
  updatePromotion: (
    id: number,
    payload: Partial<AdminPromotionInput>,
  ) => Promise<{ promotion: AdminPromotion }>;
  deletePromotion: (id: number) => Promise<{ deleted: boolean; id: number }>;
  listRewardItems: () => Promise<AdminRewardItemsResponse>;
  createRewardItem: (payload: AdminRewardItemInput) => Promise<{ reward_item: AdminRewardItem }>;
  updateRewardItem: (
    id: number,
    payload: Partial<AdminRewardItemInput>,
  ) => Promise<{ reward_item: AdminRewardItem }>;
  deleteRewardItem: (id: number) => Promise<{ deleted: boolean; id: number }>;
  /** Adds (change > 0) or takes away (change < 0) stock, relative to the stock when it lands. */
  restockRewardItem: (
    id: number,
    change: number,
    requestKey: string | undefined,
    why: AdminRestockReason,
  ) => Promise<AdminRewardItemRestockResponse>;
  listPickupStores: () => Promise<AdminPickupStoresResponse>;
  createPickupStore: (
    payload: AdminPickupStoreInput,
  ) => Promise<{ pickup_store: AdminPickupStore }>;
  updatePickupStore: (
    id: number,
    payload: Partial<AdminPickupStoreInput>,
  ) => Promise<{ pickup_store: AdminPickupStore }>;
  deletePickupStore: (id: number) => Promise<{ deleted: boolean; id: number }>;
  listRewardCategories: () => Promise<AdminRewardCategoriesResponse>;
  createRewardCategory: (payload: {
    name: string;
    active: boolean;
  }) => Promise<{ reward_category: AdminRewardCategory }>;
  updateRewardCategory: (
    id: number,
    payload: Partial<{ name: string; active: boolean }>,
  ) => Promise<{ reward_category: AdminRewardCategory }>;
  deleteRewardCategory: (id: number) => Promise<{ deleted: boolean; id: number }>;
  reorderRewardCategories: (
    ids: number[],
    expectedIds: number[],
  ) => Promise<AdminRewardCategoriesResponse>;
  listRewardRedemptions: (
    filters?: AdminRewardRedemptionFilters,
  ) => Promise<AdminRewardRedemptionsResponse>;
  /** The same filtered list as a CSV file (masked member codes only); every download is logged. */
  exportRewardRedemptions: (
    filters?: AdminRewardRedemptionFilters,
  ) => Promise<AdminDownloadedDocumentBlob>;
  cancelRewardRedemption: (id: number) => Promise<{ reward_redemption: AdminRewardRedemption }>;
  /** The Rewards report (slice TB-dash): counts and totals only. */
  getRewardsReport: () => Promise<AdminRewardsReport>;
  /** Every member as a spreadsheet (Owner-only by default; each download is logged). */
  exportMembers: (options?: {
    wholePhoneNumbers?: boolean;
  }) => Promise<AdminDownloadedDocumentBlob>;
  /** The optional daily points limit. */
  getRewardRules: () => Promise<{ reward_rules: AdminRewardRules }>;
  updateRewardRules: (cap: number | null) => Promise<{ reward_rules: AdminRewardRules }>;
  /** Prize drawings (slice D1): each drawing, its entries and winners. */
  listDrawings: (page?: number) => Promise<AdminDrawingsResponse>;
  drawWinners: (
    id: number,
    count: number,
    requestKey: string,
  ) => Promise<{ drawing: AdminDrawing; replayed: boolean }>;
  redrawWinner: (
    winnerId: number,
    reason: "did_not_claim" | "not_eligible",
    note?: string,
  ) => Promise<{ drawing: AdminDrawing }>;
  callOffDrawing: (id: number) => Promise<AdminCallOffResponse>;
  /** Member emails (slice N4): campaigns, their approval and sending, and imported lists. */
  listCampaigns: () => Promise<AdminCampaignsResponse>;
  getCampaign: (id: number) => Promise<{ campaign: AdminCampaign; report: AdminCampaignReport }>;
  campaignOptions: () => Promise<AdminCampaignOptions>;
  previewCampaign: (
    input: Pick<AdminCampaignInput, "subject" | "preheader" | "body_markdown">,
  ) => Promise<AdminCampaignPreview>;
  previewSegment: (segment: CampaignSegment) => Promise<AdminSegmentPreview>;
  createCampaign: (input: AdminCampaignInput) => Promise<{ campaign: AdminCampaign }>;
  updateCampaign: (
    id: number,
    input: AdminCampaignInput & { lock_version: number },
  ) => Promise<{ campaign: AdminCampaign }>;
  deleteCampaign: (id: number) => Promise<void>;
  /** submit, approve (with the lock_version the approver read), send_back, unschedule, send_now, stop. */
  campaignAction: (
    id: number,
    action: "submit" | "approve" | "send_back" | "unschedule" | "send_now" | "stop",
    lockVersion?: number,
  ) => Promise<{ campaign: AdminCampaign }>;
  scheduleCampaign: (id: number, scheduledFor: string) => Promise<{ campaign: AdminCampaign }>;
  testSendCampaign: (id: number) => Promise<{ sent: boolean; sandboxed: boolean }>;
  listMemberLists: () => Promise<AdminMemberListsResponse>;
  /** The CSV's text, read in the browser; the server keeps only the members it matched. */
  importMemberList: (name: string, csv: string) => Promise<{ list: AdminMemberList }>;
  deleteMemberList: (id: number) => Promise<void>;
  /** The warehouse's "To send to stores" list for a Guam day or range (slice R5). */
  getPickList: (range: {
    from: string;
    to?: string;
    storeId?: number | null;
  }) => Promise<AdminPickListResponse>;
  /** Marks pickups at one store as sent from the warehouse (or takes the mark off). */
  markPickListSent: (
    storeId: number,
    redemptionIds: number[],
    sent: boolean,
  ) => Promise<{ changed: number; sent: boolean }>;
  /**
   * Members (slice M1): one exact phone number, member code or pickup code. Answers a short-lived
   * token for that member's page; a miss is a 404 "No member found".
   */
  lookupMember: (input: MemberLookupInput) => Promise<{ member: { id: string } }>;
  getMember: (id: string) => Promise<AdminMemberDetail>;
  listMemberLedger: (
    id: string,
    before: string,
  ) => Promise<{ ledger: AdminMemberLedgerRow[]; ledger_next: string | null }>;
  listMemberRedemptions: (
    id: string,
    before: string,
  ) => Promise<{ redemptions: AdminMemberRedemption[]; redemptions_next: string | null }>;
  /** Slice M2 (current.member_points): answers the member's page as it is afterwards. */
  adjustMemberPoints: (id: string, input: MemberAdjustmentInput) => Promise<AdminMemberDetail>;
  /** Slice M2 (current.member_accounts). */
  suspendMember: (
    id: string,
    input: { reason: string; cancel_pickups: boolean },
  ) => Promise<AdminMemberDetail>;
  unsuspendMember: (id: string) => Promise<AdminMemberDetail>;
  closeMember: (id: string) => Promise<{ closed: true }>;
  /** The Rewards pickup desk (p2.07): stores, and that store's pending and done-today pickups. */
  getPickupDesk: (storeId?: number | null) => Promise<PickupDeskResponse>;
  /** By pickup code or member reference (`code`), or by phone number (`phone`, never echoed). */
  lookupPickups: (lookup: PickupDeskLookup) => Promise<{ pickups: PickupDeskPickup[] }>;
  fulfillPickup: (
    id: number,
    input: { idempotencyKey: string; idChecked: boolean },
  ) => Promise<PickupDeskActionResponse>;
  markPickupNoShow: (
    id: number,
    input: { idempotencyKey: string; overrideWindow: boolean; returnPoints?: boolean },
  ) => Promise<PickupDeskActionResponse>;
  /** Slice R4: one store's visits on one Guam day (today when `date` is left out). */
  getPickupVisits: (storeId: number, date?: string | null) => Promise<StoreVisitDays>;
  /** Slice R4: books a waiting or missed visit into another day and time at the same store. */
  rebookPickup: (
    id: number,
    input: { pickupDate: string; pickupWindow: string },
  ) => Promise<StoreVisitRebookResponse>;
  /** Slice R4: changes the store visit rules (only the fields sent). */
  updateVisitRules: (input: VisitRulesInput) => Promise<{ reward_rules: AdminRewardRules }>;
}

const DEFAULT_API_BASE_URL = "http://localhost:3000";

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  if (typeof configured === "string" && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, "");
  }
  return DEFAULT_API_BASE_URL;
}

function parseDispositionFilename(disposition: string): string | null {
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      return utf8Match[1].trim();
    }
  }
  const quotedMatch = /filename="([^"]+)"/i.exec(disposition);
  if (quotedMatch?.[1]) {
    return quotedMatch[1].trim();
  }
  const bareMatch = /filename=([^;]+)/i.exec(disposition);
  if (bareMatch?.[1]) {
    return bareMatch[1].trim();
  }
  return null;
}

/** The query string for GET /admin/audit_logs (exported for tests). */
export function auditLogSearch(query: AuditLogQuery): string {
  const params = new URLSearchParams();
  params.set("page", String(query.page ?? 1));
  params.set("per_page", String(query.perPage ?? 25));
  if (query.actor) params.set("actor", query.actor);
  if (query.area) params.set("area", query.area);
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.includeAutomatic === false) params.set("include_automatic", "false");
  return params.toString();
}

export function createAdminApiClient(
  getToken: TokenProvider,
  baseUrl: string = getApiBaseUrl(),
): AdminApiClient {
  const mfaListeners = new Set<MfaRequiredListener>();
  // Bumped each time /admin/me succeeds. A two-step failure from a request that started before
  // the latest successful authorization is stale (the person has since completed two-step), so it
  // must not send them back to the prompt.
  let authGeneration = 0;

  function failure(
    status: number,
    body: Record<string, unknown>,
    generation: number,
  ): AdminApiError {
    const error = new AdminApiError({
      status,
      error: typeof body.error === "string" ? body.error : "request_failed",
      code: typeof body.code === "string" ? body.code : `http_${status}`,
      message:
        typeof body.message === "string" ? body.message : `Request failed with status ${status}.`,
      details:
        body.details && typeof body.details === "object"
          ? (body.details as Record<string, string[]>)
          : undefined,
    });
    if (status === 403 && error.code === STAFF_MFA_REQUIRED_CODE && generation === authGeneration) {
      mfaListeners.forEach((listener) => listener(error));
    }
    return error;
  }

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const generation = authGeneration;
    const token = await getToken();
    if (!token) {
      throw new AdminApiError({
        status: 401,
        error: "unauthorized",
        code: "missing_staff_token",
        message: "No active staff session token is available.",
      });
    }

    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...(init.headers ?? {}),
        },
      });
    } catch {
      throw new AdminApiError({
        status: 0,
        error: "unavailable",
        code: "api_unreachable",
        message: "Unable to reach the Ambros Admin API. Check your connection and try again.",
      });
    }

    let body: Record<string, unknown> = {};
    try {
      body = (await response.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }

    if (!response.ok) {
      throw failure(response.status, body, generation);
    }

    return body as T;
  }

  async function requestBlob(
    path: string,
    fallbackFilename: string,
  ): Promise<AdminDownloadedDocumentBlob> {
    const generation = authGeneration;
    const token = await getToken();
    if (!token) {
      throw new AdminApiError({
        status: 401,
        error: "unauthorized",
        code: "missing_staff_token",
        message: "No active staff session token is available.",
      });
    }

    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
    } catch {
      throw new AdminApiError({
        status: 0,
        error: "unavailable",
        code: "api_unreachable",
        message: "Unable to reach the Ambros Admin API. Check your connection and try again.",
      });
    }

    if (!response.ok) {
      let body: Record<string, unknown> = {};
      try {
        body = (await response.json()) as Record<string, unknown>;
      } catch {
        body = {};
      }
      throw failure(response.status, body, generation);
    }

    const blob = await response.blob();
    const disposition = response.headers.get("Content-Disposition") ?? "";
    const parsedFilename = parseDispositionFilename(disposition) ?? fallbackFilename;
    const contentType =
      response.headers.get("Content-Type") || blob.type || "application/octet-stream";

    return {
      blob,
      filename: parsedFilename,
      contentType,
    };
  }

  return {
    subscribeMfaRequired: (listener) => {
      mfaListeners.add(listener);
      return () => {
        mfaListeners.delete(listener);
      };
    },
    getMe: async () => {
      const me = await request<AdminMeResponse>("/api/v1/admin/me");
      authGeneration += 1;
      return me;
    },
    getOverview: () => request<AdminOverviewResponse>("/api/v1/admin/overview"),
    markWelcomeSeen: () => request<unknown>("/api/v1/admin/me/welcome_seen", { method: "POST" }),
    listStaffUsers: () => request<StaffUsersListResponse>("/api/v1/admin/staff_users"),
    reactivateStaffUser: (id, expectedAssignments) =>
      request<{ staff_user: StaffUser }>(`/api/v1/admin/staff_users/${id}/reactivate`, {
        method: "POST",
        body: JSON.stringify({ expected_assignments: expectedAssignments }),
      }),
    listStaffRoles: () => request<StaffRolesResponse>("/api/v1/admin/staff_roles"),
    getStaffSecuritySettings: () =>
      request<{ staff_security_settings: StaffSecuritySettings }>(
        "/api/v1/admin/staff_security_settings",
      ),
    updateStaffSecuritySettings: (payload) =>
      request<{ staff_security_settings: StaffSecuritySettings }>(
        "/api/v1/admin/staff_security_settings",
        { method: "PATCH", body: JSON.stringify(payload) },
      ),
    listNotificationRecipients: () =>
      request<NotificationRecipientsResponse>("/api/v1/admin/notification_recipients"),
    createNotificationRecipient: (payload) =>
      request<{ recipient: NotificationRecipient }>("/api/v1/admin/notification_recipients", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    deleteNotificationRecipient: (id) =>
      request<unknown>(`/api/v1/admin/notification_recipients/${id}`, { method: "DELETE" }),
    sendNotificationTest: (id) =>
      request<{ sent: boolean; test_site: boolean }>(
        `/api/v1/admin/notification_recipients/${id}/send_test`,
        { method: "POST" },
      ),
    createStaffRole: (payload) =>
      request<{ staff_role: AdminStaffRole }>("/api/v1/admin/staff_roles", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    updateStaffRole: (id, payload) =>
      request<{ staff_role: AdminStaffRole }>(`/api/v1/admin/staff_roles/${id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    resetStaffRole: (id) =>
      request<{ staff_role: AdminStaffRole }>(`/api/v1/admin/staff_roles/${id}/reset`, {
        method: "POST",
      }),
    deleteStaffRole: (id) =>
      request<{ deleted: boolean; id: number }>(`/api/v1/admin/staff_roles/${id}`, {
        method: "DELETE",
      }),
    previewStaffRole: (id, scope = {}) => {
      const params = new URLSearchParams();
      if (scope.branch_id) params.set("branch_id", String(scope.branch_id));
      if (scope.pickup_store_id) params.set("pickup_store_id", String(scope.pickup_store_id));
      const query = params.toString();
      return request<{ preview: StaffRolePreview }>(
        `/api/v1/admin/staff_roles/${id}/preview${query ? `?${query}` : ""}`,
      );
    },
    getHomepage: () => request<{ homepage: AdminHomepageSettings }>("/api/v1/admin/homepage"),
    updateHomepage: (payload) =>
      request<{ homepage: AdminHomepageSettings }>("/api/v1/admin/homepage", {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    createStaffUser: (payload) =>
      request<{ staff_user: StaffUser }>("/api/v1/admin/staff_users", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    updateStaffUser: (id, payload) =>
      request<{ staff_user: StaffUser }>(`/api/v1/admin/staff_users/${id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    resendInvite: (id) =>
      request<{ staff_user: StaffUser }>(`/api/v1/admin/staff_users/${id}/resend_invite`, {
        method: "POST",
      }),
    deactivateStaffUser: (id) =>
      request<{ staff_user: StaffUser }>(`/api/v1/admin/staff_users/${id}/deactivate`, {
        method: "POST",
      }),
    listAuditLogs: (query = {}) =>
      request<AuditLogsResponse>(`/api/v1/admin/audit_logs?${auditLogSearch(query)}`),
    getSiteSettings: () =>
      request<{ site_settings: AdminLegalSettings }>("/api/v1/admin/site_settings"),
    updateSiteSettings: (payload) =>
      request<{ site_settings: AdminLegalSettings }>("/api/v1/admin/site_settings", {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    listBranches: () => request<AdminBranchesResponse>("/api/v1/admin/branches"),
    updateBranch: (id, payload) =>
      request<{ branch: AdminBranch }>(`/api/v1/admin/branches/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ branch: payload }),
      }),
    listAnnouncements: () => request<AdminAnnouncementsResponse>("/api/v1/admin/announcements"),
    createAnnouncement: (payload) =>
      request<{ announcement: AdminAnnouncement }>("/api/v1/admin/announcements", {
        method: "POST",
        body: JSON.stringify({ announcement: payload }),
      }),
    updateAnnouncement: (id, payload) =>
      request<{ announcement: AdminAnnouncement }>(`/api/v1/admin/announcements/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ announcement: payload }),
      }),
    deleteAnnouncement: (id) =>
      request<{ deleted: boolean; id: number }>(`/api/v1/admin/announcements/${id}`, {
        method: "DELETE",
      }),
    listCommunityInitiatives: () =>
      request<{ community_initiatives: AdminCommunityInitiative[] }>(
        "/api/v1/admin/community_initiatives",
      ),
    createCommunityInitiative: (payload) =>
      request<{ community_initiative: AdminCommunityInitiative }>(
        "/api/v1/admin/community_initiatives",
        {
          method: "POST",
          body: JSON.stringify({ community_initiative: payload }),
        },
      ),
    updateCommunityInitiative: (id, payload) =>
      request<{ community_initiative: AdminCommunityInitiative }>(
        `/api/v1/admin/community_initiatives/${id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ community_initiative: payload }),
        },
      ),
    deleteCommunityInitiative: (id) =>
      request<{ deleted: boolean; id: number }>(`/api/v1/admin/community_initiatives/${id}`, {
        method: "DELETE",
      }),
    reorderCommunityInitiatives: (ids, expectedIds) =>
      request<{ community_initiatives: AdminCommunityInitiative[] }>(
        "/api/v1/admin/community_initiatives/reorder",
        { method: "PATCH", body: JSON.stringify({ ids, expected_ids: expectedIds }) },
      ),
    listCuratedEvents: () => request<AdminCuratedEventsResponse>("/api/v1/admin/curated_events"),
    createCuratedEvent: (payload) =>
      request<{ curated_event: AdminCuratedEvent }>("/api/v1/admin/curated_events", {
        method: "POST",
        body: JSON.stringify({ curated_event: payload }),
      }),
    updateCuratedEvent: (id, payload) =>
      request<{ curated_event: AdminCuratedEvent }>(`/api/v1/admin/curated_events/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ curated_event: payload }),
      }),
    deleteCuratedEvent: (id) =>
      request<{ deleted: boolean; id: number }>(`/api/v1/admin/curated_events/${id}`, {
        method: "DELETE",
      }),
    listEventCandidates: (status = "candidate") =>
      request<AdminEventCandidatesResponse>(
        `/api/v1/admin/event_candidates?status=${encodeURIComponent(status)}`,
      ),
    promoteEventCandidate: (id, payload) =>
      request(`/api/v1/admin/event_candidates/${id}/promote`, {
        method: "POST",
        body: JSON.stringify({ event_candidate: payload }),
      }),
    ignoreEventCandidate: (id) =>
      request<{ event_candidate: AdminEventCandidate }>(
        `/api/v1/admin/event_candidates/${id}/ignore`,
        { method: "POST" },
      ),
    listOutboundClicks: () =>
      request<{ outbound_clicks: AdminOutboundClickRow[] }>("/api/v1/admin/outbound_clicks"),
    listHistoryMilestones: () =>
      request<AdminHistoryMilestonesResponse>("/api/v1/admin/history_milestones"),
    getPhotoPicker: (query) => {
      const params = new URLSearchParams({ slot: query.slot });
      if (query.branchId) params.set("branch_id", String(query.branchId));
      if (query.brandId) params.set("brand_id", String(query.brandId));
      if (query.brandCategoryId) params.set("brand_category_id", String(query.brandCategoryId));
      if (query.includeId) params.set("include_id", String(query.includeId));
      if (query.q?.trim()) params.set("q", query.q.trim());
      return request<PhotoPickerResponse>(`/api/v1/admin/media_assets/picker?${params.toString()}`);
    },
    listLibraryPhotos: (query) => {
      const params = new URLSearchParams();
      params.set("page", String(query.page ?? 1));
      params.set("per_page", String(query.perPage ?? 24));
      if (query.status === "not_cleared") {
        params.set("status", "ready");
        params.set("not_cleared", "true");
      } else {
        params.set("status", query.status ?? "current");
      }
      if (query.q?.trim()) params.set("q", query.q.trim());
      if (query.place) params.set("place", query.place);
      if (query.showsAlcohol) params.set("shows_alcohol", "true");
      if (query.waitingOnSupplier) params.set("waiting_on_supplier", "true");
      if (query.mine) params.set("mine", "true");
      return request<MediaLibraryResponse>(`/api/v1/admin/media_assets?${params.toString()}`);
    },
    getLibraryPhoto: (id) => request<MediaPhotoDetail>(`/api/v1/admin/media_assets/${id}`),
    getMediaApprovalQueue: () =>
      request<MediaApprovalQueue>("/api/v1/admin/media_assets/approval_queue"),
    updateLibraryPhoto: (id, answers) =>
      request<{ media_asset: LibraryPhoto }>(`/api/v1/admin/media_assets/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ media_asset: answers }),
      }),
    archiveLibraryPhoto: (id) =>
      request<{ media_asset: LibraryPhoto }>(`/api/v1/admin/media_assets/${id}/archive`, {
        method: "POST",
      }),
    startMediaUpload: (input, signal) =>
      request<MediaUploadStartResponse>("/api/v1/admin/media_uploads", {
        method: "POST",
        signal,
        body: JSON.stringify({
          purpose: input.purpose,
          filename: input.filename,
          content_type: input.contentType,
          byte_size: input.byteSize,
          slot: input.slot,
          branch_id: input.branchId,
          brand_id: input.brandId,
          brand_category_id: input.brandCategoryId,
          media_asset_id: input.mediaAssetId,
        }),
      }),
    sendFileToStorage: (target, file, onProgress, signal) =>
      sendToStorage(target, file, onProgress, signal),
    finalizeMediaUpload: (uploadId, answers, options = {}) =>
      request<MediaUploadPollResponse>(
        `/api/v1/admin/media_uploads/${encodeURIComponent(uploadId)}/finalize`,
        {
          method: "POST",
          body: JSON.stringify({
            media_asset: answers,
            ...(options.keepInPhotos ? { keep_in_photos: true } : {}),
          }),
        },
      ),
    checkMediaUpload: (input, signal) =>
      request<MediaUploadCheckResponse>("/api/v1/admin/media_uploads/check", {
        method: "POST",
        signal,
        body: JSON.stringify({
          slot: input.slot,
          branch_id: input.branchId ?? undefined,
          brand_id: input.brandId ?? undefined,
          brand_category_id: input.brandCategoryId ?? undefined,
          media_asset: input.answers,
        }),
      }),
    getMediaUpload: (uploadId) =>
      request<MediaUploadPollResponse>(
        `/api/v1/admin/media_uploads/${encodeURIComponent(uploadId)}`,
      ),
    getMediaUploads: (uploadIds) =>
      request<MediaUploadBatchResponse>(
        `/api/v1/admin/media_uploads?${new URLSearchParams({ ids: uploadIds.join(",") }).toString()}`,
      ),
    createHistoryMilestone: (payload) =>
      request<{ history_milestone: AdminHistoryMilestone }>("/api/v1/admin/history_milestones", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    updateHistoryMilestone: (id, payload) =>
      request<{ history_milestone: AdminHistoryMilestone }>(
        `/api/v1/admin/history_milestones/${id}`,
        {
          method: "PATCH",
          body: JSON.stringify(payload),
        },
      ),
    deleteHistoryMilestone: (id) =>
      request<{ deleted: boolean; id: number }>(`/api/v1/admin/history_milestones/${id}`, {
        method: "DELETE",
      }),
    reorderHistoryMilestones: (ids, expectedIds) =>
      request<AdminHistoryMilestonesResponse>("/api/v1/admin/history_milestones/reorder", {
        method: "PATCH",
        body: JSON.stringify({ ids, expected_ids: expectedIds }),
      }),
    listLeadershipProfiles: () =>
      request<{ leadership_profiles: AdminLeadershipProfile[] }>(
        "/api/v1/admin/leadership_profiles",
      ),
    createLeadershipProfile: (payload) =>
      request<{ leadership_profile: AdminLeadershipProfile }>("/api/v1/admin/leadership_profiles", {
        method: "POST",
        body: JSON.stringify({ leadership_profile: payload }),
      }),
    updateLeadershipProfile: (id, payload) =>
      request<{ leadership_profile: AdminLeadershipProfile }>(
        `/api/v1/admin/leadership_profiles/${id}`,
        { method: "PATCH", body: JSON.stringify({ leadership_profile: payload }) },
      ),
    deleteLeadershipProfile: (id) =>
      request<{ deleted: boolean; id: number }>(`/api/v1/admin/leadership_profiles/${id}`, {
        method: "DELETE",
      }),
    reorderLeadershipProfiles: (ids, expectedIds) =>
      request<{ leadership_profiles: AdminLeadershipProfile[] }>(
        "/api/v1/admin/leadership_profiles/reorder",
        { method: "PATCH", body: JSON.stringify({ ids, expected_ids: expectedIds }) },
      ),
    listContactDesks: () => request<AdminContactDesksResponse>("/api/v1/admin/contact_desks"),
    createContactDesk: (payload) =>
      request<{ contact_desk: AdminContactDesk }>("/api/v1/admin/contact_desks", {
        method: "POST",
        body: JSON.stringify({ contact_desk: payload }),
      }),
    updateContactDesk: (id, payload) =>
      request<{ contact_desk: AdminContactDesk }>(`/api/v1/admin/contact_desks/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ contact_desk: payload }),
      }),
    deleteContactDesk: (id) =>
      request<{ deleted: boolean; id: number }>(`/api/v1/admin/contact_desks/${id}`, {
        method: "DELETE",
      }),
    reorderContactDesks: (branchId, ids, expectedIds) =>
      request<{ branch_id: number; contact_desks: AdminContactDesk[] }>(
        "/api/v1/admin/contact_desks/reorder",
        {
          method: "PATCH",
          body: JSON.stringify({ branch_id: branchId, ids, expected_ids: expectedIds }),
        },
      ),
    listBrands: (options) => {
      const params = new URLSearchParams();
      if (options?.category) params.set("category", options.category);
      if (options?.q) params.set("q", options.q);
      const qs = params.toString();
      return request<AdminBrandsResponse>(`/api/v1/admin/brands${qs ? `?${qs}` : ""}`);
    },
    createBrand: (brand) =>
      request<{ brand: AdminBrand }>("/api/v1/admin/brands", {
        method: "POST",
        body: JSON.stringify({ brand }),
      }),
    updateBrand: (id, brand) =>
      request<{ brand: AdminBrand }>(`/api/v1/admin/brands/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ brand }),
      }),
    deleteBrand: (id) =>
      request<{ deleted: boolean; id: number }>(`/api/v1/admin/brands/${id}`, {
        method: "DELETE",
      }),
    listBrandCategories: () =>
      request<{ brand_categories: AdminBrandCategory[] }>("/api/v1/admin/brand_categories"),
    updateBrandCategory: (id, payload) =>
      request<{ brand_category: AdminBrandCategory }>(`/api/v1/admin/brand_categories/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ brand_category: payload }),
      }),
    listInquiries: (filters) => {
      const params = new URLSearchParams();
      if (filters?.status) params.set("status", filters.status);
      if (filters?.kind) params.set("kind", filters.kind);
      if (filters?.branch_id) params.set("branch_id", String(filters.branch_id));
      if (filters?.individual_team_only) params.set("individual_team_only", "true");
      if (filters?.assigned_to) params.set("assigned_to", filters.assigned_to);
      if (filters?.q?.trim()) params.set("q", filters.q.trim());
      if (filters?.sort) params.set("sort", filters.sort);
      if (filters?.page) params.set("page", String(filters.page));
      if (filters?.per_page) params.set("per_page", String(filters.per_page));
      const qs = params.toString();
      return request<AdminInquiriesResponse>(`/api/v1/admin/inquiries${qs ? `?${qs}` : ""}`);
    },
    getInquiry: (id) => request<{ inquiry: AdminInquiry }>(`/api/v1/admin/inquiries/${id}`),
    updateInquiry: (id, payload) =>
      request<{ inquiry: AdminInquiry; assignee_alert_queued?: boolean }>(
        `/api/v1/admin/inquiries/${id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ inquiry: payload }),
        },
      ),
    addInquiryNote: (id, body) =>
      request<{ note: AdminInquiryNote; inquiry: AdminInquiry }>(
        `/api/v1/admin/inquiries/${id}/notes`,
        { method: "POST", body: JSON.stringify({ note: { body } }) },
      ),
    printInquiryHandoff: (id) =>
      request<{ handoff: AdminInquiryHandoff }>(`/api/v1/admin/inquiries/${id}/handoff`, {
        method: "POST",
      }),
    listApplicationFormTemplates: () =>
      request<AdminApplicationFormTemplatesResponse>("/api/v1/admin/application_form_templates"),
    createApplicationFormTemplate: (payload) =>
      request<{ application_form_template: AdminApplicationFormTemplate }>(
        "/api/v1/admin/application_form_templates",
        {
          method: "POST",
          body: JSON.stringify({ application_form_template: payload }),
        },
      ),
    updateApplicationFormTemplate: (id, payload) =>
      request<{ application_form_template: AdminApplicationFormTemplate }>(
        `/api/v1/admin/application_form_templates/${id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ application_form_template: payload }),
        },
      ),
    deleteApplicationFormTemplate: (id) =>
      request<{ deleted: boolean; id: number }>(`/api/v1/admin/application_form_templates/${id}`, {
        method: "DELETE",
      }),
    listJobPostings: () => request<AdminJobPostingsResponse>("/api/v1/admin/job_postings"),
    createJobPosting: (payload) =>
      request<{ job_posting: AdminJobPosting }>("/api/v1/admin/job_postings", {
        method: "POST",
        body: JSON.stringify({ job_posting: payload }),
      }),
    updateJobPosting: (id, payload) =>
      request<{ job_posting: AdminJobPosting }>(`/api/v1/admin/job_postings/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ job_posting: payload }),
      }),
    deleteJobPosting: (id) =>
      request<{ deleted: boolean; id: number }>(`/api/v1/admin/job_postings/${id}`, {
        method: "DELETE",
      }),
    duplicateJobPosting: (id) =>
      request<{ job_posting: AdminJobPosting }>(`/api/v1/admin/job_postings/${id}/duplicate`, {
        method: "POST",
      }),
    listJobApplications: (options) => {
      const params = new URLSearchParams();
      if (options?.status) params.set("status", options.status);
      if (options?.ref) params.set("ref", options.ref);
      if (options?.q?.trim()) params.set("q", options.q.trim());
      if (options?.jobPostingId) params.set("job_posting_id", String(options.jobPostingId));
      if (options?.source) params.set("source", options.source);
      if (options?.page && options.page > 0) params.set("page", String(options.page));
      if (options?.perPage && options.perPage > 0) params.set("per_page", String(options.perPage));
      const qs = params.toString();
      return request<AdminJobApplicationsResponse>(
        `/api/v1/admin/job_applications${qs ? `?${qs}` : ""}`,
      );
    },
    downloadJobApplicationPdf: (jobId, slug) =>
      requestBlob(
        `/api/v1/admin/job_postings/${jobId}/application_pdf`,
        `ambros-application-${slug}.pdf`,
      ),
    getPaperApplicationForm: (jobId) =>
      request<AdminPaperApplicationForm>(
        `/api/v1/admin/paper_job_applications/form?job_posting_id=${jobId}`,
      ),
    startPaperScanUpload: (jobId, file) =>
      request<AdminPaperScanUploadResponse>("/api/v1/admin/paper_job_applications/upload_tokens", {
        method: "POST",
        body: JSON.stringify({
          job_posting_id: jobId,
          filename: file.filename,
          content_type: file.contentType,
          byte_size: file.byteSize,
        }),
      }),
    createPaperApplication: (payload) =>
      request<{
        job_application: { id: number; public_reference: string; documents_count: number };
      }>("/api/v1/admin/paper_job_applications", { method: "POST", body: JSON.stringify(payload) }),
    updateJobApplication: (id, payload) =>
      request<{ job_application: AdminJobApplication }>(`/api/v1/admin/job_applications/${id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    getJobApplicationDocumentDownload: (applicationId, documentId) =>
      request<AdminJobApplicationDocumentDownload>(
        `/api/v1/admin/job_applications/${applicationId}/documents/${documentId}/download`,
      ),
    downloadJobApplicationDocument: (
      applicationId,
      documentId,
      fallbackFilename = "applicant-document",
    ) =>
      requestBlob(
        `/api/v1/admin/job_applications/${applicationId}/documents/${documentId}/download?mode=stream`,
        fallbackFilename,
      ),
    listRewardQrBatches: () =>
      request<AdminRewardQrBatchesResponse>("/api/v1/admin/reward_qr_batches"),
    createRewardQrBatch: (payload) =>
      request<AdminRewardQrBatchCreateResponse>("/api/v1/admin/reward_qr_batches", {
        method: "POST",
        body: JSON.stringify({ reward_qr_batch: payload }),
      }),
    voidRewardQrBatch: (id) =>
      request<{ reward_qr_batch: AdminRewardQrBatch }>(
        `/api/v1/admin/reward_qr_batches/${id}/void`,
        { method: "POST" },
      ),
    proofRewardQrCard: (payload) =>
      request<AdminRewardQrProofResponse>("/api/v1/admin/reward_qr_batches/proof", {
        method: "POST",
        body: JSON.stringify({ reward_qr_batch: payload }),
      }),
    updateRewardQrBatchNote: (id, note) =>
      request<{ reward_qr_batch: AdminRewardQrBatch }>(`/api/v1/admin/reward_qr_batches/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ reward_qr_batch: { note } }),
      }),
    extendRewardQrBatch: (id, expiresOn) =>
      request<{ reward_qr_batch: AdminRewardQrBatch }>(
        `/api/v1/admin/reward_qr_batches/${id}/extend_last_day`,
        { method: "POST", body: JSON.stringify({ expires_on: expiresOn }) },
      ),
    downloadRewardQrBatchFile: (id) =>
      request<AdminRewardQrDownloadResponse>(`/api/v1/admin/reward_qr_batches/${id}/download`, {
        method: "POST",
      }),
    listPromotions: () => request<AdminPromotionsResponse>("/api/v1/admin/promotions"),
    createPromotion: (payload) =>
      request<{ promotion: AdminPromotion }>("/api/v1/admin/promotions", {
        method: "POST",
        body: JSON.stringify({ promotion: payload }),
      }),
    updatePromotion: (id, payload) =>
      request<{ promotion: AdminPromotion }>(`/api/v1/admin/promotions/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ promotion: payload }),
      }),
    deletePromotion: (id) =>
      request<{ deleted: boolean; id: number }>(`/api/v1/admin/promotions/${id}`, {
        method: "DELETE",
      }),
    listRewardItems: () => request<AdminRewardItemsResponse>("/api/v1/admin/reward_items"),
    createRewardItem: (payload) =>
      request<{ reward_item: AdminRewardItem }>("/api/v1/admin/reward_items", {
        method: "POST",
        body: JSON.stringify({ reward_item: payload }),
      }),
    updateRewardItem: (id, payload) =>
      request<{ reward_item: AdminRewardItem }>(`/api/v1/admin/reward_items/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ reward_item: payload }),
      }),
    deleteRewardItem: (id) =>
      request<{ deleted: boolean; id: number }>(`/api/v1/admin/reward_items/${id}`, {
        method: "DELETE",
      }),
    restockRewardItem: (id, change, requestKey, why) =>
      request<AdminRewardItemRestockResponse>(`/api/v1/admin/reward_items/${id}/restock`, {
        method: "POST",
        body: JSON.stringify({
          change,
          ...(requestKey ? { request_key: requestKey } : {}),
          reason: why.reason,
          ...(why.note?.trim() ? { note: why.note.trim() } : {}),
        }),
      }),
    listPickupStores: () => request<AdminPickupStoresResponse>("/api/v1/admin/pickup_stores"),
    createPickupStore: (payload) =>
      request<{ pickup_store: AdminPickupStore }>("/api/v1/admin/pickup_stores", {
        method: "POST",
        body: JSON.stringify({ pickup_store: payload }),
      }),
    updatePickupStore: (id, payload) =>
      request<{ pickup_store: AdminPickupStore }>(`/api/v1/admin/pickup_stores/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ pickup_store: payload }),
      }),
    deletePickupStore: (id) =>
      request<{ deleted: boolean; id: number }>(`/api/v1/admin/pickup_stores/${id}`, {
        method: "DELETE",
      }),
    listRewardCategories: () =>
      request<AdminRewardCategoriesResponse>("/api/v1/admin/reward_categories"),
    createRewardCategory: (payload) =>
      request<{ reward_category: AdminRewardCategory }>("/api/v1/admin/reward_categories", {
        method: "POST",
        body: JSON.stringify({ reward_category: payload }),
      }),
    updateRewardCategory: (id, payload) =>
      request<{ reward_category: AdminRewardCategory }>(`/api/v1/admin/reward_categories/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ reward_category: payload }),
      }),
    deleteRewardCategory: (id) =>
      request<{ deleted: boolean; id: number }>(`/api/v1/admin/reward_categories/${id}`, {
        method: "DELETE",
      }),
    reorderRewardCategories: (ids, expectedIds) =>
      request<AdminRewardCategoriesResponse>("/api/v1/admin/reward_categories/reorder", {
        method: "PATCH",
        body: JSON.stringify({ ids, expected_ids: expectedIds }),
      }),
    listRewardRedemptions: (filters = {}) => {
      const query = redemptionQuery(filters);
      return request<AdminRewardRedemptionsResponse>(
        `/api/v1/admin/reward_redemptions${query ? `?${query}` : ""}`,
      );
    },
    getRewardsReport: () => request<AdminRewardsReport>("/api/v1/admin/rewards_report"),
    exportMembers: ({ wholePhoneNumbers = false } = {}) =>
      requestBlob(
        `/api/v1/admin/members/export.csv${wholePhoneNumbers ? "?phones=full" : ""}`,
        "rewards-members.csv",
      ),
    getRewardRules: () => request<{ reward_rules: AdminRewardRules }>("/api/v1/admin/reward_rules"),
    updateRewardRules: (cap) =>
      request<{ reward_rules: AdminRewardRules }>("/api/v1/admin/reward_rules", {
        method: "PATCH",
        body: JSON.stringify({ reward_rules: { rewards_daily_points_cap: cap } }),
      }),
    exportRewardRedemptions: (filters = {}) => {
      const query = redemptionQuery({ ...filters, cursor: null });
      return requestBlob(
        `/api/v1/admin/reward_redemptions/export.csv${query ? `?${query}` : ""}`,
        "rewards-pickups.csv",
      );
    },
    getPickList: ({ from, to, storeId }) => {
      const params = new URLSearchParams({ from });
      if (to) params.set("to", to);
      if (storeId) params.set("store_id", String(storeId));
      return request<AdminPickListResponse>(`/api/v1/admin/reward_pick_list?${params.toString()}`);
    },
    markPickListSent: (storeId, redemptionIds, sent) =>
      request<{ changed: number; sent: boolean }>("/api/v1/admin/reward_pick_list/sent", {
        method: "POST",
        body: JSON.stringify({ store_id: storeId, redemption_ids: redemptionIds, sent }),
      }),
    cancelRewardRedemption: (id) =>
      request<{ reward_redemption: AdminRewardRedemption }>(
        `/api/v1/admin/reward_redemptions/${id}/cancel`,
        { method: "POST" },
      ),
    listDrawings: (page = 1) =>
      request<AdminDrawingsResponse>(
        `/api/v1/admin/reward_drawings${page > 1 ? `?page=${page}` : ""}`,
      ),
    drawWinners: (id, count, requestKey) =>
      request<{ drawing: AdminDrawing; replayed: boolean }>(
        `/api/v1/admin/reward_drawings/${id}/draw`,
        { method: "POST", body: JSON.stringify({ count, request_key: requestKey }) },
      ),
    redrawWinner: (winnerId, reason, note) =>
      request<{ drawing: AdminDrawing }>(
        `/api/v1/admin/reward_drawing_winners/${winnerId}/redraw`,
        {
          method: "POST",
          body: JSON.stringify(note ? { reason, note } : { reason }),
        },
      ),
    callOffDrawing: (id) =>
      request<AdminCallOffResponse>(`/api/v1/admin/reward_drawings/${id}/call_off`, {
        method: "POST",
      }),
    listCampaigns: () => request<AdminCampaignsResponse>("/api/v1/admin/email_campaigns"),
    getCampaign: (id) =>
      request<{ campaign: AdminCampaign; report: AdminCampaignReport }>(
        `/api/v1/admin/email_campaigns/${id}`,
      ),
    campaignOptions: () => request<AdminCampaignOptions>("/api/v1/admin/email_campaigns/options"),
    previewCampaign: (input) =>
      request<AdminCampaignPreview>("/api/v1/admin/email_campaigns/preview", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    previewSegment: (segment) =>
      request<AdminSegmentPreview>("/api/v1/admin/email_campaigns/segment_preview", {
        method: "POST",
        body: JSON.stringify({ segment }),
      }),
    createCampaign: (input) =>
      request<{ campaign: AdminCampaign }>("/api/v1/admin/email_campaigns", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    updateCampaign: (id, input) =>
      request<{ campaign: AdminCampaign }>(`/api/v1/admin/email_campaigns/${id}`, {
        method: "PATCH",
        body: JSON.stringify(input),
      }),
    deleteCampaign: async (id) => {
      await request<Record<string, never>>(`/api/v1/admin/email_campaigns/${id}`, {
        method: "DELETE",
      });
    },
    campaignAction: (id, action, lockVersion) =>
      request<{ campaign: AdminCampaign }>(`/api/v1/admin/email_campaigns/${id}/${action}`, {
        method: "POST",
        body: JSON.stringify(lockVersion === undefined ? {} : { lock_version: lockVersion }),
      }),
    scheduleCampaign: (id, scheduledFor) =>
      request<{ campaign: AdminCampaign }>(`/api/v1/admin/email_campaigns/${id}/schedule`, {
        method: "POST",
        body: JSON.stringify({ scheduled_for: scheduledFor }),
      }),
    testSendCampaign: (id) =>
      request<{ sent: boolean; sandboxed: boolean }>(
        `/api/v1/admin/email_campaigns/${id}/test_send`,
        { method: "POST" },
      ),
    listMemberLists: () => request<AdminMemberListsResponse>("/api/v1/admin/member_lists"),
    importMemberList: (name, csv) =>
      request<{ list: AdminMemberList }>("/api/v1/admin/member_lists", {
        method: "POST",
        body: JSON.stringify({ name, csv }),
      }),
    deleteMemberList: async (id) => {
      await request<Record<string, never>>(`/api/v1/admin/member_lists/${id}`, {
        method: "DELETE",
      });
    },
    // A POST, so a typed phone number or code never lands in a URL or an access log.
    lookupMember: (input) =>
      request<{ member: { id: string } }>("/api/v1/admin/members/lookup", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    getMember: (id) =>
      request<AdminMemberDetail>(`/api/v1/admin/members/${encodeURIComponent(id)}`),
    listMemberLedger: (id, before) =>
      request<{ ledger: AdminMemberLedgerRow[]; ledger_next: string | null }>(
        `/api/v1/admin/members/${encodeURIComponent(id)}/ledger?before=${encodeURIComponent(before)}`,
      ),
    listMemberRedemptions: (id, before) =>
      request<{ redemptions: AdminMemberRedemption[]; redemptions_next: string | null }>(
        `/api/v1/admin/members/${encodeURIComponent(id)}/redemptions?before=${encodeURIComponent(before)}`,
      ),
    adjustMemberPoints: (id, input) =>
      request<AdminMemberDetail>(`/api/v1/admin/members/${encodeURIComponent(id)}/adjust_points`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    suspendMember: (id, input) =>
      request<AdminMemberDetail>(`/api/v1/admin/members/${encodeURIComponent(id)}/suspend`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    unsuspendMember: (id) =>
      request<AdminMemberDetail>(`/api/v1/admin/members/${encodeURIComponent(id)}/unsuspend`, {
        method: "POST",
      }),
    closeMember: (id) =>
      request<{ closed: true }>(`/api/v1/admin/members/${encodeURIComponent(id)}/close`, {
        method: "POST",
      }),
    getPickupDesk: (storeId) =>
      request<PickupDeskResponse>(
        `/api/v1/admin/pickup_desk${storeId ? `?store_id=${encodeURIComponent(String(storeId))}` : ""}`,
      ),
    // A POST, so a typed phone number never lands in a URL or an access log.
    lookupPickups: (lookup) =>
      request<{ pickups: PickupDeskPickup[] }>("/api/v1/admin/pickup_desk/lookup", {
        method: "POST",
        body: JSON.stringify({
          ...(lookup.storeId ? { store_id: lookup.storeId } : {}),
          ...(lookup.phone !== undefined ? { phone: lookup.phone } : { code: lookup.code }),
        }),
      }),
    fulfillPickup: (id, input) =>
      request<PickupDeskActionResponse>(`/api/v1/admin/pickup_desk/pickups/${id}/fulfill`, {
        method: "POST",
        body: JSON.stringify({
          idempotency_key: input.idempotencyKey,
          id_checked: input.idChecked,
        }),
      }),
    markPickupNoShow: (id, input) =>
      request<PickupDeskActionResponse>(`/api/v1/admin/pickup_desk/pickups/${id}/no_show`, {
        method: "POST",
        body: JSON.stringify({
          idempotency_key: input.idempotencyKey,
          override_window: input.overrideWindow,
          ...(input.returnPoints ? { return_points: true } : {}),
        }),
      }),
    getPickupVisits: (storeId, date) => {
      const query = new URLSearchParams({ store_id: String(storeId) });
      if (date) query.set("date", date);
      return request<StoreVisitDays>(`/api/v1/admin/pickup_desk/visits?${query.toString()}`);
    },
    rebookPickup: (id, input) =>
      request<StoreVisitRebookResponse>(`/api/v1/admin/pickup_desk/pickups/${id}/rebook`, {
        method: "POST",
        body: JSON.stringify({ pickup_date: input.pickupDate, pickup_window: input.pickupWindow }),
      }),
    updateVisitRules: (input) =>
      request<{ reward_rules: AdminRewardRules }>("/api/v1/admin/reward_rules", {
        method: "PATCH",
        body: JSON.stringify({ reward_rules: input }),
      }),
  };
}

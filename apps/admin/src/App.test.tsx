// @vitest-environment jsdom
import "./test/editorDom";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminShell, App } from "./App";
import { lockScroll, scrollLockCount, unlockScroll } from "./ui";
import { AdminApiError, type AdminApiClient } from "./lib/api";
import {
  OWNER_PERMISSIONS,
  branchScope,
  EVERYWHERE,
  fixtureAssignment,
  permissionMap,
} from "./test/roleFixtures";
import type {
  AdminAnnouncement,
  AdminApplicationFormTemplate,
  AdminBranch,
  AdminCommunityInitiative,
  AdminCuratedEvent,
  AdminHistoryMilestone,
  AdminInquiry,
  AdminJobApplication,
  AdminJobPosting,
  AdminMediaAsset,
  PhotoPickerQuery,
  AdminMeResponse,
  AdminSiteSettings,
  AuditLogsResponse,
  StaffUsersListResponse,
} from "./types/admin";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

function createMockApi(overrides: Partial<AdminApiClient> = {}): AdminApiClient {
  const defaultMe: AdminMeResponse = {
    staff_user: {
      id: 1,
      clerk_user_id: "user_super_admin",
      email: "super-admin@example.test",
      full_name: "Synthetic Super Admin",
      active: true,
      status: "active",
      invited_at: null,
      mfa_required: true,
      mfa_verified_at: "2026-12-08T00:00:00Z",
      deactivated_at: null,
      roles: [fixtureAssignment("owner", { id: 1 })],
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
    mfa_required: true,
    mfa_verified: true,
    is_owner: true,
    permissions: OWNER_PERMISSIONS,
    active_owner_count: 1,
    permitted_sections: [
      "dashboard",
      "staff",
      "roles",
      "homepage",
      "site_settings",
      "audit_logs",
      "branches",
      "announcements",
      "inquiries",
      "brands",
      "history",
      "events",
      "careers",
      "applications",
      "promotions",
      "rewards_pickup",
    ],
  };

  const defaultStaffList: StaffUsersListResponse = {
    staff_users: [
      defaultMe.staff_user,
      {
        id: 2,
        clerk_user_id: null,
        email: "saipan-lead@example.test",
        full_name: "Synthetic Branch Manager",
        active: true,
        status: "invited",
        invited_at: "2026-12-08T01:00:00Z",
        mfa_required: false,
        mfa_verified_at: null,
        deactivated_at: null,
        roles: [
          fixtureAssignment("island-manager", {
            id: 2,
            branch_id: 2,
            branch_slug: "saipan-marpac",
            branch_name: "Saipan Branch",
          }),
        ],
        access_summary: {
          owner: false,
          sentences: [
            "Can edit branch profiles and hours and customer inquiries (Saipan Branch only).",
            "Can't see Current Guam, HR, Rewards pickup, admin settings or staff and roles.",
          ],
          can_edit: [],
          can_view: [],
          hidden_areas: ["current", "careers", "pickup", "admin"],
          mfa_required: false,
        },
        created_at: "2026-12-08T01:00:00Z",
        updated_at: "2026-12-08T01:00:00Z",
      },
    ],
    staff_security: {
      require_staff_mfa: false,
      updated_at: null,
      updated_by: null,
      sensitive_permissions: [
        { key: "careers.applications", label: "Applicants", noun: "applicants and résumés" },
      ],
    },
    roles: [
      {
        id: 1,
        slug: "owner",
        name: "Owner",
        description: null,
        built_in: true,
        is_owner: true,
        permissions: {},
      },
      {
        id: 3,
        slug: "current-guam-marketing",
        name: "Current Guam marketing",
        description: null,
        built_in: true,
        is_owner: false,
        permissions: { "current.events": "manage", "media.assets": "manage" },
      },
      {
        id: 5,
        slug: "island-manager",
        name: "Island manager",
        description: null,
        built_in: true,
        is_owner: false,
        permissions: { "ambros.branches": "manage", inquiries: "manage" },
      },
    ],
    catalog: {
      areas: [],
      permissions: [
        {
          key: "current.events",
          area: "current",
          label: "Current Guam events",
          scope: "global",
          levels: ["view", "manage"],
          sensitive: false,
        },
        {
          key: "media.assets",
          area: "media",
          label: "Media library",
          scope: "global",
          levels: ["view", "manage"],
          sensitive: false,
        },
        {
          key: "ambros.branches",
          area: "ambros",
          label: "Branch profiles and hours",
          scope: "branch",
          levels: ["view", "manage"],
          sensitive: false,
        },
        {
          key: "inquiries",
          area: "inquiries",
          label: "Customer inquiries",
          scope: "branch",
          levels: ["view", "manage"],
          sensitive: false,
        },
      ],
    },
    active_owner_count: 1,
    branches: [
      {
        id: 1,
        slug: "guam-hq",
        name: "Guam Headquarters",
        territory_code: "GU",
        timezone: "Pacific/Guam",
      },
      {
        id: 2,
        slug: "saipan-marpac",
        name: "Saipan Branch",
        territory_code: "MP",
        timezone: "Pacific/Guam",
      },
    ],
    pickup_stores: [
      { id: 1, slug: "guam-tamuning-central", name: "Tamuning Pickup Point", village: "Tamuning" },
    ],
  };

  const defaultAuditLogs: AuditLogsResponse = {
    audit_logs: [
      {
        id: 10,
        actor_staff_user_id: 1,
        actor_role: "super_admin",
        action: "staff.invited",
        target_type: "StaffUser",
        target_id: "2",
        metadata_json: { roles: ["branch_manager"], branch_ids: [2] },
        request_id: "req-abc-123",
        created_at: "2026-12-08T01:00:00Z",
        summary: "Synthetic Owner invited Synthetic Ops Clerk (Island manager · Saipan Branch)",
        actor: { kind: "staff", name: "Synthetic Owner", staff_user_id: 1 },
        area: { key: "staff", label: "Staff & roles" },
        automatic: false,
        known_action: true,
      },
    ],
    pagination: {
      page: 1,
      per_page: 25,
      total_count: 1,
      total_pages: 1,
    },
    filters: { people: [{ id: 1, name: "Synthetic Owner" }], areas: [] },
  };

  const defaultSiteSettings: AdminSiteSettings = {
    id: 1,
    age_gate_copy_version: 1,
    hero_eyebrow: "Est. 1949 · Guam · Saipan · Palau · American Samoa",
    hero_headline: "500 cases in 1949. All of Oceania today.",
    hero_subheadline: "Synthetic subheadline copy.",
    hero_then_label: "Tamuning · 1960s",
    hero_now_label: "Harmon · Today",
    hero_then_media_id: null,
    hero_now_media_id: null,
    responsible_drinking_notice: "21+ · Enjoy responsibly",
    current_guam_bridge_copy: "Current Guam Phase 1 bridge copy.",
    terms_markdown: "# Terms\nIARD compliance.",
    privacy_markdown: "# Privacy\nHost-only cookies.",
    applicant_privacy_notice: "Applicant records are encrypted.",
    applicant_notice_version: "2026-12-v1",
    current_terms_markdown: "# Points\nSynthetic Current Guam terms.",
    current_privacy_markdown: "# What we collect\nSynthetic Current Guam privacy.",
    current_official_rules_markdown: "# Free entry by mail\nSynthetic rules.",
    footer_greeting: "Håfa Adai!",
    updated_by_staff_user_id: 1,
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
  };

  const defaultBranches: AdminBranch[] = [
    {
      id: 1,
      slug: "guam-hq",
      name: "Ambros Inc. · Guam Headquarters",
      territory_code: "GU",
      timezone: "Pacific/Guam",
      address: "Harmon Industrial Park, Tamuning, GU 96913",
      map_url: "https://maps.google.com/?q=Harmon+Guam",
      phone: "+1 (671) 000-1949",
      contact_email: "guam-desk@example.test",
      hours_json: {
        warehouse: [{ days: "Mon – Fri", hours: "7:30 AM – 4:30 PM ChST" }],
        office: [{ days: "Mon – Fri", hours: "8:00 AM – 5:00 PM ChST" }],
      },
      external_consumer_url: null,
      external_consumer_label: null,
      crest_media_id: null,
      hero_media_id: null,
      description: "Regional headquarters.",
      sort_order: 1,
      active: true,
      service_markets: [],
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
    {
      id: 2,
      slug: "saipan-marpac",
      name: "MarPac Inc. · Saipan",
      territory_code: "MP",
      timezone: "Pacific/Guam",
      address: "Lower Base Industrial Area, Saipan, MP 96950",
      map_url: "https://maps.google.com/?q=Saipan",
      phone: "+1 (670) 000-1974",
      contact_email: "saipan-desk@example.test",
      hours_json: {
        warehouse: [{ days: "Mon – Fri", hours: "7:30 AM – 4:30 PM ChST" }],
        office: [{ days: "Mon – Fri", hours: "8:00 AM – 5:00 PM ChST" }],
      },
      external_consumer_url: "https://currentcnmi.com",
      external_consumer_label: "Visit Current CNMI",
      crest_media_id: null,
      hero_media_id: null,
      description: "Saipan island branch.",
      sort_order: 2,
      active: true,
      service_markets: [],
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
  ];

  const defaultAnnouncements: AdminAnnouncement[] = [
    {
      id: 50,
      title: "Holiday Warehouse Hours",
      body: "Closing at noon Friday.",
      cta_label: "View Hubs",
      cta_url: "/oceania",
      branch_id: null,
      branch_slug: null,
      branch_name: null,
      timezone: "Pacific/Guam",
      starts_at: "2026-12-08T00:00:00Z",
      ends_at: "2026-12-20T00:00:00Z",
      active: true,
      status: "live",
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
  ];

  const defaultInitiatives: AdminCommunityInitiative[] = [
    {
      id: 1,
      slug: "irecycle-guam",
      title: "i*recycle Guam School Program",
      metric_highlight: "11M+ Aluminum Cans Recycled",
      body: "Island school recycling program.",
      media_id: null,
      sort_order: 10,
      active: true,
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
  ];

  const defaultEvents: AdminCuratedEvent[] = [
    {
      id: 1,
      slug: "ambros-wine-soiree",
      title: "Ambros Annual Wine Soiree",
      site_scope: "ambros",
      timezone: "Pacific/Guam",
      starts_at: "2027-09-12T08:00:00Z",
      ends_at: null,
      venue: "Tumon Bay Ballroom",
      summary: "Fine wine showcase for adults 21+.",
      rules_pdf_url: null,
      partner_link_url: null,
      source_kind: "curated",
      age_gate_21: true,
      branch_id: 1,
      branch_name: "Guam Headquarters",
      media_id: null,
      is_sample: false,
      active: true,
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
  ];

  const defaultMediaAssets: AdminMediaAsset[] = [
    {
      id: 77,
      object_key: "archival/synthetic-plate-01.jpg",
      public_url: "https://media.shimizu-technology.com/archival/synthetic-plate-01.jpg",
      url: "https://media.shimizu-technology.com/archival/synthetic-plate-01.jpg",
      alt_text: "Synthetic Archival Warehouse Plate",
      license_status: "ambros_official",
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false,
      usage_scope: "archival_corporate",
      serveable_in_current_mode: true,
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
  ];

  const defaultMilestones: AdminHistoryMilestone[] = [
    {
      id: 1,
      year_label: "1950",
      era_slug: "synthetic-stop-01",
      stop_location: "Island Hub A",
      title: "Synthetic Founding Stop",
      body: "Synthetic structural milestone one.",
      media_id: null,
      media: null,
      sort_order: 10,
      active: true,
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
    {
      id: 2,
      year_label: "1980",
      era_slug: "synthetic-stop-02",
      stop_location: "Island Hub B",
      title: "Synthetic Regional Stop",
      body: "Synthetic structural milestone two.",
      media_id: null,
      media: null,
      sort_order: 20,
      active: true,
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    },
  ];

  return {
    getMe: vi.fn().mockResolvedValue(defaultMe),
    getOverview: vi.fn().mockResolvedValue({
      counts: { new_applications: 1 },
      ending_soon_days: 7,
      low_stock_at: 5,
    }),
    listStaffUsers: vi.fn().mockResolvedValue(defaultStaffList),
    reactivateStaffUser: vi.fn().mockResolvedValue({ staff_user: defaultStaffList.staff_users[1] }),
    getStaffSecuritySettings: vi
      .fn()
      .mockResolvedValue({ staff_security_settings: defaultStaffList.staff_security }),
    updateStaffSecuritySettings: vi
      .fn()
      .mockResolvedValue({ staff_security_settings: defaultStaffList.staff_security }),
    listNotificationRecipients: vi.fn().mockResolvedValue({
      recipients: [],
      branches: [],
      teams: [],
      routes: { new_inquiry: [], new_application: [] },
      problems: [],
      last_delivered_at: {},
      test_site: false,
    }),
    createNotificationRecipient: vi.fn(),
    deleteNotificationRecipient: vi.fn().mockResolvedValue({}),
    sendNotificationTest: vi.fn().mockResolvedValue({ sent: true, test_site: false }),
    listStaffRoles: vi.fn().mockResolvedValue({
      staff_roles: [],
      catalog: { areas: [], permissions: [] },
      branches: [],
      pickup_stores: [],
    }),
    createStaffRole: vi.fn(),
    updateStaffRole: vi.fn(),
    resetStaffRole: vi.fn(),
    deleteStaffRole: vi.fn(),
    previewStaffRole: vi.fn(),
    getHomepage: vi.fn().mockResolvedValue({ homepage: defaultSiteSettings }),
    updateHomepage: vi.fn().mockImplementation(async (payload) => ({
      homepage: { ...defaultSiteSettings, ...payload },
    })),
    createStaffUser: vi.fn().mockResolvedValue({ staff_user: defaultStaffList.staff_users[1] }),
    updateStaffUser: vi.fn().mockResolvedValue({ staff_user: defaultStaffList.staff_users[1] }),
    resendInvite: vi.fn().mockResolvedValue({ staff_user: defaultStaffList.staff_users[1] }),
    deactivateStaffUser: vi.fn().mockResolvedValue({
      staff_user: { ...defaultStaffList.staff_users[1], active: false, status: "deactivated" },
    }),
    listAuditLogs: vi.fn().mockResolvedValue(defaultAuditLogs),
    getSiteSettings: vi.fn().mockResolvedValue({ site_settings: defaultSiteSettings }),
    updateSiteSettings: vi.fn().mockImplementation(async (payload) => ({
      site_settings: { ...defaultSiteSettings, ...payload },
    })),
    listBranches: vi.fn().mockResolvedValue({
      branches: defaultBranches,
      can_manage_all_branches: true,
    }),
    updateBranch: vi.fn().mockImplementation(async (id, payload) => {
      const existing = defaultBranches.find((b) => b.id === id) ?? defaultBranches[0]!;
      return { branch: { ...existing, ...payload } };
    }),
    listAnnouncements: vi.fn().mockResolvedValue({
      announcements: defaultAnnouncements,
      branches: defaultStaffList.branches,
      can_manage_global: true,
    }),
    createAnnouncement: vi.fn().mockImplementation(async (payload) => ({
      announcement: {
        id: 51,
        ...payload,
        cta_label: payload.cta_label ?? null,
        cta_url: payload.cta_url ?? null,
        ends_at: payload.ends_at ?? null,
        branch_slug: payload.branch_id === 2 ? "saipan-marpac" : null,
        branch_name: payload.branch_id === 2 ? "MarPac Inc. · Saipan" : null,
        status: "live",
        created_at: "2026-12-09T00:00:00Z",
        updated_at: "2026-12-09T00:00:00Z",
      },
    })),
    updateAnnouncement: vi.fn().mockImplementation(async (id, payload) => ({
      announcement: { ...defaultAnnouncements[0]!, id, ...payload },
    })),
    deleteAnnouncement: vi.fn().mockImplementation(async (id) => ({ deleted: true, id })),
    listCommunityInitiatives: vi.fn().mockResolvedValue({
      community_initiatives: defaultInitiatives,
    }),
    createCommunityInitiative: vi.fn().mockImplementation(async (payload) => ({
      community_initiative: {
        ...defaultInitiatives[0],
        id: 2,
        ...payload,
      },
    })),
    updateCommunityInitiative: vi.fn().mockImplementation(async (id, payload) => ({
      community_initiative: {
        ...defaultInitiatives[0],
        id,
        ...payload,
      },
    })),
    deleteCommunityInitiative: vi.fn().mockResolvedValue({ deleted: true, id: 1 }),
    reorderCommunityInitiatives: vi.fn().mockImplementation(async (ids: number[]) => ({
      community_initiatives: ids.map((id, index) => ({
        ...defaultInitiatives.find((item) => item.id === id)!,
        sort_order: (index + 1) * 10,
      })),
    })),
    listCuratedEvents: vi.fn().mockResolvedValue({
      curated_events: defaultEvents,
      branches: defaultStaffList.branches,
    }),
    createCuratedEvent: vi.fn().mockImplementation(async (payload) => ({
      curated_event: {
        ...defaultEvents[0],
        id: 2,
        ...payload,
      },
    })),
    updateCuratedEvent: vi.fn().mockImplementation(async (id, payload) => ({
      curated_event: {
        ...defaultEvents[0],
        id,
        ...payload,
      },
    })),
    deleteCuratedEvent: vi.fn().mockResolvedValue({ deleted: true, id: 1 }),
    listEventCandidates: vi.fn().mockResolvedValue({
      event_candidates: [],
      counts: {},
      feed: { configured: false, web_base_url: null, last_synced_at: null },
      can_manage: false,
    }),
    promoteEventCandidate: vi.fn(),
    ignoreEventCandidate: vi.fn(),
    listOutboundClicks: vi.fn().mockResolvedValue({ outbound_clicks: [] }),
    listHistoryMilestones: vi.fn().mockResolvedValue({ history_milestones: defaultMilestones }),
    getPhotoPicker: vi.fn(async (query: PhotoPickerQuery) => ({
      slot: query.slot,
      label: "History main photo",
      options: defaultMediaAssets.map((asset) => ({
        id: asset.id,
        alt_text: asset.alt_text,
        thumb_url: asset.url,
        url: asset.url,
        focal_point: null,
        width: null,
        height: null,
        eligible: true,
        reasons: [],
      })),
      access: { manage_library: false, clear_rights: false },
    })),
    listLibraryPhotos: vi.fn(),
    getLibraryPhoto: vi.fn(),
    getMediaApprovalQueue: vi.fn().mockResolvedValue({ waiting: 0, on_records: 0 }),
    updateLibraryPhoto: vi.fn(),
    archiveLibraryPhoto: vi.fn(),
    startMediaUpload: vi.fn(),
    sendFileToStorage: vi.fn(),
    finalizeMediaUpload: vi.fn(),
    checkMediaUpload: vi.fn(),
    getMediaUpload: vi.fn(),
    getMediaUploads: vi.fn().mockResolvedValue({ media_uploads: [] }),
    createHistoryMilestone: vi.fn().mockImplementation(async (payload) => {
      const matchedMedia =
        payload.media_id != null
          ? (defaultMediaAssets.find((asset) => asset.id === payload.media_id) ?? null)
          : null;
      return {
        history_milestone: {
          id: 3,
          year_label: payload.year_label ?? "2020",
          era_slug: payload.era_slug ?? "synthetic-stop-03",
          stop_location: payload.stop_location ?? "Island Hub C",
          title: payload.title ?? "New Milestone",
          body: payload.body ?? "Story body",
          media_id: payload.media_id ?? null,
          media: matchedMedia
            ? {
                id: matchedMedia.id,
                object_key: matchedMedia.object_key,
                url: matchedMedia.url,
                alt_text: matchedMedia.alt_text,
                license_status: matchedMedia.license_status,
                usage_scope: matchedMedia.usage_scope,
              }
            : null,
          sort_order: 30,
          active: payload.active ?? true,
          created_at: "2026-12-09T00:00:00Z",
          updated_at: "2026-12-09T00:00:00Z",
        },
      };
    }),
    updateHistoryMilestone: vi.fn().mockImplementation(async (id, payload) => {
      const base = defaultMilestones.find((m) => m.id === id) ?? defaultMilestones[0]!;
      return {
        history_milestone: {
          ...base,
          id,
          ...payload,
        },
      };
    }),
    deleteHistoryMilestone: vi.fn().mockImplementation(async (id) => ({ deleted: true, id })),
    reorderHistoryMilestones: vi.fn().mockImplementation(async (ids: number[]) => ({
      history_milestones: ids.map((id, index) => ({
        ...defaultMilestones.find((item) => item.id === id)!,
        sort_order: (index + 1) * 10,
      })),
    })),
    reorderLeadershipProfiles: vi.fn().mockResolvedValue({ leadership_profiles: [] }),
    reorderContactDesks: vi.fn().mockRejectedValue(new Error("not mocked")),
    listLeadershipProfiles: vi.fn().mockResolvedValue({ leadership_profiles: [] }),
    createLeadershipProfile: vi.fn().mockRejectedValue(new Error("not mocked")),
    updateLeadershipProfile: vi.fn().mockRejectedValue(new Error("not mocked")),
    deleteLeadershipProfile: vi.fn().mockImplementation(async (id) => ({ deleted: true, id })),
    listContactDesks: vi.fn().mockResolvedValue({
      contact_desks: [],
      branches: [],
      brand_categories: [],
      can_manage_all_branches: true,
    }),
    createContactDesk: vi.fn().mockRejectedValue(new Error("not mocked")),
    updateContactDesk: vi.fn().mockRejectedValue(new Error("not mocked")),
    deleteContactDesk: vi.fn().mockImplementation(async (id) => ({ deleted: true, id })),
    listBrands: vi.fn().mockResolvedValue({
      brands: [],
      brand_categories: [
        {
          id: 1,
          slug: "beer",
          name: "Beer & Malt Beverages",
          description: null,
          regulated_category: true,
          sort_order: 10,
          active: true,
        },
        {
          id: 4,
          slug: "non-alcoholic",
          name: "Non-Alcoholic Beverages",
          description: null,
          regulated_category: false,
          sort_order: 40,
          active: true,
        },
        {
          id: 6,
          slug: "tobacco",
          name: "Tobacco (Corporate)",
          description: null,
          regulated_category: true,
          sort_order: 60,
          active: true,
        },
      ],
      branches: defaultStaffList.branches,
      service_markets: [],
      guam_date: "2026-12-09",
    }),
    createBrand: vi.fn().mockResolvedValue({ brand: {} }),
    updateBrand: vi.fn().mockResolvedValue({ brand: {} }),
    deleteBrand: vi.fn().mockImplementation(async (id) => ({ deleted: true, id })),
    listBrandCategories: vi.fn().mockResolvedValue({ brand_categories: [] }),
    updateBrandCategory: vi.fn().mockResolvedValue({ brand_category: {} }),
    listApplicationFormTemplates: vi.fn().mockResolvedValue({
      application_form_templates: [
        {
          id: 1,
          branch_id: null,
          branch_slug: null,
          branch_name: null,
          slug: "default-standard-application",
          name: "Standard Employment Application",
          description: "Default global screening template",
          fields_json: [
            {
              key: "work_authorized",
              label: "Are you legally authorized to work in this territory?",
              field_type: "yes_no",
              required: true,
            },
          ],
          active: true,
          created_at: "2026-12-09T00:00:00Z",
          updated_at: "2026-12-09T00:00:00Z",
        } satisfies AdminApplicationFormTemplate,
      ],
      branches: defaultStaffList.branches,
      can_manage_global: true,
    }),
    createApplicationFormTemplate: vi.fn().mockImplementation(async (payload) => ({
      application_form_template: {
        id: 2,
        branch_id: payload.branch_id ?? null,
        branch_slug: payload.branch_id === 2 ? "saipan-marpac" : null,
        branch_name: payload.branch_id === 2 ? "Saipan Branch" : null,
        slug: payload.slug ?? "new-template",
        name: payload.name ?? "New Template",
        description: payload.description ?? null,
        fields_json: payload.fields_json ?? [],
        active: payload.active ?? true,
        created_at: "2026-12-09T00:00:00Z",
        updated_at: "2026-12-09T00:00:00Z",
      },
    })),
    updateApplicationFormTemplate: vi.fn().mockImplementation(async (id, payload) => ({
      application_form_template: {
        id,
        branch_id: null,
        branch_slug: null,
        branch_name: null,
        slug: "default-standard-application",
        name: payload.name ?? "Updated Template",
        description: payload.description ?? null,
        fields_json: payload.fields_json ?? [],
        active: true,
        created_at: "2026-12-09T00:00:00Z",
        updated_at: "2026-12-09T00:00:00Z",
      },
    })),
    deleteApplicationFormTemplate: vi
      .fn()
      .mockImplementation(async (id) => ({ deleted: true, id })),
    listJobPostings: vi.fn().mockResolvedValue({
      job_postings: [
        {
          id: 1,
          branch_id: 1,
          branch_slug: "guam-hq",
          branch_name: "Guam Headquarters",
          application_form_template_id: 1,
          application_form_template_name: "Standard Employment Application",
          slug: "synthetic-warehouse-associate-guam",
          title: "Synthetic Warehouse Associate (Guam)",
          department: "Warehouse & Logistics",
          employment_type: "full_time",
          location_label: "Harmon Industrial Park, Guam",
          summary: "Synthetic Guam warehouse fixture.",
          responsibilities: null,
          qualifications: null,
          compensation_note: null,
          custom_fields_json: [],
          printable_pdf_url: null,
          application_pdf_url:
            "/api/v1/public/jobs/synthetic-warehouse-associate-guam/application.pdf",
          status: "open",
          published_at: "2026-12-09T00:00:00Z",
          closes_at: null,
          sort_order: 10,
          is_sample: true,
          created_at: "2026-12-09T00:00:00Z",
          updated_at: "2026-12-09T00:00:00Z",
        } satisfies AdminJobPosting,
      ],
      branches: defaultStaffList.branches,
      templates: [
        {
          id: 1,
          slug: "default-standard-application",
          name: "Standard Employment Application",
          branch_id: null,
        },
      ],
      can_manage_all_branches: true,
    }),
    createJobPosting: vi.fn().mockImplementation(async (payload) => ({
      job_posting: {
        id: 2,
        branch_id: payload.branch_id ?? 1,
        branch_slug: "guam-hq",
        branch_name: "Guam Headquarters",
        application_form_template_id: payload.application_form_template_id ?? null,
        application_form_template_name: null,
        slug: payload.slug ?? "new-job",
        title: payload.title ?? "New Job",
        department: payload.department ?? null,
        employment_type: payload.employment_type ?? "full_time",
        location_label: payload.location_label ?? null,
        summary: payload.summary ?? "Summary",
        responsibilities: null,
        qualifications: null,
        compensation_note: null,
        custom_fields_json: payload.custom_fields_json ?? [],
        printable_pdf_url: null,
        application_pdf_url: `/api/v1/public/jobs/${payload.slug ?? "new-job"}/application.pdf`,
        status: payload.status ?? "draft",
        published_at: null,
        closes_at: null,
        sort_order: 0,
        is_sample: false,
        created_at: "2026-12-09T00:00:00Z",
        updated_at: "2026-12-09T00:00:00Z",
      },
    })),
    listInquiries: vi.fn().mockResolvedValue({
      inquiries: [] as AdminInquiry[],
      branches: defaultStaffList.branches,
      assignable_staff: [{ id: 1, full_name: "Synthetic Super Admin" }],
      can_view_all_branches: true,
      meta: { page: 1, per_page: 25, total_count: 0, total_pages: 1 },
      counts: { total: 0, new: 0, assigned: 0, closed: 0, individual_team_requests: 0 },
    }),
    getInquiry: vi.fn().mockResolvedValue({
      inquiry: {
        id: 1,
        public_reference: "INQ-20261209-MOCK01",
        kind: "new_account",
        kind_label: "Open a Business Account",
        assigned_team: "sales_accounts",
        assigned_team_label: "Sales & New Accounts",
        branch_id: 1,
        branch_slug: "guam-hq",
        branch_name: "Guam Headquarters",
        contact_name: "Synthetic Contact",
        contact_email: "contact@example.test",
        contact_phone: null,
        organization_name: null,
        message: "Synthetic inquiry message.",
        details_json: {},
        attested_21_plus: false,
        is_individual_team_request: false,
        status: "new",
        assigned_to_staff_user_id: null,
        assigned_to_staff_user_name: null,
        closing_outcome: null,
        notes: [],
        is_sample: false,
        created_at: "2026-12-09T00:00:00Z",
        updated_at: "2026-12-09T00:00:00Z",
      },
    }),
    updateInquiry: vi.fn().mockImplementation(async (id, payload) => ({
      inquiry: {
        id,
        public_reference: "INQ-20261209-MOCK01",
        kind: "new_account",
        kind_label: "Open a Business Account",
        assigned_team: "sales_accounts",
        assigned_team_label: "Sales & New Accounts",
        branch_id: 1,
        branch_slug: "guam-hq",
        branch_name: "Guam Headquarters",
        contact_name: "Synthetic Contact",
        contact_email: "contact@example.test",
        contact_phone: null,
        organization_name: null,
        message: "Synthetic inquiry message.",
        details_json: {},
        attested_21_plus: false,
        is_individual_team_request: false,
        status: payload.status ?? "new",
        assigned_to_staff_user_id: payload.assigned_to_staff_user_id ?? null,
        assigned_to_staff_user_name: null,
        closing_outcome: payload.closing_outcome ?? null,
        notes: [],
        is_sample: false,
        created_at: "2026-12-09T00:00:00Z",
        updated_at: "2026-12-09T00:00:00Z",
      },
    })),
    addInquiryNote: vi.fn(),
    printInquiryHandoff: vi.fn(),
    updateJobPosting: vi.fn().mockImplementation(async (id, payload) => ({
      job_posting: {
        id,
        branch_id: 1,
        branch_slug: "guam-hq",
        branch_name: "Guam Headquarters",
        application_form_template_id: payload.application_form_template_id ?? 1,
        application_form_template_name: "Standard Employment Application",
        slug: "synthetic-warehouse-associate-guam",
        title: payload.title ?? "Synthetic Warehouse Associate (Guam)",
        department: payload.department ?? "Warehouse & Logistics",
        employment_type: payload.employment_type ?? "full_time",
        location_label: payload.location_label ?? "Harmon Industrial Park, Guam",
        summary: payload.summary ?? "Updated summary",
        responsibilities: null,
        qualifications: null,
        compensation_note: null,
        custom_fields_json: payload.custom_fields_json ?? [],
        printable_pdf_url: null,
        application_pdf_url:
          "/api/v1/public/jobs/synthetic-warehouse-associate-guam/application.pdf",
        status: payload.status ?? "open",
        published_at: "2026-12-09T00:00:00Z",
        closes_at: null,
        sort_order: 10,
        is_sample: true,
        created_at: "2026-12-09T00:00:00Z",
        updated_at: "2026-12-09T00:00:00Z",
      },
    })),
    deleteJobPosting: vi.fn().mockImplementation(async (id) => ({ deleted: true, id })),
    duplicateJobPosting: vi.fn(),
    listJobApplications: vi.fn().mockResolvedValue({
      job_applications: [
        {
          id: 100,
          public_reference: "APP-20261209-XYZ789",
          job_posting_id: 1,
          job_slug: "synthetic-warehouse-associate-guam",
          job_title: "Synthetic Warehouse Associate (Guam)",
          branch_id: 1,
          branch_slug: "guam-hq",
          branch_name: "Guam Headquarters",
          applicant_full_name: "Jordan Cruz Synthetic",
          applicant_email: "jordan-applicant@example.test",
          applicant_phone: "+1 (671) 000-0255",
          applicant_address: null,
          answers_json: [
            {
              key: "work_authorized",
              label: "Are you legally authorized to work in this territory?",
              field_type: "yes_no",
              required: true,
              answer: "yes",
            },
          ],
          consent_attested: true,
          consent_attested_at: "2026-12-09T00:00:00Z",
          privacy_notice_version: "2026-12-09-v1",
          status: "new",
          internal_notes: null,
          retain_until: "2027-12-09T00:00:00Z",
          legal_hold: false,
          legal_hold_at: null,
          legal_hold_reason: null,
          reviewed_by_staff_user_id: null,
          reviewed_by_name: null,
          created_at: "2026-12-09T00:00:00Z",
          updated_at: "2026-12-09T00:00:00Z",
        } satisfies AdminJobApplication,
      ],
      meta: {
        page: 1,
        per_page: 25,
        total_count: 1,
        total_pages: 1,
      },
    }),
    updateJobApplication: vi.fn().mockImplementation(async (id, payload) => ({
      job_application: {
        id,
        public_reference: "APP-20261209-XYZ789",
        job_posting_id: 1,
        job_slug: "synthetic-warehouse-associate-guam",
        job_title: "Synthetic Warehouse Associate (Guam)",
        branch_id: 1,
        branch_slug: "guam-hq",
        branch_name: "Guam Headquarters",
        applicant_full_name: "Jordan Cruz Synthetic",
        applicant_email: "jordan-applicant@example.test",
        applicant_phone: "+1 (671) 000-0255",
        applicant_address: null,
        answers_json: [
          {
            key: "work_authorized",
            label: "Are you legally authorized to work in this territory?",
            field_type: "yes_no",
            required: true,
            answer: "yes",
          },
        ],
        consent_attested: true,
        consent_attested_at: "2026-12-09T00:00:00Z",
        privacy_notice_version: "2026-12-09-v1",
        status: payload.status ?? "reviewing",
        internal_notes: payload.internal_notes ?? null,
        retain_until: "2027-12-09T00:00:00Z",
        legal_hold: payload.legal_hold ?? false,
        legal_hold_at: payload.legal_hold ? "2026-12-09T02:00:00Z" : null,
        legal_hold_reason: payload.legal_hold_reason ?? null,
        reviewed_by_staff_user_id: 1,
        reviewed_by_name: "Synthetic Super Admin",
        created_at: "2026-12-09T00:00:00Z",
        updated_at: "2026-12-09T02:00:00Z",
      },
    })),
    getJobApplicationDocumentDownload: vi.fn().mockResolvedValue({
      download_url: "https://private-storage.example.test/resumes/100/sample.pdf",
      expires_in: 60,
      filename: "sample-resume.pdf",
      content_type: "application/pdf",
      byte_size: 4096,
      content_disposition: 'attachment; filename="sample-resume.pdf"',
    }),
    downloadJobApplicationDocument: vi.fn().mockResolvedValue({
      blob: new Blob(["%PDF-1.4\nsample"], { type: "application/pdf" }),
      filename: "sample-resume.pdf",
      contentType: "application/pdf",
    }),
    downloadJobApplicationPdf: vi.fn().mockResolvedValue({
      blob: new Blob(["%PDF-1.4\nblank-form"], { type: "application/pdf" }),
      filename: "ambros-application-synthetic.pdf",
      contentType: "application/pdf",
    }),
    getPaperApplicationForm: vi.fn(),
    startPaperScanUpload: vi.fn(),
    createPaperApplication: vi.fn(),
    listRewardQrBatches: vi.fn().mockResolvedValue({
      reward_qr_batches: [],
      eligible_brands: [],
      limits: { codes_count: { min: 1, max: 5000 }, points_value: { min: 1, max: 1000 } },
    }),
    createRewardQrBatch: vi.fn(),
    voidRewardQrBatch: vi.fn(),
    proofRewardQrCard: vi.fn(),
    updateRewardQrBatchNote: vi.fn(),
    extendRewardQrBatch: vi.fn(),
    downloadRewardQrBatchFile: vi.fn(),
    listPromotions: vi.fn().mockResolvedValue({
      promotions: [],
      eligible_brands: [],
      hero_media_options: [],
      compliance_template: {
        version: "test",
        placeholders: [],
        mailing_address_placeholder: "[address]",
        official_rules_markdown: "Rules",
        sase_amoe_instructions: "SASE",
      },
      can_manage: true,
    }),
    createPromotion: vi.fn(),
    updatePromotion: vi.fn(),
    deletePromotion: vi.fn(),
    listRewardItems: vi.fn().mockResolvedValue({
      reward_items: [],
      eligible_brands: [],
      categories: [],
      raffle_notice: "Demo — Official Rules / AMOE required before live launch",
      can_manage: true,
    }),
    createRewardItem: vi.fn(),
    updateRewardItem: vi.fn(),
    deleteRewardItem: vi.fn(),
    restockRewardItem: vi.fn(),
    listPickupStores: vi.fn().mockResolvedValue({ pickup_stores: [], can_manage: true }),
    createPickupStore: vi.fn(),
    updatePickupStore: vi.fn(),
    deletePickupStore: vi.fn(),
    listRewardCategories: vi.fn().mockResolvedValue({ reward_categories: [], can_manage: true }),
    createRewardCategory: vi.fn(),
    updateRewardCategory: vi.fn(),
    deleteRewardCategory: vi.fn(),
    reorderRewardCategories: vi.fn(),
    listRewardRedemptions: vi.fn().mockResolvedValue({ reward_redemptions: [], can_manage: true }),
    cancelRewardRedemption: vi.fn(),
    listDrawings: vi.fn(),
    drawWinners: vi.fn(),
    redrawWinner: vi.fn(),
    callOffDrawing: vi.fn(),
    listCampaigns: vi.fn(),
    getCampaign: vi.fn(),
    campaignOptions: vi.fn(),
    previewCampaign: vi.fn(),
    previewSegment: vi.fn(),
    createCampaign: vi.fn(),
    updateCampaign: vi.fn(),
    deleteCampaign: vi.fn(),
    campaignAction: vi.fn(),
    scheduleCampaign: vi.fn(),
    testSendCampaign: vi.fn(),
    listMemberLists: vi.fn(),
    importMemberList: vi.fn(),
    deleteMemberList: vi.fn(),
    exportRewardRedemptions: vi.fn(),
    getRewardsReport: vi.fn(),
    exportMembers: vi.fn(),
    getRewardRules: vi.fn().mockResolvedValue({
      reward_rules: { rewards_daily_points_cap: null, updated_at: "2026-12-12T00:00:00Z" },
    }),
    updateRewardRules: vi.fn(),
    getPickList: vi.fn(),
    markPickListSent: vi.fn(),
    getPickupDesk: vi.fn().mockResolvedValue({
      stores: [{ id: 1, name: "Synthetic Store", village: "Tamuning", active: true }],
      store_fixed: true,
      store_id: 1,
      today: "2026-12-10",
      pending: [],
      done_today: [],
    }),
    lookupPickups: vi.fn().mockResolvedValue({ pickups: [] }),
    fulfillPickup: vi.fn(),
    markPickupNoShow: vi.fn(),
    getPickupVisits: vi.fn(),
    rebookPickup: vi.fn(),
    updateVisitRules: vi.fn(),
    lookupMember: vi.fn(),
    getMember: vi.fn(),
    listMemberLedger: vi.fn(),
    listMemberRedemptions: vi.fn(),
    adjustMemberPoints: vi.fn(),
    suspendMember: vi.fn(),
    unsuspendMember: vi.fn(),
    closeMember: vi.fn(),
    ...overrides,
  };
}

describe("apps/admin Clerk shell & RBAC views", () => {
  it("renders an explicit unconfigured state when VITE_CLERK_PUBLISHABLE_KEY is missing", () => {
    render(<App />);
    expect(screen.getByText("Staff sign-in isn't set up on this site yet")).toBeTruthy();
  });

  it("keeps the invitation instructions and lets the sign-in step supply the only title", () => {
    const api = createMockApi();
    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={false}
        api={api}
        onSignOut={vi.fn()}
        signInSlot={<h1>Sign in</h1>}
      />,
    );
    expect(screen.queryByText("Staff sign in")).toBeNull();
    expect(within(screen.getByRole("main")).getByRole("heading", { level: 1 }).textContent).toBe(
      "Sign in",
    );
    expect(screen.getByText(/Use the email address your invite was sent to/)).toBeTruthy();
    expect(api.getMe).not.toHaveBeenCalled();
  });

  it("tells uninvited staff which email they used and to sign in with the invited one (no loop)", async () => {
    const onSignOut = vi.fn();
    const api = createMockApi({
      getMe: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 403,
          error: "access_denied",
          code: "staff_not_invited",
          message: "Your account is not authorized for Ambros Staff Admin.",
        }),
      ),
    });

    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="stranger@example.test"
        api={api}
        onSignOut={onSignOut}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "This email isn't on the staff list" }),
      ).toBeTruthy();
    });
    // The wrong-email hint names the address they signed in with (slice SI1).
    expect(screen.getByTestId("auth-state-message").textContent).toContain(
      "You're signed in as stranger@example.test. Your invite was sent to a different address.",
    );
    expect(api.getMe).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Sign Out/i }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("sends the person to the MFA screen when any later request answers staff_mfa_required", async () => {
    let notify: ((error: AdminApiError) => void) | null = null;
    const unsubscribe = vi.fn();
    const api = createMockApi({
      subscribeMfaRequired: vi.fn((listener: (error: AdminApiError) => void) => {
        notify = listener;
        return unsubscribe;
      }),
    });

    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toBeTruthy();
    });
    expect(notify).not.toBeNull();

    // e.g. an Owner added a sensitive permission to this person's role mid-session.
    act(() => {
      notify!(
        new AdminApiError({
          status: 403,
          error: "mfa_required",
          code: "staff_mfa_required",
          message: "Two-step sign-in is required for your staff access.",
        }),
      );
    });
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Set up two-step sign-in" }),
      ).toBeTruthy();
    });
    expect(screen.queryByRole("heading", { level: 1, name: "Overview" })).toBeNull();

    cleanup();
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("shows the two-step setup screen in plain words, with setup, I've set it up, and Sign out", async () => {
    const onOpenMfaSetup = vi.fn();
    const onSignOut = vi.fn();
    const api = createMockApi({
      getMe: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 403,
          error: "mfa_required",
          code: "staff_mfa_required",
          message: "Multi-factor authentication is required for your staff role.",
        }),
      ),
    });

    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onOpenMfaSetup={onOpenMfaSetup}
        onSignOut={onSignOut}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Set up two-step sign-in" }),
      ).toBeTruthy();
    });
    // No developer words, and the server's own wording isn't shown.
    expect(document.body.textContent).not.toMatch(/MFA|TOTP|Clerk|Multi-factor|Super Admin/);

    fireEvent.click(screen.getByRole("button", { name: /Set up two-step sign-in/i }));
    expect(onOpenMfaSetup).toHaveBeenCalledTimes(1);

    expect(screen.getByRole("button", { name: /I've set it up/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Sign out/i }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("says the sign-in has ended (never the verifier's reason) when the API returns 401", async () => {
    const onSignOut = vi.fn();
    const api = createMockApi({
      getMe: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 401,
          error: "unauthorized",
          code: "invalid_staff_token",
          message: "Staff session token has expired",
        }),
      ),
    });

    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onSignOut={onSignOut}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Your sign-in has ended" }),
      ).toBeTruthy();
    });
    expect(document.body.textContent).not.toContain("Staff session token has expired");
    expect(screen.getByRole("button", { name: /Try again/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Sign in again/i }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("renders the API unavailable state with retry and sign-out", async () => {
    const api = createMockApi({
      getMe: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 0,
          error: "unavailable",
          code: "api_unreachable",
          message: "Unable to reach the Ambros Admin API.",
        }),
      ),
    });

    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "We can't open the staff admin right now" }),
      ).toBeTruthy();
    });
    expect(screen.getByTestId("auth-state-message").textContent).toContain(
      "You seem to be offline",
    );
    expect(screen.getByRole("button", { name: /Try again/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Sign Out/i })).toBeTruthy();
  });

  it("tells turned-off staff an Owner turned their access off, with the email shown once", async () => {
    const api = createMockApi({
      getMe: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 403,
          error: "access_denied",
          code: "staff_deactivated",
          message: "Your staff account has been deactivated.",
        }),
      ),
    });
    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="former@example.test"
        api={api}
        onSignOut={vi.fn()}
      />,
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Your staff access is turned off" }),
    ).toBeTruthy();
    expect(screen.getByTestId("auth-state-message").textContent).toContain(
      "An Owner turned off your access to the staff admin.",
    );
    expect(screen.getByTestId("auth-state-email").textContent).toBe(
      "Signed in as former@example.test",
    );
  });

  it("names the wrong email only once (in the message, not again below it)", async () => {
    const api = createMockApi({
      getMe: vi.fn().mockRejectedValue(
        new AdminApiError({
          status: 403,
          error: "access_denied",
          code: "staff_not_invited",
          message: "Your account is not authorized for Ambros Staff Admin.",
        }),
      ),
    });
    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="stranger@example.test"
        api={api}
        onSignOut={vi.fn()}
      />,
    );
    await screen.findByTestId("auth-state-message");
    expect(screen.queryByTestId("auth-state-email")).toBeNull();
    expect(document.body.textContent?.split("stranger@example.test").length).toBe(2);
  });

  it.each([
    ["staff_auth_unavailable", 503, "We can't check sign-ins right now. Try again in a minute."],
    [
      "rate_limited",
      429,
      "Too many sign-in tries from this connection. Wait a few minutes, then try again.",
    ],
  ])("words %s plainly on the unavailable screen", async (code, status, words) => {
    const api = createMockApi({
      getMe: vi.fn().mockRejectedValue(
        new AdminApiError({
          status,
          error: code === "rate_limited" ? "rate_limited" : "unavailable",
          code,
          message: "raw server words",
        }),
      ),
    });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "We can't open the staff admin right now",
      }),
    ).toBeTruthy();
    expect(screen.getByTestId("auth-state-message").textContent).toBe(words);
    expect(document.body.textContent).not.toContain("raw server words");
    expect(screen.getByRole("button", { name: /Try again/i })).toBeTruthy();
  });

  it("adds one history entry per section change, and none for re-picking the current one", async () => {
    const api = createMockApi();
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    const nav = await screen.findByRole("button", { name: "Activity log" });
    const pushState = vi.spyOn(window.history, "pushState");

    fireEvent.click(nav);
    await waitFor(() => expect(window.location.search).toContain("section=audit_logs"));
    expect(pushState).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Activity log" }));
    fireEvent.click(screen.getByRole("button", { name: "Activity log" }));
    expect(pushState).toHaveBeenCalledTimes(1);
    pushState.mockRestore();
  });

  it("renders the Owner shell with the Staff and Person screens, invites with a role, and opens the Activity log", async () => {
    const api = createMockApi();
    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onSignOut={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Staff" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1, name: "Staff" })).toBeTruthy();
      expect(screen.getByText("Synthetic Branch Manager")).toBeTruthy();
    });
    // The Owner-only "Require two-step sign-in" switch sits on the Staff screen, off by default.
    expect(
      screen.getByRole("switch", { name: "Require two-step sign-in" }).getAttribute("aria-checked"),
    ).toBe("false");
    // Fewer than two active Owners: a warning, not a block.
    expect(screen.getByTestId("owner-count-warning").textContent).toContain(
      "only one active Owner",
    );
    expect(screen.getByText("Island manager · Saipan Branch")).toBeTruthy();

    // Person screen: plain-language access, assignments, scope-drop warning.
    fireEvent.click(screen.getByRole("button", { name: "Open Synthetic Branch Manager" }));
    const person = await screen.findByRole("dialog", { name: "Person: Synthetic Branch Manager" });
    expect(within(person).getByTestId("access-summary").textContent).toContain(
      "Can edit branch profiles and hours and customer inquiries (Saipan Branch only).",
    );
    fireEvent.change(within(person).getByLabelText("Role"), { target: { value: "3" } });
    expect(within(person).getByTestId("scope-drop-warning").textContent).toContain(
      "Current Guam events, Media library",
    );
    fireEvent.click(within(person).getByRole("radio", { name: "Everywhere" }));
    expect(within(person).queryByTestId("scope-drop-warning")).toBeNull();
    fireEvent.click(within(person).getByRole("button", { name: "Save roles" }));
    await waitFor(() => {
      expect(api.updateStaffUser).toHaveBeenCalledWith(2, {
        role_assignments: [{ role_id: 3, branch_id: null, pickup_store_id: null }],
      });
    });
    fireEvent.click(within(person).getByRole("button", { name: "Close person" }));

    // Invite with the first non-Owner role by default.
    fireEvent.click(screen.getByRole("button", { name: "Invite staff" }));
    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "Synthetic Ops Clerk" },
    });
    fireEvent.change(screen.getByLabelText("Work email"), {
      target: { value: "ops@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));

    await waitFor(() => {
      expect(api.createStaffUser).toHaveBeenCalledWith({
        email: "ops@example.test",
        full_name: "Synthetic Ops Clerk",
        role_assignments: [{ role_id: 3, branch_id: null, pickup_store_id: null }],
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Activity log" }));
    await waitFor(() => {
      expect(
        screen.getByText(
          "Synthetic Owner invited Synthetic Ops Clerk (Island manager · Saipan Branch)",
        ),
      ).toBeTruthy();
    });
  });

  it("refuses editing your own roles on the Person screen", async () => {
    const api = createMockApi();
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Staff" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Staff" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open Synthetic Super Admin" }));
    const person = await screen.findByRole("dialog", { name: "Person: Synthetic Super Admin" });
    expect(within(person).getByText(/can't change your own roles/)).toBeTruthy();
    expect((within(person).getByLabelText("Role") as HTMLSelectElement).disabled).toBe(true);
    expect(within(person).queryByRole("button", { name: "Save roles" })).toBeNull();
    expect(within(person).queryByRole("button", { name: "Deactivate" })).toBeNull();
  });

  it("shows only the sections /admin/me permits for an island manager (no role names read)", async () => {
    const api = createMockApi({
      getMe: vi.fn().mockResolvedValue({
        staff_user: {
          id: 2,
          clerk_user_id: "user_branch_manager",
          email: "saipan-lead@example.test",
          full_name: "Synthetic Branch Manager",
          active: true,
          status: "active",
          invited_at: null,
          mfa_required: false,
          mfa_verified_at: null,
          deactivated_at: null,
          roles: [
            fixtureAssignment("island-manager", {
              id: 2,
              branch_id: 2,
              branch_slug: "saipan-marpac",
              branch_name: "Saipan Branch",
            }),
          ],
          created_at: "2026-12-08T01:00:00Z",
          updated_at: "2026-12-08T01:00:00Z",
        },
        mfa_required: false,
        mfa_verified: false,
        permissions: permissionMap({
          "ambros.branches": branchScope(2),
          "ambros.announcements": branchScope(2),
          "careers.jobs": branchScope(2),
        }),

        permitted_sections: ["dashboard", "branches", "careers"],
      }),
    });

    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Islands" })).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: "Careers" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Staff" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Roles" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Homepage" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Legal pages" })).toBeNull();
    expect(screen.queryByRole("button", { name: "History" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Activity log" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Community & events" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Applications" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Require two-step sign-in" })).toBeNull();
    expect(api.listStaffUsers).not.toHaveBeenCalled();
  });

  it("saves the homepage and legal copy on separate screens, each sending only its own fields", async () => {
    const api = createMockApi();
    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onSignOut={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Homepage" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Homepage" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Headline")).toBeTruthy();
    });
    expect(screen.queryByLabelText("Current Guam Age Gate Copy Version")).toBeNull();
    fireEvent.change(screen.getByLabelText("Headline"), {
      target: { value: "500 cases in 1949. Updated Oceania." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Homepage/i }));
    await waitFor(() => {
      expect(api.updateHomepage).toHaveBeenCalledWith(
        expect.objectContaining({ hero_headline: "500 cases in 1949. Updated Oceania." }),
      );
      expect(
        screen.getByText(
          "Homepage saved. Your changes show on the website within about 2 minutes. If you don't see them yet, wait a moment and refresh the page.",
        ),
      ).toBeTruthy();
    });
    const homepagePayload = (api.updateHomepage as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(homepagePayload).not.toHaveProperty("age_gate_copy_version");
    expect(homepagePayload).not.toHaveProperty("terms_markdown");

    fireEvent.click(screen.getByRole("button", { name: "Legal pages" }));
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Terms of use text" })).toBeTruthy();
    });
    expect(screen.queryByLabelText("Headline")).toBeNull();
    fireEvent.change(screen.getByLabelText("Notice"), {
      target: { value: "21+ · Enjoy responsibly, always." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save legal pages" }));

    await waitFor(() => {
      expect(api.updateSiteSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          responsible_drinking_notice: "21+ · Enjoy responsibly, always.",
        }),
      );
      expect(screen.getByText("Legal pages saved. They're on the website now.")).toBeTruthy();
    });
    const legalPayload = (api.updateSiteSettings as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(legalPayload).not.toHaveProperty("hero_headline");
    // The age check is its own confirmed action, never part of an ordinary save.
    expect(legalPayload).not.toHaveProperty("age_gate_copy_version");
  });

  it("scopes BranchesAnnouncementsView to the assigned branch for branch_manager and locks announcement scope", async () => {
    const saipanBranch: AdminBranch = {
      id: 2,
      slug: "saipan-marpac",
      name: "MarPac Inc. · Saipan",
      territory_code: "MP",
      timezone: "Pacific/Guam",
      address: "Lower Base Industrial Area, Saipan, MP 96950",
      map_url: "https://maps.google.com/?q=Saipan",
      phone: "+1 (670) 000-1974",
      contact_email: "saipan-desk@example.test",
      hours_json: {
        warehouse: [{ days: "Mon – Fri", hours: "7:30 AM – 4:30 PM ChST" }],
        office: [{ days: "Mon – Fri", hours: "8:00 AM – 5:00 PM ChST" }],
      },
      external_consumer_url: "https://currentcnmi.com",
      external_consumer_label: "Visit Current CNMI",
      crest_media_id: null,
      hero_media_id: null,
      description: "Saipan island branch.",
      sort_order: 2,
      active: true,
      service_markets: [],
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    };

    const api = createMockApi({
      getMe: vi.fn().mockResolvedValue({
        staff_user: {
          id: 2,
          clerk_user_id: "user_branch_manager",
          email: "saipan-lead@example.test",
          full_name: "Synthetic Branch Manager",
          active: true,
          status: "active",
          invited_at: null,
          mfa_required: false,
          mfa_verified_at: null,
          deactivated_at: null,
          roles: [
            fixtureAssignment("island-manager", {
              id: 2,
              branch_id: 2,
              branch_slug: "saipan-marpac",
              branch_name: "MarPac Inc. · Saipan",
            }),
          ],
          created_at: "2026-12-08T01:00:00Z",
          updated_at: "2026-12-08T01:00:00Z",
        },
        mfa_required: false,
        mfa_verified: false,
        permissions: permissionMap({
          "ambros.branches": branchScope(2),
          "ambros.announcements": branchScope(2),
          "careers.jobs": branchScope(2),
        }),
        permitted_sections: ["dashboard", "branches", "careers"],
      }),
      listBranches: vi.fn().mockResolvedValue({
        branches: [saipanBranch],
        can_manage_all_branches: false,
      }),
      listAnnouncements: vi.fn().mockResolvedValue({
        announcements: [],
        can_manage_global: false,
      }),
    });

    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Islands" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Islands" }));

    await waitFor(() => {
      expect(screen.getByTestId("branch-manager-scope-badge")).toBeTruthy();
    });

    expect(screen.getByTestId("locked-announcement-scope").textContent).toContain(
      "MarPac Inc. · Saipan",
    );
    expect(screen.queryByLabelText("Announcement Scope")).toBeNull();

    // HQ-level fields are disabled for branch_manager
    expect((screen.getByLabelText("Branch Display Name") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText("Island time zone") as HTMLSelectElement).disabled).toBe(true);

    // Active announcement timezone is visibly shown next to Starts At / Ends At (UX-05)
    expect(screen.getByTestId("announcement-starts-timezone").textContent).toBe("Pacific/Guam");
    expect(screen.getByTestId("announcement-ends-timezone").textContent).toBe("Pacific/Guam");

    fireEvent.change(screen.getByLabelText("Announcement Title"), {
      target: { value: "Saipan Will-Call Update" },
    });
    fireEvent.change(screen.getByLabelText("Announcement Message"), {
      target: { value: "Closing at 3 PM for island inventory." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Publish Announcement/i }));

    await waitFor(() => {
      expect(api.createAnnouncement).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Saipan Will-Call Update",
          branch_id: 2,
        }),
      );
      expect(
        screen.getByText("Announcement published and recorded in the audit log."),
      ).toBeTruthy();
    });
  });

  it("shows ONLY the Announcements manager for marketing (no branch editor, no listBranches call) and confirms delete inline", async () => {
    const api = createMockApi({
      getMe: vi.fn().mockResolvedValue({
        staff_user: {
          id: 3,
          clerk_user_id: "user_marketing",
          email: "marketing@example.test",
          full_name: "Synthetic Marketing Lead",
          active: true,
          status: "active",
          invited_at: null,
          mfa_required: false,
          mfa_verified_at: null,
          deactivated_at: null,
          roles: [fixtureAssignment("ambros-site-editor", { id: 3 })],
          created_at: "2026-12-08T01:00:00Z",
          updated_at: "2026-12-08T01:00:00Z",
        },
        mfa_required: false,
        mfa_verified: false,
        permissions: permissionMap({ "ambros.announcements": EVERYWHERE }),
        permitted_sections: [
          "dashboard",
          "announcements",
          "brands",
          "history",
          "events",
          "promotions",
        ],
      }),
    });

    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Announcements" })).toBeTruthy();
    });
    expect(screen.queryByRole("button", { name: "Islands" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Announcements" }));

    await waitFor(() => {
      expect(screen.getByTestId("announcements-manager-section")).toBeTruthy();
    });

    expect(screen.queryByTestId("branch-profile-section")).toBeNull();
    expect(api.listBranches).not.toHaveBeenCalled();
    expect(api.listAnnouncements).toHaveBeenCalledTimes(1);

    // Inline delete confirmation (no window.confirm)
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByText("Delete this announcement?")).toBeTruthy();
    expect(api.deleteAnnouncement).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Delete this announcement?")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(api.deleteAnnouncement).toHaveBeenCalledWith(50);
    });
  });

  it("allows super_admin or marketing to manage Community Initiatives and Curated Events", async () => {
    const api = createMockApi();
    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onSignOut={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Community & events" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Community & events" }));

    await waitFor(() => {
      expect(screen.getByText("i*recycle Guam School Program")).toBeTruthy();
    });

    // Create a new Community Initiative
    fireEvent.click(screen.getByRole("button", { name: /New Initiative/i }));
    fireEvent.change(screen.getByLabelText("Title"), {
      target: { value: "Island Beach Cleanup" },
    });
    fireEvent.change(screen.getByLabelText("Slug"), {
      target: { value: "island-beach-cleanup" },
    });
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "Monthly village beach stewardship drive." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Initiative" }));

    await waitFor(() => {
      expect(api.createCommunityInitiative).toHaveBeenCalledWith(
        expect.objectContaining({
          slug: "island-beach-cleanup",
          title: "Island Beach Cleanup",
        }),
      );
      expect(screen.getByText("Community initiative created.")).toBeTruthy();
    });

    // Switch to Curated Events tab and verify URL query param persistence (UX-05)
    fireEvent.click(screen.getByRole("tab", { name: /Curated Events/i }));
    await waitFor(() => {
      expect(screen.getByText("Ambros Annual Wine Soiree")).toBeTruthy();
    });
    expect(new URLSearchParams(window.location.search).get("tab")).toBe("events");

    // Inline edit opens directly inside the row being edited (UI-07) and preserves exact UTC timestamp
    const eventRow = screen.getByTestId("event-row-1");
    fireEvent.click(
      within(eventRow).getByRole("button", { name: /Edit Ambros Annual Wine Soiree/i }),
    );
    const inlineEditForm = within(eventRow).getByTestId("event-edit-form-1");
    expect(inlineEditForm).toBeTruthy();

    fireEvent.click(within(inlineEditForm).getByRole("button", { name: "Save Event" }));
    await waitFor(() => {
      expect(api.updateCuratedEvent).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          timezone: "Pacific/Guam",
          starts_at: "2027-09-12T08:00:00.000Z",
        }),
      );
    });

    // Inline delete confirmation (UX-01): first click asks confirmation, does not delete yet
    fireEvent.click(
      within(eventRow).getByRole("button", { name: /Delete Ambros Annual Wine Soiree/i }),
    );
    expect(within(eventRow).getByText("Delete this item?")).toBeTruthy();
    expect(api.deleteCuratedEvent).not.toHaveBeenCalled();

    fireEvent.click(within(eventRow).getByRole("button", { name: "Cancel" }));
    expect(within(eventRow).queryByText("Delete this item?")).toBeNull();

    fireEvent.click(
      within(eventRow).getByRole("button", { name: /Delete Ambros Annual Wine Soiree/i }),
    );
    fireEvent.click(within(eventRow).getByRole("button", { name: "Confirm delete" }));
    await waitFor(() => {
      expect(api.deleteCuratedEvent).toHaveBeenCalledWith(1);
    });
  });

  it("restores the Community & Events sub-tab from ?tab=events on reload and confirms initiative deletes inline", async () => {
    window.history.replaceState(null, "", "/?tab=events");
    const api = createMockApi();
    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onSignOut={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Community & events" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Community & events" }));

    await waitFor(() => {
      expect(screen.getByText("Ambros Annual Wine Soiree")).toBeTruthy();
    });
    expect(screen.getByRole("tab", { name: /Curated Events/i }).getAttribute("aria-selected")).toBe(
      "true",
    );

    // Switch back to Community Initiatives tab and verify ?tab=initiatives + inline delete confirmation
    fireEvent.click(screen.getByRole("tab", { name: /Community Initiatives/i }));
    expect(new URLSearchParams(window.location.search).get("tab")).toBe("initiatives");

    const initRow = screen.getByTestId("initiative-row-1");
    fireEvent.click(
      within(initRow).getByRole("button", { name: /Edit i\*recycle Guam School Program/i }),
    );
    expect(within(initRow).getByTestId("initiative-edit-form-1")).toBeTruthy();
    fireEvent.click(within(initRow).getByRole("button", { name: "Cancel" }));

    fireEvent.click(
      within(initRow).getByRole("button", { name: /Delete i\*recycle Guam School Program/i }),
    );
    expect(within(initRow).getByText("Delete this item?")).toBeTruthy();
    expect(api.deleteCommunityInitiative).not.toHaveBeenCalled();

    fireEvent.click(within(initRow).getByRole("button", { name: "Confirm delete" }));
    await waitFor(() => {
      expect(api.deleteCommunityInitiative).toHaveBeenCalledWith(1);
    });
  });

  it("supports the photo picker, one-click neighbor swap reordering, inline edit, and inline delete confirmation on History Milestones", async () => {
    const api = createMockApi();
    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onSignOut={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "History" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "History" }));

    await waitFor(() => {
      expect(screen.getByText("Synthetic Founding Stop")).toBeTruthy();
      expect(screen.getByText("Synthetic Regional Stop")).toBeTruthy();
    });

    // First item Move up is disabled; last item Move down is disabled
    expect(
      (
        screen.getByRole("button", {
          name: "Move Synthetic Founding Stop up",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Move Synthetic Regional Stop down",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    // One move is one request with the whole new order (no per-item PATCH loop)
    fireEvent.click(screen.getByRole("button", { name: "Move Synthetic Founding Stop down" }));
    await waitFor(() => {
      expect(api.reorderHistoryMilestones).toHaveBeenCalledWith([2, 1], [1, 2]);
    });
    expect(api.reorderHistoryMilestones).toHaveBeenCalledTimes(1);
    expect(api.updateHistoryMilestone).not.toHaveBeenCalled();

    // Create a milestone with Media Asset Picker + Clear media toggle
    fireEvent.click(screen.getByRole("button", { name: /Add Milestone/i }));
    const createForm = screen.getByTestId("create-milestone-form");
    fireEvent.change(within(createForm).getByLabelText("Year"), {
      target: { value: "2020" },
    });
    // Staff never type an era slug (the API makes one); they choose where the stop is on the map.
    expect(within(createForm).queryByLabelText(/slug/i)).toBeNull();
    fireEvent.change(within(createForm).getByLabelText("Where it is on the map"), {
      target: { value: "harmon" },
    });
    fireEvent.change(within(createForm).getByLabelText("Place"), {
      target: { value: "Island Hub C" },
    });
    fireEvent.change(within(createForm).getByLabelText("Title"), {
      target: { value: "Synthetic Modern Stop" },
    });
    fireEvent.change(within(createForm).getByLabelText("Story"), {
      target: { value: "Synthetic structural milestone three." },
    });

    // Choose the main photo with the history slot's picker, remove it, then choose it again.
    const mainPhoto = within(createForm).getByTestId("history-main-photo");
    const choose = async () => {
      fireEvent.click(within(mainPhoto).getByRole("button", { name: /Choose photo/ }));
      const dialog = await screen.findByTestId("photo-picker-dialog");
      const grid = await within(dialog).findByTestId("photo-picker-grid");
      fireEvent.click(
        within(grid).getByRole("button", { name: /Synthetic Archival Warehouse Plate/ }),
      );
      await waitFor(() => expect(screen.queryByTestId("photo-picker-dialog")).toBeNull());
    };
    await choose();
    expect(api.getPhotoPicker).toHaveBeenCalledWith(expect.objectContaining({ slot: "history" }));
    expect(within(mainPhoto).getByAltText("Synthetic Archival Warehouse Plate")).toBeTruthy();
    fireEvent.click(within(mainPhoto).getByRole("button", { name: /Remove/ }));
    expect(within(mainPhoto).queryByAltText("Synthetic Archival Warehouse Plate")).toBeNull();
    await choose();

    fireEvent.click(within(createForm).getByRole("button", { name: /Create Milestone/i }));

    await waitFor(() => {
      expect(api.createHistoryMilestone).toHaveBeenCalledWith(
        expect.objectContaining({
          year_label: "2020",
          title: "Synthetic Modern Stop",
          media_id: 77,
          map_stop: "harmon",
          big_number: null,
        }),
      );
      expect(
        (api.createHistoryMilestone as ReturnType<typeof vi.fn>).mock.calls[0]![0],
      ).not.toHaveProperty("era_slug");
      expect(screen.getByText("Synthetic Modern Stop")).toBeTruthy();
    });

    // Inline Edit opens directly inside that milestone row (UI-07)
    const rowOne = screen.getByTestId("milestone-row-1");
    fireEvent.click(within(rowOne).getByRole("button", { name: "Edit Synthetic Founding Stop" }));
    const inlineEditForm = within(rowOne).getByTestId("inline-edit-milestone-form");
    expect(inlineEditForm).toBeTruthy();

    // Validation/save error appears inline right next to Save button
    (api.updateHistoryMilestone as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AdminApiError({
        status: 422,
        error: "validation_failed",
        code: "validation_failed",
        message: "Era slug has already been taken.",
      }),
    );
    fireEvent.click(within(inlineEditForm).getByRole("button", { name: /Save Milestone/i }));
    await waitFor(() => {
      expect(within(inlineEditForm).getByTestId("milestone-form-error").textContent).toContain(
        "Era slug has already been taken.",
      );
    });
    fireEvent.click(within(inlineEditForm).getByRole("button", { name: /^Cancel$/i }));

    // Toggle active -> hidden on row 1. The answer takes a moment, as on a real connection: the
    // row's buttons wait for it (and the test with them), so a slow CI runner can't click Delete
    // while the row is still busy.
    const update = api.updateHistoryMilestone as Mock;
    const hideAnswer = update.getMockImplementation();
    update.mockImplementationOnce(async (...args: unknown[]) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return hideAnswer?.(...args);
    });
    fireEvent.click(within(rowOne).getByRole("button", { name: /Hide/i }));
    await waitFor(() => {
      expect(api.updateHistoryMilestone).toHaveBeenCalledWith(1, { active: false });
    });
    // The row is busy until the answer is in; its buttons come back then.
    await waitFor(() => {
      expect(
        (
          within(rowOne).getByRole("button", {
            name: "Delete Synthetic Founding Stop",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false);
    });

    // Inline Delete Confirmation (no window.confirm)
    fireEvent.click(within(rowOne).getByRole("button", { name: "Delete Synthetic Founding Stop" }));
    expect(api.deleteHistoryMilestone).not.toHaveBeenCalled();
    const confirmBar = within(rowOne).getByTestId("delete-confirm-1");
    expect(confirmBar.textContent).toMatch(/Delete this milestone\?/i);

    // Cancel keeps milestone
    fireEvent.click(within(confirmBar).getByRole("button", { name: /^Cancel$/i }));
    expect(within(rowOne).queryByTestId("delete-confirm-1")).toBeNull();
    expect(api.deleteHistoryMilestone).not.toHaveBeenCalled();

    // Confirm delete removes milestone
    fireEvent.click(within(rowOne).getByRole("button", { name: "Delete Synthetic Founding Stop" }));
    const confirmBarAgain = within(rowOne).getByTestId("delete-confirm-1");
    fireEvent.click(within(confirmBarAgain).getByRole("button", { name: /Confirm delete/i }));
    await waitFor(() => {
      expect(api.deleteHistoryMilestone).toHaveBeenCalledWith(1);
    });
  });

  it("moves a stop among tied sort orders with one reorder request", async () => {
    const tiedMilestones: AdminHistoryMilestone[] = [
      {
        id: 10,
        year_label: "1950",
        era_slug: "tied-stop-01",
        stop_location: "Island Hub A",
        title: "Tied Stop Alpha",
        body: "First tied stop.",
        media_id: null,
        media: null,
        sort_order: 0,
        active: true,
        created_at: "2026-12-08T00:00:00Z",
        updated_at: "2026-12-08T00:00:00Z",
      },
      {
        id: 11,
        year_label: "1980",
        era_slug: "tied-stop-02",
        stop_location: "Island Hub B",
        title: "Tied Stop Beta",
        body: "Second tied stop.",
        media_id: null,
        media: null,
        sort_order: 0,
        active: true,
        created_at: "2026-12-08T00:00:00Z",
        updated_at: "2026-12-08T00:00:00Z",
      },
    ];

    const api = createMockApi({
      listHistoryMilestones: vi.fn().mockResolvedValue({ history_milestones: tiedMilestones }),
      reorderHistoryMilestones: vi.fn().mockImplementation(async (ids: number[]) => ({
        history_milestones: ids.map((id, index) => ({
          ...tiedMilestones.find((m) => m.id === id)!,
          sort_order: (index + 1) * 10,
        })),
      })),
    });

    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onSignOut={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "History" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "History" }));

    await waitFor(() => {
      expect(screen.getByText("Tied Stop Beta")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Move Tied Stop Beta up" }));
    await waitFor(() => {
      expect(api.reorderHistoryMilestones).toHaveBeenCalledWith([11, 10], [10, 11]);
    });
    expect(api.reorderHistoryMilestones).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      const rows = screen.getAllByTestId(/^milestone-row-/).map((row) => row.dataset.testid);
      expect(rows).toEqual(["milestone-row-11", "milestone-row-10"]);
    });
  });

  it("renders CareersView with URL-persisted sub-tabs for super_admin, snapshotted Q&A + legal hold toggle, and locks branch_manager to Job Postings only", async () => {
    const api = createMockApi();
    const { unmount } = render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onSignOut={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Careers" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Careers" }));

    await waitFor(() => {
      expect(screen.getByTestId("admin-job-row-synthetic-warehouse-associate-guam")).toBeTruthy();
    });

    // Switch to Applicant Inbox tab and persist ?tab=applications
    fireEvent.click(screen.getByRole("tab", { name: "Applications" }));
    await waitFor(() => {
      expect(screen.getByTestId("admin-application-row-APP-20261209-XYZ789")).toBeTruthy();
    });
    expect(window.location.search).toContain("tab=applications");

    // Expand application inline below row and verify status-only save omits unchanged legal_hold
    fireEvent.click(screen.getByRole("button", { name: /^Open the application from/ }));
    expect(screen.getByText(/Are you legally authorized to work in this territory/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Where it stands"), {
      target: { value: "reviewing" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(api.updateJobApplication).toHaveBeenCalledWith(100, {
        status: "reviewing",
        internal_notes: null,
      });
    });

    // Now explicitly toggle legal hold + status and verify legal_hold fields ARE sent
    fireEvent.change(screen.getByLabelText("Where it stands"), {
      target: { value: "interview" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Keep this application/i }));
    fireEvent.change(screen.getByLabelText(/^Why it.s being kept/), {
      target: { value: "Compliance hold" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(api.updateJobApplication).toHaveBeenCalledWith(
        100,
        expect.objectContaining({
          status: "interview",
          legal_hold: true,
          legal_hold_reason: "Compliance hold",
        }),
      );
    });

    // Switch to Form Templates tab
    fireEvent.click(screen.getByRole("tab", { name: "Application forms" }));
    await waitFor(() => {
      expect(screen.getByTestId("admin-template-row-default-standard-application")).toBeTruthy();
    });
    unmount();

    // Branch Manager sees ONLY Job Postings (NEVER Applicant Inbox or Form Templates tabs!)
    window.history.replaceState(null, "", "/?tab=applications");
    const bmApi = createMockApi({
      getMe: vi.fn().mockResolvedValue({
        staff_user: {
          id: 2,
          clerk_user_id: "user_bm",
          email: "saipan-lead@example.test",
          full_name: "Synthetic Branch Manager",
          active: true,
          status: "active",
          invited_at: null,
          mfa_required: false,
          mfa_verified_at: null,
          deactivated_at: null,
          roles: [
            fixtureAssignment("island-manager", {
              id: 2,
              branch_id: 2,
              branch_slug: "saipan-marpac",
              branch_name: "Saipan Branch",
            }),
          ],
          created_at: "2026-12-08T01:00:00Z",
          updated_at: "2026-12-08T01:00:00Z",
        },
        mfa_required: false,
        mfa_verified: false,
        permissions: permissionMap({
          "ambros.branches": branchScope(2),
          "ambros.announcements": branchScope(2),
          "careers.jobs": branchScope(2),
        }),
        permitted_sections: ["dashboard", "branches", "careers"],
      }),
    });

    render(<AdminShell isLoaded={true} isSignedIn={true} api={bmApi} onSignOut={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Careers" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Careers" }));

    await waitFor(() => {
      expect(screen.getByTestId("branch-manager-careers-scope")).toBeTruthy();
    });
    expect(screen.queryByRole("tab", { name: "Applications" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Application forms" })).toBeNull();
    expect(bmApi.listJobApplications).not.toHaveBeenCalled();
    expect(bmApi.listApplicationFormTemplates).not.toHaveBeenCalled();
  });

  it("deep-links directly to Careers -> Applicant Inbox -> matching ref from HR alert URL, resets stale tab on sidebar switch, and paginates applications", async () => {
    window.history.replaceState(
      null,
      "",
      "/?section=careers&tab=applications&ref=APP-20261209-XYZ789",
    );
    const api = createMockApi({
      listJobApplications: vi.fn().mockImplementation(async (options) => ({
        job_applications: [
          {
            id: 100,
            public_reference: "APP-20261209-XYZ789",
            job_posting_id: 1,
            job_slug: "synthetic-warehouse-associate-guam",
            job_title: "Synthetic Warehouse Associate (Guam)",
            branch_id: 1,
            branch_slug: "guam-hq",
            branch_name: "Guam Headquarters",
            applicant_full_name: "Jordan Cruz Synthetic",
            applicant_email: "jordan-applicant@example.test",
            applicant_phone: "+1 (671) 000-0255",
            applicant_address: null,
            answers_json: [
              {
                key: "work_authorized",
                label: "Are you legally authorized to work in this territory?",
                field_type: "yes_no",
                required: true,
                answer: "yes",
              },
            ],
            consent_attested: true,
            consent_attested_at: "2026-12-09T00:00:00Z",
            privacy_notice_version: "2026-12-09-v1",
            status: "new",
            internal_notes: null,
            retain_until: "2027-12-09T00:00:00Z",
            legal_hold: false,
            legal_hold_at: null,
            legal_hold_reason: null,
            reviewed_by_staff_user_id: null,
            reviewed_by_name: null,
            created_at: "2026-12-09T00:00:00Z",
            updated_at: "2026-12-09T00:00:00Z",
          },
        ],
        meta: {
          page: options?.page ?? 1,
          per_page: options?.perPage ?? 25,
          total_count: 30,
          total_pages: 2,
        },
      })),
    });

    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        userEmail="super-admin@example.test"
        api={api}
        onSignOut={vi.fn()}
      />,
    );

    // Lands directly in Careers -> Applicant Inbox with ref filter applied and row auto-expanded!
    await waitFor(() => {
      expect(screen.getByTestId("hr-applicant-inbox")).toBeTruthy();
      expect(screen.getByText("How to reach them")).toBeTruthy();
    });
    expect(api.listJobApplications).toHaveBeenCalledWith(
      expect.objectContaining({ q: "APP-20261209-XYZ789", page: 1, perPage: 25 }),
    );

    // Pagination Next button requests page 2
    const pagination = screen.getByTestId("applications-pagination");
    expect(pagination.textContent).toContain("Page 1 of 2");
    fireEvent.click(within(pagination).getByRole("button", { name: /Next/i }));
    await waitFor(() => {
      expect(api.listJobApplications).toHaveBeenCalledWith(
        expect.objectContaining({ page: 2, perPage: 25 }),
      );
    });

    // Clicking Careers in sidebar resets stale ?tab=applications & ?ref= cleanly back to Job Postings
    fireEvent.click(screen.getByRole("button", { name: "Careers" }));
    await waitFor(() => {
      expect(screen.getByTestId("admin-job-row-synthetic-warehouse-associate-guam")).toBeTruthy();
    });
    expect(window.location.search).toBe("?section=careers");
  });

  it("opens Promotions with write controls only for staff who can manage current.promotions", async () => {
    const NONE = { all: false, branch_ids: [], pickup_store_ids: [] };
    const meFor = (role: "read-only" | "current-guam-marketing", manage: boolean) => ({
      staff_user: {
        id: 7,
        clerk_user_id: `user_${role}`,
        email: `${role}@example.test`,
        full_name: "Synthetic Promotions Staff",
        active: true,
        status: "active",
        invited_at: null,
        mfa_required: false,
        mfa_verified_at: null,
        deactivated_at: null,
        roles: [fixtureAssignment(role, { id: 7 })],
        created_at: "2026-12-08T01:00:00Z",
        updated_at: "2026-12-08T01:00:00Z",
      },
      mfa_required: false,
      mfa_verified: false,
      permissions: {
        "current.promotions": { view: EVERYWHERE, manage: manage ? EVERYWHERE : NONE },
      },
      permitted_sections: ["dashboard", "promotions"],
    });

    for (const [role, manage] of [
      ["read-only", false],
      ["current-guam-marketing", true],
    ] as const) {
      window.history.replaceState(null, "", "/?section=promotions");
      const api = createMockApi({
        getMe: vi.fn().mockResolvedValue(meFor(role, manage)),
      });
      render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
      await waitFor(() => expect(screen.getByTestId("promotions-view")).toBeTruthy());
      await waitFor(() => expect(api.listPromotions).toHaveBeenCalledTimes(1));
      if (manage) {
        expect(await screen.findByRole("form", { name: "New promotion" })).toBeTruthy();
        expect(screen.queryByTestId("promotions-view-only")).toBeNull();
      } else {
        expect(await screen.findByTestId("promotions-view-only")).toBeTruthy();
        expect(screen.queryByRole("form", { name: "New promotion" })).toBeNull();
      }
      cleanup();
    }
  });
});

describe("admin shell: grouped sidebar, one name per screen, Overview tasks (slice 1e)", () => {
  function ownerMe(extra: Partial<AdminMeResponse> = {}): AdminMeResponse {
    return {
      staff_user: {
        id: 1,
        clerk_user_id: "user_owner",
        email: "owner@example.test",
        full_name: "Synthetic Owner",
        active: true,
        status: "active",
        invited_at: null,
        mfa_required: false,
        mfa_verified_at: null,
        deactivated_at: null,
        roles: [fixtureAssignment("owner", { id: 1 })],
        created_at: "2026-12-08T00:00:00Z",
        updated_at: "2026-12-08T00:00:00Z",
      },
      mfa_required: false,
      mfa_verified: true,
      is_owner: true,
      permissions: OWNER_PERMISSIONS,
      active_owner_count: 2,
      permitted_sections: [
        "dashboard",
        "staff",
        "roles",
        "homepage",
        "site_settings",
        "audit_logs",
        "branches",
        "announcements",
        "inquiries",
        "brands",
        "history",
        "leadership",
        "contact_desks",
        "events",
        "this_week",
        "careers",
        "applications",
        "promotions",
        "rewards_qr",
        "rewards_shop",
        "rewards_pickup",
      ],
      ...extra,
    };
  }

  function sidebar() {
    return within(screen.getByRole("navigation", { name: "Admin sections" }));
  }

  it("groups the Owner's sidebar under plain headings, Settings last, Rewards pickup under Rewards", async () => {
    const api = createMockApi({ getMe: vi.fn().mockResolvedValue(ownerMe()) });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 1, name: "Overview" });

    const headings = sidebar()
      .getAllByTestId("nav-group-heading")
      .map((h) => h.textContent);
    expect(headings).toEqual([
      "Ambros website",
      "Islands & announcements",
      "Current Guam",
      "Rewards",
      "Inquiries & careers",
      "Settings",
    ]);
    const rows = sidebar()
      .getAllByRole("button")
      .filter((b) => b.hasAttribute("data-nav-item"))
      .map((b) => b.textContent);
    expect(rows).toEqual([
      "Overview",
      "Homepage",
      "Brands",
      "History",
      "Leadership",
      "Community & events",
      "Islands",
      "Announcements",
      "Contact desks",
      "This Week",
      "Promotions",
      "QR cards",
      "Rewards shop",
      "Rewards pickup",
      "Inquiries",
      "Careers",
      "Staff",
      "Roles",
      "Legal pages",
      "Activity log",
    ]);
    expect(screen.queryByTestId("test-site-label")).toBeNull();

    // Settings folds away, and stays folded next time.
    fireEvent.click(sidebar().getByRole("button", { name: "Settings" }));
    expect(sidebar().queryByRole("button", { name: "Staff" })).toBeNull();
    expect(window.localStorage.getItem("ambros-admin.settings-open")).toBe("0");
    fireEvent.click(sidebar().getByRole("button", { name: "Settings" }));
    expect(sidebar().getByRole("button", { name: "Staff" })).toBeTruthy();
  });

  it("gives every screen one h1, the same words as its sidebar row", async () => {
    const api = createMockApi({ getMe: vi.fn().mockResolvedValue(ownerMe()) });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 1, name: "Overview" });
    const labels = sidebar()
      .getAllByRole("button")
      .filter((b) => b.hasAttribute("data-nav-item"))
      .map((b) => b.textContent ?? "");
    for (const label of labels) {
      fireEvent.click(sidebar().getByRole("button", { name: label }));
      await waitFor(() => {
        const h1s = screen.getAllByRole("heading", { level: 1 });
        expect(h1s.map((h) => h.textContent)).toEqual([label]);
      });
      expect(sidebar().getByRole("button", { name: label }).getAttribute("aria-current")).toBe(
        "page",
      );
    }
    // Opens every screen in turn (20 of them), so it gets more than the default 5 seconds.
  }, 20_000);

  it("hides group headings with nothing in them", async () => {
    const api = createMockApi({
      getMe: vi.fn().mockResolvedValue(
        ownerMe({
          is_owner: false,
          permissions: permissionMap({ inquiries: EVERYWHERE }),
          permitted_sections: ["dashboard", "inquiries"],
        }),
      ),
    });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 1, name: "Overview" });
    expect(
      sidebar()
        .getAllByTestId("nav-group-heading")
        .map((h) => h.textContent),
    ).toEqual(["Inquiries & careers"]);
  });

  it("opens Announcements in one click from the Overview, and shows the counts from one request", async () => {
    const api = createMockApi({
      getMe: vi.fn().mockResolvedValue(ownerMe()),
      getOverview: vi.fn().mockResolvedValue({
        counts: {
          new_inquiries: 3,
          new_applications: 0,
          pickups_today: 2,
          announcements_ending_soon: 1,
          low_stock_items: 4,
          photos_to_clear: 5,
        },
        ending_soon_days: 7,
        low_stock_at: 5,
      }),
    });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 2, name: "What do you want to do?" });
    expect(screen.getByTestId("signed-in-as").textContent).toBe(
      "You're signed in as Synthetic Owner (Owner).",
    );
    expect((await screen.findByTestId("inquiries-count")).textContent).toBe("3 new");
    expect(screen.getByTestId("rewards_pickup-count").textContent).toBe("2 due today");
    expect(screen.getByTestId("announcements-count").textContent).toBe("1 ending within a week");
    // Zero shows no badge; the tiles no longer fetch whole lists.
    expect(screen.queryByTestId("applications-count")).toBeNull();
    expect(api.getOverview).toHaveBeenCalledTimes(1);
    expect(api.listInquiries).not.toHaveBeenCalled();
    expect(api.listJobApplications).not.toHaveBeenCalled();
    expect(screen.queryByText(/Phase 2|upcoming/i)).toBeNull();
    expect(document.querySelector('[data-task="rewards_pickup"]')).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Post an announcement/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Announcements" })).toBeTruthy();
    expect(window.location.search).toContain("section=announcements");
  });

  it.each([
    ["the Needs you now line", "2 HåfaPass events to review"],
    ["the This week tile", /^Pick this week's events/],
  ])(
    "opens the waiting HåfaPass queue from %s, even after This week was left on Ignored",
    async (_from, name) => {
      // Staff looked at Ignored on This week, then came back to the Overview: the address still
      // carries queue=ignored.
      window.history.replaceState(null, "", "/?section=dashboard&queue=ignored");
      const counts = { events_to_review: 2 };
      const api = createMockApi({
        getMe: vi.fn().mockResolvedValue(ownerMe()),
        getOverview: vi
          .fn()
          .mockResolvedValue({ counts, needs: counts, ending_soon_days: 7, low_stock_at: 5 }),
      });
      render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
      await screen.findByTestId("needs-you-now");

      fireEvent.click(screen.getByRole("button", { name }));
      expect(await screen.findByRole("heading", { level: 1, name: "This Week" })).toBeTruthy();
      await waitFor(() => expect(api.listEventCandidates).toHaveBeenCalled());
      expect(api.listEventCandidates).toHaveBeenLastCalledWith("candidate");
      expect(api.listEventCandidates).not.toHaveBeenCalledWith("ignored");
      expect(window.location.search).not.toContain("queue=ignored");
    },
  );

  it("gives the people who approve photos an 'Approve photos' tile that opens Photos on Waiting for approval", async () => {
    window.history.replaceState(null, "", "/");
    const access = {
      view_library: true,
      manage_library: true,
      clear_rights: true,
      can_upload: true,
      upload_slots: [],
      places: [],
    };
    const api = createMockApi({
      getMe: vi
        .fn()
        .mockResolvedValue(
          ownerMe({ permitted_sections: [...ownerMe().permitted_sections, "media"] }),
        ),
      getOverview: vi.fn().mockResolvedValue({
        counts: { photos_to_clear: 5 },
        ending_soon_days: 7,
        low_stock_at: 5,
      }),
      listLibraryPhotos: vi.fn().mockResolvedValue({
        media_assets: [],
        meta: { page: 1, per_page: 24, total: 0 },
        access,
      }),
    });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    expect((await screen.findByTestId("photos_to_clear-count")).textContent).toBe("5 waiting");
    // The plain Photos tile is still there too.
    expect(document.querySelector('[data-task="media"]')).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Approve photos for the live site/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Photos" })).toBeTruthy();
    await waitFor(() =>
      expect(api.listLibraryPhotos).toHaveBeenCalledWith(
        expect.objectContaining({ status: "not_cleared" }),
      ),
    );
    expect((screen.getByLabelText("Status") as HTMLSelectElement).value).toBe("not_cleared");
    // Used once: the address no longer carries it, so Photos later starts unfiltered.
    expect(window.location.search).toContain("section=media");
    expect(window.location.search).not.toContain("status=");
  });

  it("keeps the 'Approve photos' tile from people who can't approve photos", async () => {
    const api = createMockApi({
      getMe: vi.fn().mockResolvedValue(
        ownerMe({
          is_owner: false,
          permitted_sections: ["dashboard", "media"],
          permissions: permissionMap({ "media.assets": EVERYWHERE }),
        }),
      ),
      getOverview: vi.fn().mockResolvedValue({ counts: {}, ending_soon_days: 7, low_stock_at: 5 }),
    });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 2, name: "What do you want to do?" });
    expect(document.querySelector('[data-task="media"]')).not.toBeNull();
    expect(document.querySelector('[data-task="photos_to_clear"]')).toBeNull();
  });

  it("gives pickup-only staff a 'Look up a pickup' tile, and a pickup link opens the desk", async () => {
    const pickupMe = ownerMe({
      is_owner: false,
      staff_user: {
        ...ownerMe().staff_user,
        full_name: "Synthetic Pickup Clerk",
        roles: [fixtureAssignment("pickup-staff", { id: 7 })],
      },
      permissions: permissionMap({ "pickup.fulfill": EVERYWHERE }),
      permitted_sections: ["dashboard", "rewards_pickup"],
    });

    window.history.replaceState(null, "", "/?section=rewards_pickup");
    const linked = createMockApi({ getMe: vi.fn().mockResolvedValue(pickupMe) });
    const first = render(
      <AdminShell isLoaded={true} isSignedIn={true} api={linked} onSignOut={vi.fn()} />,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Rewards pickup" })).toBeTruthy();
    expect(
      sidebar().getByRole("button", { name: "Rewards pickup" }).getAttribute("aria-current"),
    ).toBe("page");
    first.unmount();

    window.history.replaceState(null, "", "/");
    const api = createMockApi({ getMe: vi.fn().mockResolvedValue(pickupMe) });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 1, name: "Overview" });
    expect(screen.queryByText("Nothing to do here yet.")).toBeNull();
    expect(
      sidebar()
        .getAllByTestId("nav-group-heading")
        .map((h) => h.textContent),
    ).toEqual(["Rewards"]);
    fireEvent.click(screen.getByRole("button", { name: /^Look up a pickup/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Rewards pickup" })).toBeTruthy();
    expect(window.location.search).toContain("section=rewards_pickup");
  });

  it("labels the test site only when the API runs in preview mode", async () => {
    const api = createMockApi({
      getMe: vi.fn().mockResolvedValue(ownerMe({ platform_mode: "preview" })),
    });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 1, name: "Overview" });
    expect(screen.getAllByTestId("test-site-label")[0]!.textContent).toBe("Test site");
    cleanup();

    render(
      <AdminShell
        isLoaded={true}
        isSignedIn={true}
        api={createMockApi({
          getMe: vi.fn().mockResolvedValue(ownerMe({ platform_mode: "production" })),
        })}
        onSignOut={vi.fn()}
      />,
    );
    await screen.findByRole("heading", { level: 1, name: "Overview" });
    expect(screen.queryByTestId("test-site-label")).toBeNull();
  });

  it("moves Back and Forward between screens, and a screen's filters come back with it", async () => {
    const api = createMockApi({ getMe: vi.fn().mockResolvedValue(ownerMe()) });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 1, name: "Overview" });

    fireEvent.click(sidebar().getByRole("button", { name: "Activity log" }));
    await screen.findByRole("heading", { level: 1, name: "Activity log" });
    // A filter lives in the URL of the Activity log entry.
    window.history.replaceState(null, "", "/?section=audit_logs&area=staff");
    fireEvent.click(sidebar().getByRole("button", { name: "Brands" }));
    await screen.findByRole("heading", { level: 1, name: "Brands" });
    expect(window.location.search).not.toContain("area=staff");

    act(() => {
      window.history.back();
    });
    await screen.findByRole("heading", { level: 1, name: "Activity log" });
    expect(window.location.search).toContain("area=staff");

    act(() => {
      window.history.forward();
    });
    await screen.findByRole("heading", { level: 1, name: "Brands" });
  });

  it("phone menu: focus moves in, Tab stays inside, the page can't scroll, Escape returns focus", async () => {
    const api = createMockApi({ getMe: vi.fn().mockResolvedValue(ownerMe()) });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 1, name: "Overview" });
    const menu = screen.getByRole("button", { name: "Menu" });
    menu.focus();
    fireEvent.click(menu);

    const drawer = await screen.findByRole("dialog", { name: "Menu" });
    // Pinned in place: iOS ignores overflow: hidden alone.
    expect(document.body.style.position).toBe("fixed");
    expect(document.body.style.overflow).toBe("hidden");
    // Nothing outside the menu can be reached, the skip link included.
    expect(screen.queryByRole("link", { name: "Skip to main content" })).toBeNull();
    // Focus lands on the current screen's row.
    expect(document.activeElement?.textContent).toBe("Overview");
    expect(drawer.contains(document.activeElement)).toBe(true);

    // Tab from the last control wraps to the first; Shift+Tab from the first wraps to the last.
    const signOut = within(drawer).getByRole("button", { name: "Sign out" });
    signOut.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(within(drawer).getByRole("button", { name: "Close menu" }));
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(signOut);

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Menu" })).toBeNull());
    expect(document.body.style.overflow).toBe("");
    expect(document.body.style.position).toBe("");
    expect(document.activeElement).toBe(menu);
    expect(screen.getByRole("link", { name: "Skip to main content" })).toBeTruthy();
  });

  it("lets someone fold Settings while on a Settings screen, and unfolds it when they open another", async () => {
    window.localStorage.removeItem("ambros-admin.settings-open");
    window.history.replaceState(null, "", "/?section=staff");
    const api = createMockApi({ getMe: vi.fn().mockResolvedValue(ownerMe()) });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 1, name: "Staff" });
    const toggle = sidebar().getByRole("button", { name: "Settings" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(sidebar().queryByRole("button", { name: "Staff" })).toBeNull();
    fireEvent.click(toggle);
    expect(sidebar().getByRole("button", { name: "Staff" })).toBeTruthy();
    fireEvent.click(toggle);
    expect(sidebar().queryByRole("button", { name: "Roles" })).toBeNull();

    // Opening Roles from the Overview shows its row again.
    fireEvent.click(sidebar().getByRole("button", { name: "Overview" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Change what a role can do/ }));
    await screen.findByRole("heading", { level: 1, name: "Roles" });
    expect(sidebar().getByRole("button", { name: "Roles" }).getAttribute("aria-current")).toBe(
      "page",
    );
    window.localStorage.removeItem("ambros-admin.settings-open");
  });

  it("marks Overview as current when Back lands on a screen that can't open", async () => {
    const withoutPickup = ownerMe().permitted_sections.filter((id) => id !== "rewards_pickup");
    const api = createMockApi({
      getMe: vi.fn().mockResolvedValue(ownerMe({ permitted_sections: withoutPickup })),
    });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 1, name: "Overview" });
    act(() => {
      window.history.pushState(null, "", "/?section=rewards_pickup");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Overview" })).toBeTruthy();
    expect(sidebar().getByRole("button", { name: "Overview" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  it("uses look-only wording for staff who can only view, and never asks for counts they can't see", async () => {
    const VIEW = { all: true, branch_ids: [], pickup_store_ids: [] };
    const NONE = { all: false, branch_ids: [], pickup_store_ids: [] };
    const api = createMockApi({
      getMe: vi.fn().mockResolvedValue(
        ownerMe({
          is_owner: false,
          permissions: {
            "ambros.events": { view: VIEW, manage: NONE },
            "current.rewards_catalog": { view: VIEW, manage: NONE },
          },
          permitted_sections: ["dashboard", "events", "rewards_shop"],
        }),
      ),
    });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 2, name: "What do you want to do?" });
    const tiles = within(screen.getByTestId("task-tiles"));
    expect(tiles.getByRole("button", { name: /^See events and community programs/ })).toBeTruthy();
    expect(tiles.getByRole("button", { name: /^See the rewards shop/ })).toBeTruthy();
    expect(tiles.queryByRole("button", { name: /^Add an event/ })).toBeNull();
    expect(tiles.queryByRole("button", { name: /^Update the rewards shop/ })).toBeNull();
    expect(api.listInquiries).not.toHaveBeenCalled();
    expect(api.listJobApplications).not.toHaveBeenCalled();
  });

  it("gives applicant-only staff the Applications tile with its count, and no job-post tile", async () => {
    const api = createMockApi({
      getMe: vi.fn().mockResolvedValue(
        ownerMe({
          is_owner: false,
          permissions: permissionMap({ "careers.applications": EVERYWHERE }),
          permitted_sections: ["dashboard", "careers", "applications"],
        }),
      ),
    });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    expect((await screen.findByTestId("applications-count")).textContent).toBe("1 new");
    expect(api.getOverview).toHaveBeenCalledTimes(1);
    expect(api.listJobApplications).not.toHaveBeenCalled();
    expect(api.listInquiries).not.toHaveBeenCalled();
    expect(document.querySelector('[data-task="careers"]')).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Review applications/ }));
    await screen.findByRole("heading", { level: 1, name: "Careers" });
    expect(window.location.search).toContain("section=applications");
  });

  it("picking a screen in the phone menu starts it at the top and doesn't bounce focus to Menu", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    Object.defineProperty(window, "scrollY", { value: 500, configurable: true });
    const api = createMockApi({ getMe: vi.fn().mockResolvedValue(ownerMe()) });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 1, name: "Overview" });
    const menu = screen.getByRole("button", { name: "Menu" });
    fireEvent.click(menu);
    const drawer = await screen.findByRole("dialog", { name: "Menu" });
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true }); // pinned
    fireEvent.click(within(drawer).getByRole("button", { name: "Brands" }));
    await screen.findByRole("heading", { level: 1, name: "Brands" });
    expect(scrollTo).not.toHaveBeenCalledWith(0, 500);
    expect(document.activeElement).not.toBe(menu);
    expect(document.body.style.position).toBe("");
    Reflect.deleteProperty(window, "scrollY");
    scrollTo.mockRestore();
  });

  it("Back while a dialog is open leaves the new screen where it is", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    window.history.replaceState(null, "", "/?section=staff");
    const api = createMockApi({ getMe: vi.fn().mockResolvedValue(ownerMe()) });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 1, name: "Staff" });
    Object.defineProperty(window, "scrollY", { value: 650, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: "Invite staff" }));
    await screen.findByRole("dialog", { name: "Invite a staff member" });
    expect(document.body.style.position).toBe("fixed");
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });

    act(() => {
      window.history.pushState(null, "", "/?section=brands");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await screen.findByRole("heading", { level: 1, name: "Brands" });
    expect(screen.queryByRole("dialog", { name: "Invite a staff member" })).toBeNull();
    expect(document.body.style.position).toBe("");
    expect(scrollTo).not.toHaveBeenCalledWith(0, 650);
    Reflect.deleteProperty(window, "scrollY");
    scrollTo.mockRestore();
  });

  it("phone menu leaves Escape and focus to a dialog stacked above it", async () => {
    const api = createMockApi({ getMe: vi.fn().mockResolvedValue(ownerMe()) });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={vi.fn()} />);
    await screen.findByRole("heading", { level: 1, name: "Overview" });
    const menu = screen.getByRole("button", { name: "Menu" });
    fireEvent.click(menu);
    const drawer = await screen.findByRole("dialog", { name: "Menu" });

    // A dialog opens above the menu (it takes its own lock and focus).
    lockScroll();
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    elsewhere.focus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Menu" })).toBeTruthy();

    // The menu closes while the dialog is still open: focus stays in the dialog.
    fireEvent.click(within(drawer).getByRole("button", { name: "Close menu" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Menu" })).toBeNull());
    expect(document.activeElement).toBe(elsewhere);
    unlockScroll();
    expect(scrollLockCount()).toBe(0);
    elsewhere.remove();
  });

  it("signing out from the phone menu unpins the page without scrolling back or refocusing Menu", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    Object.defineProperty(window, "scrollY", { value: 480, configurable: true });
    const onSignOut = vi.fn();
    const api = createMockApi({ getMe: vi.fn().mockResolvedValue(ownerMe()) });
    render(<AdminShell isLoaded={true} isSignedIn={true} api={api} onSignOut={onSignOut} />);
    await screen.findByRole("heading", { level: 1, name: "Overview" });
    const menu = screen.getByRole("button", { name: "Menu" });
    fireEvent.click(menu);
    const drawer = await screen.findByRole("dialog", { name: "Menu" });
    expect(document.body.style.position).toBe("fixed");
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true }); // pinned

    fireEvent.click(within(drawer).getByRole("button", { name: "Sign out" }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Menu" })).toBeNull());
    expect(document.body.style.position).toBe("");
    expect(scrollTo).not.toHaveBeenCalledWith(0, 480);
    expect(document.activeElement).not.toBe(menu);
    Reflect.deleteProperty(window, "scrollY");
    scrollTo.mockRestore();
  });
});

describe("Back with an event editor holding unsaved changes (W1)", () => {
  async function openDirtyEventEditor() {
    window.history.replaceState(null, "", "/?section=events&tab=events");
    render(
      <AdminShell isLoaded={true} isSignedIn={true} api={createMockApi()} onSignOut={vi.fn()} />,
    );
    const row = await screen.findByTestId("event-row-1");
    fireEvent.click(within(row).getByRole("button", { name: /Edit Ambros Annual Wine Soiree/ }));
    const form = screen.getByTestId("event-edit-form-1");
    fireEvent.change(within(form).getByLabelText(/Event Title/), {
      target: { value: "Typed but not saved" },
    });
    return form;
  }

  function eventsTabSelected() {
    return screen.getByRole("tab", { name: /Curated Events/ }).getAttribute("aria-selected");
  }

  it("Back to another screen: the shell asks, and Keep editing leaves the editor on its tab", async () => {
    const form = await openDirtyEventEditor();
    act(() => {
      window.history.pushState(null, "", "/?section=dashboard");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    const prompt = await screen.findByRole("alertdialog");
    expect(prompt.textContent).toContain("Your changes on this screen haven't been saved.");
    fireEvent.click(within(prompt).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    expect(screen.getByRole("heading", { level: 1, name: "Community & events" })).toBeTruthy();
    expect(eventsTabSelected()).toBe("true");
    expect(screen.getByTestId("event-edit-form-1")).toBe(form);
    expect((within(form).getByLabelText(/Event Title/) as HTMLInputElement).value).toBe(
      "Typed but not saved",
    );
  });

  it("Back to the Initiatives tab of the same screen keeps the dirty editor in view", async () => {
    const form = await openDirtyEventEditor();
    act(() => {
      window.history.pushState(null, "", "/?section=events&tab=initiatives");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(eventsTabSelected()).toBe("true");
    expect(screen.getByTestId("event-edit-form-1")).toBe(form);
    // The address follows the tab on view.
    expect(new URLSearchParams(window.location.search).get("tab")).toBe("events");
  });

  it("Back while the screen's own question is open shows only the shell's question", async () => {
    const form = await openDirtyEventEditor();
    fireEvent.click(screen.getByRole("tab", { name: /Community Initiatives/ }));
    const local = await screen.findByRole("alertdialog");
    expect(local.textContent).toContain("Your changes to this event haven't been saved.");

    act(() => {
      window.history.pushState(null, "", "/?section=dashboard");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() => expect(screen.getAllByRole("alertdialog")).toHaveLength(1));
    const prompt = screen.getByRole("alertdialog");
    expect(prompt.textContent).toContain("Your changes on this screen haven't been saved.");

    fireEvent.click(within(prompt).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(eventsTabSelected()).toBe("true");
    expect(screen.getByTestId("event-edit-form-1")).toBe(form);
  });
});

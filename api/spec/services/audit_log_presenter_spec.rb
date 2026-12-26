require "rails_helper"

# The Activity log's sentences (admin UX slice 1c). Every action the API records has a template and
# an example here; an action without one reads "Someone made a change in <area>". Names are looked
# up at read time and never written to the stored metadata.
RSpec.describe AuditLogPresenter do
  let!(:actor) { staff_with_roles!("owner").tap { |user| user.update!(full_name: "Sam Example") } }
  let!(:person) { staff_with_roles!("read-only").tap { |user| user.update!(full_name: "Test Person") } }
  let!(:assignee) { staff_with_roles!("inquiries-desk").tap { |user| user.update!(full_name: "Ana Example") } }
  let!(:saipan) { Branch.create!(slug: "spec-saipan", name: "Saipan Branch", territory_code: "MP", timezone: "Pacific/Saipan") }
  let!(:beer) do
    BrandCategory.find_or_create_by!(slug: "beer") do |category|
      category.name = "Synthetic beer"
      category.regulated_category = true
      category.sort_order = 10
    end
  end
  let!(:lager) { Brand.create!(brand_category: beer, slug: "island-lager", name: "Island Lager") }
  let!(:announcement) do
    Announcement.create!(title: "Holiday hours", body: "Closed on the 25th.", timezone: "Pacific/Saipan",
                         starts_at: Time.current, branch: saipan, active: true)
  end
  let!(:photo) do
    MediaAsset.create!(object_key: "media/2026/spec-harmon-large.webp", alt_text: "Harmon warehouse",
                       license_status: "licensed", usage_scope: "open_corporate")
  end
  let(:island_manager) { StaffRoleDefaults.role!("island-manager") }
  let(:hr) { StaffRoleDefaults.role!("hr") }

  def assignment(role, branch: nil)
    { "role_slug" => role.slug, "role_label" => role.name, "scope" => branch ? "branch" : "all",
      "branch_id" => branch&.id, "pickup_store_id" => nil }
  end

  def record!(action, target_type:, target_id:, metadata: {}, by: :staff)
    actor_user = by == :staff ? actor : nil
    role = { staff: nil, system: "system", member: "consumer" }.fetch(by)
    AuditLog.record!(actor: actor_user, actor_role: role, action: action, target_type: target_type,
                     target_id: target_id, metadata: metadata, request_id: "req-#{SecureRandom.hex(4)}")
  end

  def sentence_for(log)
    described_class.present([ log ]).first[:summary]
  end

  # One example per recorded action: [target_type, target_id, metadata, by, expected sentence].
  # Targets that no longer exist use the ids 999_001 and up.
  def examples
    {
      "reward_import.import.failed" => [ "RewardImport", "batch", {}, :staff, "Sam Example stopped a Rewards import before it finished" ],
      "reward_import.import.started" => [ "RewardImport", "batch", {}, :staff, "Sam Example started a Rewards import" ],
      "reward_import.import" => [ "RewardImport", "batch", {}, :staff, "Sam Example finished a Rewards import" ],
      "reward_import.rollback.failed" => [ "RewardImport", "batch", {}, :staff, "Sam Example stopped a Rewards import reversal before it finished" ],
      "reward_import.rollback.started" => [ "RewardImport", "batch", {}, :staff, "Sam Example started reversing a Rewards import" ],
      "reward_import.rollback" => [ "RewardImport", "batch", {}, :staff, "Sam Example finished a Rewards import reversal" ],
      "staff.invited" => [ "StaffUser", person.id, { assignments: [ assignment(island_manager, branch: saipan) ], clerk_invitation_dispatched: true }, :staff,
                           "Sam Example invited Test Person (Island manager · Saipan Branch)" ],
      "staff.invite_resent" => [ "StaffUser", person.id, { clerk_invitation_dispatched: true }, :staff,
                                 "Sam Example resent the sign-in invite to Test Person" ],
      "staff.invite_failed" => [ "StaffUser", 999_001, { resend: false, staff_record_removed: true }, :staff,
                                 "The sign-in invite to a new staff member couldn't be sent, so their account was removed" ],
      "staff.updated" => [ "StaffUser", person.id,
                           { updated_fields: [ "role_assignments" ], assignments_before: [ assignment(StaffRoleDefaults.role!("read-only")) ],
                             assignments_after: [ assignment(hr, branch: saipan) ] }, :staff,
                           "Sam Example changed Test Person’s roles: added HR · Saipan Branch; removed Read-only" ],
      "staff.deactivated" => [ "StaffUser", person.id, { assignments: [] }, :staff, "Sam Example turned off Test Person’s access" ],
      "staff.reactivated" => [ "StaffUser", person.id, { assignments_restored: [ assignment(island_manager, branch: saipan) ] }, :staff,
                               "Sam Example turned Test Person’s access back on (Island manager · Saipan Branch)" ],
      "staff_security.mfa_requirement_changed" => [ "StaffSecuritySetting", 1, { require_staff_mfa_before: false, require_staff_mfa_after: true }, :staff,
                                                    "Sam Example turned two-step sign-in on for staff" ],
      "notification_recipient.added" => [ "NotificationRecipient", 999_010, { alert_kind: "new_inquiry", team: "sales_accounts", branch_id: saipan.id }, :staff,
                                          "Sam Example added someone to the new inquiry emails (Sales & New Accounts, Saipan Branch)" ],
      "notification_recipient.removed" => [ "NotificationRecipient", 999_011, { alert_kind: "new_application", team: nil, branch_id: nil }, :staff,
                                            "Sam Example removed someone from the new job application emails (every island)" ],
      "notification_recipient.test_sent" => [ "NotificationRecipient", 999_012, { alert_kind: "new_application", branch_id: saipan.id, sent: false }, :staff,
                                              "Sam Example sent a test email for the new job application emails (Saipan Branch), but it didn't go out" ],
      "staff_role.created" => [ "StaffRole", 999_002, { role_slug: "saipan-marketing", role_label: "Saipan marketing", copied_from_role_slug: "hr" }, :staff,
                                "Sam Example created the role “Saipan marketing” (a copy of “HR”)" ],
      "staff_role.updated" => [ "StaffRole", hr.id,
                                { role_slug: "hr", role_label: "HR", permissions_added: { "careers.jobs" => "manage" },
                                  permissions_removed: { "careers.applications" => "view" }, permissions_changed: {}, staff_affected: 3 }, :staff,
                                "Sam Example changed what “HR” can do: can now edit Job postings; can no longer see Applicants and résumé downloads (affects 3 people)" ],
      "staff_role.reset_to_default" => [ "StaffRole", hr.id, { role_slug: "hr", role_label: "HR" }, :staff,
                                         "Sam Example reset “HR” to its original settings" ],
      "staff_role.review_access_granted" => [ "StaffRole", island_manager.id, { role_slug: island_manager.slug, grant_ids: [ 101 ] }, :system,
                                              "Automatic: granted default review access on “Island manager”" ],
      "staff_role.review_access_removed" => [ "StaffRole", island_manager.id, { role_slug: island_manager.slug, grant_ids: [ 101 ] }, :system,
                                              "Automatic: removed backfilled review access from “Island manager”" ],
      "staff_role.deleted" => [ "StaffRole", 999_003, { role_slug: "saipan-marketing", role_label: "Saipan marketing" }, :staff,
                                "Sam Example deleted the role “Saipan marketing”" ],
      "homepage.updated" => [ "SiteSetting", 1, { updated_fields: %w[hero_headline hero_mosaic_tiles] }, :staff,
                              "Sam Example updated the homepage (headline, mosaic photos)" ],
      "site_settings.updated" => [ "SiteSetting", 1,
                                   { updated_fields: %w[age_gate_copy_version privacy_markdown terms_markdown], age_gate_copy_version_changed: true }, :staff,
                                   "Sam Example updated the Privacy Policy and Terms of Use and asked Current Guam visitors to confirm their age again" ],
      "site_settings.current_privacy_refreshed" => [ "SiteSetting", 1, {}, :system,
                                                     "Automatic: updated the starting wording of Current Guam Privacy" ],
      "site_settings.current_privacy_restored" => [ "SiteSetting", 1, {}, :system,
                                                    "Automatic: restored the previous wording of Current Guam Privacy" ],
      "site_settings.legal_defaults_refreshed" => [ "SiteSetting", 1,
                                                    { updated_fields: %w[privacy_markdown current_official_rules_markdown] }, :system,
                                                    "Automatic: replaced the outdated starting wording of the Privacy Policy and Current Guam Official Rules" ],
      "site_settings.legal_defaults_restored" => [ "SiteSetting", 1, { updated_fields: %w[current_terms_markdown] }, :system,
                                                   "Automatic: put back the earlier starting wording of the Current Guam Terms" ],
      "branch.updated" => [ "Branch", saipan.id, { branch_slug: saipan.slug, updated_fields: %w[hours_json phone] }, :staff,
                            "Sam Example updated the Saipan Branch page (hours, phone)" ],
      "announcement.created" => [ "Announcement", announcement.id, { branch_id: saipan.id, scope: "branch", active: true }, :staff,
                                  "Sam Example posted the announcement “Holiday hours” for Saipan Branch" ],
      "announcement.updated" => [ "Announcement", announcement.id, { branch_id: saipan.id, scope: "branch", updated_fields: %w[starts_at body] }, :staff,
                                  "Sam Example edited the announcement “Holiday hours” for Saipan Branch (start time, text)" ],
      "announcement.deleted" => [ "Announcement", 999_004, { branch_id: nil, scope: "global" }, :staff,
                                  "Sam Example deleted an announcement for all islands" ],
      "brand.created" => [ "Brand", lager.id, { slug: "island-lager", category_slug: "beer" }, :staff, "Sam Example added the brand Island Lager" ],
      "brand.updated" => [ "Brand", lager.id, { slug: "island-lager", updated_fields: %w[summary hero_media_asset_id] }, :staff,
                           "Sam Example edited the brand Island Lager (summary, main photo)" ],
      "brand.deleted" => [ "Brand", 999_005, { slug: "island-lager-01", category_slug: "beer" }, :staff,
                           "Sam Example deleted the brand Island Lager 01" ],
      "brand_category.updated" => [ "BrandCategory", beer.id, { slug: "beer", updated_fields: [ "description" ] }, :staff,
                                    "Sam Example edited the #{beer.name} division (description)" ],
      "history_milestone.created" => [ "HistoryMilestone", 999_006, { era_slug: "regional-hub", year_label: "1980" }, :staff,
                                       "Sam Example added the history stop 1980 · Regional Hub" ],
      "history_milestone.updated" => [ "HistoryMilestone", 999_006, { era_slug: "regional-hub", updated_fields: [ "facts" ] }, :staff,
                                       "Sam Example edited the history stop Regional Hub (facts)" ],
      "history_milestone.deleted" => [ "HistoryMilestone", 999_006, { era_slug: "regional-hub", year_label: "1980" }, :staff,
                                       "Sam Example removed the history stop 1980 · Regional Hub" ],
      "history_milestone.reordered" => [ "HistoryMilestone", "list", { before_ids: [ 1, 2 ], after_ids: [ 2, 1 ], count: 2 }, :staff,
                                         "Sam Example changed the order of the History timeline" ],
      "leadership_profile.created" => [ "LeadershipProfile", 999_007, { slug: "maria-example" }, :staff,
                                        "Sam Example added Maria Example to Leadership" ],
      "leadership_profile.updated" => [ "LeadershipProfile", 999_007, { slug: "maria-example", updated_fields: [ "title" ] }, :staff,
                                        "Sam Example edited Maria Example’s Leadership profile (title)" ],
      "leadership_profile.deleted" => [ "LeadershipProfile", 999_007, { slug: "maria-example" }, :staff,
                                        "Sam Example removed Maria Example from Leadership" ],
      "leadership_profile.reordered" => [ "LeadershipProfile", "list", { before_ids: [ 1, 2 ], after_ids: [ 2, 1 ], count: 2 }, :staff,
                                          "Sam Example changed the order of Leadership" ],
      "contact_desk.created" => [ "ContactDesk", 999_008, { slug: "sales", branch_id: saipan.id }, :staff,
                                  "Sam Example added the Sales desk (Saipan Branch)" ],
      "contact_desk.updated" => [ "ContactDesk", 999_008, { slug: "sales", branch_id: saipan.id, updated_fields: [ "phone" ] }, :staff,
                                  "Sam Example edited the Sales desk (Saipan Branch): phone" ],
      "contact_desk.deleted" => [ "ContactDesk", 999_008, { slug: "sales", branch_id: saipan.id }, :staff,
                                  "Sam Example removed the Sales desk (Saipan Branch)" ],
      "contact_desk.reordered" => [ "Branch", saipan.id, { branch_id: saipan.id, before_ids: [ 1, 2 ], after_ids: [ 2, 1 ], count: 2 }, :staff,
                                    "Sam Example changed the order of the contact desks (Saipan Branch)" ],
      "community_initiative.created" => [ "CommunityInitiative", 999_009, { slug: "island-cleanup" }, :staff,
                                          "Sam Example added the community program “Island Cleanup”" ],
      "community_initiative.updated" => [ "CommunityInitiative", 999_009, { slug: "island-cleanup", updated_fields: [ "metric_highlight" ] }, :staff,
                                          "Sam Example edited the community program “Island Cleanup” (highlight number)" ],
      "community_initiative.deleted" => [ "CommunityInitiative", 999_009, { slug: "island-cleanup" }, :staff,
                                          "Sam Example removed the community program “Island Cleanup”" ],
      "community_initiative.reordered" => [ "CommunityInitiative", "list", { before_ids: [ 1, 2 ], after_ids: [ 2, 1 ], count: 2 }, :staff,
                                            "Sam Example changed the order of the community programs" ],
      "curated_event.created" => [ "CuratedEvent", 999_010, { slug: "liberation-day-fest", site_scope: "both" }, :staff,
                                   "Sam Example added the event “Liberation Day Fest” (Ambros site and Current Guam)" ],
      "curated_event.updated" => [ "CuratedEvent", 999_010, { slug: "liberation-day-fest", updated_fields: %w[starts_at venue] }, :staff,
                                   "Sam Example edited the event “Liberation Day Fest” (start time, venue)" ],
      "curated_event.deleted" => [ "CuratedEvent", 999_010, { slug: "liberation-day-fest" }, :staff,
                                   "Sam Example removed the event “Liberation Day Fest”" ],
      "media_asset.created" => [ "MediaAsset", 999_011, { object_key: "x/harmon.jpg", usage_scope: "open_corporate" }, :staff,
                                 "Sam Example added a photo" ],
      "media_asset.updated" => [ "MediaAsset", 999_011, { updated_fields: [ "depicts_alcohol_or_tobacco" ], depicts_alcohol_or_tobacco: true }, :staff,
                                 "Sam Example marked a photo as showing alcohol or tobacco" ],
      "media_upload.created" => [ "MediaUpload", "00000000-0000-4000-8000-000000000001",
                                  { purpose: "create", slot: "island_hero", declared_content_type: "image/jpeg" }, :staff,
                                  "Sam Example started uploading a photo (for the island main photo)" ],
      "media_asset.uploaded" => [ "MediaAsset", photo.id, { slot: "reward_item", usage_scope: "open_corporate" }, :staff,
                                  "Sam Example uploaded the photo “Harmon warehouse” (for the rewards item)" ],
      "media_asset.ready" => [ "MediaAsset", photo.id, { width: 2400, height: 1600 }, :system,
                               "The photo “Harmon warehouse” finished processing and is ready to use" ],
      "media_asset.upload_refused" => [ "MediaAsset", 999_013, { refusal_code: "hidden_content" }, :system,
                                        "The upload of a photo was refused (something besides a photo was hidden inside it)" ],
      "media_asset.replace_started" => [ "MediaAsset", photo.id, { updated_fields: [] }, :staff,
                                         "Sam Example started replacing the file for the photo “Harmon warehouse”" ],
      "media_asset.replaced" => [ "MediaAsset", photo.id, { updated_fields: [] }, :system,
                                  "The new file for the photo “Harmon warehouse” is ready and replaced the old one" ],
      "media_asset.replace_refused" => [ "MediaAsset", photo.id, { refusal_code: "slot_rules" }, :system,
                                         "The new file for the photo “Harmon warehouse” was refused, so the old one stays " \
                                         "(a page that uses the photo doesn't allow the new answers)" ],
      "media_asset.archived" => [ "MediaAsset", photo.id, { status_before: "ready" }, :staff,
                                  "Sam Example archived the photo “Harmon warehouse”" ],
      "media_asset.supplier_approved" => [ "MediaAsset", photo.id, { with_note: true }, :staff,
                                           "Sam Example recorded the supplier's approval of the photo “Harmon warehouse”" ],
      "media_asset.supplier_approval_withdrawn" => [ "MediaAsset", photo.id, {}, :staff,
                                                     "Sam Example took back the supplier's approval of the photo “Harmon warehouse”" ],
      "event_candidate.promoted" => [ "ExternalEventSnapshot", 999_012, { source: "hafapass", external_id: "e1", slug: "night-market" }, :staff,
                                      "Sam Example put the HåfaPass event “Night Market” on This Week" ],
      "event_candidate.ignored" => [ "ExternalEventSnapshot", 999_012, { source: "hafapass", external_id: "e1" }, :staff,
                                     "Sam Example hid a HåfaPass event from the queue" ],
      "promotion.created" => [ "Promotion", 999_013, { slug: "summer-drop", active: true }, :staff,
                               "Sam Example added the promotion “Summer Drop”" ],
      "promotion.updated" => [ "Promotion", 999_013, { slug: "summer-drop", updated_fields: %w[starts_at ends_at official_rules_markdown] }, :staff,
                               "Sam Example edited the promotion “Summer Drop” (start time, end time, official rules)" ],
      "promotion.deleted" => [ "Promotion", 999_013, { slug: "summer-drop" }, :staff, "Sam Example deleted the promotion “Summer Drop”" ],
      "reward_qr_batch.created" => [ "RewardQrBatch", 999_014,
                                     { public_reference: "QB-1234", brand_id: lager.id, brand_slug: "island-lager", points_value: 10, codes_count: 50 }, :staff,
                                     "Sam Example printed 50 Rewards cards worth 10 points each for Island Lager (batch QB-1234)" ],
      "reward_qr_batch.voided" => [ "RewardQrBatch", 999_014, { public_reference: "QB-1234", brand_id: lager.id }, :staff,
                                    "Sam Example cancelled the unclaimed cards in batch QB-1234" ],
      "reward_qr_batch.file_downloaded" => [ "RewardQrBatch", 999_014, { public_reference: "QB-1234", print_format: "csv", codes_count: 50 }, :staff,
                                             "Sam Example downloaded the card file (print shop CSV) for batch QB-1234" ],
      "reward_qr_batch.note_updated" => [ "RewardQrBatch", 999_014, { public_reference: "QB-1234", cleared: false }, :staff,
                                          "Sam Example edited the note on batch QB-1234" ],
      "reward_qr_batch.extended" => [ "RewardQrBatch", 999_014,
                                      { public_reference: "QB-1234", from: "2027-01-31T13:59:59Z", to: "2027-03-01T13:59:59Z" }, :staff,
                                      "Sam Example moved the last day to claim batch QB-1234 to Mar 1, 2027" ],
      "consumer.account_closed" => [ "ConsumerAccount", 999_015, {}, :member, "A Rewards member closed their account" ],
      "pickup_store.created" => [ "PickupStore", 999_016, { slug: "tamuning-pickup-point" }, :staff,
                                  "Sam Example added the pickup store Tamuning Pickup Point" ],
      "pickup_store.updated" => [ "PickupStore", 999_016, { slug: "tamuning-pickup-point", updated_fields: [ "village" ] }, :staff,
                                  "Sam Example edited the pickup store Tamuning Pickup Point (village)" ],
      "pickup_store.deleted" => [ "PickupStore", 999_016, { slug: "tamuning-pickup-point" }, :staff,
                                  "Sam Example removed the pickup store Tamuning Pickup Point" ],
      "reward_item.created" => [ "RewardItem", 999_017, { slug: "beach-towel", stock_qty: 20 }, :staff,
                                 "Sam Example added the Rewards shop item “Beach Towel”" ],
      "reward_item.updated" => [ "RewardItem", 999_017, { slug: "beach-towel", updated_fields: %w[stock_qty points_cost] }, :staff,
                                 "Sam Example edited the Rewards shop item “Beach Towel” (stock, points cost)" ],
      "reward_item.deleted" => [ "RewardItem", 999_017, { slug: "beach-towel" }, :staff,
                                 "Sam Example removed the Rewards shop item “Beach Towel”" ],
      "reward_item.restocked" => [ "RewardItem", 999_017, { slug: "beach-towel", change: 5, stock_before: 20, stock_after: 25 }, :staff,
                                   "Sam Example added 5 to the stock of the Rewards shop item “Beach Towel” (now 25)" ],
      "notify_me.sent" => [ "RewardItem", 999_017, { slug: "beach-towel", notified: 12, mailed: 5, skipped: 1 }, :system,
                            "Told 12 members that the Rewards shop item “Beach Towel” is back in stock (5 by email); " \
                            "1 paused or closed account skipped" ],
      # Slice N4: member email campaigns and imported lists.
      "email_campaign.created" => [ "EmailCampaign", 999_031, { subject: "Summer Sips" }, :staff,
                                    "Sam Example wrote the member email “Summer Sips”" ],
      "email_campaign.updated" => [ "EmailCampaign", 999_031,
                                    { subject: "Summer Sips", updated_fields: %w[subject body_markdown], back_to_draft: true }, :staff,
                                    "Sam Example edited the member email “Summer Sips” (subject line, email text), so it needs approving again" ],
      "email_campaign.deleted" => [ "EmailCampaign", 999_031, { subject: "Summer Sips" }, :staff,
                                    "Sam Example deleted the member email “Summer Sips”" ],
      "email_campaign.submitted" => [ "EmailCampaign", 999_031, { subject: "Summer Sips" }, :staff,
                                      "Sam Example sent the member email “Summer Sips” for approval" ],
      "email_campaign.approved" => [ "EmailCampaign", 999_031, { subject: "Summer Sips" }, :staff,
                                     "Sam Example approved the member email “Summer Sips”" ],
      "email_campaign.sent_back" => [ "EmailCampaign", 999_031, { subject: "Summer Sips" }, :staff,
                                      "Sam Example sent the member email “Summer Sips” back to be changed" ],
      "email_campaign.scheduled" => [ "EmailCampaign", 999_031, { subject: "Summer Sips", scheduled_for: "2026-12-20T00:00:00Z" }, :staff,
                                      "Sam Example scheduled the member email “Summer Sips” for Dec 20, 2026" ],
      "email_campaign.unscheduled" => [ "EmailCampaign", 999_031, { subject: "Summer Sips" }, :staff,
                                        "Sam Example took the member email “Summer Sips” off the schedule" ],
      "email_campaign.send_started" => [ "EmailCampaign", 999_031, { subject: "Summer Sips" }, :staff,
                                         "Sam Example started sending the member email “Summer Sips”" ],
      "email_campaign.stopped" => [ "EmailCampaign", 999_031, { subject: "Summer Sips" }, :staff,
                                    "Sam Example stopped sending the member email “Summer Sips”" ],
      "email_campaign.test_sent" => [ "EmailCampaign", 999_031, { subject: "Summer Sips", delivered: true }, :staff,
                                      "Sam Example sent themselves a test of the member email “Summer Sips”" ],
      "email_campaign.sent" => [ "EmailCampaign", 999_031, { subject: "Summer Sips", sent: 120, skipped: 8, failed: 1 }, :system,
                                 "Finished sending the member email “Summer Sips”: 120 members sent, 8 skipped, 1 failed" ],
      "member_list.imported" => [ "MemberList", 999_032, { title: "Night market", matched: 40, rows_total: 52 }, :staff,
                                  "Sam Example imported the member list “Night market” (40 members of 52 rows)" ],
      "member_list.deleted" => [ "MemberList", 999_032, { title: "Night market" }, :staff,
                                 "Sam Example removed the member list “Night market”" ],
      "legacy_rewards.void" => [ "LegacyRewardBatch", 999_034, { reference: "demo" }, :staff,
                                 "Sam Example voided printed Rewards batch demo" ],
      "legacy_rewards.import" => [ "LegacyRewardBatch", 999_033, { dry_run: false, new_codes: 120, unchanged: 3, batches: 2 }, :staff,
                                   "Sam Example imported a list of older printed Rewards codes (120 new codes, 3 already loaded, 2 batches)" ],
      "reward_category.created" => [ "RewardCategory", 999_019, { slug: "beach-gear", category_name: "Beach Gear" }, :staff,
                                     "Sam Example added the Rewards shop category “Beach Gear”" ],
      "reward_category.updated" => [ "RewardCategory", 999_019, { slug: "beach-gear", updated_fields: %w[name active] }, :staff,
                                     "Sam Example edited the Rewards shop category “Beach Gear” (name, shown or hidden)" ],
      # Renamed before it was deleted: the sentence uses the last name, not the slug's.
      "reward_category.deleted" => [ "RewardCategory", 999_019, { slug: "beach-gear", category_name: "Beach & Pool" }, :staff,
                                     "Sam Example removed the Rewards shop category “Beach & Pool”" ],
      "reward_category.reordered" => [ "RewardCategory", "list", { before_ids: [ 1, 2 ], after_ids: [ 2, 1 ], count: 2 }, :staff,
                                       "Sam Example changed the order of the Rewards shop categories" ],
      "reward_redemption.cancelled" => [ "RewardRedemption", 999_018, { source: "member", refunded_points: 40, reward_item_id: 999_017 }, :member,
                                         "A Rewards member cancelled a Rewards order (40 points refunded)" ],
      "reward_redemption.expired" => [ "RewardRedemption", 999_018, { refunded_points: 40, reward_item_id: 999_017 }, :system,
                                       "Automatic: closed a Rewards pickup nobody collected (40 points refunded)" ],
      "reward_redemption.fulfilled" => [ "RewardRedemption", 999_018,
                                         { confirmation_code: "CG-ABC234", reward_item_id: 999_017, pickup_store_id: 999_016, id_checked: true }, :staff,
                                         "Sam Example handed over Rewards pickup CG-ABC234 after a 21+ photo ID check" ],
      "reward_redemption.no_show" => [ "RewardRedemption", 999_018,
                                       { confirmation_code: "CG-ABC234", reward_item_id: 999_017, refunded_points: 40, before_window_end: false }, :staff,
                                       "Sam Example marked Rewards pickup CG-ABC234 as a no-show (40 points refunded)" ],
      "reward_redemption.rescheduled" => [ "RewardRedemption", 999_018,
                                           { source: "member", confirmation_code: "CG-ABC234", reward_item_id: 999_017,
                                             from_date: "2026-12-22", from_window: "am", to_date: "2026-12-23", to_window: "1300-1500" }, :member,
                                           "A Rewards member changed the time of Rewards pickup CG-ABC234 from Dec 22, 10 AM – 12 PM to Dec 23, 1 – 3 PM" ],
      "reward_redemption.visit_missed" => [ "RewardRedemption", 999_018,
                                            { confirmation_code: "CG-ABC234", reward_item_id: 999_017, before_window_end: false }, :staff,
                                            "Sam Example marked the visit for Rewards pickup CG-ABC234 as missed (points held)" ],
      "reward_drawing.drawn" => [ "RewardItem", 999_017, { reward_item_id: 999_017, winner_count: 2, entries_total: 148 }, :staff,
                                  "Sam Example drew 2 winners for a prize drawing (148 entries)" ],
      "reward_drawing.redrawn" => [ "RewardItem", 999_017,
                                    { reward_item_id: 999_017, position: 1, reason: "did_not_claim", cancelled_pickup: nil }, :staff,
                                    "Sam Example drew a new winner for place 1 in a prize drawing (the last one didn't claim the prize in time)" ],
      "reward_drawing.called_off" => [ "RewardItem", 999_017, { reward_item_id: 999_017, refunded_entries: 12, refunded_points: 240 }, :staff,
                                       "Sam Example called off a prize drawing and refunded 12 entries (240 points)" ],
      "reward_redemption.exported" => [ "RewardRedemption", "export", { row_count: 42, filters: { status: "fulfilled" } }, :staff,
                                        "Sam Example downloaded a spreadsheet of 42 Rewards orders" ],
      "reward_redemption.member_lookup" => [ "RewardRedemption", "search", { by_member_code: true }, :staff,
                                             "Sam Example looked up a Rewards member’s orders by member code" ],
      "reward_redemption.dispatched" => [ "PickupStore", 999_016, { pickup_store_id: 999_016, pickup_count: 3 }, :staff,
                                          "Sam Example marked 3 Rewards pickups as sent to a pickup store that was later deleted" ],
      "reward_redemption.dispatch_undone" => [ "PickupStore", 999_016, { pickup_store_id: 999_016, pickup_count: 1 }, :staff,
                                               "Sam Example marked 1 Rewards pickup as not sent yet to a pickup store that was later deleted" ],
      "member.points_adjusted" => [ "ConsumerAccount", 999_020, { points: -40, reason: "correction", balance_after: 60 }, :staff,
                                    "Sam Example took 40 points from a Rewards member (correction)" ],
      "member.suspended" => [ "ConsumerAccount", 999_020, { cancelled_pickups: 2 }, :staff,
                              "Sam Example paused a Rewards member’s account and cancelled 2 waiting pickups (points returned)" ],
      # SMS sign-in: a texted STOP. The number is never shown.
      "consumer.sms_keyword_opt_out" => [ "ConsumerAccount", 999_021, { keyword: "STOP", had_account: true }, :system,
                                          "Automatic: stopped all texts to a number that texted STOP" ],
      "consumer.sms_keyword_resumed" => [ "SmsOptOut", "0123abcd", { keyword: "START" }, :system,
                                          "Automatic: turned texted sign-in codes back on for a number that texted START " \
                                          "(offers by text stay off)" ],
      "member.unsuspended" => [ "ConsumerAccount", 999_020, {}, :staff, "Sam Example unpaused a Rewards member’s account" ],
      "member.account_closed" => [ "ConsumerAccount", 999_020, { cancelled_pickups: 0 }, :staff,
                                   "Sam Example closed a Rewards member’s account for them" ],
      "member.exported" => [ "ConsumerAccount", "export", { row_count: 1250, whole_numbers: true }, :staff,
                             "Sam Example downloaded the Rewards member list (1,250 members, with whole phone numbers)" ],
      "reward_rules.updated" => [ "SiteSetting", 999_031, { updated_fields: [ "rewards_daily_points_cap" ],
                                                           previous_daily_points_cap: "none", new_daily_points_cap: 1200 }, :staff,
                                  "Sam Example changed the Rewards daily points limit from no limit to 1,200 points" ],
      "member.lookup" => [ "ConsumerAccount", "none", { method: "phone", found: false }, :staff,
                           "Sam Example looked up a Rewards member by phone number (no member found)" ],
      "pickup_desk.member_lookup" => [ "PickupStore", 999_016, { method: "phone", has_pending_pickup: true }, :staff,
                                       "Sam Example looked up a Rewards member by phone number at a pickup store that was later deleted" ],
      "careers.job_posting.created" => [ "JobPosting", 999_019, { slug: "warehouse-associate", branch_id: saipan.id, status: "draft" }, :staff,
                                         "Sam Example added the job “Warehouse Associate” (Saipan Branch, draft)" ],
      "careers.job_posting.updated" => [ "JobPosting", 999_019, { slug: "warehouse-associate", status: "open", updated_fields: %w[published_at status] }, :staff,
                                         "Sam Example opened the job “Warehouse Associate”" ],
      "careers.job_posting.deleted" => [ "JobPosting", 999_019, { slug: "warehouse-associate", branch_id: saipan.id }, :staff,
                                         "Sam Example deleted the job “Warehouse Associate”" ],
      "careers.template.created" => [ "ApplicationFormTemplate", 999_020, { slug: "driver-questions", branch_id: saipan.id, field_count: 3 }, :staff,
                                      "Sam Example added the application form “Driver Questions” (Saipan Branch)" ],
      "careers.template.updated" => [ "ApplicationFormTemplate", 999_020, { slug: "driver-questions", updated_fields: [ "fields_json" ] }, :staff,
                                      "Sam Example edited the application form “Driver Questions” (all islands): questions" ],
      "careers.template.deleted" => [ "ApplicationFormTemplate", 999_020, { slug: "driver-questions" }, :staff,
                                      "Sam Example deleted the application form “Driver Questions”" ],
      "careers.applications_listed" => [ "JobApplication", "list", { count: 2 }, :staff,
                                           "Sam Example opened the job application list (2 shown)" ],
      "careers.application_viewed" => [ "JobApplication", 999_021, {}, :staff, "Sam Example viewed a job application" ],
      "careers.application.updated" => [ "JobApplication", 999_021, { public_reference: "APP-7Q2", status: "interview", legal_hold: false, updated_fields: [ "status" ] }, :staff,
                                         "Sam Example moved application APP-7Q2 to Interview" ],
      "careers.application.paper_added" => [ "JobApplication", 999_024, { public_reference: "APP-8P1", privacy_notice_version: "2026-12-v1", scans_attached: 1, answers_typed: 0 }, :staff,
                                             "Sam Example added paper application APP-8P1 with 1 scan of the form (signed notice 2026-12-v1)" ],
      "careers.document_downloaded" => [ "JobApplicationDocument", 999_022, { public_reference: "APP-7Q2", content_type: "application/pdf" }, :staff,
                                         "Sam Example downloaded a file from application APP-7Q2" ],
      "careers.retention_purge" => [ "JobApplication", "batch", { purged_count: 12, skipped_legal_hold_count: 2 }, :system,
                                     "Automatic: deleted 12 job applications past their keep-until date (2 kept on legal hold)" ],
      "inquiry.retention_purge" => [ "Inquiry", "batch", { anonymized_count: 3, removed_notes_count: 5, skipped_legal_hold_count: 1, retention_months: 24 }, :system,
                                     "Automatic: removed the contact details and messages from 3 inquiries closed over 24 months ago (1 kept on legal hold)" ],
      "inquiry.listed" => [ "Inquiry", "list", { count: 1 }, :staff, "Sam Example opened the inquiry list (1 shown)" ],
      "inquiry.viewed" => [ "Inquiry", 999_023, {}, :staff, "Sam Example viewed an inquiry" ],
      "inquiry.updated" => [ "Inquiry", 999_023,
                             { public_reference: "INQ-88", status_from: "new", status_to: "assigned", assigned_to_staff_user_id: assignee.id,
                               updated_fields: %w[assigned_to_staff_user_id status] }, :staff,
                             "Sam Example assigned inquiry INQ-88 to Ana Example" ],
      "inquiry.note_added" => [ "Inquiry", 999_023, { public_reference: "INQ-88", note_id: 5 }, :staff,
                                "Sam Example added a note to inquiry INQ-88" ],
      "inquiry.handoff_printed" => [ "Inquiry", 999_023, { public_reference: "INQ-88" }, :staff,
                                     "Sam Example printed the handoff summary for inquiry INQ-88" ],
      "preview.pii_purged" => [ "PreviewPiiPurge", "retention_14d", { purged_applications_count: 4, purged_inquiries_count: 9, purge_all: false }, :system,
                                "Automatic: removed old test data from the preview site (4 applications, 9 inquiries)" ],
      "preview.demo_hidden" => [ "LeadershipProfile", 999_025, { step: "leaders" }, :system,
                                 "Automatic: hid a leadership card on the preview site before a demo" ],
      "preview.demo_shown" => [ "RewardItem", 999_026, { step: "drawings" }, :system,
                                "Automatic: showed a sample prize drawing on the preview site again" ],
      "sample_data.cleared" => [ "SampleDataClear", "go_live", { records: 42 }, :system,
                                 "Automatic: removed the sample data (42 records)" ],
      "cms.seed_bundle_loaded" => [ "CmsSeedBundle", "seed", { source: "seed", counts: { brands: 3 } }, :system,
                                    "Automatic: loaded starter content into the site" ],
      "cms.content_promoted" => [ "CmsContentPromotion", "preview", { source: "preview", counts: {} }, :system,
                                  "Automatic: copied approved content from the preview site to the live site" ]
    }
  end

  # Every action string the app passes to AuditLog.record!, directly or through a helper
  # (audit!, record_audit!, audit_role!, audit_review_access!, audit_action).
  def recorded_actions
    pattern = /(?:action:\s*|audit!\(\s*|record_audit!\(\s*|audit_(?:role|review_access)!\(\s*\w+,\s*|def audit_action\s*=\s*)"([a-z_]+(?:\.[a-z_]+)+)"/
    Dir[Rails.root.join("app/**/*.rb")].flat_map { |file| File.read(file).scan(pattern).flatten }.uniq.sort
  end

  describe "coverage" do
    # The audit counted 60; the call sites hold 59, plus 8 from the Rewards shop (#64), 3 from the
    # pickup desk (p2.07) and 8 from photo uploads (4 in slice M1a, 4 in M1c).
    it "finds actions recorded directly and through audit helpers" do
      expect(recorded_actions.size).to be >= 78
      expect(recorded_actions).to include("staff_role.review_access_granted", "staff_role.review_access_removed")
      expect(recorded_actions).to include("staff.invited", "cms.seed_bundle_loaded", "careers.retention_purge", "homepage.updated")
    end

    it "has a template and a spec example for every recorded action" do
      expect(recorded_actions - described_class::TEMPLATES.keys).to eq([])
      expect(recorded_actions - examples.keys).to eq([])
      expect(described_class::TEMPLATES.keys - examples.keys).to eq([])
    end
  end

  describe "templates" do
    it "words every action as its plain sentence" do
      mismatches = examples.filter_map do |action, (type, id, metadata, by, expected)|
        actual = sentence_for(record!(action, target_type: type, target_id: id, metadata: metadata, by: by))
        "#{action}: #{actual.inspect} (expected #{expected.inspect})" unless actual == expected
      end
      expect(mismatches).to eq([])
    end

    it "reports codes rekeyed during a legacy Rewards import" do
      log = record!("legacy_rewards.import", target_type: "LegacyRewardBatch", target_id: 999_033,
                    metadata: { dry_run: false, new_codes: 1, unchanged: 3, rekeyed: 4, batches: 2 })
      expect(sentence_for(log)).to eq("Sam Example imported a list of older printed Rewards codes (1 new code, 3 already loaded, 4 rekeyed, 2 batches)")
    end

    it "never shows an id, Type#id or a raw action name in a sentence" do
      examples.each do |action, (type, id, metadata, by, _expected)|
        sentence = sentence_for(record!(action, target_type: type, target_id: id, metadata: metadata, by: by))
        expect(sentence).not_to match(/#\d|[A-Z][A-Za-z]+#|\b#{Regexp.escape(action)}\b|\b[a-z]+_[a-z_]+\b/), "#{action}: #{sentence}"
        expect(sentence).not_to include(id.to_s) if id.is_a?(Integer) && id > 999_000
      end
    end

    it "words status changes on jobs, applications and inquiries" do
      closed_job = record!("careers.job_posting.updated", target_type: "JobPosting", target_id: 999_030,
                                                          metadata: { slug: "night-driver", status: "closed", updated_fields: %w[status summary] })
      expect(sentence_for(closed_job)).to eq("Sam Example closed the job “Night Driver” (summary)")

      hold = record!("careers.application.updated", target_type: "JobApplication", target_id: 999_031,
                                                    metadata: { public_reference: "APP-9", legal_hold: true, updated_fields: %w[legal_hold_at legal_hold_reason] })
      expect(sentence_for(hold)).to eq("Sam Example put application APP-9 on legal hold")

      # LC-16: the decision is part of the closing sentence; the dates it moves aren't separate edits.
      hired = record!("careers.application.updated", target_type: "JobApplication", target_id: 999_034,
                                                     metadata: { public_reference: "APP-11", status: "closed", closed_reason: "hired",
                                                                 updated_fields: %w[closed_reason decided_at retain_until status] })
      expect(sentence_for(hired)).to eq("Sam Example moved application APP-11 to Closed (hired)")

      inquiry_hold = record!("inquiry.updated", target_type: "Inquiry", target_id: 999_035,
                                                metadata: { public_reference: "INQ-12", legal_hold: true, updated_fields: %w[legal_hold_at legal_hold_reason] })
      expect(sentence_for(inquiry_hold)).to eq("Sam Example put inquiry INQ-12 on legal hold")

      closed = record!("inquiry.updated", target_type: "Inquiry", target_id: 999_032,
                                          metadata: { public_reference: "INQ-9", status_from: "assigned", status_to: "closed", updated_fields: [ "status" ] })
      expect(sentence_for(closed)).to eq("Sam Example closed inquiry INQ-9")

      done = record!("inquiry.updated", target_type: "Inquiry", target_id: 999_033,
                                        metadata: { public_reference: "INQ-10", status_from: "assigned", status_to: "closed",
                                                    closing_outcome: "approved", updated_fields: %w[closing_outcome status] })
      expect(sentence_for(done)).to eq("Sam Example closed inquiry INQ-10 (Approved)")

      spam = record!("inquiry.updated", target_type: "Inquiry", target_id: 999_034,
                                        metadata: { public_reference: "INQ-11", status_from: "new", status_to: "spam", updated_fields: [ "status" ] })
      expect(sentence_for(spam)).to eq("Sam Example marked inquiry INQ-11 as not a real inquiry (spam)")

      outcome_only = record!("inquiry.updated", target_type: "Inquiry", target_id: 999_035,
                                                metadata: { public_reference: "INQ-12", closing_outcome: "referred",
                                                            updated_fields: [ "closing_outcome" ] })
      expect(sentence_for(outcome_only)).to eq("Sam Example changed how inquiry INQ-12 ended to Referred")

      unassigned = record!("inquiry.updated", target_type: "Inquiry", target_id: 999_036,
                                              metadata: { public_reference: "INQ-13", status_from: "assigned", status_to: "new",
                                                          assigned_to_staff_user_id: nil,
                                                          updated_fields: %w[assigned_to_staff_user_id status] })
      expect(sentence_for(unassigned))
        .to eq("Sam Example took inquiry INQ-13 back from the person who had it")

      # Reopening a closed inquiry and taking the person off it says both.
      reopened = record!("inquiry.updated", target_type: "Inquiry", target_id: 999_037,
                                            metadata: { public_reference: "INQ-14", status_from: "closed", status_to: "new",
                                                        assigned_to_staff_user_id: nil,
                                                        updated_fields: %w[assigned_to_staff_user_id closing_outcome status] })
      expect(sentence_for(reopened))
        .to eq("Sam Example took inquiry INQ-14 back from the person who had it and reopened inquiry INQ-14")
    end

    it "sees a move between two pickup stores that share a name as a role change" do
      first = PickupStore.create!(slug: "spec-store-north", name: "Synthetic Pickup", village: "Dededo", address: "Synthetic address")
      second = PickupStore.create!(slug: "spec-store-south", name: "Synthetic Pickup", village: "Agat", address: "Synthetic address")
      pickup = StaffRoleDefaults.role!("pickup-staff")
      at = ->(store) { { "role_slug" => pickup.slug, "scope" => "store", "branch_id" => nil, "pickup_store_id" => store.id } }
      log = record!("staff.updated", target_type: "StaffUser", target_id: person.id,
                                     metadata: { updated_fields: [ "role_assignments" ], assignments_before: [ at.call(first) ], assignments_after: [ at.call(second) ] })
      expect(sentence_for(log)).to eq("Sam Example changed Test Person’s roles: added Pickup staff · Synthetic Pickup; removed Pickup staff · Synthetic Pickup")
    end

    it "words a role rename or description edit as an update, not as no change" do
      log = record!("staff_role.updated", target_type: "StaffRole", target_id: hr.id,
                                          metadata: { role_slug: "hr", role_label: "HR", permissions_added: {}, permissions_removed: {}, permissions_changed: {} })
      expect(sentence_for(log)).to eq("Sam Example updated the role “HR”")
    end

    it "names the Rewards shop item in a cancelled or expired order while the item exists" do
      item = shop_item!(slug: "beach-towel")
      cancelled = record!("reward_redemption.cancelled", target_type: "RewardRedemption", target_id: 999_050,
                                                         metadata: { refunded_points: 40, reward_item_id: item.id }, by: :member)
      expired = record!("reward_redemption.expired", target_type: "RewardRedemption", target_id: 999_051,
                                                     metadata: { refunded_points: 40, reward_item_id: item.id }, by: :system)
      expect(sentence_for(cancelled)).to eq("A Rewards member cancelled a Rewards order for “Beach Towel” (40 points refunded)")
      expect(sentence_for(expired)).to eq("Automatic: closed a Rewards pickup for “Beach Towel” nobody collected (40 points refunded)")
    end

    it "names the item and store in pickup desk entries, and says when a no-show came early" do
      item = shop_item!(slug: "beach-towel")
      store = shop_store!(slug: "tamuning-pickup-point")
      handed = record!("reward_redemption.fulfilled", target_type: "RewardRedemption", target_id: 999_052,
                                                      metadata: { confirmation_code: "CG-XYZ789", reward_item_id: item.id, pickup_store_id: store.id })
      early = record!("reward_redemption.no_show", target_type: "RewardRedemption", target_id: 999_053,
                                                   metadata: { confirmation_code: "CG-XYZ789", reward_item_id: item.id, refunded_points: 40, before_window_end: true })
      lookup = record!("pickup_desk.member_lookup", target_type: "PickupStore", target_id: store.id,
                                                    metadata: { method: "reference", has_pending_pickup: false })
      expect(sentence_for(handed)).to eq("Sam Example handed over Rewards pickup CG-XYZ789 for “Beach Towel” at Tamuning Pickup Point after a 21+ photo ID check")
      expect(sentence_for(early)).to eq("Sam Example marked Rewards pickup CG-XYZ789 for “Beach Towel” as a no-show before its pickup time ended (40 points refunded)")
      expect(sentence_for(lookup)).to eq("Sam Example looked up a Rewards member by member reference at the pickup store Tamuning Pickup Point (nothing waiting)")
    end

    it "labels the Rewards shop item and pickup store fields in plain words" do
      labels = %w[on_ladder is_new image_framed also_in_categories pickup_weekdays].map { |field| AuditLogVocabulary.field_label(field) }
      expect(labels).to eq([ "points ladder", "\"New\" badge", "photo frame", "extra shop categories", "pickup days" ])
    end

    it "marks a deactivated actor as no longer active" do
      log = record!("brand.created", target_type: "Brand", target_id: lager.id, metadata: { slug: "island-lager" })
      actor.update!(deactivated_at: Time.current)
      expect(sentence_for(log)).to eq("Sam Example (no longer active) added the brand Island Lager")
    end
  end

  describe "deleted records" do
    it "reads a brand by its current name while it exists and by its humanized slug once deleted" do
      log = record!("brand.updated", target_type: "Brand", target_id: lager.id, metadata: { slug: "island-lager", updated_fields: [ "name" ] })
      lager.update!(name: "Island Lager Gold")
      expect(sentence_for(log)).to eq("Sam Example edited the brand Island Lager Gold (name)")

      lager.destroy!
      expect(sentence_for(log)).to eq("Sam Example edited the brand Island Lager (name)")
    end

    it "falls back to a plain description when the entry kept no slug" do
      log = record!("brand.deleted", target_type: "Brand", target_id: 999_040, metadata: {})
      expect(sentence_for(log)).to eq("Sam Example deleted a brand")
      edited = record!("brand.updated", target_type: "Brand", target_id: 999_041, metadata: {})
      expect(sentence_for(edited)).to eq("Sam Example edited a brand that was later deleted")
      expect(sentence_for(log)).not_to include("999040")
    end
  end

  it "words the start of a replacement upload with the photo's name" do
    log = record!("media_upload.created", target_type: "MediaUpload", target_id: "00000000-0000-4000-8000-000000000002",
                                          metadata: { purpose: "replace", media_asset_id: photo.id })
    expect(sentence_for(log)).to eq("Sam Example started uploading a new file for the photo “Harmon warehouse”")
  end

  describe "unknown actions" do
    it "says someone made a change in the action's area" do
      log = record!("reward_widget.spun", target_type: "RewardWidget", target_id: 1, by: :system)
      entry = described_class.present([ log ]).first
      expect(entry[:summary]).to eq("Someone made a change in Rewards")
      expect(entry[:area]).to eq({ key: "rewards", label: "Rewards" })
      expect(entry[:known_action]).to be(false)
    end

    it "names the staff member when one did it, and uses System for an unknown prefix" do
      log = record!("mystery.thing", target_type: "Mystery", target_id: 1)
      entry = described_class.present([ log ]).first
      expect(entry[:summary]).to eq("Sam Example made a change in the system")
      expect(entry[:area][:label]).to eq("System")
    end

    it "falls back instead of failing when a stored entry no longer fits its template" do
      log = record!("staff_role.updated", target_type: "StaffRole", target_id: hr.id, metadata: { permissions_added: "not a hash" })
      expect(sentence_for(log)).to eq("Sam Example made a change in Staff & roles")
    end
  end

  describe "actors and areas" do
    it "describes the actor, the area and whether the entry was automatic" do
      staff_entry, system_entry, member_entry = described_class.present([
        record!("brand.created", target_type: "Brand", target_id: lager.id, metadata: { slug: "island-lager" }),
        record!("cms.seed_bundle_loaded", target_type: "CmsSeedBundle", target_id: "seed", by: :system),
        record!("consumer.account_closed", target_type: "ConsumerAccount", target_id: 1, by: :member)
      ])
      expect(staff_entry).to include(actor: { kind: "staff", name: "Sam Example", staff_user_id: actor.id },
                                     area: { key: "ambros", label: "Ambros site" }, automatic: false)
      expect(system_entry).to include(actor: { kind: "system", name: "Automatic" }, area: { key: "system", label: "System" }, automatic: true)
      expect(member_entry).to include(actor: { kind: "member", name: "A Rewards member" }, area: { key: "rewards", label: "Rewards" })
    end

    it "loads each record type once for a whole page" do
      logs = Array.new(5) { record!("brand.updated", target_type: "Brand", target_id: lager.id, metadata: { slug: "island-lager", branch_id: saipan.id }) }
      loads = count_queries(matching: /FROM "(brands|branches|staff_users)"/) { described_class.present(logs) }
      expect(loads).to eq(3)
    end
  end

  describe "personal details" do
    it "adds names only when reading, and leaves the stored metadata exactly as it was" do
      log = record!("staff.invited", target_type: "StaffUser", target_id: person.id,
                                     metadata: { assignments: [ assignment(island_manager, branch: saipan) ] })
      stored_before = AuditLog.connection.select_value("SELECT metadata_json::text FROM audit_logs WHERE id = #{log.id}")

      expect(sentence_for(log)).to include("Sam Example", "Test Person")

      stored_after = AuditLog.connection.select_value("SELECT metadata_json::text FROM audit_logs WHERE id = #{log.id}")
      expect(stored_after).to eq(stored_before)
      expect(stored_after).not_to include("Sam Example", "Test Person", person.email)
      expect(log.reload.metadata_json).to eq(AuditLog.sanitize_metadata(assignments: [ assignment(island_manager, branch: saipan) ]))
    end
  end
end

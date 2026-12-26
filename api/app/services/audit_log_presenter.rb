# Words each stored audit entry as one plain sentence for the Activity log ("Sam Example invited
# Test Person (Island manager · Saipan Branch)").
#
# The log stores no names or other personal details on purpose (AuditLog::PROHIBITED_METADATA_KEYS).
# Names are looked up here, at read time, from the live records, and are never written back: this
# class only reads. A record deleted since reads by the slug or label its entry kept ("Island Lager
# 01"), or by a plain description of what it was.
class AuditLogPresenter
  # A template returns the words after the actor ("invited Test Person"), or a Whole sentence that
  # stands on its own and names nobody as the actor.
  Whole = Data.define(:text)

  NO_LONGER_ACTIVE = "(no longer active)".freeze
  FIELD_LIST_LIMIT = 3
  CLAUSE_LIMIT = 3

  STATUS_WORDS = {
    "new" => "New", "reviewing" => "Reviewing", "interview" => "Interview", "closed" => "Closed",
    "assigned" => "Assigned", "draft" => "draft", "open" => "open"
  }.freeze

  INQUIRY_OUTCOME_WORDS = {
    "done" => "Done", "approved" => "Approved", "declined" => "Declined", "referred" => "Referred"
  }.freeze

  # How a closed job application ended (LC-16).
  DECISION_WORDS = { "hired" => "hired", "not_selected" => "not selected", "withdrew" => "withdrew" }.freeze

  SITE_SCOPE_WORDS = {
    "ambros" => "Ambros site", "current" => "Current Guam", "both" => "Ambros site and Current Guam"
  }.freeze

  PURGE_COUNT_WORDS = [
    [ "purged_applications_count", "application", "applications" ],
    [ "purged_inquiries_count", "inquiry", "inquiries" ],
    [ "purged_consumer_accounts_count", "Rewards member", "Rewards members" ],
    [ "purged_reward_ledger_entries_count", "points record", "points records" ],
    [ "purged_reward_redemptions_count", "shop order", "shop orders" ],
    [ "purged_consent_events_count", "texts and email choice", "texts and email choices" ]
  ].freeze

  # Every action the API records (see `grep -rn "AuditLog.record!" app`), each with its sentence.
  # spec/services/audit_log_presenter_spec.rb fails when a recorded action is missing here.
  TEMPLATES = {
    # Staff & roles
    "staff.invited" => ->(e) { "invited #{e.target_staff}#{e.parenthetical(e.assignments_phrase(e.meta["assignments"]))}" },
    "staff.invite_resent" => ->(e) { "resent the sign-in invite to #{e.target_staff}" },
    "staff.invite_failed" => lambda { |e|
      removed = e.meta["staff_record_removed"] == true
      who = removed && e.target_record.nil? ? "a new staff member" : e.target_staff
      Whole.new("The sign-in invite to #{who} couldn't be sent#{", so their account was removed" if removed}")
    },
    "staff.updated" => ->(e) { e.staff_updated },
    "staff.deactivated" => ->(e) { "turned off #{e.possessive(e.target_staff)} access" },
    "staff.reactivated" => lambda { |e|
      "turned #{e.possessive(e.target_staff)} access back on" \
        "#{e.parenthetical(e.assignments_phrase(e.meta["assignments_restored"]))}"
    },
    "staff_security.mfa_requirement_changed" => lambda { |e|
      "turned two-step sign-in #{e.meta["require_staff_mfa_after"] ? "on" : "off"} for staff"
    },
    "notification_recipient.added" => ->(e) { "added someone to #{e.alert_recipient_phrase}" },
    "notification_recipient.removed" => ->(e) { "removed someone from #{e.alert_recipient_phrase}" },
    "notification_recipient.test_sent" => lambda { |e|
      "sent a test email for #{e.alert_recipient_phrase}#{", but it didn't go out" if e.meta["sent"] == false}"
    },
    "staff_role.created" => lambda { |e|
      copied = e.meta["copied_from_role_slug"].presence
      "created the role #{e.quote(e.role_name)}#{" (a copy of #{e.quote(e.role_name_for_slug(copied))})" if copied}"
    },
    "staff_role.updated" => ->(e) { e.role_updated },
    "staff_role.reset_to_default" => ->(e) { "reset #{e.quote(e.role_name)} to its original settings" },
    "staff_role.review_access_granted" => ->(e) { "granted default review access on #{e.quote(e.role_name)}" },
    "staff_role.review_access_removed" => ->(e) { "removed backfilled review access from #{e.quote(e.role_name)}" },
    "staff_role.deleted" => ->(e) { "deleted the role #{e.quote(e.role_name)}" },

    # Ambros site
    "homepage.updated" => ->(e) { "updated the homepage#{e.fields_parenthetical}" },
    "site_settings.updated" => ->(e) { e.legal_updated },
    # RefreshStaleLegalDefaults: starting wording that was still unedited, replaced, then put back.
    "site_settings.current_privacy_refreshed" => ->(_e) { "updated the starting wording of Current Guam Privacy" },
    "site_settings.current_privacy_restored" => ->(_e) { "restored the previous wording of Current Guam Privacy" },
    "site_settings.legal_defaults_refreshed" => lambda { |e|
      "replaced the outdated starting wording of the #{e.legal_texts_phrase}"
    },
    "site_settings.legal_defaults_restored" => lambda { |e|
      "put back the earlier starting wording of the #{e.legal_texts_phrase}"
    },
    "branch.updated" => lambda { |e|
      name = e.name_of("name", slug_key: "branch_slug")
      "updated #{name ? "the #{name} page" : "an island page"}#{e.fields_parenthetical}"
    },
    "announcement.created" => ->(e) { "posted #{e.announcement_phrase} for #{e.where_phrase}" },
    "announcement.updated" => ->(e) { "edited #{e.announcement_phrase} for #{e.where_phrase}#{e.fields_parenthetical}" },
    "announcement.deleted" => ->(e) { "deleted an announcement for #{e.where_phrase}" },
    "brand.created" => ->(e) { "added #{e.the("brand", quoted: false)}" },
    "brand.updated" => ->(e) { "edited #{e.the("brand", quoted: false)}#{e.fields_parenthetical}" },
    "brand.deleted" => ->(e) { "deleted #{e.the("brand", quoted: false, deleted: true)}" },
    "brand_category.updated" => lambda { |e|
      name = e.name_of("name")
      "edited #{name ? "the #{name} division" : "a brand division"}#{e.fields_parenthetical}"
    },
    "history_milestone.created" => ->(e) { "added #{e.milestone_phrase}" },
    "history_milestone.updated" => ->(e) { "edited #{e.milestone_phrase}#{e.fields_parenthetical}" },
    "history_milestone.deleted" => ->(e) { "removed #{e.milestone_phrase(deleted: true)}" },
    "history_milestone.reordered" => ->(_e) { "changed the order of the History timeline" },
    "leadership_profile.created" => ->(e) { "added #{e.name_of("name") || "a leader"} to Leadership" },
    "leadership_profile.updated" => lambda { |e|
      name = e.name_of("name")
      "edited #{name ? "#{e.possessive(name)} Leadership profile" : "a Leadership profile"}#{e.fields_parenthetical}"
    },
    "leadership_profile.deleted" => ->(e) { "removed #{e.name_of("name") || "a leader"} from Leadership" },
    "leadership_profile.reordered" => ->(_e) { "changed the order of Leadership" },
    "contact_desk.created" => ->(e) { "added #{e.desk_phrase}#{e.parenthetical(e.branch_name)}" },
    "contact_desk.updated" => lambda { |e|
      "edited #{e.desk_phrase}#{e.parenthetical(e.branch_name)}#{e.fields_suffix(":")}"
    },
    "contact_desk.deleted" => ->(e) { "removed #{e.desk_phrase(deleted: true)}#{e.parenthetical(e.branch_name)}" },
    "contact_desk.reordered" => ->(e) { "changed the order of the contact desks#{e.parenthetical(e.branch_name)}" },
    "community_initiative.created" => ->(e) { "added #{e.the("community program", "title")}" },
    "community_initiative.updated" => ->(e) { "edited #{e.the("community program", "title")}#{e.fields_parenthetical}" },
    "community_initiative.deleted" => ->(e) { "removed #{e.the("community program", "title", deleted: true)}" },
    "community_initiative.reordered" => ->(_e) { "changed the order of the community programs" },
    "curated_event.created" => lambda { |e|
      "added #{e.the("event", "title")}#{e.parenthetical(SITE_SCOPE_WORDS[e.meta["site_scope"]])}"
    },
    "curated_event.updated" => ->(e) { "edited #{e.the("event", "title")}#{e.fields_parenthetical}" },
    "curated_event.deleted" => ->(e) { "removed #{e.the("event", "title", deleted: true)}" },
    "media_asset.created" => ->(e) { "added #{e.photo_phrase}" },
    "media_asset.updated" => ->(e) { e.photo_updated },
    # Photo uploads (slice M1). Processing runs in the background, so its outcomes read as whole
    # sentences with no actor.
    "media_upload.created" => lambda { |e|
      if e.meta["purpose"] == "replace"
        "started uploading a new file for #{e.photo_phrase(e.meta_record("MediaAsset", "media_asset_id"))}"
      else
        "started uploading a photo#{e.parenthetical(e.slot_words)}"
      end
    },
    "media_asset.uploaded" => ->(e) { "uploaded #{e.photo_phrase}#{e.parenthetical(e.slot_words)}" },
    "media_asset.ready" => ->(e) { Whole.new("#{e.photo_phrase} finished processing and is ready to use") },
    "media_asset.upload_refused" => lambda { |e|
      Whole.new("The upload of #{e.photo_phrase} was refused#{e.parenthetical(e.refusal_words)}")
    },
    "media_asset.replace_started" => ->(e) { "started replacing the file for #{e.photo_phrase}" },
    "media_asset.replaced" => ->(e) { Whole.new("The new file for #{e.photo_phrase} is ready and replaced the old one") },
    "media_asset.replace_refused" => lambda { |e|
      Whole.new("The new file for #{e.photo_phrase} was refused, so the old one stays#{e.parenthetical(e.refusal_words)}")
    },
    "media_asset.archived" => ->(e) { "archived #{e.photo_phrase}" },
    "media_asset.supplier_approved" => ->(e) { "recorded the supplier's approval of #{e.photo_phrase}" },
    "media_asset.supplier_approval_withdrawn" => ->(e) { "took back the supplier's approval of #{e.photo_phrase}" },

    # Current Guam
    "event_candidate.promoted" => ->(e) { "put #{e.candidate_phrase} on This Week" },
    "event_candidate.ignored" => ->(e) { "hid #{e.candidate_phrase} from the queue" },
    "promotion.created" => ->(e) { "added #{e.the("promotion", "title")}" },
    "promotion.updated" => ->(e) { "edited #{e.the("promotion", "title")}#{e.fields_parenthetical}" },
    "promotion.deleted" => ->(e) { "deleted #{e.the("promotion", "title", deleted: true)}" },

    # Rewards
    "reward_import.import.failed" => ->(_e) { "stopped a Rewards import before it finished" },
    "reward_import.import.started" => ->(_e) { "started a Rewards import" },
    "reward_import.import" => ->(_e) { "finished a Rewards import" },
    "reward_import.rollback.failed" => ->(_e) { "stopped a Rewards import reversal before it finished" },
    "reward_import.rollback.started" => ->(_e) { "started reversing a Rewards import" },
    "reward_import.rollback" => ->(_e) { "finished a Rewards import reversal" },
    "reward_qr_batch.created" => lambda { |e|
      count = e.meta["codes_count"].to_i
      points = e.meta["points_value"].to_i
      "printed #{e.count_words(count, "Rewards card", "Rewards cards")} worth " \
        "#{e.count_words(points, "point", "points")} each for #{e.batch_brand_name}" \
        "#{e.parenthetical(e.batch_reference)}"
    },
    "reward_qr_batch.voided" => ->(e) { "cancelled the unclaimed cards in #{e.batch_reference || "a Rewards card batch"}" },
    "reward_qr_batch.file_downloaded" => lambda { |e|
      "downloaded the card file (#{e.meta["print_format"].to_s == "csv" ? "print shop CSV" : "PDF"}) " \
        "for #{e.batch_reference || "a Rewards card batch"}"
    },
    "reward_qr_batch.note_updated" => lambda { |e|
      "#{e.meta["cleared"] ? "cleared" : "edited"} the note on #{e.batch_reference || "a Rewards card batch"}"
    },
    "reward_qr_batch.extended" => lambda { |e|
      "moved the last day to claim #{e.batch_reference || "a Rewards card batch"} to #{e.guam_day(e.meta["to"])}"
    },
    "consumer.account_closed" => ->(e) { "closed their account#{e.closure_pickup_words}" },
    "pickup_store.created" => ->(e) { "added #{e.the("pickup store", quoted: false)}" },
    "pickup_store.updated" => ->(e) { "edited #{e.the("pickup store", quoted: false)}#{e.fields_parenthetical}" },
    "pickup_store.deleted" => ->(e) { "removed #{e.the("pickup store", quoted: false, deleted: true)}" },
    "reward_item.created" => ->(e) { "added #{e.the("Rewards shop item", "title")}" },
    "reward_item.updated" => ->(e) { "edited #{e.the("Rewards shop item", "title")}#{e.fields_parenthetical}" },
    "reward_item.deleted" => ->(e) { "removed #{e.the("Rewards shop item", "title", deleted: true)}" },
    "reward_item.restocked" => ->(e) { e.restock_words },
    # Slice N3: the Notify me send. Automatic, and never names a member.
    "notify_me.sent" => ->(e) { Whole.new(e.notify_sent_words) },
    # Slice N4: member email campaigns and imported lists. No member is ever named.
    "email_campaign.created" => ->(e) { "wrote #{e.campaign_words}" },
    "email_campaign.updated" => lambda { |e|
      "edited #{e.campaign_words}#{e.fields_parenthetical}#{e.meta["back_to_draft"] ? ", so it needs approving again" : ""}"
    },
    "email_campaign.deleted" => ->(e) { "deleted #{e.campaign_words}" },
    "email_campaign.submitted" => ->(e) { "sent #{e.campaign_words} for approval" },
    "email_campaign.approved" => ->(e) { "approved #{e.campaign_words}" },
    "email_campaign.sent_back" => ->(e) { "sent #{e.campaign_words} back to be changed" },
    "email_campaign.scheduled" => ->(e) { "scheduled #{e.campaign_words} for #{e.guam_day(e.meta["scheduled_for"])}" },
    "email_campaign.unscheduled" => ->(e) { "took #{e.campaign_words} off the schedule" },
    "email_campaign.send_started" => ->(e) { "started sending #{e.campaign_words}" },
    "email_campaign.stopped" => ->(e) { "stopped sending #{e.campaign_words}" },
    "email_campaign.test_sent" => ->(e) { "sent themselves a test of #{e.campaign_words}" },
    "email_campaign.sent" => lambda { |e|
      Whole.new("Finished sending #{e.campaign_words}: #{e.count_words(e.meta["sent"].to_i, "member", "members")} " \
                "sent, #{e.meta["skipped"].to_i} skipped, #{e.meta["failed"].to_i} failed")
    },
    "member_list.imported" => lambda { |e|
      "imported #{e.member_list_words} (#{e.count_words(e.meta["matched"].to_i, "member", "members")} " \
        "of #{e.count_words(e.meta["rows_total"].to_i, "row", "rows")})"
    },
    "member_list.deleted" => ->(e) { "removed #{e.member_list_words}" },
    "legacy_rewards.void" => ->(e) { "voided printed Rewards batch #{e.meta["reference"]}" },
    "legacy_rewards.import" => lambda { |e|
      verb = ActiveModel::Type::Boolean.new.cast(e.meta["dry_run"]) ? "checked" : "imported"
      rekeyed = e.meta["rekeyed"].to_i
      rotation = rekeyed.positive? ? ", #{rekeyed} rekeyed" : ""
      "#{verb} a list of older printed Rewards codes (#{e.count_words(e.meta["new_codes"].to_i, "new code", "new codes")}, " \
        "#{e.meta["unchanged"].to_i} already loaded#{rotation}, #{e.count_words(e.meta["batches"].to_i, "batch", "batches")})"
    },
    "reward_category.created" => ->(e) { "added #{e.the("Rewards shop category")}" },
    "reward_category.updated" => ->(e) { "edited #{e.the("Rewards shop category")}#{e.fields_parenthetical}" },
    # The name it had when deleted (kept in the entry), not its first name from the slug.
    "reward_category.deleted" => lambda do |e|
      name = e.meta["category_name"].to_s.strip.presence
      name ? "removed the Rewards shop category #{e.quote(name)}" : "removed #{e.the("Rewards shop category", deleted: true)}"
    end,
    "reward_category.reordered" => ->(_e) { "changed the order of the Rewards shop categories" },
    "reward_redemption.cancelled" => ->(e) { "cancelled a Rewards order#{e.reward_item_words}#{e.parenthetical(e.refund_words)}" },
    "reward_redemption.expired" => lambda { |e|
      "closed a Rewards pickup#{e.reward_item_words} nobody collected#{e.parenthetical(e.refund_words)}"
    },
    "reward_redemption.fulfilled" => lambda { |e|
      "handed over #{e.pickup_words}#{e.reward_item_words}#{e.pickup_store_words} after a 21+ photo ID check"
    },
    # Slice R4: dated store visits. A member's own change says "changed the time"; staff "rebooked".
    "reward_redemption.rescheduled" => lambda { |e|
      verb = e.meta["source"] == "staff" ? "rebooked" : "changed the time of"
      "#{verb} #{e.pickup_words}#{e.reward_item_words}#{e.pickup_store_words} " \
        "#{e.visit_move_words}#{e.meta["was_missed"] ? " after a missed visit" : ""}"
    },
    "reward_redemption.visit_missed" => lambda { |e|
      "marked the visit for #{e.pickup_words}#{e.reward_item_words}#{e.pickup_store_words} as missed" \
        "#{e.meta["before_window_end"] ? " before its pickup time ended" : ""} (points held)"
    },
    "reward_redemption.no_show" => lambda { |e|
      "marked #{e.pickup_words}#{e.reward_item_words} as a no-show" \
        "#{e.meta["before_window_end"] ? " before its pickup time ended" : ""}#{e.parenthetical(e.refund_words)}"
    },
    # Slice R5: the Pickups list download and the warehouse's "Sent to store" mark.
    "reward_redemption.exported" => lambda { |e|
      "downloaded a spreadsheet of #{e.count_words(e.meta["row_count"].to_i, "Rewards order", "Rewards orders")}"
    },
    "reward_redemption.member_lookup" => ->(_e) { "looked up a Rewards member’s orders by member code" },
    "reward_redemption.dispatched" => lambda { |e|
      "marked #{e.count_words(e.meta["pickup_count"].to_i, "Rewards pickup", "Rewards pickups")} as sent to " \
        "#{e.the("pickup store", quoted: false)}"
    },
    "reward_redemption.dispatch_undone" => lambda { |e|
      "marked #{e.count_words(e.meta["pickup_count"].to_i, "Rewards pickup", "Rewards pickups")} as not sent yet to " \
        "#{e.the("pickup store", quoted: false)}"
    },
    # Slice D1: prize drawings. The members drawn are never named, not even masked.
    "reward_drawing.drawn" => lambda { |e|
      "drew #{e.count_words(e.meta["winner_count"].to_i, "winner", "winners")} for #{e.drawing_words}" \
        "#{e.parenthetical(e.count_words(e.meta["entries_total"].to_i, "entry", "entries"))}"
    },
    "reward_drawing.redrawn" => lambda { |e|
      reason = RewardDrawingWinner::REDRAW_REASONS.fetch(e.meta["reason"].to_s, "redrawn")
      "drew a new winner for place #{e.meta["position"].to_i} in #{e.drawing_words} (the last one #{reason})" \
        "#{e.meta["cancelled_pickup"].present? ? " and cancelled their prize pickup #{e.meta["cancelled_pickup"]}" : ""}"
    },
    "reward_drawing.called_off" => lambda { |e|
      "called off #{e.drawing_words} and refunded #{e.count_words(e.meta["refunded_entries"].to_i, "entry", "entries")}" \
        "#{e.parenthetical(e.count_words(e.meta["refunded_points"].to_i, "point", "points"))}"
    },
    "member.lookup" => lambda { |e|
      how = { "phone" => "phone number", "member_code" => "member code", "pickup_code" => "pickup code" }
      "looked up a Rewards member by #{how.fetch(e.meta["method"].to_s, "an exact code")}" \
        "#{e.parenthetical(e.meta["found"] ? nil : "no member found")}"
    },
    # Slice M2. The member is never named; the note isn't logged.
    "member.points_adjusted" => lambda { |e|
      points = e.meta["points"].to_i
      reason = RewardLedgerEntry::ADJUSTMENT_REASONS.fetch(e.meta["reason"].to_s, "other")
      "#{points.negative? ? "took #{-points}" : "added #{points}"} #{points.abs == 1 ? "point" : "points"} " \
        "#{points.negative? ? "from" : "to"} a Rewards member (#{reason})"
    },
    # SMS sign-in: someone texted STOP (or a word like it) to our number. The number isn't shown.
    "consumer.sms_keyword_opt_out" => lambda { |e|
      "stopped all texts to a number that texted #{e.meta["keyword"].to_s.match?(/\A[A-Z]{1,12}\z/) ? e.meta["keyword"] : "STOP"}" \
        "#{e.meta["had_account"] ? "" : " (no Rewards account uses it)"}"
    },
    # ...and texted START again: sign-in codes only, never offers.
    "consumer.sms_keyword_resumed" => lambda { |_e|
      "turned texted sign-in codes back on for a number that texted START (offers by text stay off)"
    },
    "member.suspended" => ->(e) { "paused a Rewards member’s account#{e.closure_pickup_words}" },
    "member.unsuspended" => ->(_e) { "unpaused a Rewards member’s account" },
    "member.account_closed" => ->(e) { "closed a Rewards member’s account for them#{e.closure_pickup_words}" },
    # Slice TB-dash: the Owner's member spreadsheet, and whether it had whole phone numbers.
    "member.exported" => lambda { |e|
      rows = e.meta["row_count"].to_i
      "downloaded the Rewards member list (#{rows.to_fs(:delimited)} #{rows == 1 ? "member" : "members"}, " \
        "#{e.meta["whole_numbers"] ? "with whole phone numbers" : "phone numbers hidden"})"
    },
    "reward_rules.updated" => lambda { |e|
      word = ->(cap) { cap.to_i.positive? ? "#{cap.to_i.to_fs(:delimited)} points" : "no limit" }
      parts = []
      if Array(e.meta["updated_fields"]).include?("rewards_daily_points_cap")
        parts << "changed the Rewards daily points limit from #{word.call(e.meta["previous_daily_points_cap"])} " \
                 "to #{word.call(e.meta["new_daily_points_cap"])}"
      end
      visit = e.visit_rule_words
      parts << "changed the Rewards store visit rules: #{visit}" if visit
      parts.empty? ? "saved the Rewards rules with no change" : parts.join("; ")
    },
    "pickup_desk.member_lookup" => lambda { |e|
      how = e.meta["method"] == "reference" ? "member reference" : "phone number"
      "looked up a Rewards member by #{how} at #{e.the("pickup store", quoted: false)}" \
        "#{e.parenthetical(e.meta["has_pending_pickup"] ? nil : "nothing waiting")}"
    },

    # HR & careers
    "careers.job_posting.created" => lambda { |e|
      "added #{e.the("job", "title")}" \
        "#{e.parenthetical([ e.branch_name, STATUS_WORDS[e.meta["status"]] ].compact.join(", ").presence)}"
    },
    "careers.job_posting.updated" => ->(e) { e.job_updated },
    "careers.job_posting.deleted" => ->(e) { "deleted #{e.the("job", "title", deleted: true)}" },
    "careers.template.created" => lambda { |e|
      "added #{e.the("application form")}#{e.parenthetical(e.branch_name || "all islands")}"
    },
    "careers.template.updated" => lambda { |e|
      "edited #{e.the("application form")}#{e.parenthetical(e.branch_name || "all islands")}#{e.fields_suffix(":")}"
    },
    "careers.template.deleted" => ->(e) { "deleted #{e.the("application form", deleted: true)}" },
    "careers.applications_listed" => ->(e) { "opened the job application list (#{e.meta["count"]} shown)" },
    "careers.application_viewed" => ->(_e) { "viewed a job application" },
    "careers.application.updated" => ->(e) { e.application_updated },
    "careers.application.paper_added" => ->(e) { e.paper_application_added },
    "careers.document_downloaded" => ->(e) { "downloaded a file from #{e.application_reference}" },
    "careers.retention_purge" => ->(e) { e.retention_purge },
    "inquiry.retention_purge" => ->(e) { e.inquiry_retention_purge },

    # Inquiries
    "inquiry.listed" => ->(e) { "opened the inquiry list (#{e.meta["count"]} shown)" },
    "inquiry.viewed" => ->(_e) { "viewed an inquiry" },
    "inquiry.updated" => ->(e) { e.inquiry_updated },
    "inquiry.note_added" => ->(e) { "added a note to #{e.inquiry_ref}" },
    "inquiry.handoff_printed" => ->(e) { "printed the handoff summary for #{e.inquiry_ref}" },

    # System
    "preview.pii_purged" => ->(e) { e.preview_purge },
    "preview.demo_hidden" => ->(e) { "hid #{e.demo_refresh_thing} on the preview site before a demo" },
    "preview.demo_shown" => ->(e) { "showed #{e.demo_refresh_thing} on the preview site again" },
    "sample_data.cleared" => ->(e) { "removed the sample data (#{e.count_words(e.meta["records"].to_i, "record", "records")})" },
    "cms.seed_bundle_loaded" => ->(_e) { "loaded starter content into the site" },
    "cms.content_promoted" => ->(_e) { "copied approved content from the preview site to the live site" }
  }.freeze

  # Record types the sentences name, by the audit entry's target_type. Looked up by name so a type
  # from a later feature (RewardItem) simply reads by its stored slug until its model exists.
  TARGET_TYPES = %w[
    StaffUser StaffRole Branch Announcement Brand BrandCategory HistoryMilestone LeadershipProfile ContactDesk
    CommunityInitiative CuratedEvent MediaAsset ExternalEventSnapshot Promotion RewardQrBatch JobPosting
    ApplicationFormTemplate PickupStore RewardItem RewardCategory EmailCampaign MemberList
  ].freeze

  def self.present(logs)
    new(logs).entries
  end

  def initialize(logs)
    @logs = logs.to_a
    @records = load_records
  end

  def entries
    @logs.map { |log| Entry.new(log, @records).as_json }
  end

  private

  # One query per record type for the whole page, not one per entry.
  def load_records
    wanted = Hash.new { |hash, key| hash[key] = Set.new }
    @logs.each do |log|
      meta = log.metadata_json.is_a?(Hash) ? log.metadata_json : {}
      wanted["StaffUser"] << log.actor_staff_user_id if log.actor_staff_user_id
      wanted[log.target_type] << log.target_id if TARGET_TYPES.include?(log.target_type)
      wanted["Branch"] << meta["branch_id"] if meta["branch_id"]
      wanted["Brand"] << meta["brand_id"] if meta["brand_id"]
      wanted["StaffUser"] << meta["assigned_to_staff_user_id"] if meta["assigned_to_staff_user_id"]
      wanted["CuratedEvent"] << meta["curated_event_id"] if meta["curated_event_id"]
      wanted["RewardItem"] << meta["reward_item_id"] if meta["reward_item_id"]
      wanted["MediaAsset"] << meta["media_asset_id"] if meta["media_asset_id"]
      wanted["PickupStore"] << meta["pickup_store_id"] if meta["pickup_store_id"]
      %w[assignments assignments_before assignments_after assignments_restored].each do |key|
        Array(meta[key]).each do |assignment|
          next unless assignment.is_a?(Hash)

          wanted["Branch"] << assignment["branch_id"] if assignment["branch_id"]
          wanted["PickupStore"] << assignment["pickup_store_id"] if assignment["pickup_store_id"]
          wanted["StaffRole:slug"] << assignment["role_slug"] if assignment["role_slug"]
        end
      end
      wanted["StaffRole:slug"] << meta["copied_from_role_slug"] if meta["copied_from_role_slug"]
    end

    wanted.each_with_object({}) do |(type, ids), loaded|
      if type == "StaffRole:slug"
        loaded[type] = StaffRole.where(slug: ids.to_a).index_by(&:slug)
        next
      end
      model = type.safe_constantize
      next unless model.is_a?(Class) && model < ApplicationRecord

      numeric = ids.map(&:to_s).select { |id| id.match?(/\A\d+\z/) }.map(&:to_i)
      loaded[type] = model.where(id: numeric).index_by(&:id)
    end
  end

  # One audit entry with its records at hand. Public methods are the vocabulary the templates use.
  class Entry
    attr_reader :log, :meta

    def initialize(log, records)
      @log = log
      @records = records
      @meta = log.metadata_json.is_a?(Hash) ? log.metadata_json : {}
    end

    def as_json(*)
      area = AuditLogVocabulary.area_for(log.action)
      {
        summary: summary(area),
        actor: actor.slice(:kind, :name, :staff_user_id),
        area: { key: area.key, label: area.label },
        automatic: automatic?,
        known_action: TEMPLATES.key?(log.action)
      }
    end

    def automatic?
      log.actor_role == "system" && log.actor_staff_user_id.nil?
    end

    # ---- sentence building -------------------------------------------------------------------

    def summary(area)
      template = TEMPLATES[log.action]
      return fallback(area) unless template

      words = template.call(self)
      return capitalize(words.text) if words.is_a?(Whole)

      automatic? ? "Automatic: #{words}" : "#{actor[:name]} #{words}"
    rescue StandardError => e
      # A stored entry that no longer matches its template must never break the page.
      Rails.logger.warn("[AuditLogPresenter] #{log.action} ##{log.id}: #{e.class}: #{e.message}")
      fallback(area)
    end

    def fallback(area)
      who = actor[:kind] == "staff" ? actor[:name] : "Someone"
      "#{who} made a change in #{area.phrase}"
    end

    def actor
      @actor ||= if log.actor_staff_user_id
        staff = record("StaffUser", log.actor_staff_user_id)
        name = staff ? staff_name(staff, mark_inactive: true) : "A former staff member"
        { kind: "staff", name: name, staff_user_id: log.actor_staff_user_id }
      elsif log.actor_role == "system"
        { kind: "system", name: "Automatic" }
      elsif log.actor_role == "consumer"
        { kind: "member", name: "A Rewards member" }
      else
        { kind: "unknown", name: "Someone" }
      end
    end

    def record(type, id)
      return nil if id.nil?

      @records.dig(type, id.to_s.to_i)
    end

    def target_record
      @target_record ||= record(log.target_type, log.target_id)
    end

    def quote(text)
      "“#{text}”"
    end

    def possessive(name)
      "#{name}’s"
    end

    def parenthetical(text)
      text.present? ? " (#{text})" : ""
    end

    def capitalize(text)
      text.sub(/\A[a-z]/, &:upcase)
    end

    def count_words(count, one, many)
      "#{count} #{count == 1 ? one : many}"
    end

    def humanize_slug(slug)
      slug.to_s.split(/[-_\s]+/).reject(&:empty?).map { |part| part.match?(/\A\d+\z/) ? part : part.capitalize }.join(" ").presence
    end

    # The record's current name, else a readable form of the slug its entry kept, else nil.
    def name_of(attribute, slug_key: "slug")
      live = target_record.public_send(attribute).to_s.strip.presence if target_record.respond_to?(attribute)
      live || humanize_slug(meta[slug_key])
    end

    # "the brand Island Lager", "the event “Night Market”", or "a brand that was later deleted"
    # ("a brand" when the entry itself is the deletion).
    def the(noun, attribute = "name", slug_key: "slug", quoted: true, deleted: false)
      name = name_of(attribute, slug_key: slug_key)
      return "the #{noun} #{quoted ? quote(name) : name}" if name

      deleted ? "#{article(noun)} #{noun}" : "#{article(noun)} #{noun} that was later deleted"
    end

    def article(noun)
      noun.match?(/\A[aeiou]/i) ? "an" : "a"
    end

    def list_sentence(items)
      items = items.compact
      return items.first.to_s if items.size <= 1

      "#{items[0..-2].join(", ")} and #{items.last}"
    end

    def field_labels(fields = meta["updated_fields"])
      Array(fields).map { |field| AuditLogVocabulary.field_label(field) }.uniq
    end

    def fields_text(labels = field_labels)
      return nil if labels.empty?

      shown = labels.first(FIELD_LIST_LIMIT)
      rest = labels.size - shown.size
      rest.positive? ? "#{shown.join(", ")} and #{rest} more" : shown.join(", ")
    end

    def fields_parenthetical(labels = field_labels)
      parenthetical(fields_text(labels))
    end

    def fields_suffix(separator, labels = field_labels)
      text = fields_text(labels)
      text ? "#{separator} #{text}" : ""
    end

    # ---- people and roles --------------------------------------------------------------------

    def staff_name(staff, mark_inactive: false)
      name = staff.full_name.to_s.strip.presence || "A staff member"
      mark_inactive && staff.deactivated? ? "#{name} #{NO_LONGER_ACTIVE}" : name
    end

    def target_staff
      staff = log.target_type == "StaffUser" ? target_record : nil
      staff ? staff_name(staff) : "a staff member who was later removed"
    end

    def role_name
      target_record&.name.presence || meta["role_label"].presence || humanize_slug(meta["role_slug"]) || "a role"
    end

    def role_name_for_slug(slug)
      @records.dig("StaffRole:slug", slug)&.name || humanize_slug(slug)
    end

    # "Island manager · Saipan Branch, HR"
    def assignments_phrase(assignments)
      Array(assignments).filter_map { |assignment| assignment_label(assignment) }.join(", ").presence
    end

    def assignment_label(assignment)
      return nil unless assignment.is_a?(Hash)

      slug = assignment["role_slug"]
      role = @records.dig("StaffRole:slug", slug)&.name || assignment["role_label"].presence || humanize_slug(slug) || "a role"
      place = if assignment["branch_id"]
        record("Branch", assignment["branch_id"])&.name || "an island"
      elsif assignment["pickup_store_id"]
        record("PickupStore", assignment["pickup_store_id"])&.name || "a pickup store"
      end
      place ? "#{role} · #{place}" : role
    end

    def staff_updated
      clauses = []
      if meta.key?("assignments_after")
        # Compare by what the assignment is (role, island, store), then word it: two stores can share
        # a name, and a move between them is still a change.
        identity = ->(a) { a.is_a?(Hash) ? a.values_at("role_slug", "branch_id", "pickup_store_id") : a }
        before = Array(meta["assignments_before"]).select { |a| a.is_a?(Hash) }
        after = Array(meta["assignments_after"]).select { |a| a.is_a?(Hash) }
        before_ids = before.map(&identity)
        after_ids = after.map(&identity)
        added = after.reject { |a| before_ids.include?(identity.call(a)) }.filter_map { |a| assignment_label(a) }
        removed = before.reject { |a| after_ids.include?(identity.call(a)) }.filter_map { |a| assignment_label(a) }
        changes = []
        changes << "added #{added.join(", ")}" if added.any?
        changes << "removed #{removed.join(", ")}" if removed.any?
        clauses << (changes.any? ? "changed #{possessive(target_staff)} roles: #{changes.join("; ")}" : "saved #{possessive(target_staff)} roles with no changes")
      end
      clauses << "updated #{possessive(target_staff)} name" if Array(meta["updated_fields"]).include?("full_name")
      clauses.any? ? clauses.join(" and ") : "updated #{possessive(target_staff)} details"
    end

    def role_updated
      clauses = permission_clauses
      text = if clauses.empty?
        # A rename or a new description changes no permissions.
        "updated the role #{quote(role_name)}"
      else
        shown = clauses.first(CLAUSE_LIMIT)
        rest = clauses.size - shown.size
        tail = rest.positive? ? "; and #{count_words(rest, "more change", "more changes")}" : ""
        "changed what #{quote(role_name)} can do: #{shown.join("; ")}#{tail}"
      end
      affected = meta["staff_affected"].to_i
      affected.positive? ? "#{text} (affects #{count_words(affected, "person", "people")})" : text
    end

    def permission_clauses
      verb = ->(level) { level.to_s == "manage" ? "edit" : "see" }
      clauses = []
      (meta["permissions_added"] || {}).each { |key, level| clauses << "can now #{verb.call(level)} #{permission_label(key)}" }
      (meta["permissions_changed"] || {}).each do |key, change|
        to = change.is_a?(Hash) ? change["to"] : change
        clauses << (to.to_s == "manage" ? "can now edit #{permission_label(key)}" : "can now only see #{permission_label(key)}")
      end
      (meta["permissions_removed"] || {}).each_key { |key| clauses << "can no longer see #{permission_label(key)}" }
      clauses
    end

    def permission_label(key)
      StaffPermissionCatalog::PERMISSIONS[key.to_s]&.label || AuditLogVocabulary.field_label(key.to_s.tr(".", "_"))
    end

    # ---- Ambros site -------------------------------------------------------------------------

    def branch_name(key = "branch_id")
      id = meta[key]
      return nil if id.nil?

      record("Branch", id)&.name || "an island"
    end

    def where_phrase
      branch_name || "all islands"
    end

    # "the new inquiry emails (Sales & New Accounts, Guam)" — never the address, which the log
    # doesn't store.
    def alert_recipient_phrase
      what = meta["alert_kind"] == "new_application" ? "the new job application emails" : "the new inquiry emails"
      team = meta["team"].present? ? Inquiry::TEAM_LABELS.fetch(meta["team"], "one team") : nil
      island = branch_name || "every island"
      "#{what} (#{[ team, island ].compact.join(', ')})"
    end

    def announcement_phrase
      title = target_record&.title.to_s.strip.presence
      title ? "the announcement #{quote(title)}" : "an announcement"
    end

    def batch_brand_name
      record("Brand", meta["brand_id"])&.name.presence || humanize_slug(meta["brand_slug"]) || "a brand"
    end

    def milestone_phrase(deleted: false)
      milestone = target_record
      name = if milestone
        [ milestone.year_label, milestone.title ].map { |part| part.to_s.strip.presence }.compact.join(" · ")
      else
        [ meta["year_label"].to_s.strip.presence, humanize_slug(meta["era_slug"]) ].compact.join(" · ")
      end
      return "the history stop #{name}" if name.present?

      deleted ? "a history stop" : "a history stop that was later deleted"
    end

    def desk_phrase(deleted: false)
      name = name_of("name")
      return "the #{name} desk" if name

      deleted ? "a contact desk" : "a contact desk that was later deleted"
    end

    def photo_phrase(asset = target_record)
      alt = asset.respond_to?(:alt_text) ? asset.alt_text.to_s.strip.presence : nil
      alt ? "the photo #{quote(alt)}" : "a photo"
    end

    def meta_record(type, key)
      meta[key] ? record(type, meta[key]) : nil
    end

    def slot_words
      MediaSlots.key?(meta["slot"]) ? "for the #{MediaSlots.fetch(meta["slot"]).label.downcase}" : nil
    end

    REFUSAL_WORDS = {
      "not_a_photo" => "it isn't a photo we can use", "type_mismatch" => "it isn't the kind of photo its name says",
      "hidden_content" => "something besides a photo was hidden inside it", "too_many_pixels" => "it's over 50 megapixels",
      "too_large_file" => "it's over 25 MB", "unreadable" => "it couldn't be read",
      "missing_file" => "the file never arrived", "storage_unavailable" => "photo storage couldn't be reached",
      "slot_rules" => "a page that uses the photo doesn't allow the new answers",
      "photo_changed" => "the photo was archived, replaced or cleared meanwhile"
    }.freeze

    def refusal_words
      REFUSAL_WORDS[meta["refusal_code"]]
    end

    def photo_updated
      fields = Array(meta["updated_fields"])
      if fields == [ "depicts_alcohol_or_tobacco" ]
        marked = meta["depicts_alcohol_or_tobacco"] ? "as showing" : "as not showing"
        return "marked #{photo_phrase} #{marked} alcohol or tobacco"
      end

      "edited #{photo_phrase}#{fields_parenthetical}"
    end

    def legal_texts_phrase
      labels = field_labels(Array(meta["updated_fields"]))
      labels.any? ? list_sentence(labels) : "legal pages"
    end

    def legal_updated
      fields = Array(meta["updated_fields"])
      age_check = meta["age_gate_copy_version_changed"] == true
      labels = field_labels(fields - [ "age_gate_copy_version" ])
      parts = []
      parts << "updated the #{list_sentence(labels)}" if labels.any?
      parts << "asked Current Guam visitors to confirm their age again" if age_check
      parts.any? ? parts.join(" and ") : "updated the legal pages"
    end

    # ---- Current Guam and Rewards ------------------------------------------------------------

    def candidate_phrase
      title = target_record&.title.presence || record("CuratedEvent", meta["curated_event_id"])&.title.presence ||
              humanize_slug(meta["slug"])
      title ? "the HåfaPass event #{quote(title)}" : "a HåfaPass event"
    end

    def batch_reference
      ref = meta["public_reference"].presence || target_record&.public_reference
      ref ? "batch #{ref}" : nil
    end

    # "Mar 1, 2027" in Guam time, from a stored ISO time; "a later day" if it can't be read.
    def guam_day(iso)
      Time.iso8601(iso.to_s).in_time_zone("Pacific/Guam").strftime("%b %-d, %Y")
    rescue ArgumentError
      "a later day"
    end

    # Slice N4: "the member email “Summer Sips is here”", by its live subject or the one it was logged with.
    def campaign_words
      subject = target_record&.subject.presence || meta["subject"].to_s.strip.presence
      subject ? "the member email #{quote(subject)}" : "a member email"
    end

    def member_list_words
      name = target_record&.name.presence || meta["title"].to_s.strip.presence
      name ? "the member list #{quote(name)}" : "a member list"
    end

    # Slice N3: "Told 12 members that the promotion “Summer Sips” started (5 by email); 1 paused or
    # closed account skipped".
    def notify_sent_words
      promotion = log.target_type == "Promotion"
      told = meta["notified"].to_i
      emailed = meta["mailed"].to_i
      skipped = meta["skipped"].to_i
      what = promotion ? "#{the("promotion", "title")} started" : "#{the("Rewards shop item", "title")} is back in stock"
      words = "Told #{count_words(told, "member", "members")} that #{what}#{" (#{emailed} by email)" if emailed.positive?}"
      skipped.positive? ? "#{words}; #{count_words(skipped, "paused or closed account", "paused or closed accounts")} skipped" : words
    end

    # " for “Beach Towel”" while the shop item exists; nothing once it's gone.
    # "added 5 to the stock of the Rewards shop item “Beach Towel” (now 25)", or "took 3 off …".
    def restock_words
      change = meta["change"].to_i
      item = the("Rewards shop item", "title")
      now = meta["stock_after"].is_a?(Integer) ? " (now #{meta["stock_after"]})" : ""
      words = change.negative? ? "took #{-change} off the stock of #{item}#{now}" : "added #{change} to the stock of #{item}#{now}"
      "#{words}#{restock_reason_words}"
    end

    # " and cancelled 2 waiting pickups (points returned)"; nothing when there were none.
    def closure_pickup_words
      count = meta["cancelled_pickups"].to_i
      return "" unless count.positive?

      " and cancelled #{count} waiting #{count == 1 ? "pickup" : "pickups"} (points returned)"
    end

    # ". Reason: Damaged" or ". Reason: Other (“box was short”)"; nothing for a restock saved
    # before reasons were asked.
    def restock_reason_words
      label = RewardItem::RESTOCK_REASONS[meta["reason"].to_s]
      return "" unless label

      note = meta["note"].to_s.squish.presence
      ". Reason: #{label}#{note ? " (#{quote(note)})" : ""}"
    end

    def reward_item_words
      title = record("RewardItem", meta["reward_item_id"])&.title.to_s.strip.presence
      title ? " for #{quote(title)}" : ""
    end

    # "the prize drawing “Island Cooler”", or "a prize drawing" once it's gone.
    def drawing_words
      title = record("RewardItem", meta["reward_item_id"])&.title.to_s.strip.presence
      title ? "the prize drawing #{quote(title)}" : "a prize drawing"
    end

    # "Rewards pickup CG-7K3QXM" (the code is a plain reference, never personal data).
    def pickup_words
      code = meta["confirmation_code"].to_s.strip
      code.empty? ? "a Rewards pickup" : "Rewards pickup #{code}"
    end

    # " at Tamuning Store" while the store exists.
    def pickup_store_words
      name = record("PickupStore", meta["pickup_store_id"])&.name.to_s.strip.presence
      name ? " at #{name}" : ""
    end

    # Slice R4: "from Dec 22, 10 AM – 12 PM to Dec 23, 1 – 3 PM" (Guam days, as booked).
    def visit_move_words
      from = visit_slot_words(meta["from_date"], meta["from_window"])
      to = visit_slot_words(meta["to_date"], meta["to_window"])
      from ? "from #{from} to #{to}" : "to #{to}"
    end

    def visit_slot_words(date, window)
      day = Date.iso8601(date.to_s).strftime("%b %-d")
      label = RewardRedemption.window_label(window.to_s)
      label ? "#{day}, #{label}" : day
    rescue Date::Error
      nil
    end

    VISIT_RULE_WORDS = {
      "visit_window_minutes" => [ "visit windows", ->(v) { v.to_i % 60 == 0 ? "#{v.to_i / 60} h" : "#{v.to_i} min" } ],
      "visit_days_ahead" => [ "days ahead", ->(v) { v.to_i.to_s } ],
      "visit_same_day" => [ "same-day booking", ->(v) { ActiveModel::Type::Boolean.new.cast(v) ? "on" : "off" } ],
      "visit_lead_minutes" => [ "lead time", ->(v) { "#{v.to_i} min" } ],
      "missed_visit_policy" => [ "missed visits", ->(v) { v.to_s == "refund" ? "points back" : "points held" } ]
    }.freeze

    # "visit windows 2 h → 90 min, days ahead 14 → 21", from the logged old and new values.
    def visit_rule_words
      changes = meta["visit_rules"]
      return nil unless changes.is_a?(Hash) && changes.any?

      # In the rules' own order (the stored metadata's key order isn't kept).
      VISIT_RULE_WORDS.filter_map do |key, (label, format)|
        change = changes[key]
        next unless change.is_a?(Hash)

        "#{label} #{format.call(change["from"])} → #{format.call(change["to"])}"
      end.join(", ").presence
    end

    def refund_words
      points = meta["refunded_points"]
      points.nil? ? nil : "#{count_words(points.to_i, "point", "points")} refunded"
    end

    # ---- HR & careers ------------------------------------------------------------------------

    def job_updated
      title = the("job", "title")
      fields = Array(meta["updated_fields"])
      other = fields_parenthetical(field_labels(fields - %w[status published_at]))
      return "edited #{title}#{other}" unless fields.include?("status")

      case meta["status"]
      when "open" then "opened #{title}#{other}"
      when "closed" then "closed #{title}#{other}"
      else "moved #{title} back to draft#{other}"
      end
    end

    def application_reference
      ref = meta["public_reference"].presence
      ref ? "application #{ref}" : "an application"
    end

    def application_updated
      fields = Array(meta["updated_fields"])
      ref = application_reference
      clauses = []
      decision = DECISION_WORDS[meta["closed_reason"].to_s]
      if fields.include?("status")
        status = STATUS_WORDS.fetch(meta["status"].to_s, meta["status"].to_s.capitalize)
        clauses << "moved #{ref} to #{status}#{decision ? " (#{decision})" : ""}"
      elsif fields.include?("closed_reason")
        clauses << (decision ? "recorded the decision on #{ref} as #{decision}" : "cleared the decision on #{ref}")
      end
      if fields.include?("legal_hold_at")
        clauses << (meta["legal_hold"] ? "put #{ref} on legal hold" : "took #{ref} off legal hold")
      end
      # The decision date and keep-until date follow from the status (LC-16); they aren't separate edits.
      rest = field_labels(fields - %w[status legal_hold_at legal_hold_reason closed_reason decided_at retain_until])
      clauses << "updated #{ref} (#{fields_text(rest)})" if rest.any?
      clauses.any? ? clauses.join(" and ") : "updated #{ref}"
    end

    def paper_application_added
      scans = meta["scans_attached"].to_i
      scan_words = scans.positive? ? " with #{count_words(scans, "scan", "scans")} of the form" : ""
      version = meta["privacy_notice_version"].presence
      notice = version ? " (signed notice #{version})" : ""
      "added paper #{application_reference}#{scan_words}#{notice}"
    end

    def retention_purge
      purged = meta["purged_count"].to_i
      held = meta["skipped_legal_hold_count"].to_i
      kept = held.positive? ? " (#{held} kept on legal hold)" : ""
      return "checked for job applications past their keep-until date and found none to delete#{kept}" if purged.zero?

      "deleted #{count_words(purged, "job application", "job applications")} past their keep-until date#{kept}"
    end

    # ---- Inquiries ---------------------------------------------------------------------------

    def inquiry_ref
      meta["public_reference"].presence ? "inquiry #{meta["public_reference"]}" : "an inquiry"
    end

    def inquiry_updated
      ref = inquiry_ref
      fields = Array(meta["updated_fields"])
      clauses = []
      unassigned = fields.include?("assigned_to_staff_user_id") && meta["assigned_to_staff_user_id"].nil?
      if fields.include?("assigned_to_staff_user_id")
        assignee = record("StaffUser", meta["assigned_to_staff_user_id"])
        clauses << if unassigned
          "took #{ref} back from the person who had it"
        else
          "assigned #{ref} to #{assignee ? staff_name(assignee) : "a former staff member"}"
        end
      end
      outcome = INQUIRY_OUTCOME_WORDS[meta["closing_outcome"]]
      if meta["status_to"].present?
        status = case meta["status_to"]
        when "closed" then "closed #{ref}#{outcome ? " (#{outcome})" : ""}"
        when "spam" then "marked #{ref} as not a real inquiry (spam)"
        when "new" then "reopened #{ref}"
        else "marked #{ref} as #{STATUS_WORDS.fetch(meta["status_to"], meta["status_to"].to_s)}"
        end
        # Assigning moves New to Assigned, and unassigning moves it back: one clause says it.
        clauses << status unless (meta["status_to"] == "assigned" && clauses.any?) ||
                                 (meta["status_to"] == "new" && meta["status_from"] == "assigned" && unassigned)
      elsif fields.include?("closing_outcome") && outcome
        clauses << "changed how #{ref} ended to #{outcome}"
      end
      if fields.include?("legal_hold_at")
        clauses << (meta["legal_hold"] ? "put #{ref} on legal hold" : "took #{ref} off legal hold")
      end
      rest = field_labels(fields - %w[status assigned_to_staff_user_id closing_outcome closed_at legal_hold_at legal_hold_reason])
      clauses << "updated #{ref} (#{fields_text(rest)})" if rest.any?
      clauses.any? ? clauses.join(" and ") : "updated #{ref}"
    end

    # LC-19: counts only, never which inquiries.
    def inquiry_retention_purge
      done = meta["anonymized_count"].to_i
      held = meta["skipped_legal_hold_count"].to_i
      kept = held.positive? ? " (#{held} kept on legal hold)" : ""
      months = meta["retention_months"].presence || 24
      return "checked for inquiries closed over #{months} months ago and found none to clear#{kept}" if done.zero?

      "removed the contact details and messages from #{count_words(done, "inquiry", "inquiries")} " \
        "closed over #{months} months ago#{kept}"
    end

    # ---- System ------------------------------------------------------------------------------

    # preview:demo_refresh (PreviewDemoRefresh) hides and re-shows sample rows, one entry per row.
    DEMO_REFRESH_THINGS = {
      "CuratedEvent" => "a sample event",
      "LeadershipProfile" => "a leadership card",
      "RewardItem" => "a sample prize drawing",
      "RewardCategory" => "the Prize drawings shop category",
      "PickupStore" => "a sample pickup store",
      "ContactDesk" => "a desk's demo phone number",
      "Branch" => "an island's placeholder main line"
    }.freeze

    def demo_refresh_thing
      DEMO_REFRESH_THINGS.fetch(log.target_type, "a sample record")
    end

    def preview_purge
      counts = PURGE_COUNT_WORDS.filter_map do |key, one, many|
        count = meta[key].to_i
        count.positive? ? count_words(count, one, many) : nil
      end
      if meta["purge_all"]
        "removed all test data from the preview site#{parenthetical(counts.join(", ").presence)}"
      else
        "removed old test data from the preview site#{parenthetical(counts.join(", ").presence)}"
      end
    end
  end
end

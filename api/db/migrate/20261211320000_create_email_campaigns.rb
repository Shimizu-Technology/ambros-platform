# Slice N4: email campaigns to Rewards members (marketing blasts).
#
# Nothing here copies a member's phone or email. A manual list (member_lists, filled from a CSV)
# keeps only which members matched and where their consent came from; a campaign's recipients
# keep the member's id, what happened to their email and the provider's message id.
#
#   email_campaigns            subject, preheader, body (markdown) and the segment it goes to, with
#                              who wrote, submitted and approved it and when it was sent
#   email_campaign_recipients  one row per member per campaign (the unique key that makes sending
#                              idempotent): queued, sending, sent, skipped (with why) or failed
#   member_lists / entries     a list imported from a CSV, matched to members
class CreateEmailCampaigns < ActiveRecord::Migration[8.1]
  def change
    create_table :member_lists do |t|
      t.string :name, null: false
      t.references :created_by_staff_user, null: false, foreign_key: { to_table: :staff_users }
      t.integer :rows_total, null: false, default: 0
      t.integer :matched_count, null: false, default: 0
      t.jsonb :refused_counts, null: false, default: {}
      t.timestamps
    end
    add_check_constraint :member_lists, "char_length(btrim(name)) BETWEEN 1 AND 80", name: "member_lists_name_length"

    create_table :member_list_entries do |t|
      t.references :member_list, null: false, foreign_key: { on_delete: :cascade }, index: false
      t.references :consumer_account, null: false, foreign_key: true
      t.string :consent_source, null: false
      t.datetime :created_at, null: false
    end
    add_index :member_list_entries, %i[member_list_id consumer_account_id], unique: true
    add_check_constraint :member_list_entries, "char_length(btrim(consent_source)) BETWEEN 1 AND 120",
                         name: "member_list_entries_consent_source_length"

    create_table :email_campaigns do |t|
      t.string :subject, null: false
      t.string :preheader
      t.text :body_markdown, null: false
      t.jsonb :segment, null: false, default: {}
      t.string :status, null: false, default: "draft"
      t.references :created_by_staff_user, null: false, foreign_key: { to_table: :staff_users }
      t.references :last_edited_by_staff_user, foreign_key: { to_table: :staff_users }, index: false
      t.references :submitted_by_staff_user, foreign_key: { to_table: :staff_users }, index: false
      t.datetime :submitted_at
      t.references :approved_by_staff_user, foreign_key: { to_table: :staff_users }, index: false
      t.datetime :approved_at
      t.references :started_by_staff_user, foreign_key: { to_table: :staff_users }, index: false
      t.datetime :scheduled_for
      t.datetime :send_started_at
      # Set once the segment has been turned into recipient rows, at send time.
      t.datetime :recipients_built_at
      t.datetime :sent_at
      t.datetime :stopped_at
      t.integer :lock_version, null: false, default: 0
      t.timestamps
    end
    add_index :email_campaigns, %i[status scheduled_for]
    add_check_constraint :email_campaigns,
                         "status IN ('draft', 'awaiting_approval', 'approved', 'scheduled', 'sending', 'sent', 'stopped')",
                         name: "email_campaigns_valid_status"
    add_check_constraint :email_campaigns, "char_length(btrim(subject)) BETWEEN 1 AND 150",
                         name: "email_campaigns_subject_length"
    add_check_constraint :email_campaigns, "preheader IS NULL OR char_length(preheader) <= 150",
                         name: "email_campaigns_preheader_length"
    add_check_constraint :email_campaigns, "char_length(body_markdown) <= 10000", name: "email_campaigns_body_length"
    # Past approval, a campaign always names who approved it; a scheduled one has its time.
    add_check_constraint :email_campaigns,
                         "status IN ('draft', 'awaiting_approval') OR (approved_by_staff_user_id IS NOT NULL AND approved_at IS NOT NULL)",
                         name: "email_campaigns_approved_shape"
    add_check_constraint :email_campaigns, "status <> 'scheduled' OR scheduled_for IS NOT NULL",
                         name: "email_campaigns_scheduled_shape"

    create_table :email_campaign_recipients do |t|
      t.references :email_campaign, null: false, foreign_key: true, index: false
      t.references :consumer_account, null: false, foreign_key: true, index: false
      t.string :status, null: false, default: "queued"
      t.string :skip_reason
      t.string :error_code
      t.integer :attempts, null: false, default: 0
      t.datetime :claimed_at
      t.datetime :sent_at
      t.boolean :sandboxed, null: false, default: false
      t.string :provider_message_id
      # The unsubscribe token this email carries (encrypted), minted once so a retry is
      # byte-identical, and its SHA-256 so an unsubscribe can be traced back to the campaign.
      t.text :link_token
      t.string :link_token_digest
      t.timestamps
    end
    add_index :email_campaign_recipients, %i[email_campaign_id consumer_account_id], unique: true,
                                                                                     name: "index_email_campaign_recipients_one_per_member"
    add_index :email_campaign_recipients, %i[email_campaign_id status]
    add_index :email_campaign_recipients, %i[consumer_account_id claimed_at], name: "index_email_campaign_recipients_cap"
    add_index :email_campaign_recipients, :provider_message_id, unique: true, where: "provider_message_id IS NOT NULL"
    add_index :email_campaign_recipients, :link_token_digest, where: "link_token_digest IS NOT NULL"
    add_check_constraint :email_campaign_recipients, "status IN ('queued', 'sending', 'sent', 'skipped', 'failed')",
                         name: "email_campaign_recipients_valid_status"
    add_check_constraint :email_campaign_recipients, "status <> 'skipped' OR skip_reason IS NOT NULL",
                         name: "email_campaign_recipients_skip_reason"
  end
end

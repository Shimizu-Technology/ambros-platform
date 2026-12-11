# Slice N4 (PR B): what happened to each campaign email after it left, from Resend's webhook.
#
#   email_campaign_recipients  first delivered, opened and clicked times; a bounce (with its type)
#                              or a spam complaint; and an unsubscribe through this email's link
#   resend_webhook_events      one row per webhook message id (svix-id), so a replayed or retried
#                              message is applied once. Holds the id, type and time only.
#   consent_events.source      gains "bounce" and "complaint": a hard bounce or a spam complaint
#                              opts that address out like an unsubscribe does
#
# The consent_events CHECK is swapped live-safe, like 20261211290100: added NOT VALID in a short
# transaction that gives up after 5 seconds, then validated outside it.
class AddEmailCampaignTracking < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  OLD_SOURCES = %w[signup preferences unsubscribe_link staff import keyword].freeze
  NEW_SOURCES = (OLD_SOURCES + %w[bounce complaint]).freeze

  def up
    transaction do
      add_column :email_campaign_recipients, :delivered_at, :datetime unless column_exists?(:email_campaign_recipients, :delivered_at)
      add_column :email_campaign_recipients, :opened_at, :datetime unless column_exists?(:email_campaign_recipients, :opened_at)
      add_column :email_campaign_recipients, :clicked_at, :datetime unless column_exists?(:email_campaign_recipients, :clicked_at)
      add_column :email_campaign_recipients, :bounced_at, :datetime unless column_exists?(:email_campaign_recipients, :bounced_at)
      add_column :email_campaign_recipients, :bounce_type, :string unless column_exists?(:email_campaign_recipients, :bounce_type)
      add_column :email_campaign_recipients, :complained_at, :datetime unless column_exists?(:email_campaign_recipients, :complained_at)
      unless column_exists?(:email_campaign_recipients, :unsubscribed_at)
        add_column :email_campaign_recipients, :unsubscribed_at, :datetime
      end

      unless table_exists?(:resend_webhook_events)
        create_table :resend_webhook_events do |t|
          t.string :svix_id, null: false
          t.string :event_type, null: false
          t.datetime :received_at, null: false
        end
        add_index :resend_webhook_events, :svix_id, unique: true
        add_index :resend_webhook_events, :received_at
      end
    end

    transaction do
      execute "SET LOCAL lock_timeout = '5s'"
      remove_check_constraint :consent_events, name: "consent_events_valid_source", if_exists: true
      add_check_constraint :consent_events, sources_sql(NEW_SOURCES), name: "consent_events_valid_source", validate: false
    end
    validate_check_constraint :consent_events, name: "consent_events_valid_source"
  end

  def down
    transaction do
      execute "SET LOCAL lock_timeout = '5s'"
      remove_check_constraint :consent_events, name: "consent_events_valid_source", if_exists: true
      add_check_constraint :consent_events, sources_sql(OLD_SOURCES), name: "consent_events_valid_source", validate: false
    end
    validate_check_constraint :consent_events, name: "consent_events_valid_source"
    drop_table :resend_webhook_events, if_exists: true
    %i[delivered_at opened_at clicked_at bounced_at bounce_type complained_at unsubscribed_at].each do |column|
      remove_column :email_campaign_recipients, column, if_exists: true
    end
  end

  private

  def sources_sql(sources)
    "source IN (#{sources.map { |s| connection.quote(s) }.join(', ')})"
  end
end

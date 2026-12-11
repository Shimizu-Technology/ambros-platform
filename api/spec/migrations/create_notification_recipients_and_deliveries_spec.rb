require "rails_helper"
require Rails.root.join("db/migrate/20261211120000_create_notification_recipients_and_deliveries")

# Slice N1a deploy safety: the migration copies today's env-var recipients into the new table so
# nothing stops sending at deploy, skips personal and malformed addresses, and rolls back cleanly.
# DDL is transactional in PostgreSQL, so the example's transaction restores the schema afterwards.
RSpec.describe CreateNotificationRecipientsAndDeliveries do
  def migrate(direction)
    ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
  end

  after do
    NotificationRecipient.reset_column_information
    NotificationDelivery.reset_column_information
  end

  it "seeds recipients from the env vars, then rolls back cleanly" do
    env = {
      "INQUIRY_ALERT_EMAIL_SALES_ACCOUNTS" => "sales@ambros.example.test",
      "INQUIRY_ALERT_EMAIL_EVENTS_ORDERS" => "events@ambros.example.test, events-2@ambros.example.test",
      "INQUIRY_ALERT_EMAIL_ISLAND_DESK" => "desk@#{PlatformMode::PERSONAL_EMAIL_DOMAINS.first}",
      "INQUIRY_DEFAULT_ALERT_EMAIL" => "default@ambros.example.test",
      "CAREERS_HR_ALERT_EMAIL" => "not-an-address"
    }
    allow(ENV).to receive(:[]).and_call_original
    env.each { |key, value| allow(ENV).to receive(:[]).with(key).and_return(value) }

    migrate(:down)
    expect(ActiveRecord::Base.connection.table_exists?(:notification_recipients)).to be(false)
    expect(ActiveRecord::Base.connection.table_exists?(:notification_deliveries)).to be(false)

    migrate(:up)
    NotificationRecipient.reset_column_information
    rows = NotificationRecipient.order(:id).map { |r| [ r.alert_kind, r.team, r.branch_id, r.email ] }
    expect(rows).to contain_exactly(
      [ "new_inquiry", "sales_accounts", nil, "sales@ambros.example.test" ],
      [ "new_inquiry", "events_orders", nil, "events@ambros.example.test" ],
      [ "new_inquiry", "events_orders", nil, "events-2@ambros.example.test" ],
      [ "new_inquiry", nil, nil, "default@ambros.example.test" ]
    )
    # Stored encrypted, the same way staff emails are.
    raw = ActiveRecord::Base.connection.select_values("SELECT email FROM notification_recipients")
    expect(raw.join).not_to include("ambros.example.test")
  end

  it "enforces the alert kinds, team rule and one row per address per route in the database" do
    conn = ActiveRecord::Base.connection
    insert = lambda do |kind, team, email|
      conn.transaction(requires_new: true) do
        conn.execute(ActiveRecord::Base.sanitize_sql_array([
          "INSERT INTO notification_recipients (alert_kind, team, email, created_at, updated_at) VALUES (?, ?, ?, NOW(), NOW())",
          kind, team, email
        ]))
      end
    end
    insert.call("new_inquiry", nil, "same")
    expect { insert.call("new_inquiry", nil, "same") }.to raise_error(ActiveRecord::RecordNotUnique)
    expect { insert.call("digest", nil, "x") }.to raise_error(ActiveRecord::StatementInvalid, /alert_kind_check/)
    expect { insert.call("new_application", "sales_accounts", "x") }.to raise_error(ActiveRecord::StatementInvalid, /team_check/)
  end
end

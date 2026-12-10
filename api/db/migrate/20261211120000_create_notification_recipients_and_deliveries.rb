# Slice N1a: who gets the staff alert emails, and a record of every alert sent.
#
# notification_recipients: one row per address per alert. new_inquiry rows can name a team, any
# row can name an island; NULL means "every team" / "every island". The address is encrypted the
# same way staff_users.email is (deterministic, downcased), so it stays unique and searchable.
#
# notification_deliveries: one row per alert. Status, attempts and the last error code only: no
# message body and no addresses. `reference` is the public INQ-/APP- reference, which is not
# personal.
#
# Both tables are new, so nothing here locks a live table beyond the brief FK checks on branches
# and staff_users. The env-var recipients (INQUIRY_ALERT_EMAIL_<TEAM>, INQUIRY_DEFAULT_ALERT_EMAIL,
# CAREERS_HR_ALERT_EMAIL) are copied in on the way up, so nothing stops sending at deploy; from
# here on the services read this table, not those variables.
class CreateNotificationRecipientsAndDeliveries < ActiveRecord::Migration[8.1]
  KINDS_SQL = "'new_inquiry', 'new_application'".freeze
  TEAMS = %w[sales_accounts events_orders marketing_community brand_partnerships island_desk].freeze
  PERSONAL_DOMAINS = %w[
    gmail.com googlemail.com yahoo.com hotmail.com outlook.com icloud.com me.com live.com proton.me protonmail.com
  ].freeze

  # A copy of the model as it is today, so later model changes can't break this migration.
  class SeedRecipient < ActiveRecord::Base
    self.table_name = "notification_recipients"
    encrypts :email, deterministic: true, downcase: true
  end

  def up
    create_table :notification_recipients do |t|
      t.string :alert_kind, null: false
      t.string :team
      t.references :branch, foreign_key: { on_delete: :cascade }
      t.string :email, null: false
      t.references :created_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }
      t.timestamps
    end
    add_check_constraint :notification_recipients, "alert_kind IN (#{KINDS_SQL})",
                         name: "notification_recipients_alert_kind_check"
    add_check_constraint :notification_recipients,
                         "team IS NULL OR (alert_kind = 'new_inquiry' AND team IN (#{TEAMS.map { |t| "'#{t}'" }.join(', ')}))",
                         name: "notification_recipients_team_check"
    add_index :notification_recipients, %i[alert_kind team branch_id email], unique: true, nulls_not_distinct: true,
                                                                             name: "index_notification_recipients_unique_route"

    create_table :notification_deliveries do |t|
      t.string :alert_kind, null: false
      t.string :subject_type, null: false
      t.bigint :subject_id, null: false
      t.string :reference
      t.references :branch, foreign_key: { on_delete: :nullify }
      t.string :status, null: false, default: "queued"
      t.integer :attempts, null: false, default: 0
      t.integer :recipient_count, null: false, default: 0
      t.boolean :sandboxed, null: false, default: false
      t.string :error_code
      t.string :last_error
      t.string :provider_message_id
      t.datetime :last_attempted_at
      t.datetime :delivered_at
      t.timestamps
    end
    add_check_constraint :notification_deliveries, "alert_kind IN (#{KINDS_SQL})",
                         name: "notification_deliveries_alert_kind_check"
    add_check_constraint :notification_deliveries, "status IN ('queued', 'delivered', 'failed')",
                         name: "notification_deliveries_status_check"
    add_index :notification_deliveries, %i[subject_type subject_id]
    add_index :notification_deliveries, %i[status created_at]

    seed_from_env!
  end

  def down
    drop_table :notification_deliveries
    drop_table :notification_recipients
  end

  private

  def seed_from_env!(env: ENV)
    SeedRecipient.reset_column_information
    TEAMS.each { |team| seed!(env["INQUIRY_ALERT_EMAIL_#{team.upcase}"], kind: "new_inquiry", team: team) }
    seed!(env["INQUIRY_DEFAULT_ALERT_EMAIL"], kind: "new_inquiry", team: nil)
    seed!(env["CAREERS_HR_ALERT_EMAIL"], kind: "new_application", team: nil)
  end

  # Same rules as the screen: a real-looking address on a work domain. Anything else is skipped
  # (and named in the deploy log by variable, never by address).
  def seed!(raw, kind:, team:)
    raw.to_s.split(/[,;\s]+/).map(&:strip).reject(&:empty?).each do |address|
      domain = address.split("@", 2).last.to_s.downcase
      unless address.match?(/\A[^@\s]+@[^@\s]+\.[^@\s]+\z/) && !PERSONAL_DOMAINS.include?(domain)
        say "Skipped one #{kind} address#{" for #{team}" if team}: not a work email address."
        next
      end
      next if SeedRecipient.where(alert_kind: kind, team: team, branch_id: nil, email: address).exists?

      SeedRecipient.create!(alert_kind: kind, team: team, branch_id: nil, email: address)
      say "Copied one #{kind} address#{" for #{team}" if team} from the environment."
    end
  end
end

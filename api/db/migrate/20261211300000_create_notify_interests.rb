# Slice N3: "Notify me", for real (legal-compliance LC-27). One row per member asking to be told when
# a promotion starts or a sold-out shop item is back in stock.
#
# A row is active until it is notified (notified_at) or cancelled (cancelled_at, with a reason: the
# member took it back, their account was closed or paused when the send ran, the target was
# removed, or the promotion ended or was turned off before it started). A member has at most one active row per target (the partial unique index); once told,
# they may ask again the next time the item sells out.
#
# channels records how the member was told ({in_app}, {in_app,email}); N5 adds sms. The email
# itself is a notification_deliveries row (alert_kind notify_me), which holds no address.
class CreateNotifyInterests < ActiveRecord::Migration[8.1]
  def change
    create_table :notify_interests do |t|
      t.references :consumer_account, null: false, foreign_key: true, index: false
      t.string :target_type, null: false
      t.bigint :target_id, null: false
      t.datetime :notified_at
      t.datetime :cancelled_at
      t.string :cancel_reason
      t.string :channels, array: true, null: false, default: []
      t.timestamps
    end

    add_index :notify_interests, %i[consumer_account_id target_type target_id], unique: true,
                                                                                 where: "notified_at IS NULL AND cancelled_at IS NULL",
                                                                                 name: "index_notify_interests_one_active"
    add_index :notify_interests, %i[target_type target_id], where: "notified_at IS NULL AND cancelled_at IS NULL",
                                                            name: "index_notify_interests_waiting"
    add_index :notify_interests, %i[target_type target_id notified_at], where: "notified_at IS NOT NULL",
                                                                        name: "index_notify_interests_told"
    add_index :notify_interests, %i[consumer_account_id notified_at], name: "index_notify_interests_on_account"

    add_check_constraint :notify_interests, "target_type IN ('promotion', 'reward_item')",
                         name: "notify_interests_valid_target_type"
    add_check_constraint :notify_interests, "notified_at IS NULL OR cancelled_at IS NULL",
                         name: "notify_interests_told_or_cancelled"
    add_check_constraint :notify_interests,
                         "(cancelled_at IS NULL AND cancel_reason IS NULL) OR " \
                         "(cancelled_at IS NOT NULL AND cancel_reason IN " \
                         "('member', 'account_closed', 'member_inactive', 'target_gone', 'target_closed'))",
                         name: "notify_interests_cancel_reason"
    add_check_constraint :notify_interests, "channels <@ ARRAY['in_app', 'email', 'sms']::varchar[]",
                         name: "notify_interests_valid_channels"
  end
end

# SMS sign-in (ClickSend, behind SMS_SIGN_IN_ENABLED). Two bookkeeping tables, neither holding a
# phone number, a code or a message body:
#
#   sms_deliveries         one row per text we try to send (a sign-in code or a reply to HELP,
#                          STOP or START). idempotency_key is unique, so the same code is never
#                          texted twice (a job that runs again after a worker restart finds the row
#                          and stops). Also the count behind the SMS_DAILY_SEND_CAP cost guard.
#   sms_inbound_messages   one row per reply a member texted us, by the provider's message id, so a
#                          webhook the provider retries is applied (and answered) once.
#   sms_opt_outs           one row per number that texted STOP and hasn't texted START since. No
#                          text of any kind (sign-in codes included) goes to it while the row exists.
#                          Kept until START: it is the record that the number asked us to stop.
#
# Numbers appear only as ConsumerPhone.digest (keyed HMAC) and the last four digits.
#
# Live-table safety: three new, empty tables.
class CreateSmsDeliveriesAndInboundMessages < ActiveRecord::Migration[8.1]
  def change
    create_table :sms_deliveries do |t|
      t.string :purpose, null: false
      t.string :idempotency_key, null: false
      t.string :provider, null: false
      t.string :phone_digest, null: false
      t.string :phone_last_four, null: false
      t.bigint :consumer_otp_challenge_id
      t.string :status, null: false, default: "sending"
      t.string :provider_message_id
      t.string :error_code
      t.datetime :sent_at
      t.timestamps
    end
    add_index :sms_deliveries, :idempotency_key, unique: true
    add_index :sms_deliveries, :provider_message_id
    add_index :sms_deliveries, :created_at
    add_check_constraint :sms_deliveries, "purpose IN ('otp', 'keyword_reply')", name: "sms_deliveries_valid_purpose"
    add_check_constraint :sms_deliveries, "status IN ('sending', 'sent', 'failed')", name: "sms_deliveries_valid_status"

    create_table :sms_inbound_messages do |t|
      t.string :provider, null: false
      t.string :provider_message_id, null: false
      t.string :keyword, null: false
      t.string :phone_digest
      t.datetime :received_at, null: false
      t.timestamps
    end
    add_index :sms_inbound_messages, %i[provider provider_message_id], unique: true
    add_index :sms_inbound_messages, :received_at
    add_check_constraint :sms_inbound_messages, "keyword IN ('stop', 'help', 'start', 'other')",
                         name: "sms_inbound_messages_valid_keyword"

    create_table :sms_opt_outs do |t|
      t.string :phone_digest, null: false
      t.string :inbound_keyword
      t.datetime :opted_out_at, null: false
      t.timestamps
    end
    add_index :sms_opt_outs, :phone_digest, unique: true
  end
end

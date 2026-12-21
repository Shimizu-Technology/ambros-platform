require "rails_helper"

# p2.08: the full consumer cascade. Every column that names a Rewards member is found from the
# database itself, so a table added later that keys rows to a member fails the first example until
# the purge (and this list) learns about it.
RSpec.describe PreviewPiiPurgeJob, "full consumer cascade" do
  let(:preview_env) { { "PLATFORM_MODE" => "preview" } }

  # Columns the purge clears or deletes by member id. claimed_by_consumer_id is reset (both columns),
  # every other one is deleted with its row.
  HANDLED_MEMBER_COLUMNS = %w[
    consent_events.consumer_account_id
    consumer_otp_challenges.consumer_account_id
    consumer_sessions.consumer_account_id
    email_campaign_recipients.consumer_account_id
    member_list_entries.consumer_account_id
    notify_interests.consumer_account_id
    reward_drawing_winners.consumer_account_id
    reward_import_members.consumer_account_id
    reward_import_members.legacy_member_id
    reward_ledger_entries.consumer_account_id
    reward_ledger_entries.legacy_member_id
    reward_qr_codes.claimed_by_consumer_id
    reward_redemptions.consumer_account_id
  ].freeze

  def member_columns
    connection = ActiveRecord::Base.connection
    by_name = connection.select_rows(<<~SQL).map { |table, column| "#{table}.#{column}" }
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name ~ '(consumer(_account)?|member)_id$'
    SQL
    by_foreign_key = connection.tables.flat_map do |table|
      connection.foreign_keys(table).select { |fk| fk.to_table == "consumer_accounts" }.map { |fk| "#{table}.#{fk.column}" }
    end
    (by_name | by_foreign_key).sort
  end

  def set_preview_marker
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "preview")
  end

  def rows_naming(account_id)
    HANDLED_MEMBER_COLUMNS.to_h do |qualified|
      table, column = qualified.split(".")
      # Encrypted IDs are opaque. Count their presence on this member's rows.
      predicate = column == "legacy_member_id" ? "consumer_account_id = #{account_id.to_i} AND legacy_member_id IS NOT NULL" : "#{column} = #{account_id.to_i}"
      [ qualified, ActiveRecord::Base.connection.select_value("SELECT count(*) FROM #{table} WHERE #{predicate}").to_i ]
    end
  end

  # A member with a row in every table that can name one: sign-in rows, points from a printed card,
  # a waiting pickup, a cancelled (refunded) pickup, a drawing win with its prize pickup and email,
  # consent, a Notify me with its email, the confirmation email, a campaign copy and a list entry.
  def busy_member!(suffix, store:, item:, drawing:, staff:, campaign:, list:, later:)
    member = create_active_member!(demo_phone(suffix))
    member.consumer_otp_challenges.create!(
      phone_e164: member.phone_e164, purpose: "sign_in", delivery_mode: "sandbox",
      code_hash: ConsumerOtpChallenge.digest_code("123456"), expires_at: 10.minutes.from_now
    )
    ConsumerTokens.issue!(member)
    grant_points!(member, 100)
    link = RewardImportMember.create!(consumer_account: member, source: "legacy_vendor", legacy_member_id: "demo-#{suffix}",
                                      batch_id: SecureRandom.uuid)
    member.reward_ledger_entries.create!(entry_kind: "legacy_opening_balance", delta_points: 10, reason: "Opening balance",
                                         legacy_member_id: link.legacy_member_id, import_batch_id: link.batch_id,
                                         idempotency_key: "legacy_opening_balance:#{link.id}")
    book = lambda do
      RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                   pickup_date: next_pickup_date(store).iso8601, pickup_window: "am").redemption
    end
    book.call
    RewardRedemptionRefund.cancel!(redemption: book.call, source: "consumer")
    RewardRedemptionCreator.call(account: member, item_ref: drawing.slug, entries: 1)
    ConsentEvent.create!(channel: "sms", action: "opt_out", source: "preferences", occurred_at: Time.current,
                         contact_hmac: ConsentEvent.contact_hmac("sms", member.phone_e164), consumer_account_id: member.id)
    interest = NotifyInterest.create!(consumer_account: member, target_type: "reward_item", target_id: item.id)
    NotificationDelivery.create!(alert_kind: "notify_me", subject_type: "NotifyInterest", subject_id: interest.id)
    NotificationDelivery.create!(alert_kind: "email_confirmation", subject_type: "ConsumerAccount", subject_id: member.id)
    campaign.recipients.create!(consumer_account: member)
    MemberListEntry.create!(member_list: list, consumer_account: member, consent_source: "Spec sheet", created_at: Time.current)
    member
  end

  it "knows every column that names a Rewards member (add new ones to the purge, then here)" do
    expect(member_columns).to eq(HANDLED_MEMBER_COLUMNS)
  end

  describe "with every kind of member row" do
    let(:later) { 2.days.from_now }
    let(:staff) { staff_with_roles!("owner") }
    let(:store) { shop_store!(slug: "spec-cascade-store") }
    let(:item) { shop_item!(slug: "spec-cascade-hat", points: 20, stock: 10) }
    let(:drawing) { shop_item!(slug: "spec-cascade-drawing", kind: "raffle", points: 10, stock: 1, draw_at: 1.day.from_now) }
    let(:campaign) do
      EmailCampaign.create!(subject: "Spec cascade", body_markdown: "Hi", segment: { "kind" => "all_opted_in" },
                            status: "approved", created_by_staff_user: staff, approved_by_staff_user: staff,
                            approved_at: Time.current)
    end
    let(:list) { MemberList.create!(name: "Spec cascade list", created_by_staff_user: staff) }
    let(:builders) { { store: store, item: item, drawing: drawing, staff: staff, campaign: campaign, list: list, later: later } }
    let!(:old_member) { busy_member!(21, **builders) }
    let!(:kept_member) { busy_member!(22, **builders) }
    let!(:win) do
      # Only the old member can win: the kept one is paused for the draw.
      kept_member.update_columns(status: "suspended", suspended_at: Time.current, suspended_reason: "Spec")
      winner = RewardDrawingDraw.draw!(item: drawing, count: 1, staff_user: staff, request_key: "spec-cascade-draw", now: later).winners.first
      kept_member.update_columns(status: "active", suspended_at: nil, suspended_reason: nil)
      RewardRedemptionCreator.book_prize(account: old_member, winner_id: winner.id, pickup_store_ref: store.slug,
                                         pickup_date: next_pickup_date(store, from: later).iso8601, pickup_window: "am", now: later)
      NotificationDelivery.create!(alert_kind: "drawing_winner", subject_type: "RewardDrawingWinner", subject_id: winner.id)
      winner
    end

    before do
      set_preview_marker
      old_member.update_columns(created_at: 20.days.ago)
    end

    it "leaves no row naming a purged member, gives back stock and resets cards, and keeps recent members whole" do
      expect(rows_naming(old_member.id).values).to all(be_positive)
      kept_before = rows_naming(kept_member.id)
      stock_before = item.reload.stock_qty
      old_card_ids = RewardQrCode.where(claimed_by_consumer_id: old_member.id).pluck(:id)

      result = described_class.perform_now(cutoff: 14.days.ago, env: preview_env)

      expect(rows_naming(old_member.id).values).to all(eq(0))
      expect(ConsumerAccount.exists?(old_member.id)).to be(false)
      expect(ConsumerRefreshToken.joins(:consumer_session).where(consumer_sessions: { consumer_account_id: old_member.id })).to be_empty
      expect(NotificationDelivery.where(alert_kind: "drawing_winner", subject_id: win.id)).to be_empty
      expect(NotificationDelivery.where(alert_kind: "email_confirmation", subject_id: old_member.id)).to be_empty
      # The old member's one waiting pickup goes back on the shelf (the prize pickup took none).
      expect(item.reload.stock_qty).to eq(stock_before + 1)
      expect(RewardQrCode.where(id: old_card_ids).pluck(:claimed_by_consumer_id, :claimed_at).uniq).to eq([ [ nil, nil ] ])
      expect(drawing.reload.drawing_drawn_at).to be_present
      expect(result).to include(purged_consumer_accounts_count: 1, purged_reward_redemptions_count: 4)

      expect(rows_naming(kept_member.id)).to eq(kept_before)
      expect(ConsumerAccount.exists?(kept_member.id)).to be(true)
      expect(EmailCampaign.exists?(campaign.id) && MemberList.exists?(list.id)).to be(true)
      audit = AuditLog.where(action: "preview.pii_purged").last
      expect(audit.metadata_json).to include("purged_reward_redemptions_count" => 4)
    end

    it "takes every member on a full wipe and restores every waiting pickup's stock" do
      stock_before = item.reload.stock_qty

      described_class.perform_now(purge_all: true, env: preview_env)

      HANDLED_MEMBER_COLUMNS.each do |qualified|
        table, column = qualified.split(".")
        count = ActiveRecord::Base.connection.select_value("SELECT count(*) FROM #{table} WHERE #{column} IS NOT NULL").to_i
        expect(count).to eq(0), "#{qualified} still has #{count} row(s)"
      end
      expect(ConsumerAccount.count).to eq(0)
      expect(NotificationDelivery.where(alert_kind: NotificationDelivery::MEMBER_KINDS)).to be_empty
      expect(item.reload.stock_qty).to eq(stock_before + 2)
    end
  end
end

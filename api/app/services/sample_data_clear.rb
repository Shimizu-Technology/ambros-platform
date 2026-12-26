# sample_data:clear (2026-12-12). Removes exactly the records tagged as sample data, and what hangs
# off them, for go-live. Tagged means is_sample on curated events, promotions, shop items and pickup
# stores, or a sample_records row (the sample member, its QR test batch and event photos). Anything staff entered
# without the tag stays.
#
#   tagged records   sample events, promotions (their brand links go with them), shop items (their
#                    category links go with them), pickup stores, sample members, QR test batches
#   their dependents the sample members' points, pickups, drawing entries and wins, Notify me rows,
#                    consent rows, sign-in codes, sessions, campaign copies and member-list entries;
#                    every pickup, drawing entry and win of a sample item and its points; the codes
#                    of a sample QR batch and the points they gave; Notify me rows on a sample item
#                    or promotion; the emails filed under any of those
#
# Stock stays right: a removed pickup still waiting at the desk gives its item back, when the item
# itself stays. A sample store still holding a kept pickup or a staff role, and a sample event a
# HåfaPass decision points at, are kept and named in the log.
#
# It only counts unless CONFIRM=clear-sample-data, in every environment. It refuses, touching
# nothing, in every environment when a member without the sample tag has activity tied to a tagged
# record (a claimed code of a sample QR batch, a pickup, drawing entry or win of a sample item, a
# Notify me on a sample item or promotion): clearing it would take points or pickups from a real
# member, and could leave a balance below zero. The log lists what blocks it, by record id. On
# production (unless PLATFORM_MODE and the database marker both say preview, development or test)
# it also refuses to touch the sample member's own records, since the database keeps points and
# consent append-only there. Prints counts per table and record ids, never a phone number or other PII.
class SampleDataClear
  OPERATION = "sample_data:clear".freeze
  CONFIRM_WORD = "clear-sample-data".freeze

  # Member activity: never deleted on a production database.
  MEMBER_TABLES = %w[
    consumer_accounts reward_ledger_entries consent_events reward_redemptions reward_drawing_winners
    notify_interests email_campaign_recipients member_list_entries claimed_reward_qr_codes_reset
  ].freeze

  class Refused < StandardError; end

  def self.call(...)
    new(...).call
  end

  def initialize(env: ENV, out: $stdout)
    @env = env
    @out = out
  end

  # The counts per table, deleted or (on a dry run) to delete.
  def call
    preview = wipe_allowed?
    dry_run = @env["CONFIRM"].to_s.strip != CONFIRM_WORD
    counts = nil
    ActiveRecord::Base.transaction do
      plan = build_plan(lock: !dry_run)
      counts = plan[:counts]
      say "#{OPERATION}: #{dry_run ? 'dry run, nothing deleted' : 'deleting'} " \
          "(#{preview ? 'preview, development or test' : 'production'})"
      counts.each { |table, count| say "  #{table}: #{count}" }
      plan[:kept].each { |line| say "  kept: #{line}" }
      plan[:blockers].each { |line| say "  blocked by: #{line}" }
      if dry_run
        say(plan[:blockers].any? ? "It would refuse: members without the sample tag have activity on sample records." :
                                   "Run with CONFIRM=#{CONFIRM_WORD} to delete.")
        raise ActiveRecord::Rollback
      end
      if plan[:blockers].any?
        raise Refused, "Refusing #{OPERATION}: members without the sample tag have activity on sample records " \
                       "(#{plan[:blockers].join('; ')}). Nothing was changed."
      end

      unless preview
        touched = MEMBER_TABLES.select { |table| counts.fetch(table, 0).positive? }
        if touched.any?
          raise Refused, "Refusing #{OPERATION} on production: it would touch member records (#{touched.join(', ')}). " \
                         "Only tagged content can be cleared there."
        end
      end
      delete!(plan)
      AuditLog.record!(actor: nil, actor_role: "system", action: "sample_data.cleared", target_type: "SampleDataClear",
                       target_id: "go_live", metadata: counts.merge("records" => counts.except("items_restocked").values.sum),
                       request_id: OPERATION)
      say "Done."
    end
    counts
  end

  private

  def say(line)
    @out.puts(line)
  end

  def wipe_allowed?
    PlatformMode.refuse_production!(OPERATION, env: @env)
    true
  rescue PlatformMode::ProductionRefusalError
    false
  end

  # Every id it would delete or change, worked out before anything changes. With lock, the member
  # and code rows are locked first (FOR UPDATE, id order), the order a claim or a pickup takes.
  def build_plan(lock:)
    kept = []
    accounts = ConsumerAccount.where(id: SampleRecord.ids_for(ConsumerAccount)).order(:id)
    account_ids = lock ? accounts.lock("FOR UPDATE").pluck(:id) : accounts.pluck(:id)
    batches = RewardQrBatch.where(id: SampleRecord.ids_for(RewardQrBatch)).order(:id).to_a
    # A card file still being made or still stored is deleted by its own jobs first (within a day).
    filed = batches.select { |batch| batch.print_status == "queued" || batch.print_storage_key.present? }
    filed.each { |batch| kept << "QR batch #{batch.public_reference} (its card file is still being made or stored; run again tomorrow)" }
    batch_ids = (batches - filed).map(&:id)
    codes = RewardQrCode.where(reward_qr_batch_id: batch_ids).or(RewardQrCode.where(claimed_by_consumer_id: account_ids)).order(:id)
    code_rows = (lock ? codes.lock("FOR UPDATE") : codes).pluck(:id, :reward_qr_batch_id)
    code_ids = code_rows.filter_map { |id, batch| id if batch_ids.include?(batch) }
    reset_code_ids = code_rows.filter_map { |id, batch| id unless batch_ids.include?(batch) }

    item_ids = RewardItem.where(is_sample: true).order(:id).pluck(:id)
    promotion_ids = Promotion.where(is_sample: true).order(:id).pluck(:id)

    redemption_ids = RewardRedemption.where(consumer_account_id: account_ids)
                                     .or(RewardRedemption.where(reward_item_id: item_ids)).pluck(:id)
    winner_ids = []
    2.times do
      winner_ids = RewardDrawingWinner.where(consumer_account_id: account_ids)
                                      .or(RewardDrawingWinner.where(reward_item_id: item_ids))
                                      .or(RewardDrawingWinner.where(reward_redemption_id: redemption_ids)).pluck(:id)
      redemption_ids |= RewardRedemption.where(reward_drawing_winner_id: winner_ids).pluck(:id)
    end
    if lock
      RewardRedemption.where(id: redemption_ids).order(:id).lock("FOR UPDATE").pluck(:id)
    end

    ledger_ids = RewardLedgerEntry.where(consumer_account_id: account_ids)
                                  .or(RewardLedgerEntry.where(reward_redemption_id: redemption_ids))
                                  .or(RewardLedgerEntry.where(reward_qr_code_id: code_ids)).pluck(:id)
    # A kept code a sample member claimed is reset, so its card can be scanned again.
    reset_code_ids = RewardQrCode.where(id: reset_code_ids).where.not(claimed_at: nil).pluck(:id)
    ledger_ids |= RewardLedgerEntry.where(reward_qr_code_id: reset_code_ids).pluck(:id)

    interest_ids = NotifyInterest.where(consumer_account_id: account_ids)
                                 .or(NotifyInterest.where(target_type: "reward_item", target_id: item_ids))
                                 .or(NotifyInterest.where(target_type: "promotion", target_id: promotion_ids)).pluck(:id)

    # A store is cleared only when no kept pickup and no staff role points at it.
    stores = PickupStore.where(is_sample: true).order(:id).to_a
    store_ids = stores.filter_map do |store|
      in_use = RewardRedemption.where(pickup_store_id: store.id).where.not(id: redemption_ids).exists? ||
               store.staff_role_assignments.exists?
      kept << "pickup store #{store.name} (a kept pickup or a staff role still uses it)" if in_use
      store.id unless in_use
    end

    events = CuratedEvent.where(is_sample: true).order(:id).to_a
    decided = ExternalEventSnapshot.where(curated_event_id: events.map(&:id)).pluck(:curated_event_id)
    events.select { |event| decided.include?(event.id) }.each do |event|
      kept << "event #{event.title} (a HåfaPass decision points at it)"
    end
    event_ids = events.map(&:id) - decided

    # Lock before checking every media slot so a new attachment cannot slip in during clear.
    removing = { "CuratedEvent" => event_ids, "RewardItem" => item_ids, "Promotion" => promotion_ids }
    photos = MediaAsset.where(id: SampleRecord.ids_for(MediaAsset)).order(:id)
    photos = photos.lock if lock
    media_ids = photos.filter_map do |photo|
      in_use = MediaSlots.usages_for(photo).any? { |use| !removing.fetch(use.record_type, []).include?(use.record_id) }
      kept << "photo #{photo.id} (still in use)" if in_use
      photo.id unless in_use
    end

    blockers = real_member_activity(account_ids, code_ids, item_ids, promotion_ids)

    # A pickup still waiting at the desk gives its item back, unless the item goes too. A prize
    # pickup holds no stock.
    restock = RewardRedemption.where(id: redemption_ids, reward_drawing_winner_id: nil).pending_pickup
                              .where.not(reward_item_id: item_ids)
                              .group(:reward_item_id).count

    plan = {
      account_ids: account_ids, batch_ids: batch_ids, code_ids: code_ids, reset_code_ids: reset_code_ids,
      item_ids: item_ids, promotion_ids: promotion_ids, redemption_ids: redemption_ids, winner_ids: winner_ids,
      ledger_ids: ledger_ids, interest_ids: interest_ids, store_ids: store_ids, event_ids: event_ids, restock: restock,
      media_ids: media_ids, kept: kept, blockers: blockers
    }
    plan[:counts] = {
      "curated_events" => event_ids.size,
      "media_assets" => media_ids.size,
      "promotions" => promotion_ids.size,
      "reward_items" => item_ids.size,
      "pickup_stores" => store_ids.size,
      "reward_qr_batches" => batch_ids.size,
      "reward_qr_codes" => code_ids.size,
      "claimed_reward_qr_codes_reset" => reset_code_ids.size,
      "consumer_accounts" => account_ids.size,
      "reward_ledger_entries" => ledger_ids.size,
      "reward_redemptions" => redemption_ids.size,
      "reward_drawing_winners" => winner_ids.size,
      "notify_interests" => interest_ids.size,
      "consent_events" => ConsentEvent.where(consumer_account_id: account_ids).count,
      "email_campaign_recipients" => EmailCampaignRecipient.where(consumer_account_id: account_ids).count,
      "member_list_entries" => MemberListEntry.where(consumer_account_id: account_ids).count,
      "items_restocked" => restock.values.sum
    }
    plan
  end

  # Activity by members without the sample tag on tagged records, as "what: ids" lines.
  def real_member_activity(account_ids, code_ids, item_ids, promotion_ids)
    {
      "codes of sample QR batches claimed by other members" =>
        RewardQrCode.where(id: code_ids).where.not(claimed_by_consumer_id: nil).where.not(claimed_by_consumer_id: account_ids),
      "pickups and drawing entries of sample items by other members" =>
        RewardRedemption.where(reward_item_id: item_ids).where.not(consumer_account_id: account_ids),
      "drawing wins of sample items by other members" =>
        RewardDrawingWinner.where(reward_item_id: item_ids).where.not(consumer_account_id: account_ids),
      "Notify me rows of other members on sample items or promotions" =>
        NotifyInterest.where(target_type: "reward_item", target_id: item_ids)
                      .or(NotifyInterest.where(target_type: "promotion", target_id: promotion_ids))
                      .where.not(consumer_account_id: account_ids)
    }.filter_map do |what, scope|
      rows = scope.order(:id).pluck(:id, scope.klass == RewardQrCode ? :claimed_by_consumer_id : :consumer_account_id)
      next if rows.empty?

      "#{rows.size} #{what} (ids #{rows.map(&:first).join(', ')}; member ids #{rows.map(&:last).uniq.join(', ')})"
    end
  end

  # In foreign-key order: what points at a row goes before the row.
  def delete!(plan)
    if plan[:ledger_ids].any? || plan[:reset_code_ids].any?
      RewardLedgerEntry.allow_purge_in_current_transaction!(env: @env)
    end

    plan[:restock].sort.each do |item_id, pending|
      RewardItem.where(id: item_id).update_all([ "stock_qty = stock_qty + ?", pending ])
    end
    NotificationDelivery.where(alert_kind: "drawing_winner", subject_id: plan[:winner_ids])
                        .or(NotificationDelivery.where(alert_kind: "notify_me", subject_id: plan[:interest_ids]))
                        .or(NotificationDelivery.where(alert_kind: "email_confirmation", subject_id: plan[:account_ids]))
                        .delete_all
    NotifyInterest.where(id: plan[:interest_ids]).delete_all

    # Wins and pickups point at each other: the prize pickups (free, no points) go first, then every
    # link into the wins, then the wins. The refund links are cleared so the points can go before
    # the pickups do.
    redemptions = RewardRedemption.where(id: plan[:redemption_ids])
    redemptions.where.not(reward_drawing_winner_id: nil).delete_all
    RewardDrawingWinner.where(replaces_winner_id: plan[:winner_ids]).update_all(replaces_winner_id: nil)
    RewardDrawingWinner.where(id: plan[:winner_ids]).delete_all
    redemptions.where.not(refunded_ledger_entry_id: nil).update_all(refunded_ledger_entry_id: nil)

    RewardLedgerEntry.where(id: plan[:ledger_ids]).delete_all
    RewardQrCode.where(id: plan[:reset_code_ids]).update_all(claimed_by_consumer_id: nil, claimed_at: nil, updated_at: Time.current)
    RewardQrCode.where(id: plan[:code_ids]).delete_all
    redemptions.delete_all

    if plan[:account_ids].any?
      ConsentEvent.allow_purge_in_current_transaction!(env: @env)
      ConsentEvent.where(consumer_account_id: plan[:account_ids]).delete_all
      EmailCampaignRecipient.where(consumer_account_id: plan[:account_ids]).delete_all
      MemberListEntry.where(consumer_account_id: plan[:account_ids]).delete_all
      # Sign-in codes and sessions go with the account (ON DELETE CASCADE).
      ConsumerAccount.where(id: plan[:account_ids]).delete_all
    end

    RewardQrBatch.where(id: plan[:batch_ids]).delete_all
    # Through destroy, so the category links and brand links go and the static site rebuilds.
    RewardItem.where(id: plan[:item_ids]).find_each(&:destroy!)
    Promotion.where(id: plan[:promotion_ids]).find_each(&:destroy!)
    CuratedEvent.where(id: plan[:event_ids]).find_each(&:destroy!)
    PickupStore.where(id: plan[:store_ids]).find_each(&:destroy!)
    MediaAsset.where(id: plan[:media_ids]).find_each(&:destroy!)

    SampleRecord.where(record_type: "ConsumerAccount", record_id: plan[:account_ids])
                .or(SampleRecord.where(record_type: "RewardQrBatch", record_id: plan[:batch_ids])).delete_all
    # A tag whose record is already gone is dropped too.
    SampleRecord.where(record_type: "MediaAsset").where.not(record_id: MediaAsset.select(:id)).delete_all
    SampleRecord.where(record_type: "ConsumerAccount").where.not(record_id: ConsumerAccount.select(:id)).delete_all
    SampleRecord.where(record_type: "RewardQrBatch").where.not(record_id: RewardQrBatch.select(:id)).delete_all
  end
end

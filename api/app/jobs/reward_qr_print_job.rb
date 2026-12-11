require "securerandom"
require "tempfile"

# Makes a queued Rewards QR batch's codes and its one-time card file (slice Q6).
#
# 1. Generates codes_count raw tokens in memory and builds the card file from them: a PDF to print
#    in house, or a CSV for a print shop (the batch's print_format).
# 2. Puts the file in the private bucket under qr-print/ (server-side encrypted, random key).
# 3. Under the batch row lock, if the batch is still queued and not void: inserts one code row per
#    token holding only HMAC(token), and marks the batch ready with the file's key and its 24-hour
#    deadline. Otherwise the file is deleted: another attempt got there first, or the batch was
#    voided meanwhile (it is then marked failed, since it will never have codes).
#
# Codes become claimable only in step 3's commit, together with the file that carries them, so a
# crash between 2 and 3 leaves an orphan file whose tokens match nothing. A failed attempt deletes
# its file and the next attempt starts again with new tokens.
#
# Tokens never leave this job except inside the file: the job's arguments are the batch id and the
# short-link host, log_arguments is off, and any error is re-raised as BuildFailed with only the
# original's class name, so neither the queue's error column nor the log ever holds a code.
#
# On its own one-thread `qr_print` queue (config/queue.yml), so a run never waits behind photos or
# holds them up, and two runs never build at once. A PDF stops at RewardQrBatch::PDF_MAX_CODES and
# is written page by page to an unlinked Tempfile (no name on disk, gone when closed), so memory
# stays near one page's drawing; a 5,000-card CSV is small.
#
# If the process dies mid-run (a deploy drains for 20 seconds; an out-of-memory kill doesn't
# drain), Solid Queue either runs the job again or records it failed; RewardQrPrintFile.reap_stale!
# (hourly) marks a batch failed when it is still queued after STALE_AFTER with no live job.
class RewardQrPrintJob < ApplicationJob
  queue_as :qr_print
  self.log_arguments = false

  STORAGE_PREFIX = "qr-print".freeze
  CONTENT_TYPES = { "pdf" => "application/pdf", "csv" => "text/csv" }.freeze

  class BuildFailed < StandardError; end

  retry_on BuildFailed, wait: 30.seconds, attempts: 3 do |job, _error|
    job.mark_failed!(job.arguments.first)
  end

  def perform(batch_id, short_link_base_url)
    batch = RewardQrBatch.includes(:brand).find_by(id: batch_id)
    return if batch.nil? || batch.print_status != "queued"
    return mark_failed!(batch.id) if batch.voided?

    key = "#{STORAGE_PREFIX}/#{batch.public_reference.downcase}-#{SecureRandom.hex(16)}.#{batch.print_format}"
    digests = build_and_store!(batch, key, short_link_base_url.to_s.chomp("/"))

    stored = false
    begin
      stored = commit_codes!(batch.id, key, digests)
    ensure
      delete_quietly(key) unless stored
    end
  end

  # Called after the last attempt: no codes exist, so the batch can never be claimed. Staff void it
  # and make a new one.
  def mark_failed!(batch_id)
    RewardQrBatch.where(id: batch_id, print_status: "queued").update_all(print_status: "failed", updated_at: Time.current)
  end

  private

  def build_and_store!(batch, key, base_url)
    tokens = Array.new(batch.codes_count) { RewardQrToken.generate }
    cards = tokens.each_with_index.map do |token, index|
      RewardQrCardPdfBuilder::Card.new(serial: index + 1, url: "#{base_url}/s/#{token}", display_code: RewardQrToken.display(token))
    end
    with_card_file(batch, cards) do |body|
      PrivateDocumentStorage.put_object(key: key, body: body, content_type: CONTENT_TYPES.fetch(batch.print_format))
    end
    tokens.map { |token| RewardQrToken.digest(token) }
  rescue StandardError => e
    delete_quietly(key)
    # cause: nil, so the original error (whose message could quote a card) isn't attached either.
    raise BuildFailed, "QR card file for batch #{batch.id} failed (#{e.class})", cause: nil
  end

  def with_card_file(batch, cards)
    return yield(RewardQrCardCsvBuilder.build(batch: batch, brand_name: batch.brand.name, cards: cards)) if batch.print_format == "csv"

    file = Tempfile.new([ "qr-print", ".pdf" ], binmode: true)
    file.unlink
    RewardQrCardPdfBuilder.write(file, batch: batch, brand_name: batch.brand.name, cards: cards)
    file.flush
    yield file
  ensure
    file&.close
  end

  # true when the codes and the file were committed.
  def commit_codes!(batch_id, key, digests)
    ActiveRecord::Base.transaction do
      batch = RewardQrBatch.lock.find(batch_id)
      next false unless batch.print_status == "queued" && !batch.reward_qr_codes.exists?
      # Voided while the file was being built: it never gets codes.
      next !batch.update!(print_status: "failed") if batch.voided?

      now = Time.current
      digests.each_slice(1_000).with_index do |slice, slice_index|
        RewardQrCode.insert_all!(slice.each_with_index.map do |digest, index|
          { reward_qr_batch_id: batch.id, serial: (slice_index * 1_000) + index + 1, code_hmac_hash: digest,
            created_at: now, updated_at: now }
        end)
      end
      batch.update!(print_status: "ready", print_storage_key: key, pdf_generated_at: now,
                    print_file_expires_at: now + RewardQrBatch::PRINT_FILE_LIFETIME)
      true
    end
  rescue ActiveRecord::ActiveRecordError => e
    raise BuildFailed, "QR codes for batch #{batch_id} could not be saved (#{e.class})", cause: nil
  end

  def delete_quietly(key)
    PrivateDocumentStorage.delete_object(key: key)
  rescue PrivateDocumentStorage::Error => e
    Rails.logger.warn("[RewardQrPrintJob] could not delete an unused card file (#{e.class})")
  end
end

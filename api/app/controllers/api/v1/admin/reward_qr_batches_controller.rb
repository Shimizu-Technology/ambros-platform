require "base64"

module Api
  module V1
    module Admin
      # Current Guam Rewards QR batches (spec §3 reward_qr_batches). Reads need
      # `current.qr_batches: view`; create, the proof card, note, last-day changes, download and void
      # need `manage`; everyone else gets 403. The index embeds the non-tobacco brand list the screen
      # needs, so it never needs ambros.brands.
      #
      # Slice Q6: create only queues the batch. RewardQrPrintJob makes its codes and its card file
      # (PDF or print-company CSV) in the private bucket, and download hands that file out once
      # through a short-lived signed link (RewardQrPrintFile). The raw tokens are never stored, so
      # nothing can return the codes after that download.
      class RewardQrBatchesController < BaseController
        GUAM_TIMEZONE = "Pacific/Guam".freeze
        PACE_WINDOW = 7.days

        before_action :require_reward_qr_access!
        before_action :set_batch, only: %i[update void extend_last_day download]

        def index
          batches = RewardQrBatch.includes(:brand, :print_downloaded_by_staff_user).newest_first.limit(200).to_a
          stats = claim_stats(batches.map(&:id))
          eligible_brands = Brand.joins(:brand_category)
                                 .where(active: true, is_tobacco_corporate_only: false)
                                 .where.not(brand_categories: { slug: "tobacco" })
                                 .order(:name, :id)

          render json: {
            reward_qr_batches: batches.map { |batch| serialize_batch(batch, stats[batch.id]) },
            eligible_brands: eligible_brands.map { |brand| { id: brand.id, name: brand.name, slug: brand.slug } },
            can_manage: current_ability.can?("current.qr_batches", :manage),
            limits: {
              codes_count: { min: RewardQrBatch::CODES_RANGE.min, max: RewardQrBatch::CODES_RANGE.max },
              pdf_codes_count: { max: RewardQrBatch::PDF_MAX_CODES },
              points_value: { min: RewardQrBatch::POINTS_RANGE.min, max: RewardQrBatch::POINTS_RANGE.max },
              note: { max: RewardQrBatch::NOTE_MAX_LENGTH },
              file_hours: (RewardQrBatch::PRINT_FILE_LIFETIME / 1.hour).to_i
            }
          }
        end

        # POST /api/v1/admin/reward_qr_batches
        # { reward_qr_batch: { brand_id, label, note?, points_value, codes_count, print_format: "pdf"|"csv",
        #   expires_on: "YYYY-MM-DD" } }
        # expires_on is a Guam date; codes work through the end of that day in Pacific/Guam. Answers
        # 201 with the queued batch; its card file follows (print_status queued, then ready).
        def create
          attrs = batch_params
          expires_at = parse_expires_on(attrs[:expires_on])
          return render_bad_expires_on if expires_at.nil?

          result = RewardQrBatchCreator.call(
            attributes: {
              brand_id: attrs[:brand_id],
              label: attrs[:label],
              note: attrs[:note],
              points_value: attrs[:points_value],
              codes_count: attrs[:codes_count],
              print_format: attrs[:print_format],
              expires_at: expires_at
            },
            staff_user: current_staff_user,
            short_link_base_url: short_link_base_url,
            request_id: request.request_id
          )

          render json: { reward_qr_batch: serialize_batch(result.batch.reload, nil) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_invalid(e.record)
        end

        # POST /api/v1/admin/reward_qr_batches/proof
        # { reward_qr_batch: { brand_id, points_value, expires_on } }: one sample card, laid out exactly
        # like the run, to check the printer before making thousands. Its QR and typed code say SAMPLE
        # and can't be claimed. Nothing is saved.
        def proof
          attrs = batch_params
          expires_at = parse_expires_on(attrs[:expires_on])
          return render_bad_expires_on if expires_at.nil?

          sample = RewardQrBatch.new(brand_id: attrs[:brand_id], label: "Sample", points_value: attrs[:points_value],
                                     codes_count: 1, expires_at: expires_at)
          return render_invalid(sample) unless sample.valid?

          pdf = RewardQrCardPdfBuilder.build_sample(batch: sample, brand_name: sample.brand.name,
                                                    short_link_base_url: short_link_base_url)
          response.set_header("Cache-Control", "no-store")
          render json: {
            pdf: { filename: "current-guam-qr-sample-card.pdf", content_type: "application/pdf",
                   base64: Base64.strict_encode64(pdf) }
          }
        end

        # PATCH /api/v1/admin/reward_qr_batches/:id  { reward_qr_batch: { note } }: where the batch went.
        def update
          attrs = batch_params
          return render_batch unless attrs.key?(:note)

          ActiveRecord::Base.transaction do
            @batch.lock!
            @batch.update!(note: attrs[:note])
            if @batch.saved_change_to_note?
              AuditLog.record!(
                actor: current_staff_user, action: "reward_qr_batch.note_updated", target_type: "RewardQrBatch",
                target_id: @batch.id, metadata: { public_reference: @batch.public_reference, cleared: @batch.note.nil? },
                request_id: request.request_id
              )
            end
          end
          render_batch
        rescue ActiveRecord::RecordInvalid => e
          render_invalid(e.record)
        end

        # POST /api/v1/admin/reward_qr_batches/:id/extend_last_day  { expires_on: "YYYY-MM-DD" }
        # Moves the last day to claim later (never earlier: printed cards promise their date, and never
        # to a day already past), up to the end of the Guam day MAX_LIFETIME after the batch was made.
        # An expired batch can be given more time. A void batch can't, and nor can one whose card file
        # failed or was deleted unused: nobody has its codes.
        def extend_last_day
          expires_at = parse_expires_on(params[:expires_on])
          return render_bad_expires_on if expires_at.nil?

          error = ActiveRecord::Base.transaction do
            @batch.lock!
            refusal = extend_refusal(@batch, expires_at)
            next refusal if refusal

            previous = @batch.expires_at
            @batch.update!(expires_at: expires_at)
            AuditLog.record!(
              actor: current_staff_user, action: "reward_qr_batch.extended", target_type: "RewardQrBatch",
              target_id: @batch.id,
              metadata: { public_reference: @batch.public_reference, from: previous.utc.iso8601, to: expires_at.utc.iso8601 },
              request_id: request.request_id
            )
            nil
          end
          return render_batch if error.nil?

          render json: { error: "validation_failed", code: "validation_failed", message: error,
                         details: { expires_on: [ error ] } }, status: :unprocessable_content
        end

        # POST /api/v1/admin/reward_qr_batches/:id/download: the one signed link to the card file.
        # Works once; the file is deleted a few minutes later (RewardQrPrintPurgeJob).
        def download
          link = RewardQrPrintFile.download!(batch: @batch, staff_user: current_staff_user, request_id: request.request_id)
          # Never raises: the download has committed, and the hourly purge is the backstop.
          RewardQrPrintPurgeJob.enqueue_soon(wait: RewardQrPrintFile::LINK_LIFETIME + RewardQrPrintFile::PURGE_GRACE)

          response.set_header("Cache-Control", "no-store")
          render json: {
            download_url: link.url, filename: link.filename, content_type: link.content_type, expires_in: link.expires_in,
            reward_qr_batch: serialize_batch(@batch, claim_stats([ @batch.id ])[@batch.id])
          }
        rescue RewardQrPrintFile::NotReady => e
          render json: { error: "conflict", code: e.code, message: e.message }, status: :conflict
        rescue PrivateDocumentStorage::Error
          render json: { error: "storage_unavailable", code: "storage_unavailable",
                         message: "Card storage can't be reached right now. Nothing was used up; try again shortly." },
                 status: :service_unavailable
        end

        # POST /api/v1/admin/reward_qr_batches/:id/void. Every unclaimed card in the batch then
        # answers 410; claimed points stay. Voiding twice (or two staff at once) is one void and
        # one audit row: RewardQrBatchVoider checks under the batch row lock.
        def void
          RewardQrBatchVoider.call(batch: @batch, staff_user: current_staff_user, request_id: request.request_id)
          @batch.reload
          render_batch
        end

        private

        def require_reward_qr_access!
          return if current_ability.can?("current.qr_batches", required_level)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You don't have access to Rewards QR batches."
          )
        end

        def set_batch
          @batch = RewardQrBatch.includes(:brand).find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: { error: "not_found", code: "reward_qr_batch_not_found", message: "QR batch not found." },
                 status: :not_found
        end

        def batch_params
          source = params[:reward_qr_batch].is_a?(ActionController::Parameters) ? params[:reward_qr_batch] : params
          source.permit(:brand_id, :label, :note, :points_value, :codes_count, :print_format, :expires_on)
        end

        def parse_expires_on(value)
          date = Date.iso8601(value.to_s)
          date.in_time_zone(GUAM_TIMEZONE).end_of_day
        rescue Date::Error
          nil
        end

        def render_batch
          render json: { reward_qr_batch: serialize_batch(@batch, claim_stats([ @batch.id ])[@batch.id]) }
        end

        def render_bad_expires_on
          render json: {
            error: "validation_failed", code: "validation_failed",
            message: "Expires on must be a date (YYYY-MM-DD).",
            details: { expires_on: [ "must be a date (YYYY-MM-DD)" ] }
          }, status: :unprocessable_content
        end

        def render_invalid(record)
          render json: {
            error: "validation_failed", code: "validation_failed",
            message: record.errors.full_messages.to_sentence,
            details: record.errors.messages
          }, status: :unprocessable_content
        end

        def extend_refusal(batch, expires_at)
          return "A voided batch can't be given more time." if batch.voided?
          if %w[failed deleted].include?(batch.print_status)
            return "Nobody has this batch's cards (its card file was never downloaded), so it can't be given more time."
          end
          return "Pick a day from today on." if expires_at <= Time.current
          return "Pick a day after the current last day (#{guam_date(batch.expires_at)})." if expires_at <= batch.expires_at
          if expires_at > batch.latest_expires_at
            return "Pick a day on or before #{guam_date(batch.latest_expires_at)} (two years after the batch was made)."
          end

          nil
        end

        def guam_date(time)
          time.in_time_zone(GUAM_TIMEZONE).strftime("%b %-d, %Y")
        end

        # Claims per batch, from the codes and the points ledger: how many, the points they gave,
        # the latest claim and the claims in the last PACE_WINDOW.
        def claim_stats(batch_ids)
          return {} if batch_ids.empty?

          recent = RewardQrCode.sanitize_sql_array([ "COUNT(*) FILTER (WHERE claimed_at >= ?)", Time.current - PACE_WINDOW ])
          rows = RewardQrCode.where(reward_qr_batch_id: batch_ids).where.not(claimed_at: nil).group(:reward_qr_batch_id)
                             .pluck(:reward_qr_batch_id, Arel.sql("COUNT(*)"), Arel.sql("MAX(claimed_at)"), Arel.sql(recent))
          points = RewardLedgerEntry.joins(:reward_qr_code)
                                    .where(entry_kind: "qr_claim", reward_qr_codes: { reward_qr_batch_id: batch_ids })
                                    .group("reward_qr_codes.reward_qr_batch_id").sum(:delta_points)
          rows.to_h do |batch_id, claimed, last_claimed_at, recent_count|
            [ batch_id, { claimed: claimed, last_claimed_at: last_claimed_at, recent: recent_count, points: points.fetch(batch_id, 0) } ]
          end
        end

        # The printed QR points at this API's /s/{code}. REWARD_QR_SHORT_LINK_BASE_URL overrides the
        # host (for a dedicated rewards API domain); otherwise the host the admin called is used.
        def short_link_base_url
          ENV["REWARD_QR_SHORT_LINK_BASE_URL"].to_s.strip.presence || request.base_url
        end

        def serialize_batch(batch, stats)
          stats ||= {}
          {
            id: batch.id,
            public_reference: batch.public_reference,
            label: batch.label,
            note: batch.note,
            brand: { id: batch.brand.id, name: batch.brand.name, slug: batch.brand.slug },
            points_value: batch.points_value,
            codes_count: batch.codes_count,
            claimed_count: stats.fetch(:claimed, 0),
            points_issued: stats.fetch(:points, 0),
            claims_last_7_days: stats.fetch(:recent, 0),
            last_claimed_at: stats[:last_claimed_at]&.utc&.iso8601,
            status: batch.status,
            print_format: batch.print_format,
            print_status: batch.print_status,
            print_file_expires_at: batch.print_file_expires_at&.iso8601,
            print_downloaded_at: batch.print_downloaded_at&.iso8601,
            print_downloaded_by: batch.print_downloaded_by_staff_user&.full_name,
            expires_at: batch.expires_at.iso8601,
            expires_on: batch.expires_at.in_time_zone(GUAM_TIMEZONE).to_date.iso8601,
            latest_expires_on: batch.latest_expires_at.in_time_zone(GUAM_TIMEZONE).to_date.iso8601,
            pdf_generated_at: batch.pdf_generated_at&.iso8601,
            voided_at: batch.voided_at&.iso8601,
            created_at: batch.created_at.iso8601
          }
        end
      end
    end
  end
end

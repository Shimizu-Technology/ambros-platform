require "base64"

module Api
  module V1
    module Admin
      # Current Guam Rewards QR batches (spec §3 reward_qr_batches). super_admin and marketing only;
      # every other role gets 403.
      #
      # create returns the printable card PDF exactly once, in the response body. The raw tokens are
      # never stored, so no later request can return the codes or rebuild the PDF.
      class RewardQrBatchesController < BaseController
        GUAM_TIMEZONE = "Pacific/Guam".freeze

        before_action :require_reward_qr_access!
        before_action :set_batch, only: %i[void]

        def index
          batches = RewardQrBatch.includes(:brand).newest_first.limit(200).to_a
          claimed_counts = RewardQrCode.where(reward_qr_batch_id: batches.map(&:id)).where.not(claimed_at: nil)
                                       .group(:reward_qr_batch_id).count
          eligible_brands = Brand.joins(:brand_category)
                                 .where(active: true, is_tobacco_corporate_only: false)
                                 .where.not(brand_categories: { slug: "tobacco" })
                                 .order(:name, :id)

          render json: {
            reward_qr_batches: batches.map { |batch| serialize_batch(batch, claimed_counts.fetch(batch.id, 0)) },
            eligible_brands: eligible_brands.map { |brand| { id: brand.id, name: brand.name, slug: brand.slug } },
            limits: {
              codes_count: { min: RewardQrBatch::CODES_RANGE.min, max: RewardQrBatch::CODES_RANGE.max },
              points_value: { min: RewardQrBatch::POINTS_RANGE.min, max: RewardQrBatch::POINTS_RANGE.max }
            }
          }
        end

        # POST /api/v1/admin/reward_qr_batches
        # { reward_qr_batch: { brand_id, label, points_value, codes_count, expires_on: "YYYY-MM-DD" } }
        # expires_on is a Guam date; codes work through the end of that day in Pacific/Guam.
        def create
          attrs = batch_params
          expires_at = parse_expires_on(attrs[:expires_on])
          if expires_at.nil?
            render json: {
              error: "validation_failed", code: "validation_failed",
              message: "Expires on must be a date (YYYY-MM-DD).",
              details: { expires_on: [ "must be a date (YYYY-MM-DD)" ] }
            }, status: :unprocessable_content
            return
          end

          result = RewardQrBatchCreator.call(
            attributes: {
              brand_id: attrs[:brand_id],
              label: attrs[:label],
              points_value: attrs[:points_value],
              codes_count: attrs[:codes_count],
              expires_at: expires_at
            },
            staff_user: current_staff_user,
            short_link_base_url: short_link_base_url,
            request_id: request.request_id
          )

          response.set_header("Cache-Control", "no-store")
          render json: {
            reward_qr_batch: serialize_batch(result.batch.reload, 0),
            pdf: {
              filename: "current-guam-qr-cards-#{result.batch.public_reference.downcase}.pdf",
              content_type: "application/pdf",
              base64: Base64.strict_encode64(result.pdf)
            }
          }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render json: {
            error: "validation_failed", code: "validation_failed",
            message: e.record.errors.full_messages.to_sentence,
            details: e.record.errors.messages
          }, status: :unprocessable_content
        end

        # POST /api/v1/admin/reward_qr_batches/:id/void. Every unclaimed card in the batch then
        # answers 410; claimed points stay. Voiding twice is a no-op.
        def void
          unless @batch.voided?
            ActiveRecord::Base.transaction do
              @batch.update!(voided_at: Time.current, voided_by_staff_user: current_staff_user)
              AuditLog.record!(
                actor: current_staff_user,
                action: "reward_qr_batch.voided",
                target_type: "RewardQrBatch",
                target_id: @batch.id,
                metadata: { public_reference: @batch.public_reference, brand_id: @batch.brand_id },
                request_id: request.request_id
              )
            end
          end

          claimed = @batch.reward_qr_codes.where.not(claimed_at: nil).count
          render json: { reward_qr_batch: serialize_batch(@batch.reload, claimed) }
        end

        private

        def require_reward_qr_access!
          return if current_ability.manage_reward_qr_batches?

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_role",
            message: "Super Admin or Marketing access is required to manage Rewards QR batches."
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
          source.permit(:brand_id, :label, :points_value, :codes_count, :expires_on)
        end

        def parse_expires_on(value)
          date = Date.iso8601(value.to_s)
          date.in_time_zone(GUAM_TIMEZONE).end_of_day
        rescue Date::Error
          nil
        end

        # The printed QR points at this API's /s/{code}. REWARD_QR_SHORT_LINK_BASE_URL overrides the
        # host (for a dedicated rewards API domain); otherwise the host the admin called is used.
        def short_link_base_url
          ENV["REWARD_QR_SHORT_LINK_BASE_URL"].to_s.strip.presence || request.base_url
        end

        def serialize_batch(batch, claimed_count)
          {
            id: batch.id,
            public_reference: batch.public_reference,
            label: batch.label,
            brand: { id: batch.brand.id, name: batch.brand.name, slug: batch.brand.slug },
            points_value: batch.points_value,
            codes_count: batch.codes_count,
            claimed_count: claimed_count,
            status: batch.status,
            expires_at: batch.expires_at.iso8601,
            expires_on: batch.expires_at.in_time_zone(GUAM_TIMEZONE).to_date.iso8601,
            pdf_generated_at: batch.pdf_generated_at.iso8601,
            voided_at: batch.voided_at&.iso8601,
            created_at: batch.created_at.iso8601
          }
        end
      end
    end
  end
end

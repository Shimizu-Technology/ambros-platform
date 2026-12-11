module Api
  module V1
    module Rewards
      # The member's own "Notify me" list (slice N3, LC-27). A member sees and changes only their own.
      #
      #   GET    /api/v1/rewards/notify_interests                         what they're waiting on
      #   POST   /api/v1/rewards/notify_interests                         { target_type, target_id }
      #   DELETE /api/v1/rewards/notify_interests/:target_type/:target_id  take it back
      #
      # A promotion can be asked for before it starts, a shop item while it's sold out. Asking twice
      # answers with the same row; taking back one that isn't there answers "removed" too.
      class NotifyInterestsController < BaseController
        before_action :authenticate_consumer!

        REFUSALS = {
          not_found: [ :not_found, "We couldn’t find that. It may have been taken down." ],
          already_started: [ :unprocessable_content, "This has already started." ],
          in_stock: [ :unprocessable_content, "This is in stock now." ],
          too_many: [ :unprocessable_content, "You’re waiting on a lot already. Take one off first." ]
        }.freeze

        def index
          rows = NotifyInterest.active.where(consumer_account_id: current_consumer_account.id).order(:id)
          render json: { interests: rows.map { |row| serialize(row) } }
        end

        def create
          type = target_type
          return refuse(:not_found) if type.nil?

          interest = ConsumerAuthLock.for_account(current_consumer_account) do |locked, at|
            raise ConsumerAuthError.new(:invalid_consumer_token) unless locked&.active?

            id = StaffAbility.strict_id(params[:target_id])
            existing = id && NotifyInterest.active.find_by(consumer_account_id: locked.id, target_type: type, target_id: id)
            next existing if existing

            record = id && NotifyInterest.target_class(type).find_by(id: id)
            refusal = NotifyMeSender.refusal_for(type, record, now: at)
            refusal ||= :too_many if NotifyInterest.active.where(consumer_account_id: locked.id)
                                                   .count >= NotifyInterest::MAX_ACTIVE_PER_MEMBER
            next refusal if refusal

            NotifyInterest.create!(consumer_account: locked, target_type: type, target_id: id)
          end
          return refuse(interest) if interest.is_a?(Symbol)

          render json: { status: "recorded", interest: serialize(interest) }, status: :created
        end

        def destroy
          type = target_type
          id = StaffAbility.strict_id(params[:target_id])
          if type && id
            NotifyInterest.active.where(consumer_account_id: current_consumer_account.id, target_type: type, target_id: id)
                          .update_all(cancelled_at: Time.current, cancel_reason: "member", updated_at: Time.current)
          end
          render json: { status: "removed" }
        end

        private

        def target_type
          type = params[:target_type]
          type.is_a?(String) && NotifyInterest::TARGETS.key?(type) ? type : nil
        end

        def refuse(code)
          status, message = REFUSALS.fetch(code)
          render json: { error: code == :not_found ? "not_found" : "validation_failed", code: code.to_s, message: message },
                 status: status
        end

        def serialize(row)
          { target_type: row.target_type, target_id: row.target_id, created_at: row.created_at.iso8601 }
        end
      end
    end
  end
end

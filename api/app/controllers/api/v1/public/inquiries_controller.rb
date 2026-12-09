module Api
  module V1
    module Public
      class InquiriesController < ApplicationController
        wrap_parameters false

        DETAIL_KEYS = Inquiry::ALLOWED_DETAILS_KEYS

        def create
          source = inquiry_source_params
          turnstile_result = TurnstileVerifier.verify(
            token: extract_turnstile_token(source),
            remote_ip: request.remote_ip
          )

          unless turnstile_result.success
            render json: {
              error: "turnstile_failed",
              code: turnstile_result.code,
              message: turnstile_result.message || "Human verification failed. Please retry."
            }, status: :unprocessable_content
            return
          end

          branch, branch_error = resolve_branch(source)
          if branch_error
            render json: {
              error: "validation_failed",
              code: "validation_failed",
              message: branch_error[:message],
              details: branch_error[:details]
            }, status: :unprocessable_content
            return
          end

          details_payload, details_error = extract_details_payload(source)
          if details_error
            render json: {
              error: "validation_failed",
              code: "validation_failed",
              message: details_error,
              details: { details_json: [ details_error ] }
            }, status: :unprocessable_content
            return
          end

          inquiry = Inquiry.new(
            kind: source[:kind],
            branch: branch,
            contact_name: source[:contact_name],
            contact_email: source[:contact_email],
            contact_phone: source[:contact_phone],
            organization_name: source[:organization_name],
            message: source[:message],
            details_json: details_payload,
            attested_21_plus: source[:attested_21_plus],
            is_individual_team_request: source[:is_individual_team_request],
            submitted_ip_hash: Inquiry.hash_ip(request.remote_ip)
          )

          inquiry.save!

          deliver_notification_safely(inquiry)

          preview_mode = InquiryNotificationService.preview_sandbox_mode?
          confirmation_message = build_confirmation_message(inquiry, preview_mode: preview_mode)

          render json: {
            public_reference: inquiry.public_reference,
            kind: inquiry.kind,
            assigned_team: inquiry.assigned_team,
            assigned_team_label: inquiry.assigned_team_label,
            branch_slug: inquiry.branch.slug,
            branch_name: inquiry.branch.name,
            is_individual_team_request: inquiry.is_individual_team_request,
            preview_mode: preview_mode,
            confirmation_message: confirmation_message
          }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: e.record.errors.full_messages.to_sentence,
            details: e.record.errors.messages
          }, status: :unprocessable_content
        end

        private

        def inquiry_source_params
          params[:inquiry].is_a?(ActionController::Parameters) ? params[:inquiry] : params
        end

        def extract_turnstile_token(source)
          source[:turnstile_token].presence ||
            source[:cf_turnstile_response].presence ||
            params[:turnstile_token].presence ||
            params[:cf_turnstile_response].presence
        end

        def resolve_branch(source)
          raw_id = source[:branch_id]
          raw_slug = source[:branch_slug]

          if raw_id.present?
            parsed_id = parse_positive_integer(raw_id)
            if parsed_id.nil?
              return [
                nil,
                {
                  message: "Choose one of our four island companies.",
                  details: { branch_id: [ "must be one of our four island companies" ] }
                }
              ]
            end

            branch = Branch.active.find_by(id: parsed_id)
            if branch.nil?
              return [
                nil,
                {
                  message: "We could not find that island company. Choose another.",
                  details: { branch_id: [ "does not match one of our island companies" ] }
                }
              ]
            end

            return [ branch, nil ]
          end

          if raw_slug.present?
            slug = raw_slug.to_s.strip.downcase
            branch = Branch.active.find_by(slug: slug)
            if branch.nil?
              return [
                nil,
                {
                  message: "We could not find that island company. Choose another.",
                  details: { branch_slug: [ "does not match one of our island companies" ] }
                }
              ]
            end

            return [ branch, nil ]
          end

          [
            nil,
            {
              message: "Choose the island company for your inquiry.",
              details: { branch_id: [ "must be selected" ] }
            }
          ]
        end

        def parse_positive_integer(raw_value)
          if raw_value.is_a?(Integer)
            raw_value.positive? ? raw_value : nil
          elsif raw_value.is_a?(String) && /\A\d+\z/.match?(raw_value.strip)
            parsed = raw_value.strip.to_i
            parsed.positive? ? parsed : nil
          end
        end

        def extract_details_payload(source)
          raw_details = source.key?(:details_json) ? source[:details_json] : source[:details]

          details =
            if raw_details.nil?
              {}
            elsif raw_details.is_a?(ActionController::Parameters)
              raw_details.to_unsafe_h.stringify_keys
            elsif raw_details.is_a?(Hash)
              raw_details.stringify_keys
            else
              return [ nil, "must be a JSON object" ]
            end

          DETAIL_KEYS.each do |key|
            sym = key.to_sym
            next if details.key?(key)
            next unless source.key?(sym) && source[sym].present?

            details[key] = source[sym]
          end

          if !details.key?("estimated_headcount") && !details.key?("headcount") && source.key?(:headcount) && source[:headcount].present?
            details["estimated_headcount"] = source[:headcount]
          end

          [ details, nil ]
        end

        def deliver_notification_safely(inquiry)
          InquiryNotificationService.deliver(inquiry)
        rescue StandardError => e
          Rails.logger.error(
            "[Public::InquiriesController] Notification delivery error " \
            "for reference=#{inquiry.public_reference}: #{e.class}: #{e.message}"
          )
        end

        def build_confirmation_message(inquiry, preview_mode:)
          if preview_mode
            "Preview mode — NOT sent to Ambros HR/Sales."
          else
            "Thank you. Your inquiry (#{inquiry.public_reference}) has been routed to the " \
              "#{inquiry.assigned_team_label} team for #{inquiry.branch.name}."
          end
        end
      end
    end
  end
end

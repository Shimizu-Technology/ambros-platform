module Api
  module V1
    module Admin
      class InquiriesController < BaseController
        before_action :require_inquiry_access!

        def index
          base_scope = scoped_inquiries

          if params[:branch_id].present?
            parsed_branch_id = parse_positive_integer(params[:branch_id])
            return render_invalid_filter(:branch_id, "must be a valid branch ID") if parsed_branch_id.nil?
            return render_inquiry_forbidden unless current_ability.manage_inquiries?(branch_id: parsed_branch_id)

            filtered = base_scope.where(branch_id: parsed_branch_id)
          elsif params[:branch_slug].present?
            branch = Branch.find_by(slug: params[:branch_slug].to_s.strip.downcase)
            return render_invalid_filter(:branch_slug, "must be a valid branch slug") if branch.nil?
            return render_inquiry_forbidden unless current_ability.manage_inquiries?(branch_id: branch.id)

            filtered = base_scope.where(branch_id: branch.id)
          else
            filtered = base_scope
          end

          if params[:status].present?
            status_filter = params[:status].to_s.strip.downcase
            unless Inquiry::STATUSES.include?(status_filter)
              return render_invalid_filter(:status, "must be one of: #{Inquiry::STATUSES.join(', ')}")
            end

            filtered = filtered.where(status: status_filter)
          end

          if params[:kind].present?
            kind_filter = params[:kind].to_s.strip.downcase
            unless Inquiry::KINDS.include?(kind_filter)
              return render_invalid_filter(:kind, "must be one of: #{Inquiry::KINDS.join(', ')}")
            end

            filtered = filtered.where(kind: kind_filter)
          end

          if ActiveModel::Type::Boolean.new.cast(params[:individual_team_only])
            filtered = filtered.where(is_individual_team_request: true)
          end

          inquiries = filtered.includes(:branch, :assigned_to_staff_user).recent_first
          branches = scoped_branch_refs.ordered
          assignable_staff = StaffUser.active.order(:id)

          render json: {
            inquiries: inquiries.map { |inquiry| serialize_admin_inquiry(inquiry) },
            branches: branches.map { |branch| serialize_branch_ref(branch) },
            assignable_staff: assignable_staff.map { |staff| serialize_staff_ref(staff) },
            can_view_all_branches: current_ability.manage_all_inquiries?,
            counts: {
              total: base_scope.count,
              new: base_scope.where(status: "new").count,
              assigned: base_scope.where(status: "assigned").count,
              closed: base_scope.where(status: "closed").count,
              individual_team_requests: base_scope.where(is_individual_team_request: true).count
            }
          }
        end

        def show
          inquiry = Inquiry.includes(:branch, :assigned_to_staff_user).find_by(id: params[:id])
          return render_inquiry_not_found if inquiry.nil?
          return render_inquiry_forbidden unless current_ability.manage_inquiries?(branch_id: inquiry.branch_id)

          render json: { inquiry: serialize_admin_inquiry(inquiry) }
        end

        def update
          inquiry = Inquiry.includes(:branch, :assigned_to_staff_user).find_by(id: params[:id])
          return render_inquiry_not_found if inquiry.nil?
          return render_inquiry_forbidden unless current_ability.manage_inquiries?(branch_id: inquiry.branch_id)

          attrs = inquiry_update_params
          if attrs.key?(:assigned_to_staff_user_id)
            valid_assignee, assignee_id = parse_assignee_id(attrs[:assigned_to_staff_user_id])
            return render_invalid_assignee unless valid_assignee

            attrs[:assigned_to_staff_user_id] = assignee_id
          end

          ActiveRecord::Base.transaction do
            previous_status = inquiry.status
            inquiry.assign_attributes(attrs)
            changed_fields = inquiry.changed.sort
            inquiry.save!

            if changed_fields.any?
              metadata = {
                public_reference: inquiry.public_reference,
                branch_id: inquiry.branch_id,
                kind: inquiry.kind,
                assigned_team: inquiry.assigned_team,
                updated_fields: changed_fields
              }
              if previous_status != inquiry.status
                metadata[:status_from] = previous_status
                metadata[:status_to] = inquiry.status
              end
              if changed_fields.include?("assigned_to_staff_user_id")
                metadata[:assigned_to_staff_user_id] = inquiry.assigned_to_staff_user_id
              end

              AuditLog.record!(
                actor: current_staff_user,
                action: "inquiry.updated",
                target_type: "Inquiry",
                target_id: inquiry.id,
                metadata: metadata,
                request_id: request.request_id
              )
            end
          end

          render json: { inquiry: serialize_admin_inquiry(inquiry.reload) }
        rescue ActiveRecord::RecordInvalid => e
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: e.record.errors.full_messages.to_sentence,
            details: e.record.errors.messages
          }, status: :unprocessable_content
        end

        private

        def require_inquiry_access!
          return if current_ability.manage_inquiries?

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_role",
            message: "You do not have permission to access the inquiry queue."
          )
        end

        def scoped_inquiries
          return Inquiry.all if current_ability.manage_all_inquiries?

          Inquiry.where(branch_id: current_ability.managed_branch_ids)
        end

        def scoped_branch_refs
          return Branch.all if current_ability.manage_all_inquiries?

          Branch.where(id: current_ability.managed_branch_ids)
        end

        def inquiry_update_params
          source = params[:inquiry].is_a?(ActionController::Parameters) ? params[:inquiry] : params
          source.permit(:status, :assigned_to_staff_user_id, :internal_notes)
        end

        def parse_positive_integer(raw_value)
          if raw_value.is_a?(Integer)
            raw_value.positive? ? raw_value : nil
          elsif raw_value.is_a?(String) && /\A\d+\z/.match?(raw_value.strip)
            parsed = raw_value.strip.to_i
            parsed.positive? ? parsed : nil
          end
        end

        def parse_assignee_id(raw_value)
          return [ true, nil ] if raw_value.nil? || (raw_value.is_a?(String) && raw_value.strip.empty?)

          parsed = parse_positive_integer(raw_value)
          return [ false, nil ] if parsed.nil?
          return [ false, nil ] unless StaffUser.active.exists?(id: parsed)

          [ true, parsed ]
        end

        def render_invalid_assignee
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: "Assigned staff user must be an active staff account.",
            details: { assigned_to_staff_user_id: [ "must be an active staff account" ] }
          }, status: :unprocessable_content
        end

        def render_invalid_filter(field, detail)
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: "Invalid filter for #{field}: #{detail}",
            details: { field => [ detail ] }
          }, status: :unprocessable_content
        end

        def render_inquiry_forbidden
          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "inquiry_scope_forbidden",
            message: "You can only access inquiries for your assigned Oceania branch."
          )
        end

        def render_inquiry_not_found
          render json: {
            error: "not_found",
            code: "inquiry_not_found",
            message: "Inquiry not found."
          }, status: :not_found
        end

        def serialize_branch_ref(branch)
          {
            id: branch.id,
            slug: branch.slug,
            name: branch.name,
            territory_code: branch.territory_code,
            timezone: branch.timezone
          }
        end

        def serialize_staff_ref(staff)
          {
            id: staff.id,
            full_name: staff.full_name
          }
        end

        def serialize_admin_inquiry(inquiry)
          {
            id: inquiry.id,
            public_reference: inquiry.public_reference,
            kind: inquiry.kind,
            kind_label: inquiry.kind_label,
            assigned_team: inquiry.assigned_team,
            assigned_team_label: inquiry.assigned_team_label,
            branch_id: inquiry.branch_id,
            branch_slug: inquiry.branch.slug,
            branch_name: inquiry.branch.name,
            contact_name: inquiry.contact_name,
            contact_email: inquiry.contact_email,
            contact_phone: inquiry.contact_phone,
            organization_name: inquiry.organization_name,
            message: inquiry.message,
            details_json: inquiry.details_hash,
            attested_21_plus: inquiry.attested_21_plus,
            is_individual_team_request: inquiry.is_individual_team_request,
            status: inquiry.status,
            assigned_to_staff_user_id: inquiry.assigned_to_staff_user_id,
            assigned_to_staff_user_name: inquiry.assigned_to_staff_user&.full_name,
            internal_notes: inquiry.internal_notes,
            is_sample: inquiry.is_sample,
            created_at: inquiry.created_at.iso8601,
            updated_at: inquiry.updated_at.iso8601
          }
        end
      end
    end
  end
end

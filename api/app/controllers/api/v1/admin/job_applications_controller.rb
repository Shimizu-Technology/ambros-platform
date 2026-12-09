module Api
  module V1
    module Admin
      class JobApplicationsController < BaseController
        wrap_parameters false
        before_action :require_applications_access!

        DEFAULT_PER_PAGE = 25
        MAX_PER_PAGE = 100

        def index
          applications = scoped_applications.includes(:job_posting, :branch, :reviewed_by_staff_user, :job_application_documents)
                                            .recent_first

          status_filter = params[:status].to_s.strip.downcase
          if status_filter.present? && JobApplication::STATUSES.include?(status_filter)
            applications = applications.where(status: status_filter)
          end

          if params[:job_posting_id].present? && /\A\d+\z/.match?(params[:job_posting_id].to_s)
            applications = applications.where(job_posting_id: params[:job_posting_id].to_i)
          end

          ref_filter = params[:ref].to_s.strip
          if ref_filter.present?
            sanitized_ref = ActiveRecord::Base.sanitize_sql_like(ref_filter.downcase)
            applications = applications.where("LOWER(public_reference) LIKE ?", "%#{sanitized_ref}%")
          end

          page = [ params.fetch(:page, 1).to_i, 1 ].max
          raw_per_page = params[:per_page].to_i
          per_page = raw_per_page.positive? ? raw_per_page.clamp(1, MAX_PER_PAGE) : DEFAULT_PER_PAGE

          total_count = applications.count
          total_pages = [ (total_count.to_f / per_page).ceil, 1 ].max
          paginated = applications.offset((page - 1) * per_page).limit(per_page)

          render json: {
            job_applications: paginated.map { |app| serialize_application(app) },
            meta: {
              page: page,
              per_page: per_page,
              total_count: total_count,
              total_pages: total_pages
            }
          }
        end

        def show
          application = JobApplication.includes(:job_posting, :branch, :reviewed_by_staff_user, :job_application_documents)
                                      .find_by(id: params[:id])
          return render_application_not_found if application.nil?
          return render_application_forbidden unless current_ability.view_applications?(branch_id: application.branch_id)

          render json: { job_application: serialize_application(application) }
        end

        def update
          application = JobApplication.includes(:job_posting, :branch, :reviewed_by_staff_user, :job_application_documents)
                                      .find_by(id: params[:id])
          return render_application_not_found if application.nil?
          return render_application_forbidden unless current_ability.can?("careers.applications", :manage, branch_id: application.branch_id)

          attrs = application_update_params
          updates = {}
          updates[:status] = attrs[:status] if attrs.key?(:status)
          updates[:internal_notes] = attrs[:internal_notes] if attrs.key?(:internal_notes)

          if attrs.key?(:legal_hold)
            hold = ActiveModel::Type::Boolean.new.cast(attrs[:legal_hold]) == true
            if hold
              updates[:legal_hold_at] = application.legal_hold_at || Time.current
              updates[:legal_hold_reason] = attrs[:legal_hold_reason] if attrs.key?(:legal_hold_reason)
            else
              updates[:legal_hold_at] = nil
              updates[:legal_hold_reason] = nil
            end
          elsif attrs.key?(:legal_hold_reason) && application.legal_hold?
            updates[:legal_hold_reason] = attrs[:legal_hold_reason]
          end

          updates[:reviewed_by_staff_user] = current_staff_user

          ActiveRecord::Base.transaction do
            application.assign_attributes(updates)
            changed_fields = application.changed.sort
            application.save!

            AuditLog.record!(
              actor: current_staff_user,
              action: "careers.application.updated",
              target_type: "JobApplication",
              target_id: application.id,
              metadata: {
                public_reference: application.public_reference,
                branch_id: application.branch_id,
                status: application.status,
                legal_hold: application.legal_hold?,
                updated_fields: changed_fields
              },
              request_id: request.request_id
            )
          end

          render json: { job_application: serialize_application(application.reload) }
        rescue ActiveRecord::RecordInvalid => e
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: e.record.errors.full_messages.to_sentence,
            details: e.record.errors.messages
          }, status: :unprocessable_content
        end

        private

        def require_applications_access!
          return if current_ability.can_any?("careers.applications", required_level)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You do not have permission to view employment applications."
          )
        end

        def scoped_applications
          branch_ids = current_ability.accessible_hr_branch_ids
          return JobApplication.all if branch_ids.nil?

          JobApplication.where(branch_id: branch_ids)
        end

        def render_application_forbidden
          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "application_scope_forbidden",
            message: "You can only review employment applications for your assigned Oceania branch."
          )
        end

        def render_application_not_found
          render json: {
            error: "not_found",
            code: "application_not_found",
            message: "Employment application not found."
          }, status: :not_found
        end

        def application_update_params
          source = params[:job_application].is_a?(ActionController::Parameters) ? params[:job_application] : params
          source.permit(:status, :internal_notes, :legal_hold, :legal_hold_reason)
        end

        def serialize_application(application)
          {
            id: application.id,
            public_reference: application.public_reference,
            job_posting_id: application.job_posting_id,
            job_slug: application.job_posting.slug,
            job_title: application.job_posting.title,
            branch_id: application.branch_id,
            branch_slug: application.branch.slug,
            branch_name: application.branch.name,
            applicant_full_name: application.applicant_full_name,
            applicant_email: application.applicant_email,
            applicant_phone: application.applicant_phone,
            applicant_address: application.applicant_address,
            answers_json: application.answers_json || [],
            consent_attested: application.consent_attested,
            consent_attested_at: application.consent_attested_at.iso8601,
            privacy_notice_version: application.privacy_notice_version,
            status: application.status,
            internal_notes: application.internal_notes,
            retain_until: application.retain_until.iso8601,
            legal_hold: application.legal_hold?,
            legal_hold_at: application.legal_hold_at&.iso8601,
            legal_hold_reason: application.legal_hold_reason,
            reviewed_by_staff_user_id: application.reviewed_by_staff_user_id,
            reviewed_by_name: application.reviewed_by_staff_user&.full_name,
            documents: application.job_application_documents.sort_by(&:id).map do |doc|
              {
                id: doc.id,
                filename: doc.sanitized_filename,
                content_type: doc.content_type,
                byte_size: doc.byte_size,
                uploaded_at: doc.created_at.iso8601
              }
            end,
            created_at: application.created_at.iso8601,
            updated_at: application.updated_at.iso8601
          }
        end
      end
    end
  end
end

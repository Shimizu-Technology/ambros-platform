module Api
  module V1
    module Admin
      class JobPostingsController < BaseController
        before_action :require_jobs_access!

        # What "Make a copy" carries over. The copy is a draft with a new web address, no closing
        # date and no publish date.
        DUPLICATED_ATTRIBUTES = %w[
          branch_id application_form_template_id department employment_type location_label summary
          responsibilities qualifications compensation_note custom_fields_json printable_pdf_url
          sort_order is_sample
        ].freeze

        def index
          postings = scoped_postings.includes(:branch, :application_form_template)
                                    .order(sort_order: :asc, updated_at: :desc, id: :desc)
          branches = scoped_branch_refs.ordered
          templates = available_template_refs.ordered

          postings = postings.to_a
          @public_posting_ids = PublicVisibility.job_posting_ids(postings.map(&:id))
          @application_counts = application_counts_for(postings.map(&:id))

          render json: {
            job_postings: postings.map { |posting| serialize_posting(posting) },
            branches: branches.map { |b| serialize_branch_ref(b) },
            templates: templates.map { |t| serialize_template_ref(t) },
            can_manage_all_branches: current_ability.scope("careers.jobs", :manage).all
          }
        end

        def create
          attrs = posting_params
          valid_branch_id, target_branch_id = parse_required_branch_id(attrs[:branch_id])
          return render_invalid_branch_id unless valid_branch_id

          unless current_ability.manage_jobs?(branch_id: target_branch_id)
            render_job_forbidden
            return
          end

          posting = JobPosting.new(attrs.merge(branch_id: target_branch_id))

          posting.save_new_with_fresh_slug!(auto_slug: attrs[:slug].blank?) do
            AuditLog.record!(
              actor: current_staff_user,
              action: "careers.job_posting.created",
              target_type: "JobPosting",
              target_id: posting.id,
              metadata: {
                slug: posting.slug,
                branch_id: posting.branch_id,
                status: posting.status
              },
              request_id: request.request_id
            )
          end

          render json: { job_posting: serialize_posting(posting.reload) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ApplicationRecord::SlugTaken
          render_slug_taken
        rescue ActiveRecord::InvalidForeignKey
          render_form_gone
        end

        def update
          posting = JobPosting.includes(:branch, :application_form_template).find_by(id: params[:id])
          return render_job_not_found if posting.nil?
          return render_job_forbidden unless current_ability.manage_jobs?(branch_id: posting.branch_id)

          attrs = posting_params
          if attrs.key?(:branch_id)
            valid_branch_id, next_branch_id = parse_required_branch_id(attrs[:branch_id])
            return render_invalid_branch_id unless valid_branch_id

            unless current_ability.manage_jobs?(branch_id: next_branch_id)
              render_job_forbidden
              return
            end
            attrs[:branch_id] = next_branch_id
          end

          attempts = 0
          begin
            attempts += 1
            ActiveRecord::Base.transaction do
              lock_forms_then_job!(posting, attrs)
              save_job_update!(posting, attrs)
            end
          rescue FormMoved
            retry if attempts < 3
            return render json: {
              error: "conflict", code: "job_changed",
              message: "Someone else changed this job at the same time. Refresh and try again."
            }, status: :conflict
          rescue BranchMoved
            return render_job_forbidden
          rescue ActiveRecord::RecordNotFound
            return render_job_not_found
          end

          render json: { job_posting: serialize_posting(posting.reload) }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique => e
          raise unless e.message.include?("slug")

          render_slug_taken
        rescue ActiveRecord::InvalidForeignKey
          render_form_gone
        end

        # "Make a copy" (slice C1-HR): the same job as a new draft, with its own web address and no
        # closing date, so last year's posting can be reused without retyping it.
        def duplicate
          source = JobPosting.includes(:branch, :application_form_template).find_by(id: params[:id])
          return render_job_not_found if source.nil?
          return render_job_forbidden unless current_ability.manage_jobs?(branch_id: source.branch_id)

          copy = JobPosting.new(source.attributes.slice(*DUPLICATED_ATTRIBUTES))
          copy.assign_attributes(title: "#{source.title.first(153)} (copy)", status: "draft")

          copy.save_new_with_fresh_slug!(auto_slug: true) do
            AuditLog.record!(
              actor: current_staff_user,
              action: "careers.job_posting.created",
              target_type: "JobPosting",
              target_id: copy.id,
              metadata: {
                slug: copy.slug,
                branch_id: copy.branch_id,
                status: copy.status,
                duplicated_from_id: source.id
              },
              request_id: request.request_id
            )
          end

          render json: { job_posting: serialize_posting(copy.reload) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ApplicationRecord::SlugTaken
          render_slug_taken
        rescue ActiveRecord::InvalidForeignKey
          render_form_gone
        end

        # "Print blank applications" (slice C4): the same printable form the public site gives out,
        # for any job this person can see (a draft too, to check it before it opens). A job with its
        # own PDF (printable_pdf_url) is opened from that link on the screen instead.
        def application_pdf
          posting = scoped_postings.includes(:branch, :application_form_template).find_by(id: params[:id])
          return render_job_not_found if posting.nil?

          site_setting = SiteSetting.current
          pdf = CareersApplicationPdfBuilder.build(
            job_posting: posting,
            privacy_notice: site_setting.applicant_privacy_notice,
            notice_version: site_setting.applicant_notice_version
          )
          response.headers["X-Content-Type-Options"] = "nosniff"
          # A draft's title and questions aren't public yet.
          response.headers["Cache-Control"] = "no-store"
          send_data pdf, filename: "ambros-application-#{posting.slug}.pdf", type: "application/pdf", disposition: "attachment"
        end

        def destroy
          posting = JobPosting.find_by(id: params[:id])
          return render_job_not_found if posting.nil?
          return render_job_forbidden unless current_ability.manage_jobs?(branch_id: posting.branch_id)

          ActiveRecord::Base.transaction do
            # Applications are kept for the retention period, so a job people applied to is
            # closed, never deleted. Checked under the job's row lock; one that lands anyway is
            # stopped by the foreign key (rescued below).
            posting.lock!
            # The row may have moved to another branch while this request waited on the lock.
            unless current_ability.manage_jobs?(branch_id: posting.branch_id)
              render_job_forbidden
              raise ActiveRecord::Rollback
            end
            case posting.deletion_blocker
            when :has_applications
              render_job_has_applications
              raise ActiveRecord::Rollback
            when :recently_public
              render_job_recently_public
              raise ActiveRecord::Rollback
            end

            posting_id = posting.id
            branch_id = posting.branch_id
            slug = posting.slug
            posting.destroy!

            AuditLog.record!(
              actor: current_staff_user,
              action: "careers.job_posting.deleted",
              target_type: "JobPosting",
              target_id: posting_id,
              metadata: {
                slug: slug,
                branch_id: branch_id
              },
              request_id: request.request_id
            )
          end

          render json: { deleted: true, id: posting.id } unless performed?
        rescue ActiveRecord::DeleteRestrictionError, ActiveRecord::InvalidForeignKey
          render_job_has_applications
        rescue ActiveRecord::RecordNotFound
          render_job_not_found
        end

        private

        # Printing a blank form changes nothing: view access to the job's island is enough.
        def read_action?
          %w[index show application_pdf].include?(action_name)
        end

        # Raised when the job moved to another form between reading its form and locking its row.
        class FormMoved < StandardError; end
        # Raised when the job moved to a branch this staff member can't manage while waiting on its lock.
        class BranchMoved < StandardError; end

        # Locks run form before job, as a form edit takes them (its form, then its jobs): the job's
        # current form and the one it is moving to, FOR SHARE, then the job's row (lock! reloads
        # it). If the job moved to another form in between, the transaction starts over.
        def lock_forms_then_job!(posting, attrs)
          current_form_id = JobPosting.where(id: posting.id).pick(:application_form_template_id)
          form_ids = [ current_form_id, attrs[:application_form_template_id].presence ].compact.map(&:to_i).uniq.sort
          ApplicationFormTemplate.where(id: form_ids).order(:id).lock("FOR SHARE").pluck(:id) if form_ids.any?
          posting.lock!
          # The row may have moved to another branch while this request waited on the lock.
          raise BranchMoved unless current_ability.manage_jobs?(branch_id: posting.branch_id)
          raise FormMoved unless posting.application_form_template_id == current_form_id
        end

        def save_job_update!(posting, attrs)
          posting.assign_attributes(attrs)
          changed_fields = posting.changed.sort
          posting.save!
          return unless changed_fields.any?

          AuditLog.record!(
            actor: current_staff_user,
            action: "careers.job_posting.updated",
            target_type: "JobPosting",
            target_id: posting.id,
            metadata: {
              slug: posting.slug,
              branch_id: posting.branch_id,
              status: posting.status,
              updated_fields: changed_fields
            },
            request_id: request.request_id
          )
        end


        def render_slug_taken
          render json: {
            error: "validation_failed",
            code: "slug_taken",
            message: "Another job already has that web address. Change the title a little and save again."
          }, status: :unprocessable_content
        end

        # The application form was deleted while this job was being saved (its foreign key).
        def render_form_gone
          render json: {
            error: "validation_failed",
            code: "template_missing",
            message: "That application form was just deleted. Pick another form and save again."
          }, status: :unprocessable_content
        end

        def render_job_has_applications
          render json: {
            error: "validation_failed",
            code: "job_has_applications",
            message: "People have applied to this job, so it can't be deleted. Close it instead: " \
                     "it comes off the website and the applications are kept."
          }, status: :unprocessable_content
        end

        def render_job_recently_public
          render json: {
            error: "validation_failed",
            code: "job_recently_public",
            message: "This job was posted on the website, so we keep it for 12 months after it closes " \
                     "(employment records law). Close it instead: it comes off the website."
          }, status: :unprocessable_content
        end

        # { job_posting_id => { total:, new: } } in one grouped query for the whole list.
        def application_counts_for(posting_ids)
          return {} if posting_ids.empty?

          JobApplication.where(job_posting_id: posting_ids).group(:job_posting_id, :status).count
                        .each_with_object(Hash.new { |h, k| h[k] = { total: 0, new: 0 } }) do |((id, status), n), out|
            out[id][:total] += n
            out[id][:new] += n if status == "new"
          end
        end

        def require_jobs_access!
          return if current_ability.can_any?("careers.jobs", required_level)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You do not have permission to manage job postings."
          )
        end

        def scoped_postings
          branch_ids = current_ability.accessible_job_branch_ids
          return JobPosting.all if branch_ids.nil?

          JobPosting.where(branch_id: branch_ids)
        end

        def scoped_branch_refs
          branch_ids = current_ability.accessible_job_branch_ids
          return Branch.all if branch_ids.nil?

          Branch.where(id: branch_ids)
        end

        def available_template_refs
          branch_ids = current_ability.accessible_job_branch_ids
          return ApplicationFormTemplate.active if branch_ids.nil?

          ApplicationFormTemplate.active.where(branch_id: [ nil, *branch_ids ])
        end

        def parse_required_branch_id(raw_value)
          if raw_value.is_a?(Integer)
            return raw_value.positive? ? [ true, raw_value ] : [ false, nil ]
          end

          if raw_value.is_a?(String) && /\A\d+\z/.match?(raw_value.strip)
            parsed = raw_value.strip.to_i
            return parsed.positive? ? [ true, parsed ] : [ false, nil ]
          end

          [ false, nil ]
        end

        def render_invalid_branch_id
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: "Branch must be a valid branch ID",
            details: { branch_id: [ "must be a valid branch ID" ] }
          }, status: :unprocessable_content
        end

        def render_job_forbidden
          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "job_scope_forbidden",
            message: "You can only manage job postings for your assigned Oceania branch."
          )
        end

        def render_job_not_found
          render json: {
            error: "not_found",
            code: "job_not_found",
            message: "Job posting not found."
          }, status: :not_found
        end

        def render_validation_error(record)
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: CareersFieldValidator.error_sentence(record.errors),
            details: record.errors.messages
          }, status: :unprocessable_content
        end

        def posting_params
          source = params[:job_posting].is_a?(ActionController::Parameters) ? params[:job_posting] : params
          permitted = source.permit(
            :branch_id,
            :application_form_template_id,
            :slug,
            :title,
            :department,
            :employment_type,
            :location_label,
            :summary,
            :responsibilities,
            :qualifications,
            :compensation_note,
            :printable_pdf_url,
            :status,
            :published_at,
            :closes_at,
            :sort_order,
            :is_sample
          )

          if source.key?(:custom_fields_json)
            raw_fields = source[:custom_fields_json]
            permitted[:custom_fields_json] =
              if raw_fields.is_a?(Array)
                raw_fields.map { |entry| entry.is_a?(ActionController::Parameters) ? entry.to_unsafe_h : entry }
              else
                raw_fields
              end
          end

          permitted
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

        def serialize_template_ref(template)
          {
            id: template.id,
            slug: template.slug,
            name: template.name,
            branch_id: template.branch_id
          }
        end

        # "See it on the website" (PublicVisibility): one query for the whole list on index, or one
        # for the single record a create or update returns.
        def publicly_visible_posting?(record)
          ids = @public_posting_ids || PublicVisibility.job_posting_ids([ record.id ])
          ids.include?(record.id)
        end

        def serialize_posting(posting)
          counts = (@application_counts || application_counts_for([ posting.id ])).fetch(posting.id, { total: 0, new: 0 })
          {
            applications_count: counts[:total],
            new_applications_count: counts[:new],
            id: posting.id,
            publicly_visible: publicly_visible_posting?(posting),
            branch_id: posting.branch_id,
            branch_slug: posting.branch.slug,
            branch_name: posting.branch.name,
            application_form_template_id: posting.application_form_template_id,
            application_form_template_name: posting.application_form_template&.name,
            slug: posting.slug,
            title: posting.title,
            department: posting.department,
            employment_type: posting.employment_type,
            location_label: posting.location_label,
            summary: posting.summary,
            responsibilities: posting.responsibilities,
            qualifications: posting.qualifications,
            compensation_note: posting.compensation_note,
            custom_fields_json: posting.custom_fields_json || [],
            printable_pdf_url: posting.printable_pdf_url,
            application_pdf_url: posting.application_pdf_path,
            status: posting.status,
            published_at: posting.published_at&.iso8601,
            closes_at: posting.closes_at&.iso8601,
            closed_at: posting.closed_at&.iso8601,
            # LC-17: questions saved before a rule refused them. Shown to fix, never changed for staff.
            flagged_questions: posting.flagged_questions,
            sort_order: posting.sort_order,
            is_sample: posting.is_sample,
            created_at: posting.created_at.iso8601,
            updated_at: posting.updated_at.iso8601
          }
        end
      end
    end
  end
end

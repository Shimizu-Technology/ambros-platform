module Api
  module V1
    module Admin
      class ApplicationFormTemplatesController < BaseController
        before_action :require_templates_access!

        def index
          templates = scoped_templates.includes(:branch).ordered.to_a
          branches = scoped_branch_refs.ordered
          @usage_counts = usage_counts_for(templates.map(&:id))

          render json: {
            application_form_templates: templates.map { |t| serialize_template(t) },
            branches: branches.map { |b| serialize_branch_ref(b) },
            manageable_branches: manageable_branch_refs.ordered.map { |branch| serialize_branch_ref(branch) },
            can_manage_global: current_ability.manage_global_application_templates?
          }
        end

        def create
          attrs = template_params
          valid_branch_id, target_branch_id = parse_branch_id(attrs[:branch_id])
          return render_invalid_branch_id unless valid_branch_id

          unless current_ability.manage_application_templates?(branch_id: target_branch_id)
            render_template_forbidden
            return
          end

          template = ApplicationFormTemplate.new(attrs.merge(branch_id: target_branch_id))

          template.save_new_with_fresh_slug!(auto_slug: attrs[:slug].blank?) do
            AuditLog.record!(
              actor: current_staff_user,
              action: "careers.template.created",
              target_type: "ApplicationFormTemplate",
              target_id: template.id,
              metadata: {
                slug: template.slug,
                branch_id: template.branch_id,
                scope: template.branch_id ? "branch" : "global",
                field_count: Array(template.fields_json).length
              },
              request_id: request.request_id
            )
          end

          render json: { application_form_template: serialize_template(template.reload) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ApplicationRecord::SlugTaken
          render_slug_taken
        end

        def update
          template = ApplicationFormTemplate.includes(:branch).find_by(id: params[:id])
          return render_template_not_found if template.nil?
          return render_template_forbidden unless current_ability.manage_application_templates?(branch_id: template.branch_id)

          attrs = template_params
          if attrs.key?(:branch_id)
            valid_branch_id, next_branch_id = parse_branch_id(attrs[:branch_id])
            return render_invalid_branch_id unless valid_branch_id

            unless current_ability.manage_application_templates?(branch_id: next_branch_id)
              render_template_forbidden
              return
            end
            attrs[:branch_id] = next_branch_id
          end

          ActiveRecord::Base.transaction do
            template.lock!
            # The row may have moved to another branch while this request waited on the lock.
            unless current_ability.manage_application_templates?(branch_id: template.branch_id)
              render_template_forbidden
              return
            end
            # Then its jobs (form before job, the same order a job save takes them), so the keys
            # those jobs use can't change while this form picks keys for new questions.
            JobPosting.where(application_form_template_id: template.id).order(:id).lock.pluck(:id)
            template.assign_attributes(attrs)
            changed_fields = template.changed.sort
            template.save!

            if changed_fields.any?
              AuditLog.record!(
                actor: current_staff_user,
                action: "careers.template.updated",
                target_type: "ApplicationFormTemplate",
                target_id: template.id,
                metadata: {
                  slug: template.slug,
                  branch_id: template.branch_id,
                  scope: template.branch_id ? "branch" : "global",
                  updated_fields: changed_fields
                },
                request_id: request.request_id
              )
            end
          end

          render json: { application_form_template: serialize_template(template.reload) }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique => e
          raise unless e.message.include?("slug")

          render_slug_taken
        end

        def destroy
          template = ApplicationFormTemplate.find_by(id: params[:id])
          return render_template_not_found if template.nil?
          return render_template_forbidden unless current_ability.manage_application_templates?(branch_id: template.branch_id)

          ActiveRecord::Base.transaction do
            template.lock!
            unless current_ability.manage_application_templates?(branch_id: template.branch_id)
              render_template_forbidden
              return
            end
            # Lock the jobs using this form before counting the open ones, so a job reopened at the
            # same moment either finishes first (and is counted) or waits for the delete (and
            # reopens without this form, never pointing at a deleted one).
            statuses = JobPosting.where(application_form_template_id: template.id).order(:id).lock.pluck(:status)
            in_use = statuses.count { |status| ApplicationFormTemplate::ACTIVE_POSTING_STATUSES.include?(status) }
            if in_use.positive?
              jobs = in_use == 1 ? "1 open or draft job uses" : "#{in_use} open or draft jobs use"
              render json: {
                error: "validation_failed",
                code: "template_in_use",
                message: "#{jobs} this form, so it can't be deleted. Give those jobs another form, " \
                         "or close them, then try again."
              }, status: :unprocessable_content
              return
            end

            template_id = template.id
            branch_id = template.branch_id
            slug = template.slug
            template.destroy!

            AuditLog.record!(
              actor: current_staff_user,
              action: "careers.template.deleted",
              target_type: "ApplicationFormTemplate",
              target_id: template_id,
              metadata: {
                slug: slug,
                branch_id: branch_id,
                scope: branch_id ? "branch" : "global"
              },
              request_id: request.request_id
            )
          end

          render json: { deleted: true, id: template.id }
        rescue ActiveRecord::RecordNotDestroyed => e
          render_validation_error(e.record)
        end

        private

        def render_slug_taken
          render json: {
            error: "validation_failed",
            code: "slug_taken",
            message: "Another form already has that web address. Change the name a little and save again."
          }, status: :unprocessable_content
        end

        def require_templates_access!
          return if current_ability.can_any?("careers.templates", required_level)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You do not have permission to manage application form templates."
          )
        end

        # All-scope sees every template, including global ones (branch_id NULL); branch(B) sees
        # only B's templates.
        def scoped_templates
          branch_ids = current_ability.branch_ids_for("careers.templates", :view)
          return ApplicationFormTemplate.all if branch_ids.nil?

          ApplicationFormTemplate.where(branch_id: branch_ids)
        end

        def scoped_branch_refs
          branch_ids = current_ability.branch_ids_for("careers.templates", :view)
          return Branch.all if branch_ids.nil?

          Branch.where(id: branch_ids)
        end

        # The write picker follows the `manage` scope, so someone who views everywhere but manages
        # one branch is offered (and defaults to) the branch they can actually write to.
        def manageable_branch_refs
          branch_ids = current_ability.branch_ids_for("careers.templates", :manage)
          return Branch.all if branch_ids.nil?

          Branch.where(id: branch_ids)
        end

        def parse_branch_id(raw_value)
          return [ true, nil ] if raw_value.nil? || (raw_value.is_a?(String) && raw_value.strip.empty?)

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

        def render_template_forbidden
          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "template_scope_forbidden",
            message: "You can only manage application form templates within your authorized HR scope."
          )
        end

        def render_template_not_found
          render json: {
            error: "not_found",
            code: "template_not_found",
            message: "Application form template not found."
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

        def template_params
          source = params[:application_form_template].is_a?(ActionController::Parameters) ? params[:application_form_template] : params
          permitted = source.permit(:branch_id, :slug, :name, :description, :active)
          if source.key?(:fields_json)
            raw_fields = source[:fields_json]
            permitted[:fields_json] =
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

        # { template_id => { total:, active: } }: every job using each form, and the open or draft
        # ones (which block a delete), in one grouped query for the whole list.
        def usage_counts_for(template_ids)
          return {} if template_ids.empty?

          JobPosting.where(application_form_template_id: template_ids).group(:application_form_template_id, :status).count
                    .each_with_object(Hash.new { |h, k| h[k] = { total: 0, active: 0 } }) do |((id, status), n), out|
            out[id][:total] += n
            out[id][:active] += n if ApplicationFormTemplate::ACTIVE_POSTING_STATUSES.include?(status)
          end
        end

        def serialize_template(template)
          usage = (@usage_counts || usage_counts_for([ template.id ])).fetch(template.id, { total: 0, active: 0 })
          {
            jobs_count: usage[:total],
            active_jobs_count: usage[:active],
            id: template.id,
            branch_id: template.branch_id,
            branch_slug: template.branch&.slug,
            branch_name: template.branch&.name,
            slug: template.slug,
            name: template.name,
            description: template.description,
            fields_json: template.fields_json || [],
            # LC-17: questions saved before a rule refused them. Shown to fix, never changed for staff.
            flagged_questions: template.flagged_questions,
            active: template.active,
            created_at: template.created_at.iso8601,
            updated_at: template.updated_at.iso8601
          }
        end
      end
    end
  end
end

module Api
  module V1
    module Admin
      class BranchesController < BaseController
        OPERATIONAL_BRANCH_FIELDS = %i[
          address
          map_url
          phone
          contact_email
          external_consumer_url
          external_consumer_label
          crest_media_id
          hero_media_id
          description
        ].freeze

        HQ_BRANCH_FIELDS = %i[
          name
          timezone
          sort_order
          active
        ].freeze

        before_action :require_branch_access!

        def index
          branches = scoped_branches.ordered.includes(:crest_media, :hero_media, :service_markets)

          render json: {
            branches: branches.map { |branch| serialize_admin_branch(branch) },
            can_manage_all_branches: current_ability.scope("ambros.branches", :manage).all
          }
        end

        def show
          branch = Branch.includes(:crest_media, :hero_media, :service_markets).find_by(id: params[:id])
          return render_branch_not_found if branch.nil?
          return render_branch_forbidden unless current_ability.can?("ambros.branches", :view, branch_id: branch.id)

          render json: { branch: serialize_admin_branch(branch) }
        end

        def update
          branch = Branch.includes(:crest_media, :hero_media, :service_markets).find_by(id: params[:id])
          return render_branch_not_found if branch.nil?
          return render_branch_forbidden unless current_ability.manage_branch?(branch.id)

          ActiveRecord::Base.transaction do
            branch.assign_attributes(branch_params)
            changed_fields = branch.changed.sort
            branch.save!

            if changed_fields.any?
              AuditLog.record!(
                actor: current_staff_user,
                action: "branch.updated",
                target_type: "Branch",
                target_id: branch.id,
                metadata: {
                  branch_slug: branch.slug,
                  updated_fields: changed_fields
                },
                request_id: request.request_id
              )
            end
          end

          branch.reload
          render json: { branch: serialize_admin_branch(branch) }
        rescue ActiveRecord::RecordInvalid => e
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: e.record.errors.full_messages.to_sentence,
            details: e.record.errors.messages
          }, status: :unprocessable_content
        end

        private

        def require_branch_access!
          return if current_ability.can_any?("ambros.branches", required_level)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You do not have permission to manage Oceania branches."
          )
        end

        def render_branch_forbidden
          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "branch_scope_forbidden",
            message: "You can only access and update your assigned Oceania branch."
          )
        end

        def render_branch_not_found
          render json: {
            error: "not_found",
            code: "branch_not_found",
            message: "Branch not found."
          }, status: :not_found
        end

        def scoped_branches
          branch_ids = current_ability.branch_ids_for("ambros.branches", :view)
          return Branch.all if branch_ids.nil?

          Branch.where(id: branch_ids)
        end

        def branch_params
          source = params[:branch].is_a?(ActionController::Parameters) ? params[:branch] : params
          # The HQ-only fields need an all-scope `ambros.branches: manage` assignment. A
          # branch-scoped caller keeps today's behavior: they are silently dropped (200).
          allowed_fields = if current_ability.can?("ambros.branches", :manage, branch_id: nil)
                             OPERATIONAL_BRANCH_FIELDS + HQ_BRANCH_FIELDS
          else
                             OPERATIONAL_BRANCH_FIELDS
          end
          permitted = source.permit(*allowed_fields)

          if source.key?(:hours_json)
            raw_hours = source[:hours_json]
            permitted[:hours_json] = if raw_hours.is_a?(ActionController::Parameters)
                                       raw_hours.to_unsafe_h
            else
                                       raw_hours
            end
          end

          permitted
        end

        def serialize_admin_branch(branch)
          {
            id: branch.id,
            slug: branch.slug,
            name: branch.name,
            territory_code: branch.territory_code,
            timezone: branch.timezone,
            address: branch.address,
            map_url: branch.map_url,
            phone: branch.phone,
            contact_email: branch.contact_email,
            hours_json: branch.hours_json || {},
            external_consumer_url: branch.external_consumer_url,
            external_consumer_label: branch.external_consumer_label,
            crest_media_id: branch.crest_media_id,
            hero_media_id: branch.hero_media_id,
            crest_media: branch.crest_media ? serialize_media_ref(branch.crest_media) : nil,
            hero_media: branch.hero_media ? serialize_media_ref(branch.hero_media) : nil,
            description: branch.description,
            sort_order: branch.sort_order,
            active: branch.active,
            service_markets: branch.service_markets.sort_by { |m| [ m.sort_order, m.id ] }.map do |market|
              {
                id: market.id,
                slug: market.slug,
                name: market.name,
                region_group: market.region_group,
                description: market.description,
                active: market.active
              }
            end,
            created_at: branch.created_at.iso8601,
            updated_at: branch.updated_at.iso8601
          }
        end

        def serialize_media_ref(asset)
          {
            id: asset.id,
            object_key: asset.object_key,
            url: asset.resolved_url,
            alt_text: asset.alt_text,
            license_status: asset.license_status,
            usage_scope: asset.usage_scope,
            depicts_alcohol_or_tobacco: asset.depicts_alcohol_or_tobacco,
            needs_supplier_clearance: asset.needs_supplier_clearance,
            serveable_in_current_mode: asset.serveable_in_current_mode?,
            waiting_for_approval: asset.waiting_for_approval?
          }
        end
      end
    end
  end
end

module Api
  module V1
    module Admin
      # "Who to contact for what" desks (spec §2 item 11a, §3 `contact_desks`).
      # `ambros.contact_desks` is branch-scoped: an all-scope assignment covers every desk; a
      # branch(B) assignment covers only B's desks and can never move a desk to (or create one on)
      # another branch. Reads need view, writes need manage; everyone else gets 403.
      # Desks are ordered per island, only through `reorder`; a new or moved desk goes to the end
      # of its island's list.
      class ContactDesksController < BaseController
        include ListReordering

        before_action :require_contact_desk_access!
        before_action :set_desk, only: %i[update destroy]

        def index
          desks = ContactDesk.includes(:branch).ordered
          branch_ids = current_ability.branch_ids_for("ambros.contact_desks", :view)
          desks = desks.where(branch_id: branch_ids) unless branch_ids.nil?

          render json: {
            contact_desks: desks.map { |desk| serialize_desk(desk) },
            branches: editable_branches.map { |branch| serialize_branch_option(branch) },
            brand_categories: BrandCategory.ordered.where.not(slug: ContactDesk::REFUSED_CATEGORY_SLUGS).map do |category|
              { slug: category.slug, name: category.name, regulated_category: category.regulated_category }
            end,
            can_manage_all_branches: current_ability.manage_all_contact_desks?
          }
        end

        def create
          desk = ContactDesk.new(desk_params)
          return render_branch_forbidden unless current_ability.manage_contact_desk_branch?(desk.branch_id)

          ActiveRecord::Base.transaction do
            desk.position = next_desk_position(desk.branch_id) if Branch.exists?(id: desk.branch_id)
            desk.save!
            record_audit!("contact_desk.created", desk)
          end

          render json: { contact_desk: serialize_desk(desk) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_duplicate_slug_error
        end

        # The row is locked before the branch check, so a concurrent move cannot slip a write
        # past it: the check always runs against the desk's committed branch.
        def update
          forbidden = false
          ActiveRecord::Base.transaction do
            # Same lock order as `reorder` (island list lock, then desk rows), so a desk moving
            # between islands can't deadlock with a reorder or an opposite move.
            target_branch_id = requested_branch_id
            ListReorder.lock!(:contact_desks, target_branch_id) if target_branch_id
            @desk.lock!
            unless current_ability.manage_contact_desk_branch?(@desk.branch_id)
              forbidden = true
              raise ActiveRecord::Rollback
            end

            @desk.assign_attributes(desk_params)
            if @desk.will_save_change_to_branch_id? && !current_ability.manage_contact_desk_branch?(@desk.branch_id)
              forbidden = true
              raise ActiveRecord::Rollback
            end

            if @desk.will_save_change_to_branch_id? && Branch.exists?(id: @desk.branch_id)
              @desk.position = next_desk_position(@desk.branch_id)
            end
            changed_fields = @desk.changed.sort
            @desk.save!
            record_audit!("contact_desk.updated", @desk, updated_fields: changed_fields)
          end
          return render_branch_forbidden if forbidden

          render json: { contact_desk: serialize_desk(@desk) }
        rescue ActiveRecord::RecordNotFound
          # Deleted by someone else between loading and locking it.
          render_desk_not_found
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_duplicate_slug_error
        end

        def destroy
          deleted_id = @desk.id
          forbidden = false
          ActiveRecord::Base.transaction do
            @desk.lock!
            unless current_ability.manage_contact_desk_branch?(@desk.branch_id)
              forbidden = true
              raise ActiveRecord::Rollback
            end

            @desk.destroy!
            record_audit!("contact_desk.deleted", @desk)
          end
          return render_branch_forbidden if forbidden

          render json: { deleted: true, id: deleted_id }
        rescue ActiveRecord::RecordNotFound
          render_desk_not_found
        end

        # PATCH /admin/contact_desks/reorder { branch_id:, ids: [...], expected_ids: [...] }: one
        # island's desks. Needs manage on that island.
        def reorder
          branch = Branch.find_by(id: params[:branch_id].to_s[/\A\d+\z/])
          unless branch
            return render json: { error: "not_found", code: "branch_not_found", message: "We couldn't find that island." },
                          status: :not_found
          end
          return render_branch_forbidden unless current_ability.manage_contact_desk_branch?(branch.id)

          relation = ContactDesk.where(branch_id: branch.id)
          result = perform_reorder(list: :contact_desks, relation: relation, column: :position, scope_id: branch.id) do |changed|
            record_reorder_audit!(action: "contact_desk.reordered", target_type: "Branch", target_id: branch.id,
                                  result: changed, metadata: { branch_id: branch.id })
          end
          return unless result

          desks = relation.includes(:branch).order(position: :asc, id: :asc)
          render json: { branch_id: branch.id, contact_desks: desks.map { |desk| serialize_desk(desk) } }
        end

        private

        # The island this update names, when it exists (an unknown id is left to validation).
        def requested_branch_id
          source = params[:contact_desk].is_a?(ActionController::Parameters) ? params[:contact_desk] : params
          # Cast the way Active Record will when it assigns branch_id (" 12 " and "+12" are 12), so
          # the island locked here is the island the desk is saved on.
          id = ActiveModel::Type::Integer.new.cast(source[:branch_id])
          return nil unless id.is_a?(Integer) && id.between?(1, ListReorder::INT4_MAX)

          id if Branch.exists?(id: id)
        end

        def next_desk_position(branch_id)
          ListReorder.next_position(list: :contact_desks, relation: ContactDesk.where(branch_id: branch_id),
                                    column: :position, scope_id: branch_id)
        end

        def require_contact_desk_access!
          return if current_ability.can_any?("ambros.contact_desks", required_level)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You don't have access to contact desks."
          )
        end

        def render_branch_forbidden
          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "branch_scope_forbidden",
            message: "You can only manage contact desks for your own branch."
          )
        end

        def set_desk
          @desk = ContactDesk.includes(:branch).find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render_desk_not_found
        end

        def render_desk_not_found
          render json: {
            error: "not_found",
            code: "contact_desk_not_found",
            message: "Contact desk not found."
          }, status: :not_found
        end

        def editable_branches
          branches = Branch.ordered
          branch_ids = current_ability.contact_desk_branch_ids
          branch_ids.nil? ? branches : branches.where(id: branch_ids)
        end

        def desk_params
          source = params[:contact_desk].is_a?(ActionController::Parameters) ? params[:contact_desk] : params
          source.permit(
            :slug,
            :name,
            :branch_id,
            :description,
            :hours_text,
            :phone,
            :whatsapp_e164,
            :email,
            :uses_main_line,
            :display_contact_name,
            :active,
            :is_demo_placeholder,
            brand_category_slugs: []
          ).tap do |permitted|
            # An explicit empty list arrives as nil from JSON params; keep it an empty array.
            permitted[:brand_category_slugs] = [] if source.key?(:brand_category_slugs) && permitted[:brand_category_slugs].nil?
          end
        end

        # Non-PII metadata only: the optional display name is never written to the audit log.
        def record_audit!(action, desk, updated_fields: nil)
          metadata = {
            slug: desk.slug,
            branch_id: desk.branch_id,
            active: desk.active,
            is_demo_placeholder: desk.is_demo_placeholder
          }
          metadata[:updated_fields] = updated_fields if updated_fields
          AuditLog.record!(
            actor: current_staff_user,
            action: action,
            target_type: "ContactDesk",
            target_id: desk.id,
            metadata: metadata,
            request_id: request.request_id
          )
        end

        def serialize_desk(desk)
          desk.public_payload.merge(
            branch_id: desk.branch_id,
            uses_main_line: desk.uses_main_line,
            active: desk.active,
            created_at: desk.created_at.iso8601,
            updated_at: desk.updated_at.iso8601
          )
        end

        def serialize_branch_option(branch)
          { id: branch.id, slug: branch.slug, name: branch.name, phone: branch.phone }
        end

        def render_validation_error(record)
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: record.errors.full_messages.to_sentence,
            details: record.errors.messages
          }, status: :unprocessable_content
        end

        def render_duplicate_slug_error
          render json: {
            error: "validation_failed",
            code: "duplicate_record",
            message: "A contact desk with that slug already exists."
          }, status: :unprocessable_content
        end
      end
    end
  end
end

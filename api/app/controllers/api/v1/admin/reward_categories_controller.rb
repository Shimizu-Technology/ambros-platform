module Api
  module V1
    module Admin
      # The Rewards shop's categories (slice C1-Shop): the "Shop all" rows on Current Guam. Same
      # permission as the catalog: `current.rewards_catalog` view for reads, manage for writes,
      # everyone else 403.
      #
      # Staff type only a name: the web address (slug) is made from it once and never changes.
      # Order is set only through `reorder`; a new category goes to the end. Delete is refused while
      # any item uses the category (as its category or under "Also show it under"), and always for
      # the built-in "Prize drawings": hide it instead.
      class RewardCategoriesController < BaseController
        include ListReordering

        before_action :require_catalog_access!
        before_action :set_category, only: %i[update destroy]

        def index
          render json: { reward_categories: serialized_list, can_manage: current_ability.can?("current.rewards_catalog", :manage) }
        end

        def create
          category = RewardCategory.new(category_params)
          ActiveRecord::Base.transaction do
            category.sort_order = ListReorder.next_position(list: :reward_categories, relation: RewardCategory.all,
                                                            column: :sort_order)
            category.save!
            audit!("reward_category.created", category, { slug: category.slug, category_name: category.name })
          end
          render json: { reward_category: serialize(category) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_name_taken
        end

        # Rename, hide or show. The web address stays, so links and items keep pointing here.
        def update
          ActiveRecord::Base.transaction do
            @category.lock!
            @category.assign_attributes(category_params)
            changed = @category.changed.sort
            @category.save!
            audit!("reward_category.updated", @category, { slug: @category.slug, updated_fields: changed })
          end
          render json: { reward_category: serialize(@category) }
        rescue ActiveRecord::RecordNotFound
          render_not_found
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_name_taken
        end

        # Under the category's row lock, which an item save naming it waits for, so the in-use
        # count can't miss an item saved at the same moment (the foreign keys back this up).
        def destroy
          refusal = nil
          ActiveRecord::Base.transaction do
            @category.lock!
            refusal = if @category.system?
              :system
            elsif (count = RewardCategory.item_counts([ @category.id ]).fetch(@category.id)).positive?
              count
            end
            raise ActiveRecord::Rollback if refusal

            @category.destroy!
            audit!("reward_category.deleted", @category, { slug: @category.slug, category_name: @category.name })
          end
          return render_in_use(refusal) if refusal

          render json: { deleted: true, id: @category.id }
        rescue ActiveRecord::RecordNotFound
          render_not_found
        rescue ActiveRecord::InvalidForeignKey, ActiveRecord::RecordNotDestroyed
          render_in_use(1)
        end

        # PATCH /admin/reward_categories/reorder { ids: [...], expected_ids: [...] }
        def reorder
          result = perform_reorder(list: :reward_categories, relation: RewardCategory.all, column: :sort_order,
                                   rebuild_site: false) do |changed|
            record_reorder_audit!(action: "reward_category.reordered", target_type: "RewardCategory",
                                  target_id: "list", result: changed)
          end
          return unless result

          index
        end

        private

        def require_catalog_access!
          return if current_ability.can?("current.rewards_catalog", required_level)

          render_auth_error(:forbidden, error: "forbidden", code: "insufficient_permission",
                                        message: "You don't have access to the Rewards shop categories.")
        end

        def set_category
          @category = RewardCategory.find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render_not_found
        end

        # Name and shown/hidden only: the web address, the order and the built-in flag aren't typed.
        def category_params
          source = params[:reward_category].is_a?(ActionController::Parameters) ? params[:reward_category] : params
          source.permit(:name, :active).to_h
        end

        def serialized_list
          categories = RewardCategory.ordered.to_a
          counts = RewardCategory.item_counts(categories.map(&:id))
          categories.map { |category| serialize(category, counts: counts) }
        end

        def serialize(category, counts: nil)
          counts ||= RewardCategory.item_counts([ category.id ])
          count = counts.fetch(category.id, 0)
          {
            id: category.id, slug: category.slug, name: category.name, sort_order: category.sort_order,
            active: category.active, system: category.system, item_count: count,
            # Delete is offered only when this is false (the server checks again).
            in_use: category.system || count.positive?,
            updated_at: category.updated_at.utc.iso8601(6)
          }
        end

        def audit!(action, category, metadata)
          AuditLog.record!(actor: current_staff_user, action: action, target_type: "RewardCategory",
                           target_id: category.id, metadata: metadata, request_id: request.request_id)
        end

        def render_in_use(refusal)
          message = if refusal == :system
            "Prize drawings is built in, so it can't be deleted. You can rename it or hide it."
          else
            items = refusal == 1 ? "1 item uses" : "#{refusal} items use"
            "#{items} this category, so it can't be deleted. Hide it instead: members stop seeing the row " \
              "and nothing is lost. Or move the items to another category first."
          end
          render json: {
            error: "validation_failed", code: refusal == :system ? "category_built_in" : "category_in_use",
            message: message, details: { base: [ message ] }
          }, status: :unprocessable_content
        end

        def render_not_found
          render json: { error: "not_found", code: "reward_category_not_found", message: "Category not found." },
                 status: :not_found
        end

        def render_name_taken
          message = "Another category was just saved with this name. Pick a different name."
          render json: { error: "validation_failed", code: "duplicate_record", message: message,
                         details: { name: [ "is already used by another category" ] } }, status: :unprocessable_content
        end

        def render_validation_error(record)
          render json: {
            error: "validation_failed", code: "validation_failed",
            message: record.errors.full_messages.to_sentence, details: record.errors.messages
          }, status: :unprocessable_content
        end
      end
    end
  end
end

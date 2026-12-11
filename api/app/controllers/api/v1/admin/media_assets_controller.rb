module Api
  module V1
    module Admin
      # The media library (slice M1).
      #
      # media.assets view:   GET index (library list and search; `eligible_for` keeps the existing
      #                      screens' lists), GET show, GET usages ("Where it's used").
      # A slot uploader:     the same three, limited to the photos they uploaded (slice M2: the Photos
      #                      screen for staff outside the library).
      # media.assets manage: POST create (a row for a file already in the bucket, the developer
      #                      path), PATCH update (alt text, classification, focal point, credit),
      #                      POST archive. Replacing a file goes through MediaUploadsController.
      # A section's manage:  GET picker?slot=... (option (a)): the photos for one slot, with
      #                      thumbnails, eligible first and the rest with their reasons.
      # media.assets view:   GET approval_queue (slice M-Rights): how many photos wait for approval,
      #                      and how many of those are already on a record, for the Overview.
      #
      # Marking a photo cleared on someone else's say-so ("We have permission", a supplier's
      # approval) needs media.rights as well (MediaAccess); "Ambros owns it" doesn't.
      class MediaAssetsController < BaseController
        include MediaAccess

        LIBRARY_PER_PAGE = 60
        LIBRARY_MAX_PER_PAGE = 200
        PICKER_LIMIT = 300
        PICKER_INELIGIBLE_LIMIT = 60
        # The unpaged list (what the Brands screen reads today) stops here; meta.total says if more
        # exist. M2 moves that screen to the picker so this can page by default.
        LIBRARY_UNPAGED_MAX = 1000

        before_action :require_media_access!, except: %i[picker approval_queue]
        before_action :set_media_asset, only: %i[show update archive usages]

        def index
          assets = MediaAsset.includes(:supplier_approved_by_staff_user).order(created_at: :desc, id: :desc)
          case params[:eligible_for].to_s
          when "open_corporate" then return render(json: { media_assets: assets.open_corporate_eligible.map(&:admin_payload) })
          when "mosaic", "open_page" then return render(json: { media_assets: assets.open_page_safe.map(&:admin_payload) })
          end

          assets = library_filter(assets)
          assets = assets.where(uploaded_by_staff_user_id: current_staff_user.id) unless library_viewer?
          total = assets.count
          # The existing screens (Brands among them) call this with no page and need every photo.
          paginated = params[:page].present? || params[:per_page].present?
          per_page = paginated ? (params[:per_page].presence || LIBRARY_PER_PAGE).to_i.clamp(1, LIBRARY_MAX_PER_PAGE) : total.clamp(1, LIBRARY_UNPAGED_MAX)
          page = paginated ? [ params[:page].to_i, 1 ].max : 1
          render json: {
            media_assets: assets.offset((page - 1) * per_page).limit(per_page).map(&:admin_payload),
            meta: { page: page, per_page: per_page, total: total },
            access: library_access
          }
        end

        def show
          render json: { media_asset: @media_asset.admin_payload, usages: usages_payload(@media_asset),
                         can_be_used_on: MediaSlots.library_eligibility(@media_asset) }
        end

        def usages
          render json: { usages: usages_payload(@media_asset) }
        end

        # Eligible photos come first, straight from SQL, so the limit never crowds them out. The
        # rest follow, greyed with their reasons: every ready photo for people who can see the
        # library, otherwise only photos in scopes this slot can ever take, plus their own uploads.
        def picker
          slot_key = params[:slot].to_s
          return render_plain_error(:unprocessable_content, "unknown_slot", "That photo spot doesn't exist.") unless MediaSlots.key?(slot_key)

          slot = MediaSlots.fetch(slot_key)
          unless current_ability.can?("media.assets", :manage) ||
                 MediaSlots.manageable?(current_ability, slot_key, branch_id: params[:branch_id])
            return render_permission_denied("You can't choose photos for #{slot.phrase}.")
          end

          # Slice M-Rights: in production a photo waiting for approval can still go on a record that
          # stays hidden until it's approved; the record's own save says so if it's shown.
          hold = MediaSlots.holds_for_approval?(slot_key)
          brand = nil
          if slot.target == :brand
            brand = picker_brand
            return render_plain_error(:unprocessable_content, "brand_required", "Choose the brand first.") if brand.nil?
          end

          newest = { created_at: :desc, id: :desc }
          eligible = search(MediaSlots.eligible_scope(slot_key, brand: brand, hidden: hold)).order(newest).limit(PICKER_LIMIT).to_a
          others = search(MediaAsset.ready).where.not(id: eligible.map(&:id)).order(newest)
          unless current_ability.can?("media.assets", :view)
            others = others.where(usage_scope: MediaSlots.relevant_scopes(slot_key))
                           .or(others.where(uploaded_by_staff_user_id: current_staff_user.id))
          end
          others = others.limit([ PICKER_LIMIT - eligible.size, PICKER_INELIGIBLE_LIMIT ].max).to_a
          assets = eligible + others
          included = picker_included_asset(assets, slot_key, brand)
          assets << included if included

          options = assets.map { |asset| picker_option(asset, slot_key, brand, hold) }
          render json: {
            slot: slot_key, label: slot.label, options: options.partition { |o| o[:eligible] }.flatten,
            # What the picker may offer (slice M3); the API checks every request again.
            access: { manage_library: current_ability.can?("media.assets", :manage), clear_rights: can_clear_rights? }
          }
        end

        def create
          asset = MediaAsset.new(create_params)
          return render_rights_required if asset.clearance_change? && !can_clear_rights?

          ActiveRecord::Base.transaction do
            asset.save!
            AuditLog.record!(
              actor: current_staff_user,
              action: "media_asset.created",
              target_type: "MediaAsset",
              target_id: asset.id,
              metadata: classification_metadata(asset).merge(object_key: asset.object_key),
              request_id: request.request_id
            )
          end

          render json: { media_asset: asset.admin_payload }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_media_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_duplicate_key
        end

        def update
          @media_asset.assign_attributes(classification_params)
          @media_asset.record_supplier_approval(current_staff_user, supplier_approval_note) if supplier_approval_requested?
          @media_asset.forget_supplier_approval if supplier_approval_withdrawn?
          return render_rights_required if @media_asset.clearance_change? && !can_clear_rights?

          ActiveRecord::Base.transaction do
            @media_asset.save!
            # From what was saved, so a field a callback cleared (a withdrawn approval) is listed too.
            AuditLog.record!(
              actor: current_staff_user,
              action: "media_asset.updated",
              target_type: "MediaAsset",
              target_id: @media_asset.id,
              metadata: classification_metadata(@media_asset).merge(updated_fields: @media_asset.saved_field_names),
              request_id: request.request_id
            )
            @media_asset.audit_supplier_approval_change!(actor: current_staff_user, request_id: request.request_id)
          end

          render json: { media_asset: @media_asset.admin_payload }
        rescue ActiveRecord::RecordInvalid => e
          render_media_validation_error(e.record)
        end

        # Slice M-Rights: the approval queue's size, for the Overview tile. `waiting`: finished photos
        # the live site won't show until they're approved; `on_records`: those already chosen for a
        # record (each one keeps that record hidden on the live site until it's approved).
        def approval_queue
          unless library_viewer? || can_clear_rights?
            return render_permission_denied("You don't have access to the media library.")
          end

          waiting_ids = MediaAsset.waiting_for_approval.pluck(:id)
          return render(json: { waiting: 0, on_records: 0 }) if waiting_ids.empty?

          # One query: every attachment column, limited to the waiting photos, as one UNION.
          used = MediaSlots::ATTACHMENTS.map do |attachment|
            model = attachment.model.constantize
            model.where(attachment.column => waiting_ids).select(model.arel_table[attachment.column].as("media_id")).to_sql
          end
          on_records = ActiveRecord::Base.connection.select_value("SELECT COUNT(DISTINCT media_id) FROM (#{used.join(' UNION ')}) used").to_i
          render json: { waiting: waiting_ids.size, on_records: on_records }
        end

        # Hides a photo from every picker and public page. Refused while anything uses it, so an
        # attached photo never disappears from a live page without someone choosing a replacement.
        def archive
          # The row lock keeps an attaching save, the guard and a replacement's swap from crossing it.
          @media_asset.with_lock do
            if @media_asset.status == "archived"
              render_plain_error(:unprocessable_content, "already_archived", "This photo is already archived.")
              next
            end

            usages = MediaSlots.usages_for(@media_asset)
            if usages.any?
              places = usages.map(&:label)
              render_plain_error(
                :conflict, "media_in_use",
                "This photo is still used in #{places.size == 1 ? 'one place' : "#{places.size} places"}: " \
                "#{places.join('; ')}. Choose a different photo there first, then archive it.",
                usages: usages_payload(@media_asset, usages)
              )
              next
            end

            previous_status = @media_asset.status
            @media_asset.update!(status: "archived", archived_at: Time.current)
            AuditLog.record!(actor: current_staff_user, action: "media_asset.archived", target_type: "MediaAsset",
                             target_id: @media_asset.id, metadata: { status_before: previous_status },
                             request_id: request.request_id)
            render json: { media_asset: @media_asset.admin_payload }
          end
        rescue ActiveRecord::RecordInvalid => e
          render_media_validation_error(e.record)
        end

        private

        def require_media_access!
          return if current_ability.can?("media.assets", required_level)
          # Staff who can upload into a section's photo spot see their own uploads, read only. The
          # existing screens' `eligible_for` lists stay with the library (they list everyone's).
          return if read_action? && params[:eligible_for].blank? && MediaSlots.uploader?(current_ability)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You don't have access to the media library."
          )
        end

        def read_action?
          %w[index show usages].include?(action_name)
        end

        def set_media_asset
          @media_asset = MediaAsset.find(params[:id])
          return if library_viewer? || @media_asset.uploaded_by_staff_user_id == current_staff_user.id

          render_plain_error(:not_found, "media_asset_not_found", "That photo doesn't exist.")
        rescue ActiveRecord::RecordNotFound
          render_plain_error(:not_found, "media_asset_not_found", "That photo doesn't exist.")
        end

        # The developer path: a row for a file already in the bucket.
        def create_params
          source = params[:media_asset].is_a?(ActionController::Parameters) ? params[:media_asset] : params
          source.permit(:object_key, :public_url, *MediaAsset::CLASSIFICATION_ATTRIBUTES)
        end

        def library_viewer?
          current_ability.can?("media.assets", :view)
        end

        # What the Photos screen may offer this person (the API still checks every request).
        def library_access
          manage = current_ability.can?("media.assets", :manage)
          slots = manage ? [] : MediaSlots.upload_options(current_ability)
          {
            view_library: library_viewer?,
            manage_library: manage,
            clear_rights: can_clear_rights?,
            can_upload: manage || slots.any?,
            upload_slots: slots,
            places: MediaSlots::LIBRARY_PLACES.values.map { |place| { key: place.key, label: place.label } }
          }
        end

        def library_filter(assets)
          # Finished photos by default, which is what every existing screen picks from; the library
          # screen asks for the others by status, "current" (everything not archived) or "all".
          status = params[:status].to_s
          assets =
            if MediaAsset::STATUSES.include?(status) then assets.where(status: status)
            elsif status == "all" then assets
            elsif status == "current" then assets.where.not(status: "archived")
            else assets.ready
            end
          # Not cleared for the live site: rights not cleared, or still waiting on the supplier.
          if truthy?(:not_cleared)
            assets = assets.where(license_status: MediaAsset::UNSERVEABLE_PRODUCTION_LICENSE_STATUSES)
                           .or(assets.where(needs_supplier_clearance: true))
          end
          assets = assets.where(needs_supplier_clearance: true) if truthy?(:waiting_on_supplier)
          assets = assets.where(depicts_alcohol_or_tobacco: true) if truthy?(:shows_alcohol)
          assets = assets.where(uploaded_by_staff_user_id: current_staff_user.id) if truthy?(:mine)
          place = params[:place].to_s
          assets = assets.where(id: MediaSlots.library_place_scope(place).select(:id)) if MediaSlots::LIBRARY_PLACES.key?(place)
          search(assets)
        end

        def search(assets)
          query = params[:q].to_s.strip
          return assets if query.empty?

          pattern = "%#{MediaAsset.sanitize_sql_like(query.slice(0, 100))}%"
          assets.where("media_assets.alt_text ILIKE :q OR media_assets.original_filename ILIKE :q OR " \
                       "media_assets.credit ILIKE :q OR media_assets.object_key ILIKE :q", q: pattern)
        end

        def truthy?(key)
          ActiveModel::Type::Boolean.new.cast(params[key]) == true
        end

        def picker_brand
          slot_brand(params[:brand_id], params[:brand_category_id])
        end

        # The photo a form already shows (`include_id`, slice M3), so the picker can show its
        # thumbnail even when the list leaves it out. Never a way to look photos up by id: only a
        # photo this person could already see here, which is one of
        # - any photo, for people who view the media library;
        # - their own upload;
        # - a finished photo this picker would list for them anyway (it fits the slot, or it's in a
        #   scope the slot can take);
        # - a photo attached to a record they manage (the island for island photos, the event's
        #   site for events), so a form can show its current photo even when it no longer fits.
        def picker_included_asset(listed, slot_key, brand)
          id = StaffAbility.strict_id(params[:include_id])
          return nil if id.nil? || listed.any? { |asset| asset.id == id }

          asset = MediaAsset.find_by(id: id)
          return nil if asset.nil?
          return asset if library_viewer? || asset.uploaded_by_staff_user_id == current_staff_user.id
          return asset if asset.status == "ready" &&
                          (MediaSlots.eligible?(asset, slot_key, brand: brand) ||
                           MediaSlots.relevant_scopes(slot_key).include?(asset.usage_scope))
          return asset if attached_to_managed_record?(asset)

          nil
        end

        def attached_to_managed_record?(asset)
          MediaSlots::ATTACHMENTS.any? do |attachment|
            attachment.model.constantize.where(attachment.column => asset.id).any? do |record|
              manages_attached_record?(attachment, record)
            end
          end
        end

        def manages_attached_record?(attachment, record)
          case record
          when Branch
            slot = attachment.slot
            MediaSlots.manageable?(current_ability, slot, branch_id: record.id)
          when CuratedEvent
            permissions = CuratedEventsController::SCOPE_PERMISSIONS.fetch(record.site_scope, [])
            permissions.any? && permissions.all? { |permission| current_ability.can?(permission, :manage) }
          else
            MediaSlots.manageable?(current_ability, attachment.slot)
          end
        end

        def picker_option(asset, slot_key, brand, hold = false)
          reasons = MediaSlots.refusal_reasons(asset, slot_key, brand: brand, hidden: hold)
          {
            id: asset.id,
            alt_text: asset.alt_text,
            thumb_url: asset.variant_url("thumb"),
            url: asset.variant_url("medium"),
            focal_point: asset.focal_point,
            width: asset.width,
            height: asset.height,
            eligible: reasons.empty?,
            reasons: reasons.map { |reason| "#{reason[0].upcase}#{reason[1..]}." },
            # The live site won't show it until it's approved (in any mode): the field says so.
            waiting_for_approval: asset.waiting_for_approval?,
            # Production: it fits only while the record stays hidden.
            hidden_only: reasons.empty? && hold && !MediaSlots.eligible?(asset, slot_key, brand: brand)
          }
        end

        def usages_payload(asset, usages = MediaSlots.usages_for(asset))
          usages.map do |usage|
            {
              slot: usage.slot,
              label: usage.label,
              section: usage.section,
              record_type: usage.record_type,
              record_id: usage.record_id,
              allowed: MediaSlots.eligible?(asset, usage.slot, brand: usage.brand, hidden: usage.hidden),
              hidden: usage.hidden
            }
          end
        end

        def render_duplicate_key
          render_plain_error(:unprocessable_content, "duplicate_record", "A photo with that file already exists.")
        end
      end
    end
  end
end

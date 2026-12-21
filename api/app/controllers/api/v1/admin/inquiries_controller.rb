module Api
  module V1
    module Admin
      class InquiriesController < BaseController
        before_action :require_inquiry_access!
        # Every answer here can carry a customer's details: never let a browser or proxy keep it.
        before_action { response.headers["Cache-Control"] = "no-store" }

        DEFAULT_PER_PAGE = 25
        MAX_PER_PAGE = 100
        # "open" is New and Assigned together; "all" (or none) leaves spam out.
        STATUS_FILTERS = (Inquiry::STATUSES + %w[open all]).freeze
        ASSIGNED_FILTERS = %w[me none].freeze
        SORTS = %w[oldest newest].freeze
        # Search reads the contact details, which are encrypted with a random IV, so the database
        # can't match them. It decrypts the newest SEARCH_SCAN_LIMIT inquiries the person can see
        # (after the tab, status and topic filters), SEARCH_BATCH at a time, and matches in Ruby.
        # The reference isn't encrypted, so it is matched in SQL across every inquiry they can see.
        SEARCH_SCAN_LIMIT = 2000
        SEARCH_BATCH = 200
        MAX_QUERY_LENGTH = 100

        def index
          base_scope = scoped_inquiries
          filtered_branch_id = nil

          if params[:branch_id].present?
            parsed_branch_id = parse_positive_integer(params[:branch_id])
            return render_invalid_filter(:branch_id, "must be a valid branch ID") if parsed_branch_id.nil?
            return render_inquiry_forbidden unless current_ability.can?("inquiries", :view, branch_id: parsed_branch_id)

            filtered_branch_id = parsed_branch_id
            filtered = base_scope.where(branch_id: parsed_branch_id)
          elsif params[:branch_slug].present?
            branch = Branch.find_by(slug: params[:branch_slug].to_s.strip.downcase)
            return render_invalid_filter(:branch_slug, "must be a valid branch slug") if branch.nil?
            return render_inquiry_forbidden unless current_ability.can?("inquiries", :view, branch_id: branch.id)

            filtered_branch_id = branch.id
            filtered = base_scope.where(branch_id: branch.id)
          else
            filtered = base_scope
          end

          status_filter = params[:status].to_s.strip.downcase.presence
          if status_filter && !STATUS_FILTERS.include?(status_filter)
            return render_invalid_filter(:status, "must be one of: #{STATUS_FILTERS.join(', ')}")
          end

          if params[:kind].present?
            kind_filter = params[:kind].to_s.strip.downcase
            unless Inquiry::KINDS.include?(kind_filter)
              return render_invalid_filter(:kind, "must be one of: #{Inquiry::KINDS.join(', ')}")
            end

            filtered = filtered.where(kind: kind_filter)
          end

          team_only = ActiveModel::Type::Boolean.new.cast(params[:individual_team_only])
          if team_only
            filtered = filtered.where(is_individual_team_request: true)
          end

          # The tab: Mine, Unassigned (nobody has it) or All.
          assigned_filter = params[:assigned_to].to_s.strip.downcase.presence
          if assigned_filter && !ASSIGNED_FILTERS.include?(assigned_filter)
            return render_invalid_filter(:assigned_to, "must be one of: #{ASSIGNED_FILTERS.join(', ')}")
          end

          sort = params[:sort].to_s.strip.downcase.presence
          return render_invalid_filter(:sort, "must be oldest or newest") if sort && !SORTS.include?(sort)

          # Tab counts: open inquiries (New or Assigned) under the island and topic filters.
          open_scope = filtered.where(status: Inquiry::OPEN_STATUSES)
          tab_counts = {
            mine: open_scope.where(assigned_to_staff_user_id: current_staff_user.id).count,
            unassigned: open_scope.where(assigned_to_staff_user_id: nil).count,
            all: open_scope.count
          }

          filtered = apply_assigned_filter(filtered, assigned_filter)
          status_counts = filtered.group(:status).count
          filtered = apply_status_filter(filtered, status_filter)

          search = nil
          query = params[:q].to_s.strip.first(MAX_QUERY_LENGTH)
          if query.present?
            matched_ids, limited = search_ids(filtered, query)
            filtered = filtered.where(id: matched_ids)
            search = { query: query, scan_limit: SEARCH_SCAN_LIMIT, limited: limited }
          end

          # Open work reads oldest first (what has waited longest); everything else newest first.
          sort ||= %w[new assigned open].include?(status_filter) ? "oldest" : "newest"
          direction = sort == "oldest" ? :asc : :desc

          raw_page = params[:page].to_i
          page = raw_page.positive? ? raw_page : 1
          raw_per_page = params[:per_page].to_i
          per_page = raw_per_page.positive? ? raw_per_page.clamp(1, MAX_PER_PAGE) : DEFAULT_PER_PAGE

          total_count = filtered.count
          total_pages = [ (total_count.to_f / per_page).ceil, 1 ].max
          # A page past the end (the last page emptied since the screen asked) shows the last one.
          page = [ page, total_pages ].min

          inquiries = filtered
                      .includes(:branch, :assigned_to_staff_user, notes: :author_staff_user)
                      .order(created_at: direction, id: direction)
                      .offset((page - 1) * per_page)
                      .limit(per_page)
          branches = scoped_branch_refs.ordered
          viewable_branch_ids = current_ability.branch_ids_for("inquiries", :view)
          staff_branch_ids = filtered_branch_id.present? ? [ filtered_branch_id ] : viewable_branch_ids
          assignable_staff = scoped_assignable_staff(branch_ids: staff_branch_ids)

          AuditLog.record!(
            actor: current_staff_user, action: "inquiry.listed", target_type: "Inquiry",
            target_id: "list", request_id: request.request_id,
            metadata: {
              count: inquiries.length, page: page, branch_id: filtered_branch_id, kind: kind_filter,
              status: status_filter, assigned_to: assigned_filter, individual_team_only: team_only,
              searched: query.present?
            }
          )
          render json: {
            inquiries: inquiries.map { |inquiry| serialize_admin_inquiry(inquiry) },
            branches: branches.map { |branch| serialize_branch_ref(branch) },
            assignable_staff: assignable_staff.map { |staff| serialize_staff_ref(staff) },
            can_view_all_branches: viewable_branch_ids.nil?,
            meta: {
              page: page,
              per_page: per_page,
              total_count: total_count,
              total_pages: total_pages,
              sort: sort,
              search: search
            },
            tab_counts: tab_counts,
            counts: {
              total: status_counts.except("spam").values.sum,
              open: Inquiry::OPEN_STATUSES.sum { |status| status_counts.fetch(status, 0) },
              new: status_counts.fetch("new", 0),
              assigned: status_counts.fetch("assigned", 0),
              closed: status_counts.fetch("closed", 0),
              spam: status_counts.fetch("spam", 0),
              individual_team_requests: base_scope.where(is_individual_team_request: true)
                                                  .where.not(status: "spam").count
            }
          }
        end

        def show
          inquiry = Inquiry.includes(:branch, :assigned_to_staff_user, notes: :author_staff_user).find_by(id: params[:id])
          return render_inquiry_not_found if inquiry.nil?
          return render_inquiry_forbidden unless current_ability.can?("inquiries", :view, branch_id: inquiry.branch_id)

          AuditLog.record!(
            actor: current_staff_user, action: "inquiry.viewed", target_type: "Inquiry",
            target_id: inquiry.id, request_id: request.request_id
          )
          render json: { inquiry: serialize_admin_inquiry(inquiry) }
        end

        # POST /admin/inquiries/:id/notes { note: { body } }: adds one note to the timeline. Notes
        # are never edited or replaced. The audit entry says a note was added, never what it says.
        def create_note
          inquiry = Inquiry.find_by(id: params[:id])
          return render_inquiry_not_found if inquiry.nil?
          return render_inquiry_forbidden unless current_ability.manage_inquiries?(branch_id: inquiry.branch_id)
          return render_details_removed if inquiry.anonymized?

          # Only note[body] (filtered from the logs as "note.body"); a bare top-level body isn't read.
          body = params[:note].is_a?(ActionController::Parameters) ? params[:note][:body] : nil
          note = InquiryNote.new(inquiry: inquiry, body: body, author_staff_user: current_staff_user, source: "staff")
          removed = false
          ActiveRecord::Base.transaction do
            # Under the inquiry's row lock: InquiryRetentionJob locks the same row before removing
            # its details and notes, so a note can't land on an inquiry it has just cleared.
            inquiry.lock!
            if inquiry.anonymized?
              removed = true
              raise ActiveRecord::Rollback
            end
            note.save!
            AuditLog.record!(
              actor: current_staff_user,
              action: "inquiry.note_added",
              target_type: "Inquiry",
              target_id: inquiry.id,
              metadata: { public_reference: inquiry.public_reference, branch_id: inquiry.branch_id, note_id: note.id },
              request_id: request.request_id
            )
          end
          return render_details_removed if removed

          render json: { note: note.admin_payload, inquiry: serialize_admin_inquiry(reload_inquiry(inquiry)) },
                 status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_failed(e.record)
        end

        # POST /admin/inquiries/:id/handoff: the printable summary for a sales rep who doesn't use
        # the admin (contact details and the message). It puts customer details on paper, so each
        # print is recorded in the activity log (without the details themselves).
        def handoff
          inquiry = Inquiry.includes(:branch, :assigned_to_staff_user).find_by(id: params[:id])
          return render_inquiry_not_found if inquiry.nil?
          return render_inquiry_forbidden unless current_ability.can?("inquiries", :view, branch_id: inquiry.branch_id)
          return render_details_removed if inquiry.anonymized?

          AuditLog.record!(
            actor: current_staff_user,
            action: "inquiry.handoff_printed",
            target_type: "Inquiry",
            target_id: inquiry.id,
            metadata: { public_reference: inquiry.public_reference, branch_id: inquiry.branch_id },
            request_id: request.request_id
          )

          render json: { handoff: serialize_handoff(inquiry) }
        end

        # Everything from reading the inquiry to queueing the "given to you" email happens under
        # the inquiry's row lock, on a fresh copy of the row: two people saving at once are
        # applied one after the other, so status is always worked out from the real current
        # assignee (an unassign racing an assign can't leave "New" with someone on it), and only
        # the latest hand-over's email stays queued.
        def update
          inquiry = Inquiry.find_by(id: params[:id])
          return render_inquiry_not_found if inquiry.nil?
          return render_inquiry_forbidden unless current_ability.manage_inquiries?(branch_id: inquiry.branch_id)

          invalid_assignee = false
          alert_queued = false
          ActiveRecord::Base.transaction do
            inquiry.lock!
            attrs = inquiry_update_params.to_h.symbolize_keys
            legacy_text = attrs.key?(:internal_notes) ? attrs.delete(:internal_notes) : nil
            apply_legal_hold_params(inquiry, attrs)
            if attrs.key?(:assigned_to_staff_user_id)
              # Re-sending the person who already has it is no change, even if they have since
              # been switched off or moved to another island: saving the status alone must work.
              if same_assignee?(attrs[:assigned_to_staff_user_id], inquiry)
                attrs.delete(:assigned_to_staff_user_id)
              else
                valid_assignee, assignee_id = parse_assignee_id(attrs[:assigned_to_staff_user_id], inquiry: inquiry)
                unless valid_assignee
                  invalid_assignee = true
                  raise ActiveRecord::Rollback
                end

                attrs[:assigned_to_staff_user_id] = assignee_id
              end
            end
            # For one release: a screen loaded before this deploy closes without an outcome. Treat
            # that as Done rather than refusing it.
            if attrs[:status].to_s.strip.downcase == "closed" && !attrs.key?(:closing_outcome)
              attrs[:closing_outcome] = inquiry.closing_outcome.presence || "done"
            end

            previous_status = inquiry.status
            previous_assignee_id = inquiry.assigned_to_staff_user_id
            inquiry.assign_attributes(attrs)
            apply_assignment_rules(inquiry, status_given: attrs.key?(:status))
            changed_fields = inquiry.changed.sort
            newly_assigned = inquiry.assigned_to_staff_user_id.present? &&
                             inquiry.assigned_to_staff_user_id != previous_assignee_id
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
              metadata[:closing_outcome] = inquiry.closing_outcome if inquiry.closing_outcome.present?
              metadata[:legal_hold] = inquiry.legal_hold? if changed_fields.include?("legal_hold_at")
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

            append_legacy_tab_note(inquiry, legacy_text)

            # The person it was given to gets an email (no customer details in it), unless they
            # took it themselves or it was closed or marked spam in the same save. Any older email
            # still waiting for this inquiry is skipped: only the latest hand-over is told.
            if newly_assigned && inquiry.status == "assigned" &&
               inquiry.assigned_to_staff_user_id != current_staff_user.id
              alert_queued = queue_assignee_alert(inquiry)
            end
          end
          return render_invalid_assignee if invalid_assignee

          render json: { inquiry: serialize_admin_inquiry(reload_inquiry(inquiry)), assignee_alert_queued: alert_queued }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_failed(e.record)
        end

        private

        # Printing the handoff summary only needs to see the inquiry.
        def required_level
          action_name == "handoff" ? :view : super
        end

        def require_inquiry_access!
          return if current_ability.can_any?("inquiries", required_level)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You don't have access to inquiries. Ask an Owner if you need it."
          )
        end

        # For one release: a tab loaded before this deploy still sends the old single notes box
        # with every save. Text that isn't already on the timeline (or in the old box) becomes a
        # note from the person saving, source "legacy_tab", instead of being dropped.
        def append_legacy_tab_note(inquiry, raw_text)
          text = raw_text.to_s.strip
          return if text.empty? || text == inquiry.internal_notes.to_s.strip
          return if inquiry.notes.reload.any? { |note| note.body == text }

          note = InquiryNote.create!(inquiry: inquiry, body: text, author_staff_user: current_staff_user,
                                     source: "legacy_tab")
          AuditLog.record!(
            actor: current_staff_user,
            action: "inquiry.note_added",
            target_type: "Inquiry",
            target_id: inquiry.id,
            metadata: { public_reference: inquiry.public_reference, branch_id: inquiry.branch_id, note_id: note.id },
            request_id: request.request_id
          )
        end

        # Called under the inquiry's row lock. Returns whether the email was queued.
        def queue_assignee_alert(inquiry)
          # One statement, only on rows still queued: a row a job has meanwhile committed as
          # delivered is never overwritten.
          NotificationDelivery.where(alert_kind: "inquiry_assigned", subject_id: inquiry.id, status: "queued")
                              .update_all(status: "skipped", error_code: "superseded", last_error: nil,
                                          updated_at: Time.current)
          # queue_for! never raises and uses its own savepoints, so a database error there can't
          # abort this save. "Queued" is read back from the stored row.
          delivery = NotificationDelivery.queue_for!("inquiry_assigned", inquiry,
                                                     target_staff_user_id: inquiry.assigned_to_staff_user_id)
          return false if delivery.nil?

          NotificationDelivery.where(id: delivery.id, status: "queued").exists?
        end

        # Status follows the assignee when the request doesn't say the status (the server rule, so
        # every client gets it):
        # - giving a New inquiry to someone moves it to Assigned;
        # - taking the person off an Assigned inquiry moves it back to New.
        # A request that names a status keeps it, so "New" with a person, or "Assigned" with
        # nobody, is refused by the model in plain words rather than quietly changed.
        # Closed and spam inquiries keep their status whoever has them.
        def apply_assignment_rules(inquiry, status_given:)
          return if status_given || !inquiry.assigned_to_staff_user_id_changed?

          if inquiry.assigned_to_staff_user_id.present? && inquiry.status == "new"
            inquiry.status = "assigned"
          elsif inquiry.assigned_to_staff_user_id.nil? && inquiry.status == "assigned"
            inquiry.status = "new"
          end
        end

        def same_assignee?(raw_value, inquiry)
          current = inquiry.assigned_to_staff_user_id
          return raw_value.blank? if current.nil?

          parse_positive_integer(raw_value) == current
        end

        def apply_assigned_filter(scope, filter)
          case filter
          when "me" then scope.where(assigned_to_staff_user_id: current_staff_user.id)
          when "none" then scope.where(assigned_to_staff_user_id: nil)
          else scope
          end
        end

        def apply_status_filter(scope, filter)
          case filter
          when nil, "all" then scope.where.not(status: "spam")
          when "open" then scope.where(status: Inquiry::OPEN_STATUSES)
          else scope.where(status: filter)
          end
        end

        # [matching ids, whether older inquiries were left out of the decrypted scan]
        def search_ids(scope, query)
          words = query.downcase.split(/\s+/).reject(&:empty?)
          digits = query.gsub(/\D/, "")
          reference_ids = scope.where("inquiries.public_reference ILIKE ?",
                                      "%#{Inquiry.sanitize_sql_like(query)}%").pluck(:id)

          # One more than the limit tells whether older inquiries were left out, without a COUNT.
          newest_ids = scope.reorder(created_at: :desc, id: :desc).limit(SEARCH_SCAN_LIMIT + 1).pluck(:id)
          limited = newest_ids.size > SEARCH_SCAN_LIMIT
          newest_ids = newest_ids.first(SEARCH_SCAN_LIMIT)
          phone_digits = digits.length >= 3 && !query.match?(/\p{L}/) ? digits : nil
          matched = []
          newest_ids.each_slice(SEARCH_BATCH) do |ids|
            Inquiry.where(id: ids)
                   .select(:id, :contact_name, :contact_email, :contact_phone, :organization_name)
                   .each { |row| matched << row.id if search_match?(row, words, phone_digits) }
          end
          [ (reference_ids + matched).uniq, limited ]
        end

        # Every word appears in the name, business or email; or, when the search looks like a phone
        # number (3 or more digits and no letters, so "671 Grill" isn't a phone search), its digits
        # appear in the phone number whatever the punctuation.
        def search_match?(row, words, phone_digits)
          haystack = [ row.contact_name, row.organization_name, row.contact_email ].compact.join(" ").downcase
          return true if words.any? && words.all? { |word| haystack.include?(word) }

          phone_digits.present? && row.contact_phone.to_s.gsub(/\D/, "").include?(phone_digits)
        end

        def reload_inquiry(inquiry)
          Inquiry.includes(:branch, :assigned_to_staff_user, notes: :author_staff_user).find(inquiry.id)
        end

        def scoped_inquiries
          branch_ids = current_ability.branch_ids_for("inquiries", :view)
          return Inquiry.all if branch_ids.nil?

          Inquiry.where(branch_id: branch_ids)
        end

        def scoped_branch_refs
          branch_ids = current_ability.branch_ids_for("inquiries", :view)
          return Branch.all if branch_ids.nil?

          Branch.where(id: branch_ids)
        end

        # Staff who hold `inquiries: manage` on one single assignment covering the branch(es):
        # an all-scope Owner assignment, or a role with the inquiries manage row assigned
        # all-scope or to one of those branches. Store-scoped assignments never grant a
        # branch permission. Without a branch filter, any branch counts.
        def scoped_assignable_staff(branch_ids: nil)
          all_scope = "staff_role_assignments.branch_id IS NULL AND staff_role_assignments.pickup_store_id IS NULL"
          holds_manage = <<~SQL.squish
            EXISTS (SELECT 1 FROM staff_role_permissions p
                    WHERE p.staff_role_id = staff_roles.id AND p.permission_key = 'inquiries' AND p.level = 'manage')
          SQL
          scope_clause, binds =
            if branch_ids.present?
              [ "(#{all_scope}) OR staff_role_assignments.branch_id IN (?)", [ branch_ids ] ]
            else
              [ "staff_role_assignments.pickup_store_id IS NULL", [] ]
            end

          matching_ids = StaffRoleAssignment.joins(:staff_role)
                                            .where("(staff_roles.is_owner AND #{all_scope}) OR (#{holds_manage} AND (#{scope_clause}))", *binds)
                                            .select(:staff_user_id)
          StaffUser.active.with_access.where(id: matching_ids).order(:id)
        end

        # Notes are added one at a time (create_note).
        def inquiry_update_params
          source = params[:inquiry].is_a?(ActionController::Parameters) ? params[:inquiry] : params
          # internal_notes: only from a tab loaded before the deploy (append_legacy_tab_note).
          source.permit(:status, :assigned_to_staff_user_id, :closing_outcome, :internal_notes, :legal_hold, :legal_hold_reason)
        end

        # LC-19: legal_hold true keeps the inquiry's details past the 24 months (with a one-line
        # reason); false releases it. The reason alone can be edited while it's held.
        def apply_legal_hold_params(inquiry, attrs)
          if attrs.key?(:legal_hold)
            hold = ActiveModel::Type::Boolean.new.cast(attrs.delete(:legal_hold)) == true
            if hold
              attrs[:legal_hold_at] = inquiry.legal_hold_at || Time.current
              attrs[:legal_hold_reason] = attrs[:legal_hold_reason].to_s.strip.presence if attrs.key?(:legal_hold_reason)
            else
              attrs[:legal_hold_at] = nil
              attrs[:legal_hold_reason] = nil
            end
          elsif attrs.key?(:legal_hold_reason)
            reason = attrs.delete(:legal_hold_reason)
            attrs[:legal_hold_reason] = reason.to_s.strip.presence if inquiry.legal_hold?
          end
        end

        def parse_positive_integer(raw_value)
          if raw_value.is_a?(Integer)
            raw_value.positive? ? raw_value : nil
          elsif raw_value.is_a?(String) && /\A\d+\z/.match?(raw_value.strip)
            parsed = raw_value.strip.to_i
            parsed.positive? ? parsed : nil
          end
        end

        def parse_assignee_id(raw_value, inquiry:)
          return [ true, nil ] if raw_value.nil? || (raw_value.is_a?(String) && raw_value.strip.empty?)

          parsed = parse_positive_integer(raw_value)
          return [ false, nil ] if parsed.nil?

          target_staff = StaffUser.active.with_access.find_by(id: parsed)
          return [ false, nil ] if target_staff.nil?
          return [ false, nil ] unless StaffAbility.new(target_staff).manage_inquiry?(inquiry)

          [ true, parsed ]
        end

        def render_validation_failed(record)
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: record.errors.full_messages.to_sentence,
            details: record.errors.messages
          }, status: :unprocessable_content
        end

        def render_invalid_assignee
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: "That person can't take inquiries for this island. Choose someone from the list.",
            details: { assigned_to_staff_user_id: [ "must be an active staff account authorized for this branch" ] }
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
            message: "This inquiry is for an island you don't look after."
          )
        end

        def render_details_removed
          render json: {
            error: "validation_failed",
            code: "inquiry_details_removed",
            message: "This inquiry's details were removed #{Inquiry.retention_months} months after it was closed, " \
                     "so there's nothing to add to or print."
          }, status: :unprocessable_content
        end

        def render_inquiry_not_found
          render json: {
            error: "not_found",
            code: "inquiry_not_found",
            message: "We couldn't find that inquiry. It may have been removed."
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
          manage_scope = StaffAbility.new(staff).scope("inquiries", :manage)
          {
            id: staff.id,
            full_name: staff.full_name,
            can_manage_all_branches: manage_scope.all,
            branch_ids: manage_scope.branch_ids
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
            closing_outcome: inquiry.closing_outcome,
            # LC-19: when it was closed, when its details go (nil while open or held), and the hold.
            closed_at: inquiry.closed_at&.iso8601,
            retention_months: Inquiry.retention_months,
            details_removed_after: inquiry.details_removed_after&.iso8601,
            anonymized_at: inquiry.anonymized_at&.iso8601,
            legal_hold: inquiry.legal_hold?,
            legal_hold_at: inquiry.legal_hold_at&.iso8601,
            legal_hold_reason: inquiry.legal_hold_reason,
            assigned_to_staff_user_id: inquiry.assigned_to_staff_user_id,
            assigned_to_staff_user_name: inquiry.assigned_to_staff_user&.full_name,
            notes: notes_payload(inquiry),
            is_sample: inquiry.is_sample,
            created_at: inquiry.created_at.iso8601,
            updated_at: inquiry.updated_at.iso8601
          }
        end

        # For one release, text that lands in the old single notes box (a screen loaded before the
        # deploy saving it) shows at the end of the timeline as a legacy note, so it isn't lost.
        def notes_payload(inquiry)
          notes = inquiry.notes.map(&:admin_payload)
          legacy = inquiry.internal_notes.to_s.strip
          return notes if legacy.empty?

          notes + [ { id: -inquiry.id, body: legacy, source: "imported", author_staff_user_id: nil, author_name: nil,
                      created_at: inquiry.updated_at.iso8601 } ]
        end

        def serialize_handoff(inquiry)
          {
            public_reference: inquiry.public_reference,
            kind_label: inquiry.kind_label,
            assigned_team_label: inquiry.assigned_team_label,
            branch_name: inquiry.branch.name,
            contact_name: inquiry.contact_name,
            organization_name: inquiry.organization_name,
            contact_email: inquiry.contact_email,
            contact_phone: inquiry.contact_phone,
            details_json: inquiry.details_hash,
            message: inquiry.message,
            assigned_to_staff_user_name: inquiry.assigned_to_staff_user&.full_name,
            created_at: inquiry.created_at.iso8601,
            printed_at: Time.current.iso8601,
            printed_by: current_staff_user.full_name
          }
        end
      end
    end
  end
end

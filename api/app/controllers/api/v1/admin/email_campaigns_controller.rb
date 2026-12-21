module Api
  module V1
    module Admin
      # Member emails (slice N4). current.campaigns `view` to see campaigns, preview them and their
      # audience; `manage` to write, test, schedule, send and stop them. current.campaign_approvals
      # to approve or send back, never for a campaign you wrote, changed or submitted unless you're
      # the only active approver and an Owner. Changes go to the activity log. Members show
      # only as masked member codes and counts. Answers are never cached.
      #
      #   GET    /email_campaigns                    newest first, with what this person may do
      #   GET    /email_campaigns/options            islands, drawings, Notify me targets and lists
      #   POST   /email_campaigns/preview            { subject, preheader, body_markdown } → html, text
      #   POST   /email_campaigns/segment_preview    { segment } → count, eligible_count, sample
      #   POST   /email_campaigns                    a new draft
      #   PATCH  /email_campaigns/:id                change it (back to draft; approval cleared)
      #   DELETE /email_campaigns/:id                only before it's sent
      #   POST   /email_campaigns/:id/submit | approve { lock_version } | send_back
      #   POST   /email_campaigns/:id/schedule { scheduled_for } | unschedule | send_now | stop
      #   POST   /email_campaigns/:id/test_send      to your own email (the test inbox on the test site)
      class EmailCampaignsController < BaseController
        PERMISSION = "current.campaigns".freeze
        APPROVAL_PERMISSION = "current.campaign_approvals".freeze
        LIMIT = 100
        TEST_SENDS_PER_HOUR = 20
        VIEW_ACTIONS = %w[index show options preview segment_preview].freeze
        APPROVAL_ACTIONS = %w[approve send_back].freeze

        prepend_before_action :no_store
        before_action :require_access!
        before_action :find_campaign!, except: %w[index options preview segment_preview create]

        def index
          campaigns = EmailCampaign.order(created_at: :desc, id: :desc).limit(LIMIT)
                                   .includes(:created_by_staff_user, :last_edited_by_staff_user, :submitted_by_staff_user,
                                             :approved_by_staff_user).to_a
          counts = EmailCampaignRecipient.where(email_campaign_id: campaigns.map(&:id)).group(:email_campaign_id, :status).count
          render json: {
            campaigns: campaigns.map { |c| campaign_json(c, counts) },
            can_manage: can_manage?,
            can_approve: can_approve?,
            is_owner: current_ability.owner?,
            can_self_approve: can_self_approve?,
            cap_days: EmailCampaignSender.cap_days
          }
        end

        def show
          counts = @campaign.recipients.group(:email_campaign_id, :status).count
          render json: { campaign: campaign_json(@campaign, counts), report: EmailCampaignSender.report(@campaign) }
        end

        def options
          waiting = NotifyInterest.active.group(:target_type, :target_id).count
          targets = waiting.filter_map do |(type, id), count|
            record = NotifyInterest.target_class(type).find_by(id: id)
            record && { target_type: type, target_id: id, title: record.title, waiting: count }
          end
          render json: {
            islands: Branch.where(territory_code: CampaignSegment::ISLAND_PREFIXES.keys).order(:sort_order, :id)
                           .map { |b| { id: b.id, name: b.name } },
            drawings: RewardItem.where(kind: "raffle").order(Arel.sql("draw_at DESC NULLS LAST"), id: :desc).limit(50)
                                .map { |i| { id: i.id, title: i.title } },
            notify_targets: targets.sort_by { |t| -t[:waiting] }.first(50),
            lists: MemberList.order(created_at: :desc).limit(100).map { |l| { id: l.id, name: l.name, matched_count: l.matched_count } }
          }
        end

        def preview
          campaign = EmailCampaign.new(subject: params[:subject].to_s, preheader: params[:preheader].to_s,
                                       body_markdown: params[:body_markdown].to_s)
          base = MemberEmail.api_url || "https://example.invalid"
          content = EmailCampaignTemplate.render(campaign, unsubscribe_url: "#{base}/api/v1/public/unsubscribe/example",
                                                           address: MemberEmail.company_address || "(The company address goes here. Add it on the Islands screen.)",
                                                           app_url: MemberEmail.app_url)
          render json: { subject: content[:subject], html: content[:html], text: content[:text],
                         address_missing: MemberEmail.company_address.nil? }
        end

        def segment_preview
          result = CampaignSegment.preview(params[:segment])
          render json: {
            count: result.count, eligible_count: result.eligible_count, sample: result.sample,
            not_eligible: result.not_eligible.map do |reason, count|
              { reason: reason, words: EmailCampaignRecipient::SKIP_WORDS.fetch(reason, reason), count: count }
            end,
            words: CampaignSegment.describe(CampaignSegment.normalize(params[:segment]))
          }
        rescue CampaignSegment::Invalid => e
          render_error(:unprocessable_entity, "invalid_segment", e.message)
        end

        def create
          campaign = EmailCampaign.new(content_params.merge(status: "draft", created_by_staff_user: current_staff_user,
                                                            last_edited_by_staff_user: current_staff_user))
          return render_invalid(campaign) unless campaign.save

          audit!("email_campaign.created", campaign)
          render json: { campaign: campaign_json(campaign, {}) }, status: :created
        end

        def update
          return render_not_editable unless @campaign.editable?

          was = @campaign.status
          @campaign.assign_attributes(content_params)
          @campaign.lock_version = params[:lock_version].to_i if params.key?(:lock_version)
          changed = (@campaign.changed - %w[lock_version])
          return render json: { campaign: campaign_json(@campaign.reload, {}) } if changed.empty?

          @campaign.assign_attributes(status: "draft", last_edited_by_staff_user: current_staff_user,
                                      submitted_by_staff_user: nil, submitted_at: nil,
                                      approved_by_staff_user: nil, approved_at: nil)
          return render_invalid(@campaign) unless @campaign.save

          audit!("email_campaign.updated", @campaign, updated_fields: changed, back_to_draft: was != "draft")
          render json: { campaign: campaign_json(@campaign, {}) }
        rescue ActiveRecord::StaleObjectError
          render_changed_since
        end

        def destroy
          return render_not_editable unless @campaign.editable? && !@campaign.recipients.exists?

          @campaign.destroy!
          audit!("email_campaign.deleted", @campaign)
          head :no_content
        end

        def submit
          transition!(from: %w[draft], action: "email_campaign.submitted") do |c|
            c.update!(status: "awaiting_approval", submitted_by_staff_user: current_staff_user, submitted_at: Time.current)
          end
        end

        def approve
          transition!(from: %w[awaiting_approval], action: "email_campaign.approved") do |c|
            unless params[:lock_version].to_s == c.lock_version.to_s
              raise ApprovalRefused.new("changed_since", "This email changed since you opened it. Read it again before you approve it.")
            end
            if c.authored_by?(current_staff_user) && !solo_owner_under_lock?
              raise ApprovalRefused.new("own_campaign", "You wrote or sent this email for approval, so someone else has to approve it.")
            end

            c.update!(status: "approved", approved_by_staff_user: current_staff_user, approved_at: Time.current)
          end
        end

        def send_back
          transition!(from: %w[awaiting_approval], action: "email_campaign.sent_back") do |c|
            c.update!(status: "draft", submitted_by_staff_user: nil, submitted_at: nil)
          end
        end

        def schedule
          at = parse_time(params[:scheduled_for])
          now = Time.current
          unless at && at > now + 1.minute && at <= now + EmailCampaign::SCHEDULE_LIMIT
            return render_error(:unprocessable_entity, "invalid_time",
                                "Choose a time from a few minutes from now up to #{EmailCampaign::SCHEDULE_LIMIT.in_days.to_i} days ahead.")
          end

          transition!(from: %w[approved scheduled], action: "email_campaign.scheduled", meta: { scheduled_for: at.iso8601 }) do |c|
            c.update!(status: "scheduled", scheduled_for: at, started_by_staff_user: current_staff_user)
          end
        end

        def unschedule
          transition!(from: %w[scheduled], action: "email_campaign.unscheduled") do |c|
            c.update!(status: "approved", scheduled_for: nil)
          end
        end

        def send_now
          EmailCampaignSender.start!(@campaign, staff_user: current_staff_user)
          audit!("email_campaign.send_started", @campaign)
          render json: { campaign: campaign_json(@campaign.reload, {}) }
        rescue EmailCampaignSender::NotReady
          render_wrong_status
        end

        def stop
          campaign = EmailCampaignSender.stop!(@campaign)
          audit!("email_campaign.stopped", campaign)
          render json: { campaign: campaign_json(campaign.reload, {}) }
        rescue EmailCampaignSender::NotReady
          render_wrong_status
        end

        def test_send
          recent = AuditLog.where(action: "email_campaign.test_sent", actor_staff_user_id: current_staff_user.id)
                           .where(created_at: 1.hour.ago..).count
          if recent >= TEST_SENDS_PER_HOUR
            return render_error(:too_many_requests, "rate_limited", "That's a lot of test emails. Try again in an hour.")
          end

          result = EmailCampaignSender.send_test!(@campaign, current_staff_user)
          audit!("email_campaign.test_sent", @campaign, delivered: result.delivered?, sandboxed: result.sandboxed)
          if result.delivered?
            render json: { sent: true, sandboxed: result.sandboxed }
          else
            render_error(:unprocessable_entity, result.error_code || "not_sent",
                         NotificationDelivery::PROBLEM_WORDS.fetch(result.error_code.to_s, "The test email couldn't be sent."))
          end
        end

        private

        class ApprovalRefused < StandardError
          attr_reader :code

          def initialize(code, message)
            @code = code
            super(message)
          end
        end

        # The solo Owner fallback excludes pending invites, inactive staff and scoped
        # roles that cannot exercise this global permission. Recheck on approval.
        def solo_owner_under_lock?
          StaffAccessAdmin.lock!
          StaffUser.uncached do
            actor = StaffUser.with_access.active.find_by(id: current_staff_user.id)
            actor&.clerk_user_id.present? && can_self_approve?(actor.ability)
          end
        end

        def can_self_approve?(ability = current_ability)
          return false unless ability.owner?

          others = StaffUser.active.where.not(clerk_user_id: nil).where.not(id: current_staff_user.id)
                            .select(:id, :deactivated_at).includes(staff_role_assignments: { staff_role: :staff_role_permissions })
          others.none? { |user| user.ability.can?(APPROVAL_PERMISSION, :manage) }
        end

        def can_manage? = current_ability.can?(PERMISSION, :manage)
        def can_approve? = current_ability.can?(APPROVAL_PERMISSION, :manage)

        def require_access!
          allowed =
            if VIEW_ACTIONS.include?(action_name)
              current_ability.can?(PERMISSION, :view) || can_approve?
            elsif APPROVAL_ACTIONS.include?(action_name)
              can_approve?
            else
              can_manage?
            end
          return if allowed

          render_permission_denied(
            VIEW_ACTIONS.include?(action_name) ? "You don't have access to member emails." :
              APPROVAL_ACTIONS.include?(action_name) ? "You can't approve member emails." :
              "You can look at member emails, but not change or send them."
          )
        end

        def find_campaign!
          @campaign = EmailCampaign.find_by(id: StaffAbility.strict_id(params[:id].to_s))
          render_error(:not_found, "not_found", "That email no longer exists.") if @campaign.nil?
        end

        def content_params
          raw = params.permit(:subject, :preheader, :body_markdown).to_h
          if params.key?(:segment)
            segment = params[:segment].respond_to?(:to_unsafe_h) ? params[:segment].to_unsafe_h : {}
            # The saved shape, so saving an unchanged segment doesn't count as a change.
            raw[:segment] = begin
              CampaignSegment.normalize(segment)
            rescue CampaignSegment::Invalid
              segment
            end
          end
          raw
        end

        # Locks the campaign, checks its status and runs the change.
        def transition!(from:, action:, meta: {})
          campaign = EmailCampaign.transaction do
            locked = EmailCampaign.lock.find(@campaign.id)
            raise ApprovalRefused.new("wrong_status", wrong_status_words) unless from.include?(locked.status)

            yield locked
            locked
          end
          audit!(action, campaign, **meta)
          render json: { campaign: campaign_json(campaign, campaign.recipients.group(:email_campaign_id, :status).count) }
        rescue ApprovalRefused => e
          render_error(:conflict, e.code, e.message)
        end

        def wrong_status_words
          "This email has moved on since you opened it. Refresh to see where it is now."
        end

        def render_wrong_status = render_error(:conflict, "wrong_status", wrong_status_words)
        def render_not_editable = render_error(:conflict, "not_editable", "An email that's sending or sent can't be changed.")

        def render_changed_since
          render_error(:conflict, "changed_since", "Someone else changed this email while you were editing. Refresh to see their changes.")
        end

        def render_invalid(campaign)
          render json: { error: "invalid", code: "invalid", message: campaign.errors.full_messages.first,
                         fields: campaign.errors.to_hash(true) }, status: :unprocessable_entity
        end

        def render_error(status, code, message)
          render json: { error: code, code: code, message: message }, status: status
        end

        def parse_time(value)
          Time.iso8601(value.to_s)
        rescue ArgumentError
          nil
        end

        def no_store
          response.cache_control.replace(no_store: true)
        end

        # No member is ever named; the subject is staff-written words, the segment a kind and ids.
        def audit!(action, campaign, **meta)
          AuditLog.record!(actor: current_staff_user, action: action, target_type: "EmailCampaign", target_id: campaign.id,
                           request_id: request.request_id,
                           metadata: { subject: campaign.subject, segment_kind: campaign.segment.to_h["kind"] }.merge(meta))
        end

        def campaign_json(campaign, counts)
          count = ->(status) { counts.fetch([ campaign.id, status ], 0) }
          {
            id: campaign.id,
            subject: campaign.subject,
            preheader: campaign.preheader,
            body_markdown: campaign.body_markdown,
            segment: campaign.segment,
            segment_words: CampaignSegment.describe(campaign.segment),
            status: campaign.status,
            status_words: campaign.status_words,
            lock_version: campaign.lock_version,
            created_by: RewardShopPayload.staff_name(campaign.created_by_staff_user),
            last_edited_by: RewardShopPayload.staff_name(campaign.last_edited_by_staff_user),
            submitted_by: RewardShopPayload.staff_name(campaign.submitted_by_staff_user),
            submitted_at: campaign.submitted_at&.iso8601,
            approved_by: RewardShopPayload.staff_name(campaign.approved_by_staff_user),
            approved_at: campaign.approved_at&.iso8601,
            scheduled_for: campaign.scheduled_for&.iso8601,
            send_started_at: campaign.send_started_at&.iso8601,
            sent_at: campaign.sent_at&.iso8601,
            stopped_at: campaign.stopped_at&.iso8601,
            created_at: campaign.created_at.iso8601,
            updated_at: campaign.updated_at.iso8601,
            you_wrote_it: campaign.authored_by?(current_staff_user),
            counts: {
              total: EmailCampaignRecipient::STATUSES.sum { |s| count.call(s) },
              waiting: count.call("queued") + count.call("sending"),
              sent: count.call("sent"),
              skipped: count.call("skipped"),
              failed: count.call("failed")
            }
          }
        end
      end
    end
  end
end

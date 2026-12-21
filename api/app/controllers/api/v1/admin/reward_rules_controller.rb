module Api
  module V1
    module Admin
      # Rewards rules (`current.rewards_catalog`): the optional daily points limit, "Most points a
      # member can use in one day". Blank means no limit. Viewing needs `view`, a change needs
      # `manage` and is written to the activity log with the old and new limit.
      #
      #   GET   /api/v1/admin/reward_rules
      #   PATCH /api/v1/admin/reward_rules  { reward_rules: { rewards_daily_points_cap: 1200 | null } }
      #
      # Slice R4 adds the store visit rules (StoreVisitRules): rewards_visit_window_minutes,
      # rewards_visit_days_ahead, rewards_visit_same_day, rewards_visit_lead_minutes and rewards_missed_visit_policy
      # ("hold" | "refund"). Each change is logged with its old and new value.
      class RewardRulesController < SiteSettingSectionsController
        private

        def permission_key = "current.rewards_catalog"
        def own_fields = REWARDS_FIELDS
        def foreign_fields = HOMEPAGE_FIELDS + LEGAL_FIELDS
        def response_root = :reward_rules
        def audit_action = "reward_rules.updated"

        def audit_metadata(changed_fields, _previous_copy_version, setting)
          metadata = { updated_fields: changed_fields }
          if setting.rewards_daily_points_cap_previously_changed?
            previous, current = setting.rewards_daily_points_cap_previous_change
            # "none" for no limit: the activity log leaves out empty values.
            metadata.merge!(previous_daily_points_cap: previous || "none", new_daily_points_cap: current || "none")
          end
          visit_changes = VISIT_FIELDS.filter_map do |field|
            next unless setting.public_send("#{field}_previously_changed?")

            previous, current = setting.public_send("#{field}_previous_change")
            [ field.delete_prefix("rewards_"), { "from" => previous, "to" => current } ]
          end
          metadata[:visit_rules] = visit_changes.to_h if visit_changes.any?
          metadata
        end

        # Strong params drop a list or an object sent for a plain value. For same-day booking that
        # would answer 200 with nothing saved, so the value goes through as sent and the model
        # refuses it (422).
        def permitted_attributes
          permitted = super
          if source_params.key?(:rewards_visit_same_day) && !permitted.key?(:rewards_visit_same_day)
            raw = source_params[:rewards_visit_same_day]
            permitted[:rewards_visit_same_day] = raw.is_a?(ActionController::Parameters) ? raw.to_unsafe_h : raw
          end
          permitted
        end

        VISIT_FIELDS = %w[rewards_visit_window_minutes rewards_visit_days_ahead rewards_visit_same_day rewards_visit_lead_minutes
                          rewards_missed_visit_policy].freeze

        def serialize(setting)
          { rewards_daily_points_cap: setting.rewards_daily_points_cap }
            .merge(VISIT_FIELDS.to_h { |field| [ field.to_sym, setting.public_send(field) ] })
            .merge(common_fields(setting))
        end
      end
    end
  end
end

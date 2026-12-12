module Api
  module V1
    module Admin
      # Rewards rules (`current.rewards_catalog`): the optional daily points limit, "Most points a
      # member can use in one day". Blank means no limit. Viewing needs `view`, a change needs
      # `manage` and is written to the activity log with the old and new limit.
      #
      #   GET   /api/v1/admin/reward_rules
      #   PATCH /api/v1/admin/reward_rules  { reward_rules: { rewards_daily_points_cap: 1200 | null } }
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
          metadata
        end

        def serialize(setting)
          { rewards_daily_points_cap: setting.rewards_daily_points_cap }.merge(common_fields(setting))
        end
      end
    end
  end
end

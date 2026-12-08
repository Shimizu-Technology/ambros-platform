class PlatformRuntimeMarker < ApplicationRecord
  VALID_ENVIRONMENTS = %w[development test preview production].freeze

  validates :singleton_guard, inclusion: { in: [ true ] }
  validates :platform_environment, presence: true, inclusion: { in: VALID_ENVIRONMENTS }

  def self.current_environment
    pick(:platform_environment)
  end

  def self.ensure!(environment)
    target = environment.to_s.strip
    unless VALID_ENVIRONMENTS.include?(target)
      raise ArgumentError, "Invalid platform_environment: #{target.inspect}"
    end

    existing = first
    if existing
      if existing.platform_environment != target
        raise PlatformMode::ConfigurationError,
              "Database platform_runtime_markers is locked to '#{existing.platform_environment}', " \
              "cannot re-initialize as '#{target}'."
      end
      return existing
    end

    create!(singleton_guard: true, platform_environment: target)
  end
end

# Read-only proof that every agent-owned QA staff login is safe on the preview admin: no Owner
# and no sensitive permission except viewing the activity log. The operator passes the email
# pattern at run time; it never lives in the repository. The report names logins by staff id and
# role, never by email. See docs/runbooks/qa-agent-accounts.md.
#
# Staff emails are encrypted, so the pattern (SQL LIKE style: % and _ wildcards, case-insensitive)
# is matched in Ruby against every staff login, not in SQL.
class QaAgentGuard
  REQUIRED_MARKER = "+qa-".freeze
  # The only sensitive permission a QA login may hold, at this level.
  ALLOWED_SENSITIVE = { "admin.audit_logs" => "view" }.freeze

  Result = Data.define(:lines, :reasons) do
    def ok?
      reasons.empty?
    end
  end

  def self.call(pattern)
    new(pattern).call
  end

  def initialize(pattern)
    @pattern = pattern.to_s.strip
  end

  def call
    reasons = pattern_reasons
    return Result.new(lines: [], reasons: reasons) if reasons.any?

    ActiveRecord::Base.while_preventing_writes do
      reasons.concat(mode_reasons)
      users = StaffUser.with_access.order(:id).select { |user| matcher.match?(user.email.to_s.downcase) }
      next Result.new(lines: [], reasons: reasons + [ "pattern matches no staff logins" ]) if users.empty?

      lines = users.map { |user| line_for(user) }
      lines << "matches=#{users.size} active=#{users.count(&:active?)}"
      users.each { |user| reasons.concat(user_reasons(user).map { |reason| "staff=#{user.id} #{reason}" }) }
      Result.new(lines: lines, reasons: reasons)
    end
  end

  private

  attr_reader :pattern

  def pattern_reasons
    return [ "pattern is blank" ] if pattern.empty?
    return [ "pattern must contain #{REQUIRED_MARKER}" ] unless pattern.downcase.include?(REQUIRED_MARKER)

    []
  end

  # QA logins exist only on preview: both the process mode and the database's own marker must say so.
  def mode_reasons
    mode = PlatformMode.current
    marker = PlatformRuntimeMarker.current_environment
    return [] if mode == "preview" && marker == "preview"

    [ "platform is not preview (PLATFORM_MODE=#{mode.inspect}, platform_runtime_markers=#{marker.inspect})" ]
  end

  def matcher
    @matcher ||= begin
      body = pattern.downcase.chars.map do |char|
        case char
        when "%" then ".*"
        when "_" then "."
        else Regexp.escape(char)
        end
      end.join
      /\A#{body}\z/m
    end
  end

  def line_for(user)
    roles = user.staff_role_assignments.map { |assignment| assignment.staff_role.name }.uniq
    sensitive = held_sensitive(user).map { |key, level| "#{key}:#{level}" }
    sensitive.unshift("owner") if owner?(user)
    "staff=#{user.id} roles=#{roles.any? ? roles.join('|').inspect : 'none'} " \
      "active=#{user.active? ? 'yes' : 'no'} sensitive=#{sensitive.join(',').presence || 'none'}"
  end

  def user_reasons(user)
    reasons = []
    reasons << "holds Owner" if owner?(user)
    held_sensitive(user).each do |key, level|
      next if ALLOWED_SENSITIVE[key] == level

      reasons << "holds sensitive permission #{key}:#{level}"
    end
    reasons
  end

  # Any assignment counts, whatever its scope or whether the login is active.
  def owner?(user)
    user.staff_role_assignments.any?(&:owner?)
  end

  # { key => highest level } for every sensitive permission across the login's roles.
  def held_sensitive(user)
    sensitive_keys = StaffPermissionCatalog.sensitive_keys
    user.staff_role_assignments.each_with_object({}) do |assignment, held|
      assignment.staff_role.staff_role_permissions.each do |permission|
        next unless sensitive_keys.include?(permission.permission_key)
        next if held[permission.permission_key] == "manage"

        held[permission.permission_key] = permission.level
      end
    end.sort.to_h
  end
end

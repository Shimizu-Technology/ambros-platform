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
      users = matching_users
      next Result.new(lines: [], reasons: reasons + [ "pattern matches no staff logins" ]) if users.empty?

      lines = []
      users.each do |user|
        owner = owner?(user)
        sensitive = held_sensitive(user)
        lines << line_for(user, owner, sensitive)
        reasons.concat(user_reasons(owner, sensitive).map { |reason| "staff=#{user.id} #{reason}" })
      end
      lines << "matches=#{users.size} active=#{users.count(&:active?)}"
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

  # Scan only ids and emails, then load roles and permissions for the matches alone.
  def matching_users
    ids = []
    StaffUser.select(:id, :email).find_each do |user|
      ids << user.id if matcher.match?(user.email.to_s.strip.downcase)
    end
    StaffUser.where(id: ids).includes(staff_role_assignments: { staff_role: :staff_role_permissions }).order(:id).to_a
  end

  def line_for(user, owner, sensitive)
    roles = user.staff_role_assignments.map { |assignment| assignment.staff_role.name }.uniq
    held = sensitive.map { |key, level| "#{key}:#{level}" }
    held.unshift("owner") if owner
    "staff=#{user.id} roles=#{roles.any? ? roles.join('|').inspect : 'none'} " \
      "active=#{user.active? ? 'yes' : 'no'} sensitive=#{held.join(',').presence || 'none'}"
  end

  # Fails closed: every held [key, level] pair must be exactly an allowed one.
  def user_reasons(owner, sensitive)
    reasons = []
    reasons << "holds Owner" if owner
    sensitive.each do |key, level|
      next if ALLOWED_SENSITIVE[key] == level

      reasons << "holds sensitive permission #{key}:#{level}"
    end
    reasons
  end

  # Any assignment counts, whatever its scope or whether the login is active.
  def owner?(user)
    user.staff_role_assignments.any?(&:owner?)
  end

  # Every sensitive [key, level] pair across the login's roles, each level kept on its own so no
  # level can hide another.
  def held_sensitive(user)
    sensitive_keys = StaffPermissionCatalog.sensitive_keys
    user.staff_role_assignments.flat_map do |assignment|
      assignment.staff_role.staff_role_permissions
                .select { |permission| sensitive_keys.include?(permission.permission_key) }
                .map { |permission| [ permission.permission_key, permission.level ] }
    end.uniq.sort
  end
end

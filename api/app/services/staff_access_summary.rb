# Describes what a person (or a role with a sample scope) can do, in plain words, for the Person
# screen and Preview as role (spec §3a "Admin experience").
class StaffAccessSummary
  AREA_PHRASES = {
    "ambros" => "the Ambros site",
    "media" => "the media library",
    "current" => "Current Guam",
    "careers" => "HR",
    "inquiries" => "inquiries",
    "pickup" => "Rewards pickup",
    "admin" => "admin settings"
  }.freeze

  MFA_REQUIRED_NOTE = "Needs two-step sign-in for every session."
  MFA_OFF_NOTE = "Two-step sign-in is turned off for staff, so this access doesn't need it right now."

  def self.for_staff_user(staff_user, mfa_enforced: nil)
    new(StaffAbility.new(staff_user, active: true, mfa_enforced: mfa_enforced)).to_h
  end

  def self.for_ability(ability)
    new(ability).to_h
  end

  def initialize(ability)
    @ability = ability
  end

  def to_h
    return owner_summary if @ability.owner?

    summary = @ability.permissions_summary
    edit = []
    view = []
    # The shared media library reads best at the end of a sentence.
    summary.sort_by { |key, _| StaffPermissionCatalog.fetch(key).area == "media" ? 1 : 0 }.each do |key, levels|
      permission = StaffPermissionCatalog.fetch(key)
      manage_scope = levels[:manage]
      view_scope = levels[:view]
      edit << [ permission, manage_scope ] if manage_scope.any?
      view << [ permission, view_scope ] if !manage_scope.any? || view_scope != manage_scope
    end

    areas_with_access = summary.keys.map { |key| StaffPermissionCatalog.fetch(key).area }.uniq
    hidden_areas = AREA_PHRASES.keys - areas_with_access

    sentences = []
    sentences.concat(grouped_sentences("Can edit", edit))
    sentences.concat(grouped_sentences("Can view", view))
    sentences << "Has no access yet." if edit.empty? && view.empty?
    cannot = hidden_areas.map { |area| AREA_PHRASES[area] } + [ "staff and roles" ]
    sentences << "Can't see #{to_list(cannot, 'or')}."

    {
      owner: false,
      sentences: sentences,
      can_edit: edit.map { |permission, scope| { key: permission.key, label: permission.label, scope: scope_label(scope) } },
      can_view: view.map { |permission, scope| { key: permission.key, label: permission.label, scope: scope_label(scope) } },
      hidden_areas: hidden_areas
    }.merge(mfa_fields)
  end

  private

  def owner_summary
    {
      owner: true,
      sentences: [ "Can do everything, including staff, roles and assignments." ],
      can_edit: [],
      can_view: [],
      hidden_areas: []
    }.merge(mfa_fields)
  end

  # mfa_note is the one sentence about two-step sign-in: required while the Owner switch is on,
  # "turned off" for access it would cover while the switch is off, and nothing otherwise.
  def mfa_fields
    required = @ability.mfa_required?
    note =
      if required
        MFA_REQUIRED_NOTE
      elsif !@ability.mfa_enforced? && @ability.sensitive_access?
        MFA_OFF_NOTE
      end
    { mfa_required: required, mfa_enforced: @ability.mfa_enforced?, mfa_note: note }
  end

  # One sentence per distinct scope: "Can edit customer inquiries (Saipan only)."
  def grouped_sentences(verb, entries)
    entries.group_by { |_permission, scope| scope_label(scope) }.map do |label, grouped|
      nouns = grouped.map { |permission, _scope| permission.noun }
      suffix = label ? " (#{label})" : ""
      "#{verb} #{to_list(nouns, 'and')}#{suffix}."
    end
  end

  def scope_label(scope)
    return nil if scope.all

    names = Branch.where(id: scope.branch_ids).order(:name).pluck(:name) +
            PickupStore.where(id: scope.pickup_store_ids).order(:name).pluck(:name)
    return nil if names.empty?

    "#{to_list(names, 'and')} only"
  end

  def to_list(items, joiner)
    return items.first.to_s if items.size <= 1

    "#{items[0..-2].join(', ')} #{joiner} #{items.last}"
  end
end

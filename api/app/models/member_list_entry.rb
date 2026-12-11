# Slice N4: one member on an imported list, with the consent source the CSV gave for them.
class MemberListEntry < ApplicationRecord
  CONSENT_SOURCE_MAX = 120

  belongs_to :member_list
  belongs_to :consumer_account
end

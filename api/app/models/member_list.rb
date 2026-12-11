# Slice N4: a list of members imported from a CSV (MemberListImport). It keeps which members
# matched and where each one's consent came from, never the phone numbers or emails in the file.
# Being on a list doesn't mean a member gets emails: a campaign still sends only to members who
# said yes (MarketingEligibility).
class MemberList < ApplicationRecord
  NAME_MAX = 80

  belongs_to :created_by_staff_user, class_name: "StaffUser"
  has_many :entries, class_name: "MemberListEntry", dependent: :delete_all

  before_validation { self.name = name.to_s.strip }
  validates :name, presence: true, length: { maximum: NAME_MAX }
end

# "Leadership today" (spec §2 item 4a): a short ruled row of the people running Ambros now.
# Names and photos come only from the private seed bundle or admin (never the public repo),
# and the photo goes through the open-page rule (see OpenPagePhotoSlot).
class LeadershipProfile < ApplicationRecord
  include TriggersNetlifyRebuild
  include OpenPagePhotoSlot

  SLUG_FORMAT = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/

  open_page_photo_slot :photo_media, label: "a leadership profile", slot: "leadership"

  # A person's name is PII, so it is encrypted at rest like every other PII column.
  encrypts :name

  before_validation :normalize_fields

  validates :slug, presence: true, uniqueness: true, length: { maximum: 80 }, format: { with: SLUG_FORMAT }
  validates :name, presence: true, length: { maximum: 80 }
  validates :title, presence: true, length: { maximum: 120 }
  validates :generation_label, length: { maximum: 40 }
  validates :position, numericality: { only_integer: true, greater_than_or_equal_to: 0, less_than_or_equal_to: 2_147_483_647 }
  validates :active, inclusion: { in: [ true, false ] }

  scope :ordered, -> { order(position: :asc, id: :asc) }
  scope :active_ordered, -> { where(active: true).includes(:photo_media).ordered }

  def public_payload(mode: PlatformMode.current)
    {
      id: id,
      slug: slug,
      name: name,
      title: title,
      generation_label: generation_label,
      position: position,
      photo: public_photo_media(mode: mode)
    }
  end

  private

  def normalize_fields
    self.slug = slug.to_s.strip.downcase
    self.name = name.to_s.strip
    self.title = title.to_s.strip
    self.generation_label = generation_label.to_s.strip.presence
  end
end

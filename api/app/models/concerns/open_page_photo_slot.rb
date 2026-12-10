# Shared open-safe photo slot (p1.14) for leadership portraits and small milestone photos.
# Same invariant as the p1.13 homepage slots (`MediaAsset#open_page_safe?`):
#   * writes: attaching a photo that fails the rule is a validation error (API 422, seed load
#     aborts). Only a slot that is being changed is re-checked, so an unrelated save never
#     fails because an attached photo was flagged later;
#   * reads: `open_page_photo_payload` re-checks the rule on every request, so a photo flagged
#     after it was attached disappears from the public payload at once.
module OpenPagePhotoSlot
  extend ActiveSupport::Concern
  include MediaSlotAttachment

  class_methods do
    # slot: the MediaSlots key ("leadership", "history_photo"); label is kept for callers.
    def open_page_photo_slot(association, label:, slot:)
      belongs_to association, class_name: "MediaAsset", optional: true

      validate { validate_media_slot(:"#{association}_id", slot: slot) }

      define_method(:"public_#{association}") do |mode: PlatformMode.current|
        public_send(association)&.open_page_payload(mode: mode)
      end
    end
  end
end

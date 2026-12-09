# Shared open-safe photo slot (p1.14) for leadership portraits and small milestone photos.
# Same invariant as the p1.13 homepage slots (`MediaAsset#open_page_safe?`):
#   * writes: attaching a photo that fails the rule is a validation error (API 422, seed load
#     aborts). Only a slot that is being changed is re-checked, so an unrelated save never
#     fails because an attached photo was flagged later;
#   * reads: `open_page_photo_payload` re-checks the rule on every request, so a photo flagged
#     after it was attached disappears from the public payload at once.
module OpenPagePhotoSlot
  extend ActiveSupport::Concern

  class_methods do
    def open_page_photo_slot(association, label:)
      belongs_to association, class_name: "MediaAsset", optional: true

      validate do
        foreign_key = "#{association}_id"
        next if public_send(foreign_key).nil?

        asset = public_send(association)
        if asset.nil?
          errors.add(association, "must reference an existing media asset")
          next
        end
        next unless new_record? || will_save_change_to_attribute?(foreign_key)

        asset.open_page_refusal_reasons.each do |reason|
          errors.add(association, "#{reason} on #{label} (open page)")
        end
        unless asset.serveable_in_current_mode?
          errors.add(
            association,
            "cannot be attached in production until license_status is licensed or ambros_official and supplier clearance is complete"
          )
        end
      end

      define_method(:"public_#{association}") do |mode: PlatformMode.current|
        public_send(association)&.open_page_payload(mode: mode)
      end
    end
  end
end

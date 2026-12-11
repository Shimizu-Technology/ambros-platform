# Attaching a photo to a record (slice M1c). Every model with a foreign key into media_assets checks
# the photo here, against its slot's MediaSlots rule, so a save accepts exactly the photos the
# picker offers and the attachment guard protects.
#
# The photo is re-read FOR SHARE inside the save's transaction. A concurrent edit to the photo
# (MediaAsset's guard locks the row FOR UPDATE before it looks for attachments) therefore either
# finishes first, and this check sees the new answers, or waits until this attachment commits, and
# then sees it in "Where it's used".
module MediaSlotAttachment
  extend ActiveSupport::Concern

  private

  # foreign_key: the column (crest_media_id). slot: a MediaSlots key. always: check on every save
  # (the slots that always did); otherwise only when the photo is set or changed, or the record is
  # being shown on the site again, so an unrelated save never fails because a photo attached earlier
  # was flagged behind the model.
  #
  # Slice M-Rights: a record hidden from the public (its `active` switch off) may keep a photo that
  # is still waiting for approval in production; showing the record is refused until it's approved.
  def validate_media_slot(foreign_key, slot:, attribute: nil, brand: nil, always: false)
    id = public_send(foreign_key)
    return if id.nil?

    going_live = has_attribute?(:active) && active == true && will_save_change_to_attribute?(:active)
    return unless always || going_live || new_record? || will_save_change_to_attribute?(foreign_key)

    attribute ||= foreign_key.to_s.delete_suffix("_id").to_sym
    asset = MediaAsset.lock("FOR SHARE").find_by(id: id)
    if asset.nil?
      errors.add(attribute, "must reference an existing media asset")
      return
    end

    hidden = MediaSlots.hidden_record?(self)
    reasons = MediaSlots.refusal_reasons(asset, slot, brand: brand, hidden: hidden)
    # Only waiting for approval: the record could take it hidden, so say that instead.
    if reasons.any? && !hidden && MediaSlots.holds_for_approval?(slot) &&
       MediaSlots.refusal_reasons(asset, slot, brand: brand, hidden: true).empty?
      errors.add(:base, MediaSlots::WAITING_FOR_APPROVAL_MESSAGE)
      return
    end
    reasons.each do |reason|
      errors.add(attribute, "can't use this photo because #{reason}")
    end
  end
end

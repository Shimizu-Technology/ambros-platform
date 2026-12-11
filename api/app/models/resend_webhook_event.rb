# Slice N4: one Resend webhook message already applied, by its svix-id, so a retry or a replay of
# the same message changes nothing the second time. Holds no address or content.
class ResendWebhookEvent < ApplicationRecord
  # Kept this long; the signature's timestamp check refuses anything older anyway.
  RETENTION = 30.days
end

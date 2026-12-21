# Validate the shared configuration even when model loading is lazy.
Rails.application.config.to_prepare do
  LegacyRewardCode::FORMATS
end

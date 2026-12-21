# A refused QR claim, rendered as { error, code, message } with its HTTP status. Messages never
# echo the submitted code.
class RewardClaimError < StandardError
  REFUSALS = {
    legacy_unavailable: [ :not_found, "not_found", "We're moving Rewards. Try again soon or contact Current Guam." ],
    rate_limited: [ :too_many_requests, "rate_limited", "Too many tries. Wait a few minutes and try again." ],
    qr_code_not_found: [ :not_found, "not_found", "We couldn't find that code. Check it and try again." ],
    qr_code_expired: [ :gone, "qr_code_expired", "This code has expired." ],
    qr_code_void: [ :gone, "qr_code_void", "This code has been withdrawn. Try a different card." ],
    already_claimed: [ :conflict, "already_claimed", "Already claimed" ]
  }.freeze

  attr_reader :status, :error, :code

  def initialize(code)
    @code = code.to_s
    @status, @error, message = REFUSALS.fetch(code.to_sym)
    super(message)
  end

  def as_json(*)
    { error: error, code: code, message: message }
  end
end

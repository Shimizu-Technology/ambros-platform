# A refused QR claim, rendered as { error, code, message } with its HTTP status. Messages never
# echo the submitted code.
class RewardClaimError < StandardError
  REFUSALS = {
    qr_code_not_found: [ :not_found, "not_found", "We couldn't find that code. Check it and try again." ],
    qr_code_expired: [ :gone, "qr_code_expired", "This code has expired." ],
    qr_code_void: [ :gone, "qr_code_void", "This code is no longer valid." ],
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

# Telling a prize drawing winner (slice D1; PLAN decision 5: in the app, plus an optional email,
# no SMS). The app shows the win itself: a "You won" card on Rewards (RewardShopPayload.member_win)
# and a one-time notice (GET /rewards/me won_at). The email goes only to an address the member put
# on their account, through the N1 delivery rows and StaffAlertJob (retries, the test-site sandbox),
# queued after the draw has committed. Nothing about the member is in the queue: just the win's id.
class RewardDrawingNotice
  SUBJECT = "You won a Current Guam prize drawing".freeze

  # Never raises: the draw has committed, and an email hiccup must not turn it into an error.
  # Returns how many were queued.
  def self.queue_emails(winners)
    winners.count do |winner|
      next false if winner.consumer_account&.email.blank?

      NotificationDelivery.queue_for!("drawing_winner", winner).present?
    end
  rescue StandardError => e
    Rails.logger.warn("[RewardDrawingNotice] Winner emails not queued: #{e.class}")
    0
  end

  def self.email_content(winner)
    claim_by = winner.claim_by.in_time_zone(RewardRedemption::GUAM_TIMEZONE).strftime("%A, %B %-d")
    {
      subject: SUBJECT,
      lines: [
        "You won the #{winner.reward_item.title} drawing.",
        "",
        "Open Current Guam Rewards and tap \"Choose a pickup\" to pick the store, day and time.",
        "Book your pickup by #{claim_by}. After that, the prize may go to someone else.",
        "",
        "Bring your pickup code and a valid photo ID showing you're 21 or older.",
        "",
        RewardReceiptService::RESPONSIBILITY_LINE,
        "Rewards are for Guam residents 21 and older."
      ]
    }
  end
end

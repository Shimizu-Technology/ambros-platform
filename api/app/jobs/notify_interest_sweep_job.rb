# Slice N3: tells members waiting on a promotion that has started or an item back in stock
# (NotifyMeSender). Recurring every 5 minutes, and queued right after staff restock an item so the
# wait is short. Safe to run twice at once: each interest is claimed under a row lock and told once.
class NotifyInterestSweepJob < ApplicationJob
  queue_as :default

  def perform
    NotifyMeSender.sweep!
  end
end

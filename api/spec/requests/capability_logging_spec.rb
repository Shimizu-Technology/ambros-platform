require "rails_helper"

RSpec.describe "Capability logging", type: :request do
  it "filters the path and controller parameters while preserving the route and query filters" do
    token = "synthetic-capability.test"
    log = capture_rails_log do
      get "/api/v1/public/unsubscribe/#{token}?token=#{token}"
      post "/api/v1/public/email_confirmation/#{token}"
      get "/api/v1/admin/members/#{token}/ledger"
    end
    expect(log).to include("Started GET \"/api/v1/public/unsubscribe/[FILTERED]?token=[FILTERED]\"",
                           "Started POST \"/api/v1/public/email_confirmation/[FILTERED]\"",
                           "Started GET \"/api/v1/admin/members/[FILTERED]/ledger\"")
    expect(log).not_to include(token)
  end

  it "logs only the internal record identity and error class on queue failure" do
    record = Inquiry.new(id: 123, public_reference: "synthetic-private-reference")
    log = capture_rails_log { NotificationDelivery.log_queue_error("new_inquiry", record, IOError.new("private error")) }
    expect(log).to include("Inquiry#123: IOError")
    expect(log).not_to include("private")
  end
end

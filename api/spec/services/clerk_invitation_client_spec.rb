require "rails_helper"

RSpec.describe ClerkInvitationClient do
  let(:staff_user) { StaffUser.create!(email: "clerk-unit@example.test", full_name: "Clerk Unit") }
  let(:requests) { [] }
  let(:http) { instance_double(Net::HTTP) }

  before do
    allow(http).to receive(:use_ssl=)
    allow(http).to receive(:open_timeout=)
    allow(http).to receive(:read_timeout=)
    allow(Net::HTTP).to receive(:new).with("api.clerk.com", 443).and_return(http)
  end

  def respond_with(code, body)
    response = instance_double(Net::HTTPOK, code: code, body: body)
    allow(response).to receive(:is_a?).with(Net::HTTPSuccess).and_return(code == "200")
    allow(http).to receive(:request) do |req|
      requests << req
      response
    end
  end

  def deliver
    described_class.deliver!(staff_user, secret_key: "synthetic-clerk-placeholder")
  end

  describe ".deliver!" do
    it "reads expires_at in milliseconds and in seconds" do
      at = Time.zone.parse("2027-01-09 12:00:00")
      respond_with("200", JSON.generate(id: "inv_ms", url: "https://accounts.example.test/x", expires_at: at.to_i * 1000))
      expect(deliver.expires_at).to eq(at)

      respond_with("200", JSON.generate(id: "inv_s", url: "https://accounts.example.test/x", expires_at: at.to_i))
      expect(deliver.expires_at).to eq(at)

      respond_with("200", JSON.generate(id: "inv_none", url: "https://accounts.example.test/x", expires_at: nil))
      expect(deliver.expires_at).to be_nil
    end

    it "treats a JSON body that isn't an object as having no fields instead of raising" do
      respond_with("200", "[]")
      expect(deliver).to have_attributes(dispatched: true, invitation_id: nil, url: nil)

      respond_with("500", '"oops"')
      expect { deliver }.to raise_error(ClerkInvitationClient::DeliveryError)
    end

    [ IOError, Errno::EHOSTUNREACH, Errno::ENETUNREACH, Errno::EPIPE ].each do |error|
      it "turns #{error} into a DeliveryError" do
        allow(http).to receive(:request).and_raise(error)
        expect { deliver }.to raise_error(ClerkInvitationClient::DeliveryError, /Unable to reach Clerk/)
      end
    end
  end

  describe ".revoke!" do
    it "posts to the revoke path with no body and no JSON content type" do
      respond_with("200", "{}")
      expect(described_class.revoke!("inv_abc", secret_key: "synthetic-clerk-placeholder")).to be(true)

      request = requests.last
      expect(request.path).to eq("/v1/invitations/inv_abc/revoke")
      expect(request.body).to be_nil
      expect(request["Content-Type"]).to be_nil
    end

    it "returns false and never raises when Clerk refuses or can't be reached" do
      respond_with("500", "{}")
      expect(described_class.revoke!("inv_abc", secret_key: "synthetic-clerk-placeholder")).to be(false)

      [ Errno::EHOSTUNREACH, Errno::EPIPE, IOError, RuntimeError ].each do |error|
        allow(http).to receive(:request).and_raise(error)
        expect(described_class.revoke!("inv_abc", secret_key: "synthetic-clerk-placeholder")).to be(false)
      end
    end
  end
end

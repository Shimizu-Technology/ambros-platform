require "rails_helper"

# Slice N2: signed one-click unsubscribe links (CAN-SPAM, RFC 8058). No sign-in.
RSpec.describe "Public unsubscribe links", type: :request do
  let(:member) { opted_in!(create_active_member!(demo_phone(51)), email: "one@example.test") }
  let(:other) { opted_in!(create_active_member!(demo_phone(52)), email: "two@example.test") }

  def opted_in!(account, email:)
    account.update!(email: email, email_verified_at: Time.current)
    ActiveRecord::Base.transaction do
      %w[email sms].each do |channel|
        ConsentRecorder.opt_in!(account: account, channel: channel, source: "signup", version: "v1",
                                text: "words", at: 1.day.ago)
      end
    end
    account
  end

  def path(token) = "/api/v1/public/unsubscribe/#{token}"

  it "shows a confirm page on GET and changes nothing" do
    get path(MarketingUnsubscribe.token_for(member, "email"))

    expect(response).to have_http_status(:ok)
    expect(response.media_type).to eq("text/html")
    expect(response.body).to include("Unsubscribe?", "Current Guam marketing emails", %(<form method="post"))
    expect(response.body).not_to include("one@example.test", member.public_reference)
    expect(response.headers).to include("Cache-Control" => "no-store", "Referrer-Policy" => "no-referrer",
                                        "X-Robots-Tag" => "noindex, nofollow")
    expect(ConsentEvent.where(action: "opt_out")).to be_empty
    expect(MarketingEligibility.allowed?(member.reload, "email")).to be(true)
  end

  it "opts the member out on the RFC 8058 one-click POST, once" do
    token = MarketingUnsubscribe.token_for(member, "email")
    other # opted in too

    2.times do
      post path(token), params: "List-Unsubscribe=One-Click",
                        headers: { "Content-Type" => "application/x-www-form-urlencoded" }
      expect(response).to have_http_status(:ok)
      expect(response.body).to include("You’re unsubscribed")
    end

    opt_out = ConsentEvent.where(action: "opt_out").sole
    expect(opt_out).to have_attributes(channel: "email", source: "unsubscribe_link", consumer_account_id: member.id,
                                       contact_hmac: ConsentEvent.contact_hmac("email", "one@example.test"))
    expect(member.reload.email_marketing_opt_in).to be(false)
    expect(MarketingEligibility.check(member, "email").reason).to eq(:not_opted_in)
    # Texts, and the other member, are untouched.
    expect(MarketingEligibility.allowed?(member, "sms")).to be(true)
    expect(MarketingEligibility.allowed?(other.reload, "email")).to be(true)
  end

  it "refuses forged and edited tokens, and can't be pointed at another member or channel" do
    token = MarketingUnsubscribe.token_for(member, "email")
    other_token = MarketingUnsubscribe.token_for(other, "email")
    flipped = token.dup.tap { |t| t[10] = t[10] == "A" ? "B" : "A" }
    # Another member's ciphertext with this token's tag, and the reverse.
    spliced = [ other_token.split("--").first, *token.split("--").drop(1) ].join("--")

    [ flipped, spliced, token.chop, "#{token}x", "nope", "" ].each do |bad|
      next if bad.empty?

      post path(bad)
      expect(response).to have_http_status(:not_found), "expected #{bad.inspect} to be refused"
      expect(response.body).to include("This link doesn’t work")
      get path(bad)
      expect(response).to have_http_status(:not_found)
    end
    expect(ConsentEvent.where(action: "opt_out")).to be_empty
    expect(token).not_to eq(other_token)
    expect(token).not_to eq(MarketingUnsubscribe.token_for(member, "sms"))
  end

  it "shows nothing readable: no account id, member code or contact" do
    token = MarketingUnsubscribe.token_for(member, "email")
    readable = token.split("--").map { |part| Base64.urlsafe_decode64(part + ("=" * (-part.length % 4))) rescue "" }.join
    [ member.id.to_s.then { |id| %("a":#{id}) }, member.public_reference, "one@example.test",
      ConsentEvent.contact_hmac("email", "one@example.test") ].each do |secret|
      expect(token).not_to include(secret)
      expect(readable).not_to include(secret)
    end
  end

  it "opts out the address the link was sent to, even after the member changed it" do
    old_link = MarketingUnsubscribe.token_for(member, "email")
    ActiveRecord::Base.transaction do
      ConsentRecorder.opt_out!(account: member, channel: "email", source: "preferences", at: Time.current)
      member.update!(email: "new@example.test", email_verified_at: Time.current)
      ConsentRecorder.opt_in!(account: member, channel: "email", source: "preferences", version: "v1",
                              text: "words", at: Time.current)
    end
    old_hmac = ConsentEvent.contact_hmac("email", "one@example.test")
    new_hmac = ConsentEvent.contact_hmac("email", "new@example.test")
    # Re-subscribe the old address too, so the click has something to change.
    ConsentEvent.create!(channel: "email", action: "opt_in", source: "preferences", contact_hmac: old_hmac,
                         consumer_account_id: member.id, consent_text_version: "v1", consent_text: "words",
                         occurred_at: Time.current)

    post path(old_link)
    expect(response).to have_http_status(:ok)

    expect(ConsentEvent.where(contact_hmac: old_hmac).newest_first.first)
      .to have_attributes(action: "opt_out", source: "unsubscribe_link", consumer_account_id: member.id)
    expect(ConsentEvent.suppressed?("email", old_hmac)).to be(true)
    # The new address is untouched: still on, still sendable.
    expect(ConsentEvent.latest_for_contact("email", new_hmac).action).to eq("opt_in")
    expect(member.reload.email_marketing_opt_in).to be(true)
    expect(MarketingEligibility.allowed?(member, "email")).to be(true)
  end

  [ :opted_out, :closed ].each do |how|
    it "suppresses a shared address again from an old link after another account opted it back in (#{how})" do
      first = create_active_member!(demo_phone(55))
      first.update!(email: "shared@example.test", email_verified_at: Time.current)
      ActiveRecord::Base.transaction do
        ConsentRecorder.opt_in!(account: first, channel: "email", source: "signup", version: "v1", text: "words",
                                at: 3.minutes.ago)
      end
      old_link = MarketingUnsubscribe.token_for(first, "email")
      if how == :closed
        ConsumerAccountClosure.call(account: first, staff_user: staff_with_roles!("owner"), now: 2.minutes.ago)
      else
        ActiveRecord::Base.transaction do
          ConsentRecorder.opt_out!(account: first, channel: "email", source: "preferences", at: 2.minutes.ago)
        end
      end
      second = create_active_member!(demo_phone(56))
      second.update!(email: "shared@example.test", email_verified_at: Time.current)
      ActiveRecord::Base.transaction do
        ConsentRecorder.opt_in!(account: second, channel: "email", source: "preferences", version: "v1",
                                text: "words", at: 1.minute.ago)
      end
      expect(MarketingEligibility.allowed?(second, "email")).to be(true)

      post path(old_link)
      expect(response).to have_http_status(:ok)
      expect(response.body).to include("You’re unsubscribed")

      hmac = ConsentEvent.contact_hmac("email", "shared@example.test")
      expect(ConsentEvent.latest_for_contact("email", hmac))
        .to have_attributes(action: "opt_out", source: "unsubscribe_link", consumer_account_id: first.id)
      expect(ConsentEvent.suppressed?("email", hmac)).to be(true)
      expect(MarketingEligibility.check(second.reload, "email").reason).to eq(:suppressed)

      # A second click changes nothing.
      expect { post path(old_link) }.not_to(change { ConsentEvent.count })
    end
  end

  it "keeps working when SECRET_KEY_BASE changes, and stops when MARKETING_CONSENT_KEY does" do
    token = MarketingUnsubscribe.token_for(member, "email")
    allow(Rails.application).to receive(:key_generator)
      .and_return(ActiveSupport::KeyGenerator.new("another-secret-key-base", iterations: 1))
    expect(MarketingUnsubscribe.resolve(token)&.account).to eq(member)

    stub_env("MARKETING_CONSENT_KEY" => "another-marketing-consent-key-of-32-chars")
    expect(MarketingUnsubscribe.resolve(token)).to be_nil
  end

  describe "rate limits" do
    around do |example|
      original_store = Rack::Attack.cache.store
      Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
      example.run
    ensure
      Rack::Attack.cache.store = original_store
    end

    let(:mail_provider) { { "REMOTE_ADDR" => "198.51.100.25" } }

    it "never limits genuine one-click POSTs from a shared mail-provider IP below the high ceiling" do
      stub_const("Rack::Attack::BASELINE_THROTTLE_LIMIT", 3)
      stub_const("Rack::Attack::UNSUBSCRIBE_INVALID_LIMIT", 3)
      token = MarketingUnsubscribe.token_for(member, "email")
      10.times do
        post path(token), params: "List-Unsubscribe=One-Click", headers: mail_provider
        expect(response).to have_http_status(:ok)
      end
    end

    it "counts a forged token with a trailing slash as a bad token" do
      stub_const("Rack::Attack::UNSUBSCRIBE_INVALID_LIMIT", 2)
      2.times do
        post "#{path('forged-token')}/", headers: mail_provider
        expect(response).to have_http_status(:not_found)
      end
      post "#{path('forged-token')}/", headers: mail_provider
      expect(response).to have_http_status(:too_many_requests)
    end

    it "limits bad tokens tightly per connection" do
      stub_const("Rack::Attack::UNSUBSCRIBE_INVALID_LIMIT", 3)
      3.times do
        post path("forged-token"), headers: mail_provider
        expect(response).to have_http_status(:not_found)
      end
      post path("forged-token"), headers: mail_provider
      expect(response).to have_http_status(:too_many_requests)
      # A trailing slash is the same path: still a bad token, still counted.
      post "#{path('another-forged-token')}/", headers: mail_provider
      expect(response).to have_http_status(:too_many_requests)
      # A genuine link from the same IP still works.
      post path(MarketingUnsubscribe.token_for(member, "email")), headers: mail_provider
      expect(response).to have_http_status(:ok)
    end
  end

  it "changes nothing for a closed account (already suppressed)" do
    token = MarketingUnsubscribe.token_for(member, "email")
    ConsumerAccountClosure.call(account: member, staff_user: staff_with_roles!("owner"))
    before = ConsentEvent.count

    post path(token)
    expect(response).to have_http_status(:ok)
    expect(ConsentEvent.count).to eq(before)
  end

  it "builds the List-Unsubscribe headers for N4" do
    headers = MarketingUnsubscribe.headers(member, base_url: "https://api.example.test/")
    expect(headers.keys).to eq(%w[List-Unsubscribe List-Unsubscribe-Post])
    expect(headers["List-Unsubscribe-Post"]).to eq("List-Unsubscribe=One-Click")
    match = %r{\A<https://api\.example\.test/api/v1/public/unsubscribe/([^>/]+)>\z}.match(headers["List-Unsubscribe"])
    expect(match).to be_present
    expect(MarketingUnsubscribe.resolve(match[1])).to have_attributes(
      account: member, channel: "email", contact_hmac: ConsentEvent.contact_hmac("email", "one@example.test")
    )
    expect { MarketingUnsubscribe.headers(member, base_url: nil) }.to raise_error(ArgumentError)
  end
end

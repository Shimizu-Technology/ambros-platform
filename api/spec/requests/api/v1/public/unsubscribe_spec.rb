require "rails_helper"

# Slice N2: signed one-click unsubscribe links (CAN-SPAM, RFC 8058). No sign-in.
RSpec.describe "Public unsubscribe links", type: :request do
  let(:member) { opted_in!(create_active_member!(demo_phone(51)), email: "one@example.test") }
  let(:other) { opted_in!(create_active_member!(demo_phone(52)), email: "two@example.test") }

  def opted_in!(account, email:)
    account.update!(email: email)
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
    data, digest = token.split("--")
    payload = JSON.parse(Base64.urlsafe_decode64(data))
    expect(payload.dig("_rails", "data")).to eq("a" => member.id, "c" => "email")
    # The same signature over an edited body: another member, or the other channel.
    forged_for = lambda do |changes|
      inner = payload.deep_dup
      inner["_rails"]["data"] = inner["_rails"]["data"].merge(changes)
      "#{Base64.urlsafe_encode64(inner.to_json, padding: false)}--#{digest}"
    end

    [ forged_for.call("a" => other.id), forged_for.call("c" => "sms"), "#{data}--#{'0' * digest.length}",
      token.chop, "nope" ].each do |bad|
      post path(bad)
      expect(response).to have_http_status(:not_found)
      expect(response.body).to include("This link doesn’t work")
      get path(bad)
      expect(response).to have_http_status(:not_found)
    end
    expect(ConsentEvent.where(action: "opt_out")).to be_empty
    expect(MarketingUnsubscribe.token_for(member, "email")).not_to eq(MarketingUnsubscribe.token_for(other, "email"))
    expect(MarketingUnsubscribe.token_for(member, "email")).not_to eq(MarketingUnsubscribe.token_for(member, "sms"))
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
    url = "https://api.example.test/api/v1/public/unsubscribe/#{MarketingUnsubscribe.token_for(member, 'email')}"
    expect(headers).to eq("List-Unsubscribe" => "<#{url}>", "List-Unsubscribe-Post" => "List-Unsubscribe=One-Click")
    expect { MarketingUnsubscribe.headers(member, base_url: nil) }.to raise_error(ArgumentError)
  end
end

require "rails_helper"

# Slice M-Q1 review: a token naming a key the API doesn't have makes it fetch Clerk's key set again,
# but never more than once a minute, so made-up `kid`s can't turn every request into an outbound call.
RSpec.describe ClerkStaffJwtVerifier do
  let(:jwks_url) { "https://clerk.example.test/.well-known/jwks.json" }
  let(:fetches) { [] }
  let(:other_key) { OpenSSL::PKey::RSA.generate(2048) }

  before do
    described_class.custom_jwks_loader = nil
    described_class.reset_cache!
    body = { keys: [ JWT::JWK.new(ClerkJwtHelper.rsa_key, kid: ClerkJwtHelper::TEST_KID).export ] }.to_json
    response = Net::HTTPOK.new("1.1", "200", "OK")
    allow(response).to receive(:body).and_return(body)
    allow_any_instance_of(Net::HTTP).to receive(:get) do
      fetches << Time.current
      response
    end
  end

  after { described_class.reset_cache! }

  def verify(token, audience: nil)
    described_class.verify(token, issuer: ClerkJwtHelper::TEST_ISSUER, audience: audience, jwks_url: jwks_url, allowed_origins: nil)
  end

  def unknown_kid_token
    build_staff_jwt(sub: "user_synthetic", signing_key: other_key, kid: "kid-made-up")
  end

  it "verifies a real token with one fetch of the key set" do
    expect(verify(build_staff_jwt(sub: "user_synthetic")).subject).to eq("user_synthetic")
    expect(fetches.size).to eq(1)
  end

  it "checks the configured audience on a signed staff token" do
    token = build_staff_jwt(sub: "user_synthetic", extra: { "aud" => "staff" })
    expect(verify(token, audience: "staff").subject).to eq("user_synthetic")
    expect { verify(token, audience: "other") }.to raise_error(described_class::VerificationError, /audience/)
  end

  it "rejects a staff token before its validity window" do
    token = build_staff_jwt(sub: "user_synthetic", extra: { "nbf" => 1.minute.from_now.to_i })
    expect { verify(token) }.to raise_error(described_class::VerificationError, /Signature nbf has not been reached/)
  end

  it "rejects a signed string nbf even when it represents a past time (GHSA-gp6v-qjfx-hrxc)" do
    # JWT.encode rejects non-numeric dates before the verifier can see them.
    header = { alg: "RS256", kid: ClerkJwtHelper::TEST_KID }
    claims = { sub: "user_synthetic", iss: ClerkJwtHelper::TEST_ISSUER, iat: Time.current.to_i, exp: 1.hour.from_now.to_i, nbf: "0" }
    input = [ header, claims ].map { |part| Base64.urlsafe_encode64(part.to_json, padding: false) }.join(".")
    signature = ClerkJwtHelper.rsa_key.sign("SHA256", input)
    token = "#{input}.#{Base64.urlsafe_encode64(signature, padding: false)}"

    expect { verify(token) }.to raise_error(described_class::VerificationError, /nbf claim must be a finite Numeric value/)
  end

  it "rejects an unsigned staff token with a known key id" do
    claims = JWT.decode(build_staff_jwt(sub: "user_synthetic"), nil, false).first
    token = JWT.encode(claims, nil, "none", { kid: ClerkJwtHelper::TEST_KID })
    expect { verify(token) }.to raise_error(described_class::VerificationError, /Expected a different algorithm/)
    expect(fetches).to be_empty
  end

  it "doesn't fetch again for made-up key ids within a minute of the last fetch" do
    verify(build_staff_jwt(sub: "user_synthetic"))

    5.times do
      expect { verify(unknown_kid_token) }.to raise_error(described_class::VerificationError)
    end

    expect(fetches.size).to eq(1)
  end

  it "fetches again for an unknown key once a minute has passed (Clerk may have rotated keys)" do
    verify(build_staff_jwt(sub: "user_synthetic"))

    travel 61.seconds do
      expect { verify(unknown_kid_token) }.to raise_error(described_class::VerificationError)
    end

    expect(fetches.size).to eq(2)
  end

  it "says an expired token has expired (a separate error, so it isn't counted as a guess)" do
    verify(build_staff_jwt(sub: "user_synthetic"))
    expired = build_staff_jwt(sub: "user_synthetic", iat: 2.hours.ago.to_i, exp: 1.hour.ago.to_i)
    expect { verify(expired) }.to raise_error(described_class::TokenExpiredError)
  end

  it "reports an outage at Clerk as unavailable, not as a bad token" do
    described_class.reset_cache!
    failing = Net::HTTPBadGateway.new("1.1", "502", "Bad Gateway")
    allow_any_instance_of(Net::HTTP).to receive(:get).and_return(failing)
    expect { verify(build_staff_jwt(sub: "user_synthetic")) }
      .to raise_error(described_class::JwksUnavailableError, /HTTP 502/)

    allow_any_instance_of(Net::HTTP).to receive(:get).and_raise(Timeout::Error)
    expect { verify(build_staff_jwt(sub: "user_synthetic")) }
      .to raise_error(described_class::JwksUnavailableError)
  end

  describe "a Clerk outage" do
    def fail_fetches_with(response_or_error)
      allow_any_instance_of(Net::HTTP).to receive(:get) do
        fetches << Time.current
        raise response_or_error if response_or_error.is_a?(Class) || response_or_error.is_a?(Exception)

        response_or_error
      end
    end

    it "keeps the last good keys for up to 30 minutes, so real tokens still verify" do
      verify(build_staff_jwt(sub: "user_synthetic"))
      fail_fetches_with(Net::HTTPBadGateway.new("1.1", "502", "Bad Gateway"))

      travel 10.minutes do
        expect(verify(build_staff_jwt(sub: "user_synthetic")).subject).to eq("user_synthetic")
      end
      travel 31.minutes do
        expect { verify(build_staff_jwt(sub: "user_synthetic")) }
          .to raise_error(described_class::JwksUnavailableError)
      end
    end

    it "tries Clerk once, then fails fast for 30 seconds instead of each request waiting on it" do
      fail_fetches_with(Timeout::Error)

      3.times do
        expect { verify(build_staff_jwt(sub: "user_synthetic")) }
          .to raise_error(described_class::JwksUnavailableError)
      end
      expect(fetches.size).to eq(1)

      travel 31.seconds do
        expect { verify(build_staff_jwt(sub: "user_synthetic")) }
          .to raise_error(described_class::JwksUnavailableError)
      end
      expect(fetches.size).to eq(2)
    end

    it "says a token signed with a rotated key can't be checked (503), not that it's bad, when the refresh fails" do
      verify(build_staff_jwt(sub: "user_synthetic"))
      rotated = build_staff_jwt(sub: "user_synthetic", signing_key: other_key, kid: "kid-rotated")
      fail_fetches_with(Net::HTTPBadGateway.new("1.1", "502", "Bad Gateway"))

      travel 61.seconds do
        expect { verify(rotated) }.to raise_error(described_class::JwksUnavailableError)
        # Real tokens with the old key still work from the kept keys.
        expect(verify(build_staff_jwt(sub: "user_synthetic")).subject).to eq("user_synthetic")
      end
    end

    it "treats a reply that isn't even HTTP as an outage" do
      fail_fetches_with(Net::HTTPBadResponse)
      expect { verify(build_staff_jwt(sub: "user_synthetic")) }
        .to raise_error(described_class::JwksUnavailableError)
    end

    it "treats a network that can't be reached as an outage" do
      fail_fetches_with(Errno::ENETUNREACH)
      expect { verify(build_staff_jwt(sub: "user_synthetic")) }
        .to raise_error(described_class::JwksUnavailableError)
    end
  end
end

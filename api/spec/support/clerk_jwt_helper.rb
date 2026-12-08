require "openssl"
require "jwt"

module ClerkJwtHelper
  TEST_ISSUER = "https://clerk.ambros.example.test"
  TEST_KID = "test-staff-key-1"

  def self.rsa_key
    @rsa_key ||= OpenSSL::PKey::RSA.generate(2048)
  end

  def self.jwk_set
    @jwk_set ||= JWT::JWK::Set.new(JWT::JWK.new(rsa_key, { kid: TEST_KID, use: "sig", alg: "RS256" }))
  end

  def configure_test_clerk_jwks!
    ClerkStaffJwtVerifier.custom_jwks_loader = -> { ClerkJwtHelper.jwk_set }
    allow(ENV).to receive(:[]).and_call_original
    allow(ENV).to receive(:[]).with("CLERK_ISSUER").and_return(TEST_ISSUER)
    allow(ENV).to receive(:[]).with("CLERK_STAFF_AUDIENCE").and_return(nil)
  end

  def build_staff_jwt(sub:, email: nil, mfa: false, fva: nil, amr: nil, lane: nil, iss: TEST_ISSUER, exp: 1.hour.from_now.to_i, extra: {})
    payload = {
      "sub" => sub,
      "iss" => iss,
      "iat" => Time.current.to_i,
      "exp" => exp
    }
    payload["email"] = email if email
    payload["fva"] = fva if fva
    payload["amr"] = amr if amr
    payload["mfa_verified"] = true if mfa
    payload["lane"] = lane if lane
    payload.merge!(extra)

    JWT.encode(payload, ClerkJwtHelper.rsa_key, "RS256", { kid: TEST_KID })
  end

  def auth_headers(token)
    { "Authorization" => "Bearer #{token}" }
  end
end

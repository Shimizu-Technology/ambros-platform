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
    allow(ENV).to receive(:[]).with("ALLOWED_ORIGINS").and_return(nil)
  end

  def build_staff_jwt(sub:, email: nil, email_verified: nil, mfa: false, fva: nil, amr: nil, lane: nil,
                      iss: TEST_ISSUER, exp: 1.hour.from_now.to_i, iat: Time.current.to_i,
                      signing_key: ClerkJwtHelper.rsa_key, kid: TEST_KID, extra: {})
    payload = {
      "sub" => sub,
      "iss" => iss
    }
    payload["iat"] = iat unless iat.nil?
    payload["exp"] = exp unless exp.nil?
    payload["email"] = email if email
    payload["email_verified"] = email_verified unless email_verified.nil?
    payload["fva"] = fva if fva
    payload["amr"] = amr if amr
    payload["mfa_verified"] = true if mfa
    payload["lane"] = lane if lane
    payload.merge!(extra)

    JWT.encode(payload, signing_key, "RS256", { kid: kid })
  end

  def auth_headers(token)
    { "Authorization" => "Bearer #{token}" }
  end
end

require "rails_helper"

# Slice N2: consent_events is append-only in the database, like the points ledger.
RSpec.describe ConsentEvent do
  let(:hmac) { described_class.contact_hmac("sms", demo_phone(42)) }

  def opt_out!(**attrs)
    described_class.create!({ channel: "sms", action: "opt_out", source: "preferences", contact_hmac: hmac,
                              occurred_at: Time.current }.merge(attrs))
  end

  describe "append-only enforcement" do
    let(:connection) { described_class.connection }

    def savepoint(&block)
      ActiveRecord::Base.transaction(requires_new: true, &block)
    end

    def set_marker(environment)
      PlatformRuntimeMarker.delete_all
      PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: environment) if environment
    end

    it "refuses UPDATE in every environment, even with the purge window open" do
      event = opt_out!
      set_marker("test")
      expect do
        savepoint do
          described_class.allow_purge_in_current_transaction!
          connection.execute("UPDATE consent_events SET source = 'staff' WHERE id = #{event.id}")
        end
      end.to raise_error(ActiveRecord::StatementInvalid, /append-only; UPDATE operations are forbidden/)
      expect { event.update!(source: "staff") }.to raise_error(ActiveRecord::ReadOnlyRecord)
    end

    it "refuses DELETE and TRUNCATE outside the purge window" do
      event = opt_out!
      set_marker("test")
      expect { savepoint { connection.execute("DELETE FROM consent_events") } }
        .to raise_error(ActiveRecord::StatementInvalid, /append-only; DELETE operations are forbidden/)
      expect { savepoint { connection.execute("TRUNCATE consent_events") } }
        .to raise_error(ActiveRecord::StatementInvalid, /append-only; TRUNCATE operations are forbidden/)
      expect { event.destroy! }.to raise_error(ActiveRecord::ReadOnlyRecord)
      expect(described_class.exists?(event.id)).to be(true)
    end

    it "refuses DELETE on a production database (or one with no marker) even inside the window" do
      opt_out!
      [ nil, "production" ].each do |environment|
        set_marker(environment)
        expect do
          savepoint do
            # Set by hand: the model's own refusal (below) would stop this before the trigger.
            connection.execute("SET LOCAL #{described_class::PURGE_SETTING} = 'on'")
            connection.execute("DELETE FROM consent_events")
          end
        end.to raise_error(ActiveRecord::StatementInvalid, /platform_environment=#{environment || 'unset'}/)
      end
    end

    it "refuses to open the purge window when PLATFORM_MODE or the database marker says production (p2.08)" do
      event = opt_out!
      [ [ "test", { "PLATFORM_MODE" => "production" } ], [ "production", { "PLATFORM_MODE" => "preview" } ] ].each do |marker, env|
        set_marker(marker)
        expect do
          savepoint do
            described_class.allow_purge_in_current_transaction!(env: env)
            described_class.delete_all
          end
        end.to raise_error(PlatformMode::ProductionRefusalError)
      end
      expect(described_class.exists?(event.id)).to be(true)
    end

    it "lets spec cleanup delete inside the window on a test database" do
      event = opt_out!
      set_marker("test")
      savepoint do
        described_class.allow_purge_in_current_transaction!
        described_class.where(id: event.id).delete_all
      end
      expect(described_class.exists?(event.id)).to be(false)
    end

    it "keeps an opt-in with blank wording or a bad hash out of the table" do
      [ [ "' '", "'words'", "'#{'a' * 64}'" ], [ "'v1'", "'   '", "'#{'a' * 64}'" ], [ "'v1'", "'words'", "'nothex'" ] ]
        .each do |version, text, sha|
          expect do
            savepoint do
              connection.execute(<<~SQL)
                INSERT INTO consent_events (channel, action, source, contact_hmac, consent_text_version, consent_text,
                                            consent_text_sha256, occurred_at)
                VALUES ('sms', 'opt_in', 'signup', '#{hmac}', #{version}, #{text}, #{sha}, now())
              SQL
            end
          end.to raise_error(ActiveRecord::StatementInvalid, /consent_events_opt_in_wording_not_blank/)
        end
    end

    it "keeps an opt-in without its wording out of the table" do
      expect do
        savepoint do
          connection.execute(<<~SQL)
            INSERT INTO consent_events (channel, action, source, contact_hmac, occurred_at)
            VALUES ('sms', 'opt_in', 'signup', '#{hmac}', now())
          SQL
        end
      end.to raise_error(ActiveRecord::StatementInvalid, /consent_events_opt_in_has_wording/)
    end
  end

  describe "contact HMACs" do
    it "keys contacts under MARKETING_CONSENT_KEY, not SECRET_KEY_BASE or the phone-throttle digest" do
      expect(hmac).not_to eq(ConsumerPhone.digest(demo_phone(42)))
      expect(hmac).to match(/\A\h{64}\z/)
      # Another SECRET_KEY_BASE changes nothing; another MARKETING_CONSENT_KEY changes everything.
      allow(Rails.application).to receive(:key_generator)
        .and_return(ActiveSupport::KeyGenerator.new("another-secret-key-base", iterations: 1))
      expect(described_class.contact_hmac("sms", demo_phone(42))).to eq(hmac)
      stub_env("MARKETING_CONSENT_KEY" => "another-marketing-consent-key-of-32-chars")
      expect(described_class.contact_hmac("sms", demo_phone(42))).not_to eq(hmac)
    end

    it "keys an email by its trimmed, lowercased form, apart from phones" do
      expect(described_class.contact_hmac("email", " Member@Example.TEST "))
        .to eq(described_class.contact_hmac("email", "member@example.test"))
      expect(described_class.contact_hmac("email", "member@example.test")).not_to include("member")
      expect(described_class.contact_hmac("email", "")).to be_nil
    end
  end

  describe ".suppressed_hmacs" do
    it "lists each contact whose newest event is an opt-out" do
      other = described_class.contact_hmac("sms", demo_phone(43))
      text = "words"
      opt_out!(occurred_at: 2.days.ago)
      described_class.create!(channel: "sms", action: "opt_in", source: "preferences", contact_hmac: hmac,
                              consent_text_version: "v", consent_text: text, occurred_at: 1.day.ago)
      opt_out!(contact_hmac: other)

      expect(described_class.suppressed_hmacs("sms")).to eq([ other ])
      expect(described_class.suppressed?("sms", other)).to be(true)
      expect(described_class.suppressed?("sms", hmac)).to be(false)
      expect(described_class.suppressed_hmacs("email")).to eq([])
    end
  end
end

require "rails_helper"

# Slice N2 review: ConsentRecorder's guards, and the database checks behind the account flags.
RSpec.describe ConsentRecorder do
  def savepoint(&block)
    ActiveRecord::Base.transaction(requires_new: true, &block)
  end

  it "refuses to write outside the caller's transaction" do
    account = create_active_member!(demo_phone(61))
    allow(ActiveRecord::Base.connection).to receive(:transaction_open?).and_return(false)
    expect { described_class.opt_out!(account: account, channel: "sms", source: "preferences", at: Time.current) }
      .to raise_error(ArgumentError, /transaction/)
    expect do
      described_class.opt_in!(account: account, channel: "sms", source: "preferences", version: "v1", text: "words",
                              at: Time.current)
    end.to raise_error(ArgumentError, /transaction/)
    expect { described_class.record_signup!(account: account, at: Time.current) }
      .to raise_error(ArgumentError, /transaction/)
  end

  it "writes each account's own opt-out for a shared email, even when another account already opted it out" do
    first = create_active_member!(demo_phone(62)).tap { |a| a.update!(email: "shared@example.test") }
    second = create_active_member!(demo_phone(63)).tap { |a| a.update!(email: "shared@example.test") }
    ActiveRecord::Base.transaction do
      described_class.opt_in!(account: second, channel: "email", source: "signup", version: "v1", text: "words",
                              at: 2.minutes.ago)
      described_class.opt_out!(account: first, channel: "email", source: "preferences", at: 1.minute.ago)
      expect(described_class.opt_out!(account: second, channel: "email", source: "preferences", at: Time.current))
        .to be(true)
      # A second identical opt-out for the same account is still a no-op.
      expect(described_class.opt_out!(account: second, channel: "email", source: "preferences", at: Time.current))
        .to be(false)
    end
    rows = ConsentEvent.where(channel: "email", action: "opt_out").pluck(:consumer_account_id)
    expect(rows).to contain_exactly(first.id, second.id)
    expect(second.reload.email_marketing_opt_in).to be(false)
  end

  describe "database checks on the account flags" do
    let(:account) { create_active_member!(demo_phone(64)) }

    it "refuses marketing emails on without a consent time" do
      expect { savepoint { account.update_columns(email_marketing_opt_in: true, email_consent_at: nil) } }
        .to raise_error(ActiveRecord::StatementInvalid, /consumer_accounts_email_opt_in_requires_consent_at/)
    end

    it "refuses a closed account with marketing emails on" do
      expect do
        savepoint do
          account.update_columns(status: "closed", phone_e164: nil, email: nil, closed_at: Time.current,
                                 anonymized_at: Time.current, email_marketing_opt_in: true,
                                 email_consent_at: Time.current)
        end
      end.to raise_error(ActiveRecord::StatementInvalid, /consumer_accounts_closed_is_anonymized/)
    end
  end
end

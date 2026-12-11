require "rails_helper"

# Database-level guarantees for Rewards QR batches, codes and the points ledger. Raw SQL is used
# where the point is that the database refuses even when the model is bypassed.
RSpec.describe "Rewards QR and ledger database constraints" do
  let(:connection) { ActiveRecord::Base.connection }
  let(:brand) { reward_brand }
  let(:tobacco_brand) { reward_brand(slug: "spec-tobacco-co", category_slug: "tobacco") }

  def savepoint(&block)
    ActiveRecord::Base.transaction(requires_new: true, &block)
  end

  def insert_batch_sql(brand_id)
    <<~SQL
      INSERT INTO reward_qr_batches (public_reference, label, brand_id, points_value, codes_count, expires_at,
                                     pdf_generated_at, created_at, updated_at)
      VALUES ('QRB-RAWSQL01', 'Raw', #{Integer(brand_id)}, 10, 3, now() + interval '1 day', now(), now(), now())
    SQL
  end

  describe "tobacco block on reward_qr_batches" do
    it "refuses a tobacco-category brand at the database even when the model is bypassed" do
      expect { savepoint { connection.execute(insert_batch_sql(tobacco_brand.id)) } }
        .to raise_error(ActiveRecord::StatementInvalid, /reward_qr_batches cannot reference a tobacco brand/)
    end

    it "refuses moving an existing batch onto a tobacco brand" do
      batch, = create_qr_batch!(brand: brand)
      expect { savepoint { batch.update_columns(brand_id: tobacco_brand.id) } }
        .to raise_error(ActiveRecord::StatementInvalid, /cannot reference a tobacco brand/)
    end

    it "refuses it in the model too, with a validation error" do
      batch = RewardQrBatch.new(brand: tobacco_brand, label: "x", points_value: 5, codes_count: 3,
                                expires_at: 1.day.from_now, pdf_generated_at: Time.current)
      expect(batch).not_to be_valid
      expect(batch.errors[:brand_id].join).to include("tobacco")
    end
  end

  describe "reclassification guard" do
    before { create_qr_batch!(brand: brand) }

    it "refuses moving a referenced brand into the tobacco category at the database" do
      tobacco_category = reward_category("tobacco")
      expect do
        savepoint do
          connection.execute("UPDATE brands SET brand_category_id = #{tobacco_category.id}, is_tobacco_corporate_only = true " \
                             "WHERE id = #{brand.id}")
        end
      end.to raise_error(ActiveRecord::StatementInvalid, /referenced by reward_qr_batches and cannot be reclassified as tobacco/)
    end

    it "refuses flagging a referenced brand tobacco corporate-only" do
      expect { savepoint { brand.update_columns(is_tobacco_corporate_only: true) } }
        .to raise_error(ActiveRecord::StatementInvalid, /cannot be reclassified as tobacco/)
    end

    it "refuses renaming the referenced brand's category to tobacco" do
      # The guard is a BEFORE UPDATE trigger, so it refuses before the unique slug index is checked.
      expect { savepoint { brand.brand_category.update_columns(slug: "tobacco", regulated_category: true) } }
        .to raise_error(ActiveRecord::StatementInvalid, /cannot become tobacco/)
    end

    it "gives the model a validation error before the database is reached" do
      brand.brand_category = reward_category("tobacco")
      brand.is_tobacco_corporate_only = true
      expect(brand).not_to be_valid
      expect(brand.errors[:brand_category_id].join).to include("Rewards QR batches")
    end

    it "still lets an unreferenced brand move to tobacco" do
      other = reward_brand(slug: "spec-unreferenced")
      other.update!(brand_category: reward_category("tobacco"), is_tobacco_corporate_only: true)
      expect(other.reload.brand_category.slug).to eq("tobacco")
    end
  end

  describe "HMAC-only code storage" do
    it "accepts only a 64-hex digest in code_hmac_hash, never a raw token" do
      batch, = create_qr_batch!(brand: brand)
      raw = RewardQrToken.generate
      expect do
        savepoint do
          connection.execute("INSERT INTO reward_qr_codes (reward_qr_batch_id, serial, code_hmac_hash, created_at, updated_at) " \
                             "VALUES (#{batch.id}, 99, '#{raw}', now(), now())")
        end
      end.to raise_error(ActiveRecord::StatementInvalid, /reward_qr_codes_hmac_hash_only/)
    end

    it "keys the digest with REWARD_QR_HMAC_KEY (a plain SHA-256 of the token doesn't match)" do
      token = RewardQrToken.generate
      expect(RewardQrToken.digest(token)).to eq(OpenSSL::HMAC.hexdigest("SHA256", RewardQrToken.key, token))
      expect(RewardQrToken.digest(token)).not_to eq(Digest::SHA256.hexdigest(token))

      stub_env("REWARD_QR_HMAC_KEY" => "x" * 40)
      expect(RewardQrToken.digest(token)).to eq(OpenSSL::HMAC.hexdigest("SHA256", "x" * 40, token))
    end

    it "never lets a claim be undone or moved to another member" do
      _batch, tokens = create_qr_batch!(brand: brand)
      first = create_active_member!(demo_phone(1))
      second = create_active_member!(demo_phone(2))
      RewardQrClaim.call(account: first, raw_code: tokens[0])
      code = RewardQrCode.find_by_token(tokens[0])

      expect { savepoint { code.update_columns(claimed_at: nil, claimed_by_consumer_id: nil) } }
        .to raise_error(ActiveRecord::StatementInvalid, /cannot be unclaimed or reassigned/)
      expect { savepoint { code.update_columns(claimed_by_consumer_id: second.id) } }
        .to raise_error(ActiveRecord::StatementInvalid, /cannot be unclaimed or reassigned/)
      expect { savepoint { code.update_columns(code_hmac_hash: "0" * 64) } }
        .to raise_error(ActiveRecord::StatementInvalid, /identity columns are immutable/)
    end

    describe "preview purge reset of a claimed card" do
      let!(:code) do
        _batch, tokens = create_qr_batch!(brand: brand)
        RewardQrClaim.call(account: create_active_member!(demo_phone(1)), raw_code: tokens[0])
        RewardQrCode.find_by_token(tokens[0])
      end

      # The marker lives only inside this savepoint (preview and production markers can't be
      # deleted afterwards), and the reset is rolled back either way. The window is opened by hand
      # so the trigger itself is what refuses (the model refuses earlier on production: see
      # "reward_ledger_entries append-only").
      def reset_in_window(environment)
        savepoint do
          PlatformRuntimeMarker.delete_all
          PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: environment) if environment
          connection.execute("SET LOCAL #{RewardLedgerEntry::PURGE_SETTING} = 'on'")
          code.update_columns(claimed_by_consumer_id: nil, claimed_at: nil)
          raise ActiveRecord::Rollback
        end
      end

      it "is allowed inside the purge window on a preview, development or test database" do
        %w[preview development test].each do |environment|
          expect { reset_in_window(environment) }.not_to raise_error
        end
      end

      it "is refused on a production database or one with no marker, even inside the window" do
        [ nil, "production" ].each do |environment|
          expect { reset_in_window(environment) }
            .to raise_error(ActiveRecord::StatementInvalid, /cannot be unclaimed or reassigned/)
        end
      end

      it "refuses clearing only claimed_by_consumer_id while the member's account still exists" do
        expect { savepoint { code.update_columns(claimed_by_consumer_id: nil) } }
          .to raise_error(ActiveRecord::StatementInvalid, /cannot be unclaimed or reassigned/)
        # ...even inside the purge window: only a full reset (both columns) is a purge operation.
        expect do
          savepoint do
            PlatformRuntimeMarker.delete_all
            PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "preview")
            RewardLedgerEntry.allow_purge_in_current_transaction!
            code.update_columns(claimed_by_consumer_id: nil)
          end
        end.to raise_error(ActiveRecord::StatementInvalid, /cannot be unclaimed or reassigned/)
        expect(code.reload.claimed_by_consumer_id).to be_present
      end

      it "can't be fooled into a direct claimant clear by a session's temp consumer_accounts" do
        savepoint do
          # An empty temp table that an unqualified consumer_accounts would resolve to.
          connection.execute("CREATE TEMP TABLE consumer_accounts (id bigint)")
          expect(connection.select_value("SELECT count(*) FROM consumer_accounts").to_i).to eq(0)

          expect { savepoint { connection.execute("UPDATE public.reward_qr_codes SET claimed_by_consumer_id = NULL WHERE id = #{code.id}") } }
            .to raise_error(ActiveRecord::StatementInvalid, /cannot be unclaimed or reassigned/)
          raise ActiveRecord::Rollback
        end
        expect(code.reload.claimed_by_consumer_id).to be_present
      end

      it "doesn't let a temp table shadow the tobacco checks either" do
        tobacco_id = tobacco_brand.id
        savepoint do
          # Temp copies that would make the tobacco brand look like a plain beer brand.
          connection.execute("CREATE TEMP TABLE brand_categories (id bigint, slug text)")
          connection.execute("CREATE TEMP TABLE brands (id bigint, brand_category_id bigint, is_tobacco_corporate_only boolean)")
          connection.execute("INSERT INTO brands VALUES (#{tobacco_id}, 1, false)")
          connection.execute("INSERT INTO brand_categories VALUES (1, 'beer')")
          expect do
            savepoint do
              connection.execute(<<~SQL)
                INSERT INTO public.reward_qr_batches (public_reference, label, brand_id, points_value, codes_count,
                  expires_at, pdf_generated_at, created_at, updated_at)
                VALUES ('QRB-TEMPSHAD', 'x', #{tobacco_id}, 10, 3, now() + interval '1 day', now(), now(), now())
              SQL
            end
          end.to raise_error(ActiveRecord::StatementInvalid, /cannot reference a tobacco brand/)
          raise ActiveRecord::Rollback
        end
      end

      it "lets the FK's SET NULL clear the claimant when the account row is really deleted (claimed_at stays)" do
        member_id = code.claimed_by_consumer_id
        savepoint do
          PlatformRuntimeMarker.delete_all
          PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "preview")
          RewardLedgerEntry.allow_purge_in_current_transaction!
          RewardLedgerEntry.where(consumer_account_id: member_id).delete_all
          ConsumerAccount.where(id: member_id).delete_all

          expect(code.reload).to have_attributes(claimed_by_consumer_id: nil, claimed_at: be_present)
          raise ActiveRecord::Rollback
        end
      end

      it "only resets both columns: moving the claim to someone else stays refused inside the window" do
        PlatformRuntimeMarker.delete_all
        PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "preview")
        other = create_active_member!(demo_phone(2))
        expect do
          savepoint do
            RewardLedgerEntry.allow_purge_in_current_transaction!
            code.update_columns(claimed_by_consumer_id: other.id)
          end
        end.to raise_error(ActiveRecord::StatementInvalid, /cannot be unclaimed or reassigned/)
        expect do
          savepoint do
            RewardLedgerEntry.allow_purge_in_current_transaction!
            code.update_columns(claimed_at: nil)
          end
        end.to raise_error(ActiveRecord::StatementInvalid)
      end
    end
  end

  describe "reward_ledger_entries append-only" do
    let(:member) { create_active_member!(demo_phone(1)) }
    let!(:entry) do
      _batch, tokens = create_qr_batch!(brand: brand)
      RewardQrClaim.call(account: member, raw_code: tokens[0])
      RewardLedgerEntry.sole
    end

    def set_marker(environment)
      PlatformRuntimeMarker.delete_all
      PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: environment)
    end

    it "refuses UPDATE in every environment, even with the purge setting on" do
      set_marker("preview")
      expect do
        savepoint do
          RewardLedgerEntry.allow_purge_in_current_transaction!
          connection.execute("UPDATE reward_ledger_entries SET delta_points = 999 WHERE id = #{entry.id}")
        end
      end.to raise_error(ActiveRecord::StatementInvalid, /append-only; UPDATE operations are forbidden/)
      expect { entry.update!(reason: "x") }.to raise_error(ActiveRecord::ReadOnlyRecord)
    end

    it "refuses DELETE and TRUNCATE without the purge setting" do
      set_marker("preview")
      expect { savepoint { connection.execute("DELETE FROM reward_ledger_entries") } }
        .to raise_error(ActiveRecord::StatementInvalid, /append-only; DELETE operations are forbidden/)
      # Since p2.06 reward_redemptions.refunded_ledger_entry_id references the ledger, so a bare
      # TRUNCATE is refused by that foreign key first; truncating both reaches the trigger.
      expect { savepoint { connection.execute("TRUNCATE reward_ledger_entries") } }
        .to raise_error(ActiveRecord::StatementInvalid)
      expect { savepoint { connection.execute("TRUNCATE reward_ledger_entries, reward_redemptions, reward_drawing_winners") } }
        .to raise_error(ActiveRecord::StatementInvalid, /append-only; TRUNCATE operations are forbidden/)
      expect { entry.destroy! }.to raise_error(ActiveRecord::ReadOnlyRecord)
    end

    it "refuses DELETE on a production database (or one with no marker) even with the purge setting" do
      [ nil, "production" ].each do |environment|
        PlatformRuntimeMarker.delete_all
        PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: environment) if environment
        expect do
          savepoint do
            # Set by hand: the model's own refusal (below) would stop this before the trigger.
            connection.execute("SET LOCAL #{RewardLedgerEntry::PURGE_SETTING} = 'on'")
            connection.execute("DELETE FROM reward_ledger_entries")
          end
        end.to raise_error(ActiveRecord::StatementInvalid, /platform_environment=#{environment || 'unset'}/)
      end
      expect(RewardLedgerEntry.exists?(entry.id)).to be(true)
    end

    # p2.08: direct deletion is refused before the window opens when either the process or the
    # database says production. The trigger can't see PLATFORM_MODE, so this is the only layer
    # for a production process pointed at a non-production database.
    it "refuses to open the purge window when PLATFORM_MODE=production, even on a test database" do
      set_marker("test")
      expect do
        savepoint do
          RewardLedgerEntry.allow_purge_in_current_transaction!(env: { "PLATFORM_MODE" => "production" })
          RewardLedgerEntry.delete_all
        end
      end.to raise_error(PlatformMode::ProductionRefusalError, /reward_ledger_entries purge/)
      expect(RewardLedgerEntry.exists?(entry.id)).to be(true)
    end

    it "refuses to open the purge window on a production database, whatever PLATFORM_MODE says" do
      set_marker("production")
      [ {}, { "PLATFORM_MODE" => "preview" } ].each do |env|
        expect do
          savepoint do
            RewardLedgerEntry.allow_purge_in_current_transaction!(env: env)
            RewardLedgerEntry.delete_all
          end
        end.to raise_error(PlatformMode::ProductionRefusalError, /platform_runtime_markers="production"/)
      end
      expect(RewardLedgerEntry.exists?(entry.id)).to be(true)
    end

    it "can't be opened by a session's temp platform_runtime_markers on a production database" do
      savepoint do
        PlatformRuntimeMarker.delete_all
        PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "production")
        # In this session an unqualified platform_runtime_markers now resolves to the temp table.
        connection.execute("CREATE TEMP TABLE platform_runtime_markers (platform_environment text)")
        connection.execute("INSERT INTO platform_runtime_markers VALUES ('preview')")
        expect(connection.select_value("SELECT platform_environment FROM platform_runtime_markers")).to eq("preview")
        connection.execute("SET LOCAL #{RewardLedgerEntry::PURGE_SETTING} = 'on'")

        expect { savepoint { connection.execute("DELETE FROM public.reward_ledger_entries") } }
          .to raise_error(ActiveRecord::StatementInvalid, /append-only; DELETE operations are forbidden \(platform_environment=production\)/)
        expect { savepoint { connection.execute("UPDATE public.reward_qr_codes SET claimed_by_consumer_id = NULL, claimed_at = NULL WHERE id = #{entry.reward_qr_code_id}") } }
          .to raise_error(ActiveRecord::StatementInvalid, /cannot be unclaimed or reassigned/)
        raise ActiveRecord::Rollback
      end
      expect(RewardLedgerEntry.exists?(entry.id)).to be(true)
    end

    it "lets the preview purge window delete rows for that transaction only" do
      set_marker("preview")
      savepoint do
        RewardLedgerEntry.allow_purge_in_current_transaction!
        expect(RewardLedgerEntry.delete_all).to eq(1)
        raise ActiveRecord::Rollback
      end
      expect { savepoint { connection.execute("DELETE FROM reward_ledger_entries") } }
        .to raise_error(ActiveRecord::StatementInvalid, /append-only/)
    end

    it "enforces one ledger entry per QR code and unique idempotency keys" do
      expect do
        savepoint do
          RewardLedgerEntry.create!(consumer_account: member, entry_kind: "qr_claim", delta_points: 5,
                                    idempotency_key: "other-key", reward_qr_code_id: entry.reward_qr_code_id, reason: "dup")
        end
      end.to raise_error(ActiveRecord::RecordNotUnique, /index_reward_ledger_entries_one_per_qr_code/)

      # A different, unclaimed code, so only the idempotency-key index can refuse this one.
      other_code_id = RewardQrCode.where(claimed_at: nil).where.not(id: entry.reward_qr_code_id).pick(:id)
      expect(other_code_id).to be_present
      expect do
        savepoint do
          RewardLedgerEntry.create!(consumer_account: member, entry_kind: "qr_claim", delta_points: 5,
                                    idempotency_key: entry.idempotency_key, reward_qr_code_id: other_code_id, reason: "dup")
        end
      end.to raise_error(ActiveRecord::RecordNotUnique, /index_reward_ledger_entries_on_idempotency_key/)
    end

    it "keeps entries when the account is closed and blocks deleting the account" do
      ConsumerAccountClosure.call(account: member)
      expect(member.reload).to be_closed
      expect(RewardLedgerEntry.where(consumer_account_id: member.id).count).to eq(1)
      expect { savepoint { connection.execute("DELETE FROM consumer_accounts WHERE id = #{member.id}") } }
        .to raise_error(ActiveRecord::InvalidForeignKey)
    end
  end
end

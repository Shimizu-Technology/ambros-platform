require "rails_helper"
require Rails.root.join("db/migrate/20261211250000_add_print_runs_to_reward_qr_batches")
require Rails.root.join("db/migrate/20261211250200_remove_qr_batches_from_read_only_role")

# Slice Q6. DDL in Postgres is transactional, so down then up runs inside the example's transaction
# and rolls back with it. Batches made before Q6 handed their PDF over at creation, so they must
# read "downloaded" (never offering a file that doesn't exist), and so must any batch the old code
# makes during the deploy (the column default); batches this code makes start queued.
RSpec.describe AddPrintRunsToRewardQrBatches do
  def migrate(direction)
    ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
    RewardQrBatch.reset_column_information
  end

  # Reloads after migrate(:up) prepare statements against the temporary column order.
  # Reset again before rollback so neither those plans nor the model's columns leak.
  after { RewardQrBatch.reset_column_information }

  it "marks existing batches downloaded, queues new ones, and allows up to 5,000 cards" do
    brand = reward_brand
    migrate(:down)
    ActiveRecord::Base.connection.execute(<<~SQL.squish)
      INSERT INTO reward_qr_batches (public_reference, label, brand_id, points_value, codes_count, expires_at,
                                     pdf_generated_at, created_at, updated_at)
      VALUES ('QRB-OLD00001', 'Old demo', #{brand.id}, 10, 5, now() + interval '30 days', now(), now(), now())
    SQL
    migrate(:up)

    old = RewardQrBatch.find_by!(public_reference: "QRB-OLD00001")
    expect(old).to have_attributes(print_status: "downloaded", print_format: "pdf", print_storage_key: nil, note: nil)
    fresh = RewardQrBatch.create!(brand: brand, label: "New run", points_value: 10, codes_count: 5_000,
                                  print_format: "csv", expires_at: 30.days.from_now)
    expect(fresh.reload.print_status).to eq("queued")
    expect(fresh.pdf_generated_at).to be_nil

    # What the old code's INSERT gets mid-deploy: the column default.
    ActiveRecord::Base.connection.execute(<<~SQL.squish)
      INSERT INTO reward_qr_batches (public_reference, label, brand_id, points_value, codes_count, expires_at,
                                     pdf_generated_at, created_at, updated_at)
      VALUES ('QRB-OLD00002', 'Mid-deploy demo', #{brand.id}, 10, 5, now() + interval '30 days', now(), now(), now())
    SQL
    expect(RewardQrBatch.find_by!(public_reference: "QRB-OLD00002").print_status).to eq("downloaded")
  end

  it "refuses a ready file without its key, and a key on a file that was never built" do
    batch, = create_qr_batch!
    attempt = ->(attrs) { ActiveRecord::Base.transaction(requires_new: true) { batch.update_columns(attrs) } }
    expect { attempt.call(print_status: "ready", print_storage_key: nil) }
      .to raise_error(ActiveRecord::StatementInvalid, /reward_qr_batches_ready_file_shape/)
    expect { attempt.call(print_status: "queued", print_storage_key: "qr-print/x.pdf") }
      .to raise_error(ActiveRecord::StatementInvalid, /reward_qr_batches_unbuilt_file_shape/)
    expect { attempt.call(codes_count: 5_001) }.to raise_error(ActiveRecord::StatementInvalid, /codes_count_range/)
    expect { attempt.call(print_format: "pdf", codes_count: 1_001) }.to raise_error(ActiveRecord::StatementInvalid, /pdf_codes_count/)
  end

  describe RemoveQrBatchesFromReadOnlyRole do
    def run(direction)
      ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
    end

    it "takes QR batches off the built-in Read-only role (now that they are sensitive), and puts them back on down" do
      read_only = StaffRoleDefaults.role!("read-only")
      run(:down)
      expect(read_only.staff_role_permissions.find_by(permission_key: "current.qr_batches")&.level).to eq("view")
      run(:up)
      expect(read_only.staff_role_permissions.where(permission_key: "current.qr_batches")).to be_empty
      expect(StaffPermissionCatalog.fetch("current.qr_batches").sensitive).to be(true)
      marketing = StaffRoleDefaults.role!("current-guam-marketing")
      expect(marketing.staff_role_permissions.find_by(permission_key: "current.qr_batches")&.level).to eq("manage")
    end
  end
end

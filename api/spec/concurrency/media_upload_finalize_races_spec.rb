require "rails_helper"

# Two finalize calls for the same upload (a double click, a retried request), on two real
# connections (slice M1a). The first takes the upload's row lock and holds it; the spec waits until
# pg_stat_activity shows the second blocked on that lock, then lets the first commit. The second
# must then see the upload is no longer pending: one photo, one job, no 500.
RSpec.describe "Media upload finalize races" do
  self.use_transactional_tests = false

  include ActiveJob::TestHelper

  let!(:staff) { staff_with_roles!("owner") }
  let!(:upload) do
    MediaUpload.build_for(staff_user: staff, purpose: "create", original_filename: "harbor.jpg",
                          declared_content_type: "image/jpeg", declared_byte_size: 1_000).tap(&:save!)
  end
  let(:answers) { { alt_text: "Synthetic harbor", license_status: "needs_rights", usage_scope: "open_corporate" } }

  after do
    MediaUploadFinalizer.inside_lock_hook = nil
    # audit_logs is append-only; its rows stay, and the assertions are scoped to this upload.
    MediaUpload.delete_all
    MediaAsset.where("object_key LIKE 'processing/%'").delete_all
    StaffUser.where(id: staff.id).destroy_all
  end

  def lock_waiter?
    ActiveRecord::Base.connection.select_value(<<~SQL).to_i.positive?
      SELECT count(*) FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'
    SQL
  end

  def finalize_in_thread
    Thread.new do
      ActiveRecord::Base.connection_pool.with_connection do
        MediaUploadFinalizer.create!(upload: MediaUpload.find(upload.id), staff_user: staff, attributes: answers)
        :finalized
      end
    rescue StandardError => e
      e
    end
  end

  it "lets exactly one of two concurrent finalize calls through" do
    holding = Queue.new
    release = Queue.new
    MediaUploadFinalizer.inside_lock_hook = lambda do |_upload|
      next unless Thread.current[:media_spec_first]

      holding << :locked
      release.pop
    end

    first = Thread.new do
      Thread.current[:media_spec_first] = true
      ActiveRecord::Base.connection_pool.with_connection do
        MediaUploadFinalizer.create!(upload: MediaUpload.find(upload.id), staff_user: staff, attributes: answers)
        :finalized
      end
    rescue StandardError => e
      e
    end
    expect(holding.pop(timeout: 10)).to eq(:locked)

    second = finalize_in_thread
    deadline = Time.now + 10
    sleep 0.02 until lock_waiter? || Time.now > deadline
    expect(lock_waiter?).to be(true), "the second finalize never waited on the row lock"

    release << :go
    outcomes = [ first.value, second.value ]

    expect(outcomes.first).to eq(:finalized)
    expect(outcomes.last).to be_a(MediaUploadFinalizer::NotPending)
    expect(MediaAsset.where(object_key: "processing/#{upload.public_id}").count).to eq(1)
    asset = MediaAsset.find_by!(object_key: "processing/#{upload.public_id}")
    expect(upload.reload).to have_attributes(status: "processing", media_asset_id: asset.id)
    expect(AuditLog.where(action: "media_asset.uploaded", target_id: asset.id.to_s).count).to eq(1)
  end
end

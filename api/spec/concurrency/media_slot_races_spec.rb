require "rails_helper"

# Two-connection races on photos (slice M1c). Connection A does its write inside an open
# transaction and holds it; connection B starts the conflicting write; the spec waits until
# pg_stat_activity shows B blocked on a lock (so the race really happened), then A commits and B
# finishes against what A committed.
RSpec.describe "Media slot races" do
  self.use_transactional_tests = false

  let!(:staff) { staff_with_roles!("owner") }
  let(:storage) { PublicMediaStorage::MemoryAdapter.new }
  let(:photo_ids) { [] }

  before { PublicMediaStorage.adapter = storage }

  after do
    MediaProcessingJob.inside_swap_lock_hook = nil
    SiteSetting.current.update_columns(team_media_id: nil)
    MediaUpload.delete_all
    MediaAsset.where(id: photo_ids).delete_all
    StaffUser.where(id: staff.id).destroy_all
  end

  def race_photo(key, **attrs)
    variants = %w[thumb medium large].to_h { |name| [ name, "media/2026/spec-race-#{key}-#{name}.webp" ] }
    variants.each_value { |k| storage.put_object(key: k, body: "old", content_type: "image/webp") }
    MediaAsset.create!({ object_key: variants["large"], variants: variants, alt_text: "Synthetic #{key}",
                         license_status: "licensed", usage_scope: "open_corporate" }.merge(attrs)).tap { |photo| photo_ids << photo.id }
  end

  def lock_waiter?
    ActiveRecord::Base.connection.select_value(<<~SQL).to_i.positive?
      SELECT count(*) FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'
    SQL
  end

  def wait_for_lock_waiter
    deadline = Time.now + 10
    sleep 0.02 until lock_waiter? || Time.now > deadline
    lock_waiter?
  end

  def in_thread(&block)
    Thread.new do
      ActiveRecord::Base.connection_pool.with_connection(&block)
    rescue StandardError => e
      e
    end
  end

  # A runs `first` in a transaction and holds it open; B runs `second`. Returns B's result.
  def hold_then_race(first:, second:)
    ready = Queue.new
    release = Queue.new
    holder = in_thread do
      ActiveRecord::Base.transaction do
        first.call
        ready << :ready
        release.pop
      end
      :committed
    end
    raise "A never got going" unless ready.pop(timeout: 10) == :ready

    racer = in_thread { second.call }
    waited = wait_for_lock_waiter
    release << :go # always, so a failed race can't leave A's transaction open
    expect(holder.value).to eq(:committed)
    result = racer.value
    expect(waited).to be(true), "B never waited on A's lock"
    result
  end

  describe "flagging a photo vs attaching it" do
    it "refuses the attach when the flag commits first" do
      photo = race_photo("flag-first")
      result = hold_then_race(
        first: -> { MediaAsset.find(photo.id).update!(shows_minors: true) },
        second: -> { SiteSetting.current.update(team_media_id: photo.id) }
      )
      expect(result).to be(false)
      expect(SiteSetting.current.team_media_id).to be_nil
    end

    it "refuses the flag when the attach commits first" do
      photo = race_photo("attach-first")
      result = hold_then_race(
        first: -> { SiteSetting.current.update!(team_media_id: photo.id) },
        second: -> { MediaAsset.find(photo.id).update(shows_minors: true) }
      )
      expect(result).to be(false)
      expect(photo.reload.shows_minors).to be(false)
      expect(SiteSetting.current.team_media_id).to eq(photo.id)
    end
  end

  def replace_upload(photo)
    MediaUpload.build_for(staff_user: staff, purpose: "replace", media_asset: photo, original_filename: "new.jpg",
                          declared_content_type: "image/jpeg", declared_byte_size: 100)
               .tap { |upload| upload.update!(status: "processing", consumed_at: Time.current) }
  end

  def swap(upload)
    keys = MediaProcessingJob.variant_keys(upload)
    keys.each_value { |key| storage.put_object(key: key, body: "new #{upload.public_id}", content_type: "image/webp") }
    result = MediaImageProcessor::Result.new(content_type: "image/jpeg", width: 10, height: 10, byte_size: 100, variants: [])
    MediaProcessingJob.new.send(:swap!, MediaUpload.find(upload.id), result, keys)
    keys
  end

  it "keeps an archive and a replacement from crossing: the swap sees the archive and changes nothing" do
    photo = race_photo("archive-vs-replace")
    upload = replace_upload(photo)
    new_keys = MediaProcessingJob.variant_keys(upload).values

    hold_then_race(
      first: -> { MediaAsset.find(photo.id).tap(&:lock!).update!(status: "archived", archived_at: Time.current) },
      second: -> { swap(upload) }
    )

    expect(photo.reload).to have_attributes(status: "archived", object_key: "media/2026/spec-race-archive-vs-replace-large.webp")
    expect(upload.reload.status).to eq("refused")
    expect(upload.refusal_reason).to eq(MediaProcessingJob::PHOTO_CHANGED)
    expect(storage.objects.keys & new_keys).to eq([])
  end

  it "serializes two replacements, so the second moves the first one's files to replaced/ and nothing is orphaned" do
    photo = race_photo("double-replace")
    original = photo.variants.values
    first_upload = replace_upload(photo)
    second_upload = replace_upload(photo)

    holding = Queue.new
    release = Queue.new
    MediaProcessingJob.inside_swap_lock_hook = lambda do |upload, _asset|
      next unless upload.id == first_upload.id

      holding << :locked
      release.pop
    end

    first = in_thread { swap(first_upload) }
    expect(holding.pop(timeout: 10)).to eq(:locked)
    second = in_thread { swap(second_upload) }
    waited = wait_for_lock_waiter
    release << :go
    expect(waited).to be(true), "the second swap never waited on the photo's lock"
    first_keys = first.value
    second_keys = second.value

    expect(photo.reload.variants.values).to match_array(second_keys.values)
    media_keys = storage.objects.keys.reject { |key| key.start_with?("replaced/") }
    expect(media_keys).to match_array(second_keys.values)
    expect(storage.objects.keys).to include(*(original + first_keys.values).map { |key| "replaced/#{key}" })
  end
end

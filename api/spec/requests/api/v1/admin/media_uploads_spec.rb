require "rails_helper"

# Staff photo uploads (slice M1a): presign, finalize, background processing on real libvips, the
# status poll, and who may upload. S3 is the repo's in-memory adapters.
RSpec.describe "Admin media uploads", type: :request do
  include ActiveJob::TestHelper

  let!(:private_storage) { PrivateDocumentStorage::MemoryAdapter.new }
  let!(:public_storage) { PublicMediaStorage::MemoryAdapter.new }
  let!(:guam) { Branch.create!(slug: "spec-media-guam", name: "Synthetic Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let(:owner) { staff_with_roles!("owner") }
  let(:site_editor) { staff_with_roles!("ambros-site-editor") }
  let(:island_manager) { staff_with_roles!([ "island-manager", { branch: guam } ]) }
  let(:hr) { staff_with_roles!("hr") }
  let(:photo_bytes) { jpeg_with_gps(width: 64, height: 48) }

  around do |example|
    previous = ENV["MEDIA_CDN_BASE_URL"]
    ENV["MEDIA_CDN_BASE_URL"] = "https://media.example.test"
    example.run
  ensure
    ENV["MEDIA_CDN_BASE_URL"] = previous
  end

  before do
    configure_test_clerk_jwks!
    PrivateDocumentStorage.adapter = private_storage
    PublicMediaStorage.adapter = public_storage
  end

  def presign(user, bytes: photo_bytes, **params)
    post "/api/v1/admin/media_uploads",
         params: { filename: "harbor.jpg", content_type: "image/jpeg", byte_size: bytes.bytesize }.merge(params),
         as: :json, headers: staff_headers(user)
  end

  # Presigns, then plays the browser's part: the presigned POST lands the file in incoming/.
  def upload!(user, bytes: photo_bytes, content_type: "image/jpeg", **params)
    presign(user, bytes: bytes, content_type: content_type, **params)
    expect(response).to have_http_status(:created), response.body
    key = response.parsed_body.dig("upload", "fields", "key")
    private_storage.put_object(key: key, body: bytes, content_type: content_type)
    response.parsed_body.dig("media_upload", "id")
  end

  def finalize(user, upload_id, **answers)
    post "/api/v1/admin/media_uploads/#{upload_id}/finalize",
         params: { alt_text: "Synthetic harbor at dawn", license_status: "needs_rights", usage_scope: "open_corporate" }.merge(answers),
         as: :json, headers: staff_headers(user)
  end

  def poll(user, upload_id)
    get "/api/v1/admin/media_uploads/#{upload_id}", headers: staff_headers(user)
    response.parsed_body
  end

  describe "presign" do
    it "returns one presigned POST to the private incoming/ prefix with a fixed type and size" do
      presign(owner)

      expect(response).to have_http_status(:created)
      fields = response.parsed_body.dig("upload", "fields")
      expect(fields["key"]).to match(%r{\Aincoming/media-[0-9a-f-]{36}\z})
      expect(fields["Content-Type"]).to eq("image/jpeg")
      expect(fields["x-amz-meta-max-bytes"]).to eq(photo_bytes.bytesize.to_s)
      expect(response.parsed_body.dig("media_upload", "status")).to eq("pending")
      expect(AuditLog.where(action: "media_upload.created").count).to eq(1)
    end

    it "refuses other file types and oversized files in plain words" do
      presign(owner, content_type: "image/svg+xml")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("Upload a JPG, PNG, WebP or HEIC photo.")

      presign(owner, byte_size: MediaUpload::MAX_BYTE_SIZE + 1)
      expect(response.parsed_body["message"]).to eq("Photos can be up to 25 MB.")
    end

    it "signs a real S3 policy that pins the key, type, size range, encryption and expiry" do
      PrivateDocumentStorage.adapter = PrivateDocumentStorage::S3Adapter.new(
        env: { "AWS_S3_PRIVATE_BUCKET" => "spec-private-bucket", "AWS_REGION" => "ap-southeast-1",
               "AWS_ACCESS_KEY_ID" => "AKIASPECEXAMPLE", "AWS_SECRET_ACCESS_KEY" => "spec-secret-value" }
      )
      freeze_time do
        presign(owner)
        fields = response.parsed_body.dig("upload", "fields")
        policy = JSON.parse(Base64.decode64(fields.fetch("policy")))
        conditions = policy["conditions"]

        expect(response.parsed_body.dig("upload", "url")).to include("spec-private-bucket")
        expect(conditions).to include({ "bucket" => "spec-private-bucket" }, { "key" => fields["key"] },
                                      { "Content-Type" => "image/jpeg" }, { "x-amz-server-side-encryption" => "AES256" },
                                      [ "content-length-range", 1, photo_bytes.bytesize ])
        expect(fields["key"]).to start_with("incoming/media-")
        expect(Time.iso8601(policy["expiration"])).to eq(Time.current.change(usec: 0) + MediaUpload::TTL)
      end
    end

    it "refuses an empty or sizeless file, and never shows Rails's own wording" do
      presign(owner, byte_size: 0)
      expect(response.parsed_body["message"]).to eq("This file is empty. Choose the photo again.")
      post "/api/v1/admin/media_uploads", params: { filename: "a.jpg", content_type: "image/jpeg" }, as: :json, headers: staff_headers(owner)
      expect(response.parsed_body["message"]).to eq("This file is empty. Choose the photo again.")
    end

    it "answers 503 before presigning when the media bucket isn't configured" do
      PublicMediaStorage.adapter = nil
      previous = ENV.delete("AWS_S3_MEDIA_BUCKET")
      presign(owner)
      expect(response).to have_http_status(:service_unavailable)
      expect(MediaUpload.count).to eq(0)
    ensure
      ENV["AWS_S3_MEDIA_BUCKET"] = previous if previous
    end

    it "answers 503 in plain words when storage is down" do
      allow(PrivateDocumentStorage).to receive(:presign_post).and_raise(PrivateDocumentStorage::StorageUnavailableError)
      presign(owner)
      expect(response).to have_http_status(:service_unavailable)
      expect(response.parsed_body["message"]).to include("couldn't reach photo storage")
      expect(MediaUpload.count).to eq(0)
    end
  end

  describe "finalize and processing" do
    it "creates the photo as processing, then the job strips GPS and publishes immutable WebP sizes" do
      upload_id = upload!(owner)
      incoming_key = MediaUpload.find_by!(public_id: upload_id).incoming_object_key

      expect { finalize(owner, upload_id, license_status: "ambros_official", focal_point: "50% 40%") }
        .to have_enqueued_job(MediaProcessingJob)
      expect(response).to have_http_status(:accepted)
      asset = MediaAsset.find(response.parsed_body.dig("media_asset", "id"))
      expect(asset).to have_attributes(status: "processing", original_filename: "harbor.jpg", uploaded_by_staff_user_id: owner.id)
      expect(response.parsed_body.dig("media_asset", "url")).to be_nil
      expect(MediaAsset.open_page_safe).not_to include(asset)

      perform_enqueued_jobs

      asset.reload
      expect(asset.status).to eq("ready")
      year = Time.current.year
      expect(asset.variants.keys).to match_array(%w[thumb medium large])
      expect(asset.variants.values).to all(match(%r{\Amedia/#{year}/[0-9a-f-]{36}-(thumb|medium|large)\.webp\z}))
      expect(asset.object_key).to eq(asset.variants["large"])
      expect([ asset.width, asset.height, asset.content_type ]).to eq([ 64, 48, "image/jpeg" ])
      expect(asset.public_url).to be_nil

      stored = public_storage.objects.fetch(asset.variants["large"])
      expect(stored[:cache_control]).to eq("public, max-age=31536000, immutable")
      expect(stored[:content_type]).to eq("image/webp")
      expect(vips_fields(stored[:body]).grep(/exif|gps/i)).to eq([])
      expect(private_storage.objects).not_to have_key(incoming_key)

      body = poll(owner, upload_id)
      expect(body.dig("media_upload", "status")).to eq("ready")
      expect(body.dig("media_asset", "thumb_url")).to eq("https://media.example.test/#{asset.variants['thumb']}")
      expect(AuditLog.where(target_id: asset.id.to_s).pluck(:action)).to include("media_asset.uploaded", "media_asset.ready")
      expect(MediaAsset.open_page_safe).to include(asset)
    end

    it "refuses a polyglot with a plain reason, deletes the original and never serves it" do
      upload_id = upload!(owner, bytes: jpeg_zip_polyglot)
      perform_enqueued_jobs { finalize(owner, upload_id) }

      body = poll(owner, upload_id)
      expect(body.dig("media_upload", "status")).to eq("refused")
      expect(body.dig("media_asset", "status")).to eq("refused")
      expect(body.dig("media_asset", "refusal_reason")).to eq("This file has something besides a photo hidden inside it, so we can't use it.")
      expect(public_storage.objects).to be_empty
      expect(private_storage.objects.keys.grep(/incoming/)).to eq([])
      expect(AuditLog.where(action: "media_asset.upload_refused").last.metadata_json).to include("refusal_code" => "hidden_content")
    end

    it "refuses a decompression bomb and a file whose bytes aren't the declared type" do
      bomb_id = upload!(owner, bytes: png_bomb, content_type: "image/png")
      perform_enqueued_jobs { finalize(owner, bomb_id) }
      expect(poll(owner, bomb_id).dig("media_asset", "refusal_reason")).to include("over 50 megapixels")

      fake_id = upload!(owner, bytes: png_bytes, content_type: "image/jpeg")
      perform_enqueued_jobs { finalize(owner, fake_id) }
      expect(poll(owner, fake_id).dig("media_asset", "refusal_reason")).to include("isn't the kind of photo its name says")
    end

    it "writes deterministic keys, so a retry after a partial write overwrites them and leaves no orphans" do
      upload_id = upload!(owner)
      calls = 0
      allow(PublicMediaStorage).to receive(:put_object).and_wrap_original do |original, **args|
        calls += 1
        raise PublicMediaStorage::StorageUnavailableError if calls == 2

        original.call(**args)
      end
      finalize(owner, upload_id)
      perform_enqueued_jobs(only: MediaProcessingJob) # first attempt: thumb written, medium fails
      expect(public_storage.objects).to be_empty # the partial write was cleaned up
      perform_enqueued_jobs(at: 1.hour.from_now)  # the retry succeeds

      upload = MediaUpload.find_by!(public_id: upload_id)
      expected = MediaProcessingJob.variant_keys(upload)
      expect(expected.values).to all(start_with("media/#{upload.created_at.year}/#{upload_id}-"))
      expect(public_storage.objects.keys).to match_array(expected.values)
      expect(upload.media_asset.reload.variants).to eq(expected)
    end

    it "refuses with the storage sentence, instead of sticking in processing, when a bucket isn't configured" do
      upload_id = upload!(owner)
      allow(PublicMediaStorage).to receive(:put_object).and_raise(PublicMediaStorage::ConfigurationError)
      perform_enqueued_jobs { finalize(owner, upload_id) }
      body = poll(owner, upload_id)
      expect(body.dig("media_upload", "status")).to eq("refused")
      expect(body.dig("media_asset", "refusal_reason")).to eq(MediaProcessingJob::STORAGE_DOWN)
    end

    it "words the photo's answers as plain sentences" do
      upload_id = upload!(owner)
      finalize(owner, upload_id, usage_scope: "everywhere", depicts_alcohol_or_tobacco: true, alt_text: "")
      expect(response).to have_http_status(:unprocessable_content)
      message = response.parsed_body["message"]
      expect(message).to include("Describe the photo for someone who can't see it.", "Choose where the photo will be used.")
      expect(message).not_to match(/is not included in the list|can't be blank|Usage scope|Alt text/)

      finalize(owner, upload_id, usage_scope: "open_corporate", depicts_alcohol_or_tobacco: true)
      expect(response.parsed_body["message"]).to start_with("A photo that shows alcohol or tobacco can't be marked for open Ambros pages.")
      expect(response.parsed_body["message"]).not_to include("open_corporate")
    end

    it "refuses after three storage failures instead of leaving the photo processing" do
      upload_id = upload!(owner)
      allow(PublicMediaStorage).to receive(:put_object).and_raise(PublicMediaStorage::StorageUnavailableError)
      finalize(owner, upload_id)
      3.times { perform_enqueued_jobs(at: 1.hour.from_now) }

      expect(poll(owner, upload_id).dig("media_upload", "status")).to eq("refused")
      expect(AuditLog.where(action: "media_asset.upload_refused").last.metadata_json).to include("refusal_code" => "storage_unavailable")
    end

    it "says plainly when the file never arrived, the upload expired, or it was already finished" do
      presign(owner)
      missing_id = response.parsed_body.dig("media_upload", "id")
      finalize(owner, missing_id)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("We didn't receive the file. Try uploading it again.")

      done_id = upload!(owner)
      finalize(owner, done_id)
      finalize(owner, done_id)
      expect(response.parsed_body["message"]).to eq("This upload was already finished.")

      late_id = upload!(owner)
      travel 16.minutes do
        finalize(owner, late_id)
      end
      expect(response.parsed_body["message"]).to eq("This upload took too long and expired. Upload the photo again.")
    end

    it "keeps each upload's status to its uploader and people with the library" do
      upload_id = upload!(site_editor)
      expect(poll(hr, upload_id)["code"]).to eq("media_upload_not_found")
      finalize(hr, upload_id)
      expect(response).to have_http_status(:not_found)
      expect(poll(staff_with_roles!("read-only"), upload_id).dig("media_upload", "id")).to eq(upload_id)
    end

    it "lets only the uploader finalize, even against another library manager or the Owner" do
      upload_id = upload!(site_editor)
      [ staff_with_roles!("ambros-site-editor"), owner ].each do |other|
        finalize(other, upload_id)
        expect(response).to have_http_status(:not_found)
        expect(response.parsed_body["message"]).to eq("That upload doesn't exist.")
      end
      expect(MediaUpload.find_by!(public_id: upload_id).status).to eq("pending")
      expect(MediaAsset.count).to eq(0)
    end

    it "checks permission before saying an upload is finished" do
      upload_id = upload!(site_editor)
      finalize(site_editor, upload_id)
      site_editor.staff_role_assignments.destroy_all
      finalize(site_editor, upload_id)
      expect(response).to have_http_status(:forbidden)
    end
  end

  describe "who may upload" do
    it "is people who manage the media library, and the Owner" do
      presign(owner)
      expect(response).to have_http_status(:created)
      presign(site_editor)
      expect(response).to have_http_status(:created)

      [ island_manager, hr, staff_with_roles!("read-only") ].each do |user|
        presign(user)
        expect(response).to have_http_status(:forbidden)
        expect(response.parsed_body["message"]).to eq("Only people who manage the media library can add photos.")
      end
    end
  end
end

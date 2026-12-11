require "rails_helper"

# Staff photo uploads (slice M1): presign, finalize, background processing on real libvips, the
# status poll, replacing a file, and who may do each. S3 is the repo's in-memory adapters.
RSpec.describe "Admin media uploads", type: :request do
  include ActiveJob::TestHelper

  let!(:private_storage) { PrivateDocumentStorage::MemoryAdapter.new }
  let!(:public_storage) { PublicMediaStorage::MemoryAdapter.new }
  let!(:guam) { Branch.create!(slug: "spec-media-guam", name: "Synthetic Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:saipan) { Branch.create!(slug: "spec-media-saipan", name: "Synthetic Saipan", territory_code: "MP", timezone: "Pacific/Saipan") }
  let(:owner) { staff_with_roles!("owner") }
  let(:site_editor) { staff_with_roles!("ambros-site-editor") }
  let(:marketing) { staff_with_roles!("current-guam-marketing") }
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

  def ready_photo(key, **attrs)
    MediaAsset.create!({ object_key: "media/2026/#{key}-large.webp", alt_text: "Synthetic #{key}", license_status: "licensed",
                         usage_scope: "open_corporate",
                         variants: { "thumb" => "media/2026/#{key}-thumb.webp", "medium" => "media/2026/#{key}-medium.webp",
                                     "large" => "media/2026/#{key}-large.webp" } }.merge(attrs))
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
        expect(Time.iso8601(policy["expiration"])).to eq(Time.current.change(usec: 0) + MediaUpload::SIGNATURE_TTL)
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
      upload_id = upload!(owner, slot: "homepage")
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
      expect(AuditLog.find_by!(action: "media_asset.uploaded", target_id: asset.id.to_s).metadata_json["slot"]).to eq("homepage")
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
      travel MediaUpload::FINALIZE_TTL + 1.minute do
        finalize(owner, late_id)
      end
      expect(response.parsed_body["message"]).to eq("This upload took too long and expired. Upload the photo again.")
    end

    it "keeps each person's uploads to themselves unless they manage the library" do
      upload_id = upload!(island_manager, slot: "island_hero", branch_id: guam.id)
      expect(poll(hr, upload_id)["code"]).to eq("media_upload_not_found")
      finalize(hr, upload_id)
      expect(response).to have_http_status(:not_found)
      expect(poll(site_editor, upload_id).dig("media_upload", "id")).to eq(upload_id)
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

    it "authorizes finalize by the slot the upload was presigned for, not one sent at finalize" do
      library_role = custom_role!("Spec library only", "media.assets" => "manage")
      homepage_role = custom_role!("Spec homepage only", "ambros.homepage" => "manage")
      editor = staff_with_roles!(library_role, homepage_role)
      upload_id = upload!(editor) # no slot: allowed through the media library
      editor.staff_role_assignments.find_by!(staff_role: library_role).destroy!

      finalize(editor, upload_id, slot: "homepage")
      expect(response).to have_http_status(:forbidden)
      expect(MediaUpload.find_by!(public_id: upload_id).status).to eq("pending")
    end

    it "checks permission before saying an upload is finished" do
      upload_id = upload!(site_editor)
      finalize(site_editor, upload_id)
      site_editor.staff_role_assignments.destroy_all
      finalize(site_editor, upload_id)
      expect(response).to have_http_status(:forbidden)
    end
  end

  describe "who may upload (option (a): manage a section with a photo slot)" do
    it "lets an island manager upload for their own island's photos only" do
      presign(island_manager, slot: "island_hero", branch_id: guam.id)
      expect(response).to have_http_status(:created)
      presign(island_manager, slot: "island_crest", branch_id: guam.id)
      expect(response).to have_http_status(:created)

      presign(island_manager, slot: "island_hero", branch_id: saipan.id)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["message"]).to eq("You can't add photos there.")
      presign(island_manager, slot: "homepage")
      expect(response).to have_http_status(:forbidden)
      presign(island_manager)
      expect(response).to have_http_status(:forbidden)
    end

    it "keeps HR, who manage no section with photos, out" do
      %w[homepage island_hero reward_item].each do |slot|
        presign(hr, slot: slot, branch_id: guam.id)
        expect(response).to have_http_status(:forbidden), slot
      end
    end

    it "follows a custom role's section permissions" do
      leadership_only = staff_with_roles!(custom_role!("Spec leadership editor", "ambros.leadership" => "manage"))
      presign(leadership_only, slot: "leadership")
      expect(response).to have_http_status(:created)
      presign(leadership_only, slot: "homepage")
      expect(response).to have_http_status(:forbidden)

      viewer = staff_with_roles!(custom_role!("Spec homepage viewer", "ambros.homepage" => "view"))
      presign(viewer, slot: "homepage")
      expect(response).to have_http_status(:forbidden)

      presign(leadership_only, slot: "no_such_spot")
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "lets the Owner and library managers upload with or without a slot" do
      presign(owner)
      expect(response).to have_http_status(:created)
      presign(site_editor, slot: "brand", brand_id: 1)
      expect(response).to have_http_status(:created)
    end

    it "keeps read-only staff out of uploads" do
      read_only = staff_with_roles!("read-only")
      %w[homepage island_hero event].each do |slot|
        presign(read_only, slot: slot, branch_id: guam.id)
        expect(response).to have_http_status(:forbidden), slot
      end
    end

    it "lets events staff upload for open and 21+ events" do
      events = staff_with_roles!(custom_role!("Spec events editor", "ambros.events" => "manage"))
      %w[event event_21].each do |slot|
        upload_id = upload!(events, slot: slot)
        finalize(events, upload_id)
        expect(response).to have_http_status(:accepted), slot
      end
      presign(events, slot: "homepage")
      expect(response).to have_http_status(:forbidden)
    end

    it "doesn't let trailing spaces slip a cleared license past the rights check" do
      upload_id = upload!(island_manager, slot: "island_hero", branch_id: guam.id)
      [ "licensed ", " licensed", "licensed\t" ].each do |sneaky|
        finalize(island_manager, upload_id, license_status: sneaky)
        expect(response).to have_http_status(:forbidden), sneaky.inspect
        expect(response.parsed_body["code"]).to eq("media_rights_required")
      end
      expect(MediaAsset.count).to eq(0)
    end

    it "keeps marking a photo cleared for the live site to the Owner and marketing leads" do
      upload_id = upload!(island_manager, slot: "island_hero", branch_id: guam.id)
      finalize(island_manager, upload_id, license_status: "licensed")
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("media_rights_required")
      expect(response.parsed_body["message"]).to start_with("Only the Owner or a marketing lead")

      # "Ambros owns it" needs no media.rights (slice M-Rights, PLAN decision 2).
      finalize(island_manager, upload_id, license_status: "ambros_official")
      expect(response).to have_http_status(:accepted)
      expect(MediaAsset.last.license_status).to eq("ambros_official")

      marketing_id = upload!(marketing, slot: "promotion_hero")
      finalize(marketing, marketing_id, license_status: "licensed", usage_scope: "current_guam")
      expect(response).to have_http_status(:accepted)
    end
  end

  describe "replace" do
    let!(:photo) { ready_photo("spec-replace-old") }

    before do
      photo.variants.each_value { |key| public_storage.put_object(key: key, body: "old", content_type: "image/webp") }
      SiteSetting.current.update!(team_media: photo)
    end

    def start_replace(user, **answers)
      upload_id = upload!(user, purpose: "replace", media_asset_id: photo.id)
      finalize(user, upload_id, **{ alt_text: photo.alt_text, license_status: photo.license_status }.merge(answers))
      upload_id
    end

    it "swaps the file behind the same photo, so every page using it updates, and keeps the old one for 30 days" do
      old_keys = photo.variants.values
      upload_id = start_replace(owner, alt_text: "Synthetic new harbor")
      expect(response).to have_http_status(:accepted)
      expect(photo.reload.object_key).to eq("media/2026/spec-replace-old-large.webp")

      perform_enqueued_jobs

      photo.reload
      expect(photo.status).to eq("ready")
      expect(photo.alt_text).to eq("Synthetic new harbor")
      expect(photo.object_key).not_to eq(old_keys.last)
      expect(photo.replaced_at).to be_present
      expect(SiteSetting.current.team_media_id).to eq(photo.id)
      old_keys.each { |key| expect(public_storage.objects).to have_key("replaced/#{key}") }
      expect(public_storage.objects.keys & old_keys).to eq([])
      expect(poll(owner, upload_id).dig("media_upload", "status")).to eq("ready")
      expect(AuditLog.where(target_id: photo.id.to_s).pluck(:action)).to include("media_asset.replace_started", "media_asset.replaced")
    end

    # Slice M-Rights: "Supplier photo, approved" (or taking it back) rides with the new file.
    it "records a supplier's approval sent with a replacement when the file is swapped" do
      start_replace(owner, supplier_approved: true, supplier_approval_note: "Synthetic supplier email")
      expect(response).to have_http_status(:accepted), response.body
      expect(photo.reload.supplier_approved_at).to be_nil

      perform_enqueued_jobs
      photo.reload
      expect(photo).to have_attributes(license_status: "licensed", needs_supplier_clearance: false,
                                       supplier_approved_by_staff_user_id: owner.id,
                                       supplier_approval_note: "Synthetic supplier email")
      expect(photo.supplier_approved_at).to be_present
      entry = AuditLog.where(action: "media_asset.supplier_approved", target_id: photo.id.to_s).sole
      expect(entry.actor_staff_user_id).to eq(owner.id)
    end

    it "takes back a supplier's approval with a replacement, and audits it" do
      photo.update_columns(supplier_approved_at: 1.day.ago, supplier_approved_by_staff_user_id: owner.id,
                           supplier_approval_note: "Synthetic email")
      start_replace(owner, supplier_approved: false)
      expect(response).to have_http_status(:accepted), response.body

      perform_enqueued_jobs
      expect(photo.reload.supplier_approved_at).to be_nil
      expect(photo.supplier_approval_note).to be_nil
      expect(AuditLog.where(action: "media_asset.supplier_approval_withdrawn", target_id: photo.id.to_s).count).to eq(1)
    end

    it "keeps recording a supplier's approval with a replacement to media.rights" do
      waiting = ready_photo("spec-replace-waiting", license_status: "needs_rights", needs_supplier_clearance: true)
      upload_id = upload!(site_editor, purpose: "replace", media_asset_id: waiting.id)
      finalize(site_editor, upload_id, alt_text: waiting.alt_text, license_status: "needs_rights", supplier_approved: true)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("media_rights_required")
      expect(enqueued_jobs).to be_empty
    end

    it "refuses answers that would break a page using the photo, before processing" do
      start_replace(owner, shows_minors: true)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("Homepage: team photo uses this photo, and it may show someone under 21")
      expect(enqueued_jobs).to be_empty
    end

    it "refuses the swap and keeps the old file when a page started using the photo meanwhile" do
      SiteSetting.current.update!(team_media: nil)
      start_replace(owner, shows_minors: true)
      expect(response).to have_http_status(:accepted)
      SiteSetting.current.update!(team_media: photo)

      perform_enqueued_jobs

      photo.reload
      expect(photo.object_key).to eq("media/2026/spec-replace-old-large.webp")
      expect(photo.shows_minors).to be(false)
      expect(public_storage.objects.keys).to match_array(photo.variants.values)
      expect(AuditLog.where(action: "media_asset.replace_refused", target_id: photo.id.to_s).count).to eq(1)
    end

    it "keeps replacing the file of a photo cleared for the live site to the Owner and marketing leads" do
      expect(photo).to be_cleared_for_live
      presign(site_editor, purpose: "replace", media_asset_id: photo.id)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("media_rights_required")

      # Cleared after the upload started: finalize checks again, under the photo's lock.
      uncleared = ready_photo("spec-replace-later", license_status: "needs_rights")
      upload_id = upload!(site_editor, purpose: "replace", media_asset_id: uncleared.id)
      uncleared.update_columns(license_status: "licensed")
      finalize(site_editor, upload_id, alt_text: uncleared.alt_text, license_status: "licensed")
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["message"]).to start_with("Only the Owner or a marketing lead can replace a photo that's cleared")
      expect(enqueued_jobs).to be_empty

      # Nor can the new answers clear it.
      other = ready_photo("spec-replace-answers", license_status: "needs_rights")
      upload_id = upload!(site_editor, purpose: "replace", media_asset_id: other.id)
      finalize(site_editor, upload_id, alt_text: other.alt_text, license_status: "licensed ")
      expect(response.parsed_body["code"]).to eq("media_rights_required")

      marketing_replace = staff_with_roles!("current-guam-marketing", "ambros-site-editor")
      upload_id = upload!(marketing_replace, purpose: "replace", media_asset_id: photo.id)
      finalize(marketing_replace, upload_id, alt_text: photo.alt_text, license_status: photo.license_status)
      expect(response).to have_http_status(:accepted)
    end

    it "refuses the swap if the photo was cleared for the live site after a replacement by someone without media.rights" do
      uncleared = ready_photo("spec-replace-cleared-meanwhile", license_status: "needs_rights")
      upload_id = upload!(site_editor, purpose: "replace", media_asset_id: uncleared.id)
      finalize(site_editor, upload_id, alt_text: uncleared.alt_text, license_status: "needs_rights")
      expect(response).to have_http_status(:accepted)

      uncleared.update!(license_status: "licensed") # an Owner clears it before the job runs
      perform_enqueued_jobs

      upload = MediaUpload.find_by!(public_id: upload_id)
      expect(upload.status).to eq("refused")
      expect(upload.refusal_reason).to eq(MediaProcessingJob::PHOTO_CHANGED)
      expect(uncleared.reload.object_key).to eq("media/2026/spec-replace-cleared-meanwhile-large.webp")
      expect(public_storage.objects.keys & MediaProcessingJob.variant_keys(upload).values).to eq([])
    end

    it "is library management: island managers and section editors can't replace" do
      presign(island_manager, purpose: "replace", media_asset_id: photo.id)
      expect(response).to have_http_status(:forbidden)
      uncleared = ready_photo("spec-replace-uncleared", license_status: "needs_rights")
      presign(site_editor, purpose: "replace", media_asset_id: uncleared.id)
      expect(response).to have_http_status(:created)
    end
  end

  # Slice M-Rights: a photo waiting for approval goes up for a spot whose record can stay hidden,
  # never for the homepage; a supplier's approval can be recorded with the upload.
  describe "production rights at finalize" do
    before { allow(PlatformMode).to receive(:current).and_return("production") }

    it "accepts a photo waiting for approval where the record can be hidden, and refuses it on the homepage" do
      upload_id = upload!(island_manager, slot: "island_hero", branch_id: guam.id)
      finalize(island_manager, upload_id, license_status: "needs_rights")
      expect(response).to have_http_status(:accepted), response.body

      homepage_id = upload!(site_editor, slot: "homepage")
      finalize(site_editor, homepage_id, license_status: "needs_rights")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("slot_conflict")
    end

    it "records a supplier's approval sent with the upload, for media.rights only" do
      upload_id = upload!(island_manager, slot: "island_hero", branch_id: guam.id)
      finalize(island_manager, upload_id, supplier_approved: true)
      expect(response).to have_http_status(:forbidden)

      marketing_id = upload!(marketing, slot: "promotion_hero")
      finalize(marketing, marketing_id, usage_scope: "current_guam", supplier_approved: true, supplier_approval_note: "Synthetic email")
      expect(response).to have_http_status(:accepted), response.body
      asset = MediaAsset.find(response.parsed_body.dig("media_asset", "id"))
      expect(asset).to have_attributes(license_status: "licensed", needs_supplier_clearance: false,
                                       supplier_approved_by_staff_user_id: marketing.id, supplier_approval_note: "Synthetic email")
      expect(AuditLog.where(action: "media_asset.supplier_approved", target_id: asset.id).count).to eq(1)
    end
  end
end

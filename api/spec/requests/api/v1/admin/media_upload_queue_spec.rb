require "rails_helper"

# Slice M-Q1, the API side of the admin's background upload tray: one status request for a whole
# batch (only the person's own uploads), and the two clocks that let a photo start sending before
# staff finish answering the questions.
RSpec.describe "Admin media upload queue", type: :request do
  let!(:private_storage) { PrivateDocumentStorage::MemoryAdapter.new }
  let!(:public_storage) { PublicMediaStorage::MemoryAdapter.new }
  let(:owner) { staff_with_roles!("owner") }
  let(:site_editor) { staff_with_roles!("ambros-site-editor") }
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

  def presign(user)
    post "/api/v1/admin/media_uploads",
         params: { filename: "harbor.jpg", content_type: "image/jpeg", byte_size: photo_bytes.bytesize },
         as: :json, headers: staff_headers(user)
  end

  def upload!(user)
    presign(user)
    expect(response).to have_http_status(:created), response.body
    key = response.parsed_body.dig("upload", "fields", "key")
    private_storage.put_object(key: key, body: photo_bytes, content_type: "image/jpeg")
    response.parsed_body.dig("media_upload", "id")
  end

  def finalize(user, upload_id)
    post "/api/v1/admin/media_uploads/#{upload_id}/finalize",
         params: { alt_text: "Synthetic harbor at dawn", license_status: "needs_rights", usage_scope: "open_corporate" },
         as: :json, headers: staff_headers(user)
  end

  def batch(user, ids)
    get "/api/v1/admin/media_uploads", params: { ids: Array(ids).join(",") }, headers: staff_headers(user)
  end

  describe "GET /admin/media_uploads?ids=" do
    it "answers every one of the person's own uploads in one request, with the photo once finalized" do
      first = upload!(owner)
      second = upload!(owner)
      finalize(owner, first)

      batch(owner, [ first, second ])

      expect(response).to have_http_status(:ok)
      rows = response.parsed_body["media_uploads"].index_by { |row| row.dig("media_upload", "id") }
      expect(rows.keys).to contain_exactly(first, second)
      expect(rows[first].dig("media_upload", "status")).to eq("processing")
      expect(rows[first].dig("media_asset", "alt_text")).to eq("Synthetic harbor at dawn")
      expect(rows[second].dig("media_upload", "status")).to eq("pending")
      expect(rows[second]["media_asset"]).to be_nil
    end

    it "leaves out someone else's uploads, even for the Owner, and ids that don't exist" do
      theirs = upload!(site_editor)
      mine = upload!(owner)

      batch(owner, [ mine, theirs, SecureRandom.uuid, "not-an-id" ])
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["media_uploads"].map { |row| row.dig("media_upload", "id") }).to eq([ mine ])

      batch(site_editor, [ mine ])
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["media_uploads"]).to eq([])
    end

    it "asks about at most 50 uploads at a time, and at least one" do
      batch(owner, Array.new(51) { SecureRandom.uuid })
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("invalid_ids")

      batch(owner, [])
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "needs a signed-in staff member" do
      get "/api/v1/admin/media_uploads", params: { ids: SecureRandom.uuid }
      expect(response).to have_http_status(:unauthorized)
    end
  end

  describe "the send and answer clocks" do
    it "signs the storage POST for 15 minutes but takes the answers for 6 hours" do
      allow(PrivateDocumentStorage).to receive(:presign_post).and_call_original
      freeze_time do
        presign(owner)

        expect(response).to have_http_status(:created)
        expect(PrivateDocumentStorage).to have_received(:presign_post).with(hash_including(expires_in: 15.minutes.to_i))
        expect(Time.iso8601(response.parsed_body.dig("media_upload", "expires_at"))).to eq(6.hours.from_now.change(usec: 0))
      end
    end

    it "takes the answers hours after the photo was sent, while staff were still answering" do
      upload_id = upload!(owner)

      travel 5.hours do
        finalize(owner, upload_id)
      end

      expect(response).to have_http_status(:accepted), response.body
    end

    it "refuses the answers once the 6 hours are up" do
      upload_id = upload!(owner)

      travel 6.hours + 1.minute do
        finalize(owner, upload_id)
      end

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("This upload took too long and expired. Upload the photo again.")
    end
  end

  describe "one replacement at a time" do
    let(:photo) do
      MediaAsset.create!(object_key: "media/2026/synthetic-dock-large.webp", alt_text: "Synthetic dock",
                         license_status: "needs_rights", usage_scope: "open_corporate",
                         variants: { "thumb" => "media/2026/synthetic-dock-thumb.webp",
                                     "medium" => "media/2026/synthetic-dock-medium.webp",
                                     "large" => "media/2026/synthetic-dock-large.webp" })
    end

    def replace_upload!
      post "/api/v1/admin/media_uploads",
           params: { purpose: "replace", media_asset_id: photo.id, filename: "dock.jpg", content_type: "image/jpeg",
                     byte_size: photo_bytes.bytesize },
           as: :json, headers: staff_headers(owner)
      expect(response).to have_http_status(:created), response.body
      key = response.parsed_body.dig("upload", "fields", "key")
      private_storage.put_object(key: key, body: photo_bytes, content_type: "image/jpeg")
      response.parsed_body.dig("media_upload", "id")
    end

    def finalize_replace(upload_id)
      post "/api/v1/admin/media_uploads/#{upload_id}/finalize", params: {}, as: :json, headers: staff_headers(owner)
    end

    it "refuses a second replacement while the first is still processing" do
      first = replace_upload!
      second = replace_upload!

      finalize_replace(first)
      expect(response).to have_http_status(:accepted), response.body
      finalize_replace(second)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("replace_in_progress")
      expect(MediaUpload.find_by(public_id: second).status).to eq("pending")
    end

    it "takes the next replacement once the first has finished" do
      first = replace_upload!
      finalize_replace(first)
      MediaUpload.find_by(public_id: first).update!(status: "ready")

      finalize_replace(replace_upload!)
      expect(response).to have_http_status(:accepted), response.body
    end
  end
end

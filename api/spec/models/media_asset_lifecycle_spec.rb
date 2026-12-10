require "rails_helper"

# Photo lifecycle (slice M1a): only finished photos can be attached, listed for the existing
# screens, or served, and the URL allowlist follows the media bucket's own region.
RSpec.describe MediaAsset, "lifecycle" do
  def photo(key, **attrs)
    MediaAsset.create!({ object_key: "media/2026/spec-life-#{key}-large.webp", alt_text: "Synthetic #{key}",
                         license_status: "licensed", usage_scope: "open_corporate" }.merge(attrs))
  end

  let(:branch) { Branch.create!(slug: "spec-life-island", name: "Synthetic Island", territory_code: "GU", timezone: "Pacific/Guam") }

  %w[processing refused archived].each do |status|
    it "refuses attaching a #{status} photo in every slot that didn't check before" do
      unfinished = photo("#{status}-photo", status: status)
      attempts = {
        "island main photo" => -> { branch.update(hero_media: unfinished) },
        "island crest" => -> { branch.update(crest_media: unfinished) },
        "community program" => lambda {
          CommunityInitiative.new(slug: "spec-life-#{status}", title: "Synthetic", body: "Synthetic.", sort_order: 1, media: unfinished).save
        },
        "event" => -> { CuratedEvent.new(slug: "spec-life-#{status}", title: "Synthetic", starts_at: 2.days.from_now, summary: "Synthetic.", media: unfinished).save },
        "21+ event" => lambda {
          CuratedEvent.new(slug: "spec-life-21-#{status}", title: "Synthetic", starts_at: 2.days.from_now, summary: "Synthetic.",
                           age_gate_21: true, media: unfinished).save
        },
        "history main photo" => lambda {
          HistoryMilestone.new(era_slug: "spec-life-#{status}", year_label: "1950", stop_location: "Synthetic", title: "Synthetic",
                               body: "Synthetic.", sort_order: 1, media: unfinished).save
        },
        "homepage then photo" => -> { SiteSetting.current.update(hero_then_media: unfinished) },
        "homepage now photo" => -> { SiteSetting.current.update(hero_now_media: unfinished) }
      }
      attempts.each { |slot, attempt| expect(attempt.call).to be(false), "#{slot} accepted a #{status} photo" }
    end
  end

  it "still saves unrelated edits on a record whose photo was attached before" do
    attached = photo("attached")
    branch.update!(hero_media: attached)
    attached.update_columns(status: "refused")
    expect(branch.update(phone: "+1 (671) 000-1951")).to be(true)
  end

  it "keeps unfinished photos out of public payloads and every eligible scope" do
    pending_photo = photo("pending", status: "processing")
    expect(pending_photo.public_payload).to be_nil
    expect(MediaAsset.open_page_safe).not_to include(pending_photo)
    expect(MediaAsset.open_corporate_eligible).not_to include(pending_photo)
    expect(Promotion.eligible_hero_media).not_to include(pending_photo)
  end

  it "allows the media bucket's own region in the URL allowlist" do
    env = { "AWS_S3_MEDIA_BUCKET" => "spec-media", "AWS_S3_MEDIA_REGION" => "us-west-2", "AWS_REGION" => "ap-southeast-1" }
    allow(ENV).to receive(:[]).and_call_original
    env.each { |key, value| allow(ENV).to receive(:[]).with(key).and_return(value) }

    expect(MediaAsset.new.send(:configured_media_hosts)).to include("spec-media.s3.us-west-2.amazonaws.com")
    expect(MediaAsset.new.send(:configured_media_hosts)).not_to include("spec-media.s3.ap-southeast-1.amazonaws.com")
  end

  describe "the admin list the existing screens use" do
    let(:editor) { staff_with_roles!("ambros-site-editor") }

    before { configure_test_clerk_jwks! }

    it "lists only finished photos by default", type: :request do
      ready = photo("listed")
      photo("hidden-processing", status: "processing")
      photo("hidden-refused", status: "refused")
      photo("hidden-archived", status: "archived")

      get "/api/v1/admin/media_assets", headers: staff_headers(editor)
      expect(response.parsed_body["media_assets"].map { |a| a["id"] }).to eq([ ready.id ])
    end
  end
end

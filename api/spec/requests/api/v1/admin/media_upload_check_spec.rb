require "rails_helper"

# Slice M-Q0, "know before you upload": POST /admin/media_uploads/check tells the upload form, while
# staff answer, whether a photo with those answers could go in the spot it's for, with a plain
# sentence under the question that causes the problem. Finalize runs the same check and refuses a
# conflict unless staff chose "Save to Photos only".
RSpec.describe "Admin media upload check", type: :request do
  let!(:private_storage) { PrivateDocumentStorage::MemoryAdapter.new }
  let!(:public_storage) { PublicMediaStorage::MemoryAdapter.new }
  let!(:guam) { Branch.create!(slug: "spec-check-guam", name: "Synthetic Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:saipan) { Branch.create!(slug: "spec-check-saipan", name: "Synthetic Saipan", territory_code: "MP", timezone: "Pacific/Saipan") }
  let(:owner) { staff_with_roles!("owner") }
  let(:site_editor) { staff_with_roles!("ambros-site-editor") }
  let(:marketing) { staff_with_roles!("current-guam-marketing") }
  let(:island_manager) { staff_with_roles!([ "island-manager", { branch: guam } ]) }
  let(:hr) { staff_with_roles!("hr") }
  let(:juice) { reward_brand(slug: "spec-check-juice", category_slug: "non-alcoholic", name: "Synthetic Juice") }
  let(:lager) { reward_brand(slug: "spec-check-lager", category_slug: "beer", name: "Synthetic Lager") }
  let(:tobacco) { reward_brand(slug: "spec-check-smoke", category_slug: "tobacco", name: "Synthetic Smoke") }

  before do
    configure_test_clerk_jwks!
    PrivateDocumentStorage.adapter = private_storage
    PublicMediaStorage.adapter = public_storage
  end

  def check(user, slot:, answers: {}, **params)
    post "/api/v1/admin/media_uploads/check", params: { slot: slot, media_asset: answers }.merge(params),
                                               as: :json, headers: staff_headers(user)
  end

  def conflicts
    expect(response).to have_http_status(:ok), response.body
    response.parsed_body.fetch("conflicts")
  end

  def questions
    conflicts.map { |c| c["question"] }
  end

  # Each slot's rule, read from the model checks the attach validations use (not from MediaSlots),
  # so the endpoint is held to the same answers as the guard spec's combinations.
  def open_page_slots = %w[homepage leadership history_photo island_crest].freeze
  def open_corporate_slots = %w[history founder community event island_hero].freeze
  def adult_promo_slots = %w[promotion_hero reward_item event_21].freeze

  def model_allows?(slot, photo, brand)
    if open_page_slots.include?(slot) then photo.open_page_refusal_reasons.empty?
    elsif open_corporate_slots.include?(slot) then photo.open_corporate_refusal_reasons.empty?
    elsif adult_promo_slots.include?(slot) then Promotion.new.hero_refusal_reasons(photo).empty?
    else photo.brand_page_refusal_reasons(brand).empty?
    end
  end

  it "covers every slot in the table" do
    expect(open_page_slots + open_corporate_slots + adult_promo_slots + %w[brand]).to match_array(MediaSlots::SLOTS.keys)
  end

  it "agrees with every slot's model rule on every combination of answers" do
    targets = (open_page_slots + open_corporate_slots + adult_promo_slots).map { |slot| [ slot, nil ] } +
              [ juice, lager, tobacco ].map { |brand| [ "brand", brand ] }
    combos = MediaAsset::USAGE_SCOPES.product([ true, false ], [ true, false ], [ true, false ])
    targets.each do |slot, brand|
      combos.each do |scope, alcohol, supplier, minors|
        answers = { usage_scope: scope, depicts_alcohol_or_tobacco: alcohol, needs_supplier_clearance: supplier,
                    shows_minors: minors, license_status: "licensed" }
        check(owner, slot: slot, answers: answers, brand_id: brand&.id)
        label = "#{slot} #{brand&.slug} #{answers}"
        photo = MediaAsset.new(answers.merge(status: "ready"))
        expect(conflicts.empty?).to eq(model_allows?(slot, photo, brand)), label
        conflicts.each do |conflict|
          expect(conflict["message"]).to be_present, label
          expect(conflict["reasons"]).to all(end_with(".")), label
        end
        # Each cause is filed under the question that answers it.
        expect(questions).to include("minors"), label if minors && brand != tobacco
        expect(questions).to eq([ nil ]), label if brand == tobacco
      end
    end
  end

  it "answers in plain words, under the question that causes it" do
    check(marketing, slot: "reward_item", answers: { usage_scope: "current_guam", shows_minors: true })
    expect(conflicts).to eq([ {
      "question" => "minors", "message" => "Photos for Rewards items can't show anyone who might be under 21.",
      "reasons" => [ "It may show someone under 21." ], "hold" => false
    } ])

    check(marketing, slot: "reward_item", answers: { usage_scope: "current_guam", shows_minors: false, depicts_alcohol_or_tobacco: true })
    expect(conflicts).to eq([])

    # An ordinary (open) event can't be marked for Current Guam.
    check(owner, slot: "event", answers: { usage_scope: "current_guam" })
    expect(conflicts.map { |c| [ c["question"], c["message"] ] })
      .to eq([ [ "site", "Photos for events must be for the Ambros website, not Current Guam." ] ])

    # "Shows alcohol" on the Ambros site is an alcohol brand photo: one sentence, under the alcohol question.
    check(owner, slot: "homepage", answers: { usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true })
    expect(conflicts.map { |c| [ c["question"], c["message"] ] })
      .to eq([ [ "alcohol", "Photos for the homepage can't show alcohol or tobacco." ] ])

    check(owner, slot: "homepage", answers: { needs_supplier_clearance: true })
    expect(questions).to eq([ "owner" ])

    check(site_editor, slot: "brand", brand_id: juice.id, answers: { usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true })
    expect(conflicts.first["message"]).to include("because it isn't a beer, wine or liquor brand")
  end

  it "files a problem under the question that decides it: tobacco, not alcohol" do
    # Ambros site, alcohol No, tobacco Yes: an open scope that "shows alcohol or tobacco".
    check(site_editor, slot: "brand", brand_id: lager.id, answers: { usage_scope: "open_corporate", depicts_alcohol_or_tobacco: true })
    expect(conflicts.map { |c| [ c["question"], c["message"] ] })
      .to eq([ [ "tobacco", "Photos for this brand's page can't show tobacco or vaping." ] ])
    check(marketing, slot: "reward_item", answers: { usage_scope: "archival_corporate", depicts_alcohol_or_tobacco: true })
    expect(questions).to eq([ "tobacco" ])
    check(owner, slot: "homepage", answers: { usage_scope: "open_corporate", depicts_alcohol_or_tobacco: true })
    expect(questions).to eq([ "tobacco" ])
  end

  it "treats an unanswered question as no problem yet" do
    check(marketing, slot: "reward_item", answers: {})
    expect(conflicts).to eq([])
    check(marketing, slot: "reward_item", answers: { shows_minors: nil, usage_scope: "" })
    expect(conflicts).to eq([])
  end

  # "Shows alcohol" answered before the website: a problem is reported only when every website
  # answer still to come would have it.
  describe "with the website (usage_scope) not answered yet" do
    it "reports nothing for spots that take alcohol on some site" do
      %w[event_21 reward_item promotion_hero].each do |slot|
        check(owner, slot: slot, answers: { depicts_alcohol_or_tobacco: true })
        expect(conflicts).to eq([]), slot
      end
      check(site_editor, slot: "brand", brand_id: lager.id, answers: { depicts_alcohol_or_tobacco: true })
      expect(conflicts).to eq([])
      check(site_editor, slot: "brand", brand_category_id: lager.brand_category.id, answers: { depicts_alcohol_or_tobacco: true })
      expect(conflicts).to eq([])
    end

    it "still reports what every website answer would have" do
      check(owner, slot: "homepage", answers: { depicts_alcohol_or_tobacco: true })
      expect(conflicts.map { |c| [ c["question"], c["message"] ] })
        .to eq([ [ "alcohol", "Photos for the homepage can't show alcohol or tobacco." ] ])
      check(site_editor, slot: "brand", brand_id: juice.id, answers: { depicts_alcohol_or_tobacco: true })
      expect(questions).to eq([ "alcohol" ])
      check(owner, slot: "event_21", answers: { depicts_alcohol_or_tobacco: true, shows_minors: true })
      expect(questions).to eq([ "minors" ])
    end
  end

  it "follows the kind a new brand is being given, and the rules every brand shares before that" do
    beer = lager.brand_category
    check(site_editor, slot: "brand", brand_category_id: beer.id, answers: { usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true })
    expect(conflicts).to eq([])
    check(site_editor, slot: "brand", answers: { usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true })
    expect(conflicts).to eq([])
    check(site_editor, slot: "brand", answers: { usage_scope: "gated_alcohol", shows_minors: true })
    expect(questions).to eq([ "minors" ])
    # No brand yet: the sentence talks about brand pages, not "this brand".
    expect(conflicts.first["message"]).to eq("Photos for brand pages can't show anyone who might be under 21.")
  end

  # The production rule for rights and supplier approval, for every slot and every rights answer:
  # the check agrees with MediaSlots.eligible? and with each model's real attach validation. Slice
  # M-Rights: where a record can be hidden, a photo that only waits for approval is a `hold`, not a
  # refusal: a hidden record takes it, and a shown one says it's waiting for approval.
  describe "in production" do
    before { allow(PlatformMode).to receive(:current).and_return("production") }

    def attachers
      {
        "homepage" => [ ->(a) { SiteSetting.current.tap { |s| s.hero_then_media = a } }, :hero_then_media ],
        "founder" => [ ->(a) { SiteSetting.current.tap { |s| s.founder_media = a } }, :founder_media ],
        "leadership" => [ ->(a) { LeadershipProfile.new(slug: "spec-check", name: "Synthetic", title: "Title", photo_media: a) }, :photo_media ],
        "history" => [ ->(a) { HistoryMilestone.new(era_slug: "spec-check", year_label: "1950", stop_location: "X", title: "X", body: "X", media: a) }, :media ],
        "history_photo" => [ lambda { |a|
          HistoryMilestone.new(era_slug: "spec-check", year_label: "1950", stop_location: "X", title: "X", body: "X", photo_media: a)
        }, :photo_media ],
        "community" => [ ->(a) { CommunityInitiative.new(slug: "spec-check", title: "X", body: "X", sort_order: 1, media: a) }, :media ],
        "event" => [ ->(a) { CuratedEvent.new(slug: "spec-check", title: "X", starts_at: 2.days.from_now, summary: "X", media: a) }, :media ],
        "event_21" => [ lambda { |a|
          CuratedEvent.new(slug: "spec-check", title: "X", starts_at: 2.days.from_now, summary: "X", age_gate_21: true, media: a)
        }, :media ],
        "island_hero" => [ ->(a) { Branch.new(slug: "spec-check", name: "X", territory_code: "GU", timezone: "Pacific/Guam", hero_media: a) }, :hero_media ],
        "island_crest" => [ ->(a) { Branch.new(slug: "spec-check", name: "X", territory_code: "GU", timezone: "Pacific/Guam", crest_media: a) }, :crest_media ],
        "brand" => [ ->(a) { Brand.new(brand_category: lager.brand_category, slug: "spec-check-l", name: "X", logo_media_asset: a) }, :logo_media_asset ],
        "promotion_hero" => [ ->(a) { Promotion.new(promotion_attributes(hero_media: a)) }, :hero_media_id ],
        "reward_item" => [ lambda { |a|
          RewardItem.new(slug: "spec-check", title: "X", short_name: "X", kind: "merch", category: "hats", points_cost: 1, stock_qty: 1, media: a)
        }, :media_id ]
      }
    end

    it "agrees with eligible? and the attach validations for every rights answer" do
      expect(attachers.keys).to match_array(MediaSlots::SLOTS.keys)
      MediaAsset::LICENSE_STATUSES.product([ true, false ]).each do |license, supplier|
        answers = { usage_scope: "open_corporate", depicts_alcohol_or_tobacco: false, shows_minors: false,
                    license_status: license, needs_supplier_clearance: supplier }
        photo = MediaAsset.create!(answers.merge(object_key: "media/2026/spec-check-#{license}-#{supplier}-large.webp",
                                                 alt_text: "Synthetic #{license}"))
        attachers.each do |slot, (build, attribute)|
          brand = slot == "brand" ? lager : nil
          label = "#{slot} #{license} supplier=#{supplier}"
          check(owner, slot: slot, answers: answers, brand_id: brand&.id)
          expected = MediaSlots.eligible?(photo, slot, brand: brand, mode: "production")
          held = MediaSlots.eligible?(photo, slot, brand: brand, mode: "production", hidden: true)
          expect(held).to eq(expected), label unless MediaSlots.holds_for_approval?(slot)
          expect(conflicts.empty?).to eq(expected), label
          expect(conflicts.any? { |c| c["hold"] }).to eq(held && !expected), label
          record = build.call(photo)
          record.active = true if record.has_attribute?(:active)
          record.valid?
          expect(record.errors[attribute].empty?).to eq(held), "#{label}: #{record.errors[attribute]}"
          expect(record.errors[:base].include?(MediaSlots::WAITING_FOR_APPROVAL_MESSAGE)).to eq(held && !expected), label
          if record.has_attribute?(:active)
            record.active = false
            record.valid?
            expect(record.errors[attribute].empty?).to eq(held), "#{label} hidden: #{record.errors[attribute]}"
            expect(record.errors[:base]).not_to include(MediaSlots::WAITING_FOR_APPROVAL_MESSAGE), label
          end
          expect(questions.uniq).to eq([ "owner" ]), label unless expected
        end
      end
    end
  end

  it "asks for cleared rights in production, at the owner question" do
    allow(PlatformMode).to receive(:current).and_return("production")
    check(owner, slot: "homepage", answers: { usage_scope: "open_corporate", license_status: "needs_rights" })
    expect(questions).to eq([ "owner" ])
    expect(conflicts.first["hold"]).to be(false)
    expect(conflicts.first["message"]).to include("Only the Owner or a marketing lead can do that.")
  end

  it "says a photo waiting for approval keeps a record hidden, where the record can be hidden (slice M-Rights)" do
    allow(PlatformMode).to receive(:current).and_return("production")
    check(owner, slot: "reward_item", answers: { usage_scope: "current_guam", license_status: "needs_rights" })
    expect(questions).to eq([ "owner" ])
    expect(conflicts.first["hold"]).to be(true)
    expect(conflicts.first["message"]).to eq(
      "Only the Owner or a marketing lead can approve this photo for the live site. You can still use it, " \
      "but the Rewards item stays hidden on the live site until they approve it."
    )
    # A supplier photo is never fine on a leadership portrait (the open-page rule), hidden or not.
    check(owner, slot: "leadership", answers: { usage_scope: "open_corporate", license_status: "licensed", needs_supplier_clearance: true })
    expect(conflicts.map { |c| c["hold"] }).to eq([ false ])
  end

  describe "who may ask (the same as uploading into the slot)" do
    it "lets section managers check their own spots only" do
      check(island_manager, slot: "island_hero", branch_id: guam.id)
      expect(response).to have_http_status(:ok)
      check(island_manager, slot: "island_hero", branch_id: saipan.id)
      expect(response).to have_http_status(:forbidden)
      check(island_manager, slot: "reward_item")
      expect(response).to have_http_status(:forbidden)
      check(marketing, slot: "reward_item")
      expect(response).to have_http_status(:ok)
    end

    it "keeps out staff without a photo spot, and needs a real spot" do
      check(hr, slot: "homepage")
      expect(response).to have_http_status(:forbidden)
      check(island_manager, slot: "")
      expect(response).to have_http_status(:forbidden)
      check(island_manager, slot: "no_such_spot")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("unknown_slot")
      check(owner, slot: "no_such_spot")
      expect(response.parsed_body["code"]).to eq("unknown_slot")
    end

    it "needs a sign-in" do
      post "/api/v1/admin/media_uploads/check", params: { slot: "homepage" }, as: :json
      expect(response).to have_http_status(:unauthorized)
    end
  end

  describe "finalize refuses a slot conflict unless staff keep the photo in Photos only" do
    def upload!(user, **params)
      bytes = "synthetic-bytes"
      post "/api/v1/admin/media_uploads",
           params: { filename: "crew.jpg", content_type: "image/jpeg", byte_size: bytes.bytesize }.merge(params),
           as: :json, headers: staff_headers(user)
      expect(response).to have_http_status(:created), response.body
      private_storage.put_object(key: response.parsed_body.dig("upload", "fields", "key"), body: bytes, content_type: "image/jpeg")
      response.parsed_body.dig("media_upload", "id")
    end

    def finalize(user, upload_id, keep_in_photos: nil, **answers)
      body = { media_asset: { alt_text: "Synthetic crew at the dock", license_status: "needs_rights",
                              usage_scope: "current_guam", depicts_alcohol_or_tobacco: false,
                              needs_supplier_clearance: false, shows_minors: false }.merge(answers) }
      body[:keep_in_photos] = keep_in_photos unless keep_in_photos.nil?
      post "/api/v1/admin/media_uploads/#{upload_id}/finalize", params: body, as: :json, headers: staff_headers(user)
    end

    it "refuses before any photo is made, then takes it when staff choose Photos only" do
      upload_id = upload!(marketing, slot: "reward_item")
      expect do
        finalize(marketing, upload_id, shows_minors: true)
      end.not_to change(MediaAsset, :count)
      expect(response).to have_http_status(:unprocessable_content)
      body = response.parsed_body
      expect(body["code"]).to eq("slot_conflict")
      expect(body["message"]).to start_with("This photo can't be used here. Photos for Rewards items can't show anyone who might be under 21.")
      expect(body["details"]).to eq("minors" => [ "Photos for Rewards items can't show anyone who might be under 21." ])
      expect(body["conflicts"].map { |c| c["question"] }).to eq([ "minors" ])
      expect(MediaUpload.find_by!(public_id: upload_id).status).to eq("pending")

      # The stored file is still there: the same upload goes through once staff choose Photos only.
      expect do
        finalize(marketing, upload_id, shows_minors: true, keep_in_photos: true)
      end.to change(MediaAsset, :count).by(1)
      expect(response).to have_http_status(:accepted), response.body
      expect(MediaAsset.last.shows_minors).to be(true)
    end

    it "lets answers that fit through, and leaves uploads without a spot alone" do
      upload_id = upload!(marketing, slot: "reward_item")
      finalize(marketing, upload_id)
      expect(response).to have_http_status(:accepted), response.body

      library_id = upload!(owner)
      finalize(owner, library_id, shows_minors: true, usage_scope: "open_corporate")
      expect(response).to have_http_status(:accepted), response.body
    end

    it "checks the spot the upload was started for, not one sent later" do
      upload_id = upload!(island_manager, slot: "island_hero", branch_id: guam.id)
      finalize(island_manager, upload_id, usage_scope: "current_guam", slot: "reward_item")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["details"].keys).to eq([ "site" ])
    end

    # Staff change a saved brand's kind and upload before saving: the picker and the check follow
    # the new kind, and so does finalize, from the kind pinned when the upload started.
    it "follows a saved brand's new kind, pinned at presign, in both directions" do
      to_beer = upload!(site_editor, slot: "brand", brand_id: juice.id, brand_category_id: lager.brand_category.id)
      finalize(site_editor, to_beer, usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true)
      expect(response).to have_http_status(:accepted), response.body

      to_juice = upload!(site_editor, slot: "brand", brand_id: lager.id, brand_category_id: juice.brand_category.id)
      expect do
        finalize(site_editor, to_juice, usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true)
      end.not_to change(MediaAsset, :count)
      expect(response.parsed_body["code"]).to eq("slot_conflict")
      expect(response.parsed_body["details"].keys).to eq([ "alcohol" ])

      # The check gives the same answers for the same brand and kind.
      check(site_editor, slot: "brand", brand_id: juice.id, brand_category_id: lager.brand_category.id,
                         answers: { usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true })
      expect(conflicts).to eq([])
      check(site_editor, slot: "brand", brand_id: lager.id, brand_category_id: juice.brand_category.id,
                         answers: { usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true })
      expect(questions).to eq([ "alcohol" ])
    end

    it "keeps the brand fixed when the upload started, and checks a brand not saved yet" do
      # A kind sent only at finalize changes nothing: the brand and kind are pinned at presign.
      upload_id = upload!(site_editor, slot: "brand", brand_id: juice.id)
      post "/api/v1/admin/media_uploads/#{upload_id}/finalize",
           params: { brand_category_id: lager.brand_category.id,
                     media_asset: { alt_text: "Synthetic pour", license_status: "needs_rights", usage_scope: "gated_alcohol",
                                    depicts_alcohol_or_tobacco: true, needs_supplier_clearance: false, shows_minors: false } },
           as: :json, headers: staff_headers(site_editor)
      expect(response.parsed_body["code"]).to eq("slot_conflict")

      # No brand and no kind: the rules every brand shares still apply.
      new_brand_id = upload!(site_editor, slot: "brand")
      expect { finalize(site_editor, new_brand_id, usage_scope: "gated_alcohol", shows_minors: true) }.not_to change(MediaAsset, :count)
      expect(response.parsed_body["details"].keys).to eq([ "minors" ])
      finalize(site_editor, new_brand_id, usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true)
      expect(response).to have_http_status(:accepted), response.body
    end

    it "checks a brand upload against the brand's kind" do
      upload_id = upload!(site_editor, slot: "brand", brand_id: juice.id)
      finalize(site_editor, upload_id, usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true)
      expect(response.parsed_body["code"]).to eq("slot_conflict")

      lager_id = upload!(site_editor, slot: "brand", brand_id: lager.id)
      finalize(site_editor, lager_id, usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true)
      expect(response).to have_http_status(:accepted), response.body
    end
  end
end

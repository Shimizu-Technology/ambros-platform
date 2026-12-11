require "rails_helper"

# Slice M-Rights: production photo rights.
# - Trusted editors mark Ambros's own photos themselves; media.rights stays for "We have permission"
#   and supplier approvals (PLAN decision 2).
# - In production, a photo waiting for approval may sit only on a record hidden from the public, and
#   the record can't be shown until it's approved (never a silent blank on the live site).
# - "Supplier photo, approved" keeps who recorded it, when, and a note.
# - The approval queue's count for the Overview.
RSpec.describe "Admin media rights and approval", type: :request do
  let(:owner) { staff_with_roles!("owner") }
  let(:site_editor) { staff_with_roles!("ambros-site-editor") }
  let(:marketing) { staff_with_roles!("current-guam-marketing") }
  let(:hr) { staff_with_roles!("hr") }

  before { configure_test_clerk_jwks! }

  def photo(key, **attrs)
    MediaAsset.create!({ object_key: "media/2026/spec-rights-#{key}-large.webp", alt_text: "Synthetic #{key}",
                         license_status: "licensed", usage_scope: "current_guam",
                         variants: { "thumb" => "media/2026/spec-rights-#{key}-thumb.webp" } }.merge(attrs))
  end

  def reward_item(media, active:)
    RewardItem.new(slug: "spec-rights-#{SecureRandom.hex(3)}", title: "Synthetic cap", short_name: "Cap", kind: "merch",
                   category: "hats", points_cost: 1, stock_qty: 1, media: media, active: active)
  end

  describe "in production" do
    before { allow(PlatformMode).to receive(:current).and_return("production") }

    let!(:waiting) { photo("waiting", license_status: "needs_rights") }

    it "lets a hidden record keep a photo waiting for approval, and refuses showing it until it's approved" do
      item = reward_item(waiting, active: false)
      expect(item.save).to be(true), item.errors.full_messages.inspect

      item.active = true
      expect(item.save).to be(false)
      expect(item.errors.full_messages).to eq([ MediaSlots::WAITING_FOR_APPROVAL_MESSAGE ])

      waiting.update!(license_status: "licensed")
      item.active = true
      expect(item.save).to be(true), item.errors.full_messages.inspect
    end

    it "never lets a shown record take a photo waiting for approval" do
      item = reward_item(waiting, active: true)
      expect(item.save).to be(false)
      expect(item.errors.full_messages).to eq([ MediaSlots::WAITING_FOR_APPROVAL_MESSAGE ])
      expect(waiting.public_payload).to be_nil
    end

    it "keeps refusing it on the homepage, which can't be hidden" do
      open_photo = photo("open-waiting", license_status: "needs_rights", usage_scope: "open_corporate")
      setting = SiteSetting.current
      setting.hero_then_media = open_photo
      expect(setting.valid?).to be(false)
      expect(setting.errors[:hero_then_media].join).to include("its rights aren't cleared for the live site yet")
    end

    it "lets the guard take approval back from a photo on a hidden record, but not on a shown one" do
      cleared = photo("cleared")
      reward_item(cleared, active: false).save!
      expect(cleared.update(license_status: "needs_rights")).to be(true)

      shown = photo("shown")
      reward_item(shown, active: true).save!
      expect(shown.update(license_status: "needs_rights")).to be(false)
      expect(shown.errors[:license_status].join).to include("its rights aren't cleared for the live site yet")
    end

    it "offers a waiting photo in the picker as fitting while the record stays hidden" do
      get "/api/v1/admin/media_assets/picker", params: { slot: "reward_item" }, headers: staff_headers(marketing)
      expect(response).to have_http_status(:ok)
      option = response.parsed_body["options"].find { |o| o["id"] == waiting.id }
      expect(option).to include("eligible" => true, "waiting_for_approval" => true, "hidden_only" => true)

      open_waiting = photo("open-waiting", license_status: "needs_rights", usage_scope: "open_corporate")
      get "/api/v1/admin/media_assets/picker", params: { slot: "homepage" }, headers: staff_headers(owner)
      option = response.parsed_body["options"].find { |o| o["id"] == open_waiting.id }
      expect(option).to include("eligible" => false, "hidden_only" => false)
      expect(option["reasons"]).to include("Its rights aren't cleared for the live site yet.")
    end
  end

  describe "who may clear a photo" do
    let!(:crate) { photo("crate", license_status: "needs_rights", needs_supplier_clearance: true) }

    it "lets editors without media.rights mark Ambros's own photos, never a supplier's" do
      plain = photo("plain", license_status: "needs_rights", needs_supplier_clearance: false)
      patch "/api/v1/admin/media_assets/#{plain.id}", params: { license_status: "ambros_official" }, as: :json,
                                                      headers: staff_headers(site_editor)
      expect(response).to have_http_status(:ok)

      patch "/api/v1/admin/media_assets/#{crate.id}", params: { license_status: "ambros_official", needs_supplier_clearance: false },
                                                      as: :json, headers: staff_headers(site_editor)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("media_rights_required")
      expect(crate.reload.needs_supplier_clearance).to be(true)
    end

    it "records a supplier's approval with who, when and a note, for media.rights only" do
      patch "/api/v1/admin/media_assets/#{crate.id}",
            params: { media_asset: { supplier_approved: true, supplier_approval_note: "Synthetic supplier email" } },
            as: :json, headers: staff_headers(site_editor)
      expect(response).to have_http_status(:forbidden)
      expect(crate.reload.supplier_approved_at).to be_nil

      patch "/api/v1/admin/media_assets/#{crate.id}",
            params: { media_asset: { supplier_approved: true, supplier_approval_note: "  Synthetic supplier email  " } },
            as: :json, headers: staff_headers(marketing)
      expect(response).to have_http_status(:ok), response.body
      body = response.parsed_body["media_asset"]
      expect(body).to include("needs_supplier_clearance" => false, "license_status" => "licensed", "cleared_for_live" => true,
                              "waiting_for_approval" => false, "supplier_approval_note" => "Synthetic supplier email",
                              "supplier_approved_by" => marketing.full_name)
      expect(body["supplier_approved_at"]).to be_present
      expect(crate.reload.supplier_approved_by_staff_user_id).to eq(marketing.id)

      entry = AuditLog.where(action: "media_asset.supplier_approved", target_id: crate.id).sole
      expect(entry.metadata_json).to eq("with_note" => true)
      expect(AuditLogPresenter.present([ entry ]).first[:summary]).to include("recorded the supplier's approval of the photo")

      # Back to waiting on the supplier: the approval goes with it.
      patch "/api/v1/admin/media_assets/#{crate.id}", params: { needs_supplier_clearance: true }, as: :json,
                                                      headers: staff_headers(marketing)
      expect(response).to have_http_status(:ok)
      expect(crate.reload.attributes.slice("supplier_approved_at", "supplier_approved_by_staff_user_id", "supplier_approval_note"))
        .to eq("supplier_approved_at" => nil, "supplier_approved_by_staff_user_id" => nil, "supplier_approval_note" => nil)
    end

    it "keeps the approval note short" do
      patch "/api/v1/admin/media_assets/#{crate.id}",
            params: { media_asset: { supplier_approved: true, supplier_approval_note: "x" * 301 } },
            as: :json, headers: staff_headers(marketing)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("Keep the approval note under 300 characters.")
    end
  end

  describe "GET approval_queue" do
    it "counts the photos waiting for approval, and those already chosen for a record" do
      photo("ok")
      photo("supplier", needs_supplier_clearance: true)
      on_item = photo("on-item", license_status: "needs_rights")
      photo("archived", license_status: "needs_rights", status: "archived")
      reward_item(on_item, active: false).save!

      get "/api/v1/admin/media_assets/approval_queue", headers: staff_headers(site_editor)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body).to eq("waiting" => 2, "on_records" => 1)
    end

    it "is for people who see the media library" do
      get "/api/v1/admin/media_assets/approval_queue", headers: staff_headers(hr)
      expect(response).to have_http_status(:forbidden)
    end
  end
end

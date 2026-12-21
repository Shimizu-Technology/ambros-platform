require "rails_helper"

# Slice F0: GET /api/v1/admin/overview. Each person gets only the counts they may see, each under
# the same scope as the screen it links to, and the endpoint runs a fixed set of COUNT queries.
# Slice O1 adds what needs this person now: inquiries given to them, HåfaPass events to review,
# invites nobody used, and sold out counted apart from running low.
RSpec.describe "Admin overview counts", type: :request do
  let!(:guam) { Branch.create!(slug: "spec-ov-guam", name: "Spec Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:saipan) { Branch.create!(slug: "spec-ov-saipan", name: "Spec Saipan", territory_code: "MP", timezone: "Pacific/Guam") }
  let!(:store_a) { shop_store!(slug: "spec-ov-store-a") }
  let!(:store_b) { shop_store!(slug: "spec-ov-store-b") }
  let!(:item) { shop_item!(slug: "spec-ov-hat", points: 30, stock: 50) }
  let!(:guam_desk) { staff_with_roles!([ "inquiries-desk", { branch: guam } ]) }

  ALL_KEYS = %w[
    new_inquiries assigned_to_me new_applications pickups_today photos_to_clear announcements_ending_soon
    low_stock_items sold_out_items events_to_review failed_alerts stale_invites
  ].freeze

  before do
    configure_test_clerk_jwks!
    seed_counts!
  end

  def seed_counts!
    # Rows from db:seed (sample prizes and the like) would count too; take them out of every number
    # inside this example's transaction.
    RewardItem.where.not(id: item.id).update_all(active: false)
    Announcement.update_all(active: false)
    Inquiry.update_all(status: "closed")
    JobApplication.update_all(status: "closed")
    MediaAsset.update_all(license_status: "licensed", needs_supplier_clearance: false)
    RewardRedemption.where(status: "pending_pickup").update_all(pickup_date: Date.new(2000, 1, 1))
    ExternalEventSnapshot.where(status: "candidate").update_all(status: "ignored")
    StaffUser.where(clerk_user_id: nil).update_all(deactivated_at: Time.current)

    # Inquiries: two new in Guam, one new in Saipan, one already given to the Guam desk, and one
    # the Guam desk closed (no longer theirs to do).
    2.times { inquiry!(guam) }
    inquiry!(saipan)
    inquiry!(guam).update!(status: "assigned", assigned_to_staff_user: guam_desk)
    inquiry!(guam).update!(status: "closed", closing_outcome: "done", assigned_to_staff_user: guam_desk)

    # Applications: one new in Guam, two new in Saipan, one being reviewed in Saipan.
    guam_job = job!(guam, "spec-ov-guam-job")
    saipan_job = job!(saipan, "spec-ov-saipan-job")
    application!(guam_job)
    2.times { application!(saipan_job) }
    application!(saipan_job).update!(status: "reviewing")

    # Pickups: two due today at store A, one today at store B, one tomorrow at store A.
    2.times { |i| pickup!(store_a, 61 + i, due_today: true) }
    pickup!(store_b, 63, due_today: true)
    pickup!(store_a, 64, due_today: false)

    # Photos: two waiting (no rights yet; supplier approval pending), one cleared, one still processing.
    photo!("spec-ov/needs-rights.jpg", license_status: "needs_rights")
    photo!("spec-ov/supplier.jpg", license_status: "licensed", needs_supplier_clearance: true)
    photo!("spec-ov/cleared.jpg", license_status: "licensed")
    photo!("spec-ov/processing.jpg", license_status: "needs_rights", status: "processing")

    # Announcements live now and ending within a week: one for every island, one Guam, one Saipan.
    announcement!(nil, ends_in: 3.days)
    announcement!(guam, ends_in: 2.days)
    announcement!(saipan, ends_in: 2.days)
    # Not counted: ends later, already ended, hidden, or not started yet.
    announcement!(guam, ends_in: 30.days)
    announcement!(guam, ends_in: 1.day, starts: 3.days.ago).update_columns(ends_at: 1.hour.ago)
    announcement!(guam, ends_in: 2.days, active: false)
    announcement!(guam, ends_in: 3.days, starts: 1.day.from_now)

    # Prize items: one low (2 left), one sold out, and three not counted (plenty, hidden, raffle).
    shop_item!(slug: "spec-ov-low", stock: 2)
    shop_item!(slug: "spec-ov-out", stock: 0)
    shop_item!(slug: "spec-ov-hidden-low", stock: 1, active: false)
    shop_item!(slug: "spec-ov-raffle", kind: "raffle", stock: 0)

    # HåfaPass events: two waiting (tomorrow, no date yet); not counted: started days ago, ignored.
    snapshot!(starts_at: 1.day.from_now)
    snapshot!(starts_at: nil)
    snapshot!(starts_at: 3.days.ago)
    snapshot!(starts_at: 2.days.from_now, status: "ignored")

    # Invites: two need the Owner (sent days ago and unused; never sent, past the delivery window).
    # Not counted: sent yesterday, turned off, already signed in, still being sent.
    inviter = staff_with_roles!("owner")
    invitee!(invited_at: 5.days.ago)
    invitee!(invited_by: inviter, created_at: 10.minutes.ago)
    invitee!(invited_at: 1.day.ago)
    invitee!(invited_at: 5.days.ago, deactivated_at: 1.day.ago)
    invitee!(invited_at: 5.days.ago, clerk_user_id: "user_spec_ov_#{SecureRandom.hex(3)}")
    invitee!(invited_by: inviter)
  end

  def snapshot!(starts_at:, status: "candidate")
    ExternalEventSnapshot.create!(source: "hafapass", external_id: "spec-ov-#{SecureRandom.hex(4)}", status: status,
                                  synced_at: Time.current, starts_at: starts_at, payload_json: { "title" => "Spec event" })
  end

  def invitee!(**attrs)
    StaffUser.create!({ email: "invitee-#{SecureRandom.hex(4)}@example.test", full_name: "Synthetic Invitee" }.merge(attrs))
  end

  def inquiry!(branch)
    Inquiry.create!(kind: "general", branch: branch, contact_name: "Synthetic Buyer",
                    contact_email: "buyer-#{SecureRandom.hex(3)}@example.test", message: "Synthetic overview inquiry")
  end

  def job!(branch, slug)
    JobPosting.create!(branch: branch, slug: slug, title: slug.titleize, employment_type: "full_time",
                       summary: "Synthetic", status: "open")
  end

  def application!(job)
    JobApplication.create!(
      job_posting: job, branch: job.branch, applicant_full_name: "Synthetic Applicant",
      applicant_email: "applicant-#{SecureRandom.hex(3)}@example.test", applicant_phone: "+1 (671) 000-0000",
      answers_json: [], consent_attested: true, consent_attested_at: Time.current,
      privacy_notice_version: "2026-12-v1", retain_until: 12.months.from_now
    )
  end

  # Booked yesterday for today's pickup, or booked today for the next open day.
  def pickup!(store, suffix, due_today:)
    member = create_active_member!(demo_phone(suffix))
    grant_points!(member, 100)
    booked_at = due_today ? 1.day.ago : Time.current
    RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                 pickup_date: next_pickup_date(store, from: booked_at).iso8601,
                                 pickup_window: "mid", now: booked_at).redemption
  end

  def photo!(key, **attrs)
    MediaAsset.create!({ object_key: key, alt_text: "Synthetic overview photo", usage_scope: "open_corporate" }.merge(attrs))
  end

  def announcement!(branch, ends_in:, starts: 1.day.ago, active: true)
    Announcement.create!(title: "Spec notice", body: "Synthetic", branch: branch, timezone: "Pacific/Guam",
                         starts_at: starts, ends_at: Time.current + ends_in, active: active)
  end

  def overview_as(user)
    get "/api/v1/admin/overview", headers: staff_headers(user)
    expect(response).to have_http_status(:ok)
    response.parsed_body
  end

  describe "permission matrix" do
    it "gives the Owner every count, across every island and store" do
      body = overview_as(staff_with_roles!("owner"))
      expect(body["counts"]).to eq(
        "new_inquiries" => 3, "assigned_to_me" => 0, "new_applications" => 3, "pickups_today" => 3,
        "photos_to_clear" => 2, "announcements_ending_soon" => 3, "low_stock_items" => 1, "sold_out_items" => 1,
        "events_to_review" => 2, "failed_alerts" => 0, "stale_invites" => 2
      )
      # Everything is the Owner's to act on, except failed alerts (they have their own warning).
      expect(body["needs"]).to eq(body["counts"].except("failed_alerts"))
      expect(body).to include("ending_soon_days" => 7, "low_stock_at" => 5)
      expect(response.headers["Cache-Control"]).to include("no-store")
    end

    {
      "an inquiries desk for Guam" => [ [ "inquiries-desk", :guam ], { "new_inquiries" => 2, "assigned_to_me" => 0 } ],
      "HR for Saipan" => [ [ "hr", :saipan ], { "new_applications" => 2 } ],
      "HR everywhere" => [ [ "hr", nil ], { "new_applications" => 3 } ],
      "pickup staff at store A" => [ [ "pickup-staff", :store_a ], { "pickups_today" => 2 } ],
      "Current Guam marketing (clears photos)" => [ [ "current-guam-marketing", nil ],
                                                    { "photos_to_clear" => 2, "low_stock_items" => 1, "sold_out_items" => 1,
                                                      "events_to_review" => 2 } ],
      "the Ambros site editor (uploads, can't clear)" => [ [ "ambros-site-editor", nil ], { "announcements_ending_soon" => 3 } ],
      "an island manager for Guam" => [ [ "island-manager", :guam ],
                                        { "new_inquiries" => 2, "assigned_to_me" => 0, "new_applications" => 1, "announcements_ending_soon" => 1 } ],
      # Can see the HåfaPass queue but not decide, so no events to review.
      "read-only staff" => [ [ "read-only", nil ],
                             { "announcements_ending_soon" => 3, "low_stock_items" => 1, "sold_out_items" => 1 } ]
    }.each do |persona, ((role, scope_name), expected)|
      it "gives #{persona} only their counts" do
        scope =
          case scope_name
          when :guam, :saipan then { branch: public_send(scope_name) }
          when :store_a then { store: store_a }
          else {}
          end
        body = overview_as(staff_with_roles!([ role, scope ]))
        expect(body["counts"]).to eq(expected)
        expect(body["counts"].keys - ALL_KEYS).to be_empty
      end
    end

    it "counts open inquiries given to this person, on their islands only" do
      expect(overview_as(guam_desk)["counts"]).to include("new_inquiries" => 2, "assigned_to_me" => 1)

      # Moved to Saipan, outside the desk's island: not on their list, so not counted.
      Inquiry.where(assigned_to_staff_user: guam_desk, status: "assigned").update_all(branch_id: saipan.id)
      expect(overview_as(guam_desk)["counts"]).to include("assigned_to_me" => 0)
    end

    it "keeps work someone can only look at out of Needs you now, even an inquiry given to them" do
      viewer = staff_with_roles!(custom_role!("Spec inquiries viewer", "inquiries" => "view"))
      inquiry!(guam).update!(status: "assigned", assigned_to_staff_user: viewer)

      body = overview_as(viewer)
      expect(body["counts"]).to eq("new_inquiries" => 3, "assigned_to_me" => 1)
      expect(body["needs"]).to eq({})
    end

    it "counts Needs you now only on the islands where someone can make changes" do
      # Manages Guam, only looks at every other island (two roles).
      everywhere = custom_role!("Spec ops viewer", "inquiries" => "view", "careers.applications" => "view",
                                                   "ambros.announcements" => "view")
      guam_editor = custom_role!("Spec Guam ops", "inquiries" => "manage", "careers.applications" => "manage",
                                                  "ambros.announcements" => "manage")
      mixed = staff_with_roles!(everywhere, [ guam_editor, { branch: guam } ])
      inquiry!(saipan).update!(status: "assigned", assigned_to_staff_user: mixed)
      inquiry!(guam).update!(status: "assigned", assigned_to_staff_user: mixed)

      body = overview_as(mixed)
      expect(body["counts"]).to eq(
        "new_inquiries" => 3, "assigned_to_me" => 2, "new_applications" => 3, "announcements_ending_soon" => 3
      )
      expect(body["needs"]).to eq(
        "new_inquiries" => 2, "assigned_to_me" => 1, "new_applications" => 1, "announcements_ending_soon" => 1
      )
    end

    it "counts photos to clear only for people who can also open the media library" do
      rights_only = custom_role!("Spec rights only", "media.rights" => "manage")
      expect(overview_as(staff_with_roles!(rights_only))["counts"]).to eq({})

      rights_and_library = custom_role!("Spec rights and library", "media.rights" => "manage", "media.assets" => "view")
      expect(overview_as(staff_with_roles!(rights_and_library))["counts"]).to eq("photos_to_clear" => 2)
    end

    it "returns no counts to someone whose role covers none of these lists" do
      role = custom_role!("Spec brands only", "ambros.brands" => "manage")
      expect(overview_as(staff_with_roles!(role))["counts"]).to eq({})
    end

    it "refuses a request with no sign-in, and a deactivated staff member" do
      get "/api/v1/admin/overview"
      expect(response).to have_http_status(:unauthorized)

      get "/api/v1/admin/overview", headers: staff_headers(staff_with_roles!("owner", deactivated: true))
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("staff_deactivated")
    end
  end

  describe "query cost" do
    it "runs one COUNT per number, and the same queries however much data there is" do
      owner = staff_with_roles!("owner")
      headers = staff_headers(owner)
      get "/api/v1/admin/overview", headers: headers # warm-up: the sign-in's one-off writes

      counts = count_queries(matching: /SELECT COUNT/i) { get "/api/v1/admin/overview", headers: headers }
      expect(counts).to eq(ALL_KEYS.size)
      before_total = count_queries { get "/api/v1/admin/overview", headers: headers }

      3.times { inquiry!(saipan) }
      3.times { |i| photo!("spec-ov/more-#{i}.jpg", license_status: "placeholder") }
      announcement!(saipan, ends_in: 1.day)
      shop_item!(slug: "spec-ov-low-2", stock: 1)
      shop_item!(slug: "spec-ov-out-2", stock: 0)
      snapshot!(starts_at: 4.days.from_now)
      invitee!(invited_at: 9.days.ago)

      after_total = count_queries { get "/api/v1/admin/overview", headers: headers }
      expect(after_total).to eq(before_total)
      expect(response.parsed_body["counts"]).to include("new_inquiries" => 6, "photos_to_clear" => 5,
                                                        "announcements_ending_soon" => 4, "low_stock_items" => 2,
                                                        "sold_out_items" => 2, "events_to_review" => 3,
                                                        "stale_invites" => 3)
    end
  end
end

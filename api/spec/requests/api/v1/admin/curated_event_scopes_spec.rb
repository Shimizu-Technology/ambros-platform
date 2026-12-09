require "rails_helper"

# Spec §3a: ambros.events covers site_scope ambros, current.events covers current, and a `both`
# event can be viewed with either but changed only with manage on both. Updates need manage for
# the stored scope (read under a row lock) and the requested scope.
RSpec.describe "Admin curated event site scopes", type: :request do
  let!(:ambros_only) { staff_with_roles!(custom_role!("Ambros events", "ambros.events" => "manage")) }
  let!(:current_only) { staff_with_roles!("current-guam-marketing") }
  let!(:both_sites) { staff_with_roles!("ambros-site-editor", "current-guam-marketing") }
  let!(:current_viewer) { staff_with_roles!(custom_role!("CG events viewer", "current.events" => "view")) }

  let!(:ambros_event) { create_event("scope-ambros", "ambros") }
  let!(:current_event) { create_event("scope-current", "current") }
  let!(:both_event) { create_event("scope-both", "both") }

  before { configure_test_clerk_jwks! }

  def create_event(slug, scope)
    CuratedEvent.create!(slug: slug, title: slug.titleize, site_scope: scope, timezone: "Pacific/Guam",
                         starts_at: 5.days.from_now, summary: "Synthetic", source_kind: "curated")
  end

  def h(user) = staff_headers(user).merge("Content-Type" => "application/json")

  def listed_slugs(user)
    get "/api/v1/admin/curated_events", headers: h(user)
    expect(response).to have_http_status(:ok)
    response.parsed_body["curated_events"].map { |e| e["slug"] } & %w[scope-ambros scope-current scope-both]
  end

  it "lists only events on a site the person can view; a both event shows with either permission" do
    expect(listed_slugs(ambros_only)).to contain_exactly("scope-ambros", "scope-both")
    expect(listed_slugs(current_only)).to contain_exactly("scope-current", "scope-both")
    expect(listed_slugs(current_viewer)).to contain_exactly("scope-current", "scope-both")
    expect(listed_slugs(both_sites)).to contain_exactly("scope-ambros", "scope-current", "scope-both")
  end

  it "creates only on sites the person manages; both needs both" do
    { "ambros" => [ ambros_only ], "current" => [ current_only ], "both" => [ both_sites ] }.each do |scope, allowed|
      [ ambros_only, current_only, both_sites ].each do |user|
        post "/api/v1/admin/curated_events",
             params: { slug: "new-#{scope}-#{user.id}", title: "New", site_scope: scope, timezone: "Pacific/Guam",
                       starts_at: 3.days.from_now.iso8601, summary: "Synthetic", source_kind: "curated" }.to_json,
             headers: h(user)
        expected = allowed.include?(user) || user == both_sites ? :created : :forbidden
        expect(response).to have_http_status(expected), "#{user.primary_role} creating #{scope}: #{response.status}"
      end
    end
    post "/api/v1/admin/curated_events", params: { slug: "viewer-new", title: "X", site_scope: "current" }.to_json, headers: h(current_viewer)
    expect(response).to have_http_status(:forbidden)
  end

  it "refuses moving an event onto or off a site the person doesn't manage" do
    patch "/api/v1/admin/curated_events/#{current_event.id}", params: { site_scope: "ambros" }.to_json, headers: h(current_only)
    expect(response).to have_http_status(:forbidden)
    expect(response.parsed_body["code"]).to eq("event_scope_forbidden")
    patch "/api/v1/admin/curated_events/#{current_event.id}", params: { site_scope: "both" }.to_json, headers: h(current_only)
    expect(response).to have_http_status(:forbidden)
    patch "/api/v1/admin/curated_events/#{ambros_event.id}", params: { title: "Edited" }.to_json, headers: h(current_only)
    expect(response).to have_http_status(:forbidden)
    expect(current_event.reload.site_scope).to eq("current")
    expect(ambros_event.reload.title).to eq("Scope Ambros")

    patch "/api/v1/admin/curated_events/#{current_event.id}", params: { title: "Edited" }.to_json, headers: h(current_only)
    expect(response).to have_http_status(:ok)
    patch "/api/v1/admin/curated_events/#{current_event.id}", params: { title: "Viewer edit" }.to_json, headers: h(current_viewer)
    expect(response).to have_http_status(:forbidden)
  end

  it "changing or deleting a both event needs manage on both; the both manager can move it to one site" do
    [ ambros_only, current_only ].each do |user|
      patch "/api/v1/admin/curated_events/#{both_event.id}", params: { title: "Edited" }.to_json, headers: h(user)
      expect(response).to have_http_status(:forbidden)
      patch "/api/v1/admin/curated_events/#{both_event.id}", params: { site_scope: user == ambros_only ? "ambros" : "current" }.to_json, headers: h(user)
      expect(response).to have_http_status(:forbidden)
      delete "/api/v1/admin/curated_events/#{both_event.id}", headers: h(user)
      expect(response).to have_http_status(:forbidden)
    end
    expect(both_event.reload.site_scope).to eq("both")

    patch "/api/v1/admin/curated_events/#{both_event.id}", params: { site_scope: "current" }.to_json, headers: h(both_sites)
    expect(response).to have_http_status(:ok)
    expect(both_event.reload.site_scope).to eq("current")

    delete "/api/v1/admin/curated_events/#{current_event.id}", headers: h(ambros_only)
    expect(response).to have_http_status(:forbidden)
    delete "/api/v1/admin/curated_events/#{current_event.id}", headers: h(current_only)
    expect(response).to have_http_status(:ok)
  end

  it "reads the stored scope under a row lock" do
    expect_any_instance_of(CuratedEvent).to receive(:lock!).and_call_original
    patch "/api/v1/admin/curated_events/#{current_event.id}", params: { title: "Locked edit" }.to_json, headers: h(current_only)
    expect(response).to have_http_status(:ok)
  end

  # The scope check normalizes exactly as the model does before saving, so case and padding
  # can't slip an event past it onto a site the person doesn't manage.
  [ "AMBROS", "BOTH", " ambros ", "Both " ].each do |raw_scope|
    it "refuses #{raw_scope.inspect} for a Current Guam-only editor on create and update" do
      post "/api/v1/admin/curated_events",
           params: { slug: "sneaky-#{raw_scope.strip.downcase}", title: "Sneaky", site_scope: raw_scope, timezone: "Pacific/Guam",
                     starts_at: 3.days.from_now.iso8601, summary: "Synthetic", source_kind: "curated" }.to_json,
           headers: h(current_only)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("event_scope_forbidden")
      expect(CuratedEvent.where(slug: "sneaky-#{raw_scope.strip.downcase}")).not_to exist

      patch "/api/v1/admin/curated_events/#{current_event.id}", params: { site_scope: raw_scope }.to_json, headers: h(current_only)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("event_scope_forbidden")
      expect(current_event.reload.site_scope).to eq("current")
    end
  end

  it "accepts a padded or capitalised scope the person does manage, saved normalized" do
    post "/api/v1/admin/curated_events",
         params: { slug: "padded-current", title: "Padded", site_scope: " CURRENT ", timezone: "Pacific/Guam",
                   starts_at: 3.days.from_now.iso8601, summary: "Synthetic", source_kind: "curated" }.to_json,
         headers: h(current_only)
    expect(response).to have_http_status(:created)
    expect(CuratedEvent.find_by!(slug: "padded-current").site_scope).to eq("current")
  end

  it "fails closed with 422 on a scope outside the known sites, for every editor" do
    [ current_only, both_sites ].each do |user|
      [ "everywhere", "", "ambros,current" ].each do |raw_scope|
        post "/api/v1/admin/curated_events",
             params: { slug: "unknown-scope-#{user.id}", title: "Unknown", site_scope: raw_scope, timezone: "Pacific/Guam",
                       starts_at: 3.days.from_now.iso8601, summary: "Synthetic", source_kind: "curated" }.to_json,
             headers: h(user)
        expect(response).to have_http_status(:unprocessable_content), "create #{raw_scope.inspect}: #{response.status}"

        patch "/api/v1/admin/curated_events/#{current_event.id}", params: { site_scope: raw_scope }.to_json, headers: h(user)
        expect(response).to have_http_status(:unprocessable_content), "update #{raw_scope.inspect}: #{response.status}"
      end
    end
    expect(current_event.reload.site_scope).to eq("current")
  end
end

require "rails_helper"

# The hero and team band print a short caption; the photo's full alt text stays on the <img>.
RSpec.describe "Homepage photo captions", type: :request do
  let!(:super_admin) do
    user = StaffUser.create!(clerk_user_id: "user_caption_admin", email: "caption-admin@example.test",
                             full_name: "Synthetic Caption Admin")
    user.staff_role_assignments.create!(role: "super_admin")
    user
  end
  let(:headers) { auth_headers(build_staff_jwt(sub: super_admin.clerk_user_id, fva: [ 1, 1 ])) }

  before do
    configure_test_clerk_jwks!
    SiteSetting.ensure_defaults!
  end

  it "serves short default captions" do
    get "/api/v1/public/site_settings"
    settings = response.parsed_body["site_settings"]
    expect(settings["hero_mosaic_caption"]).to eq("Ambros headquarters · Harmon, Guam")
    expect(settings["team_media_caption"]).to be_present
  end

  it "lets admin edit or clear a caption, and refuses one longer than 80 characters" do
    patch "/api/v1/admin/site_settings", params: { hero_mosaic_caption: "  Harmon HQ  ", team_media_caption: "" },
                                         as: :json, headers: headers
    expect(response).to have_http_status(:ok)
    body = response.parsed_body["site_settings"]
    expect(body["hero_mosaic_caption"]).to eq("Harmon HQ")
    expect(body["team_media_caption"]).to be_nil

    patch "/api/v1/admin/site_settings", params: { hero_mosaic_caption: "x" * 81 }, as: :json, headers: headers
    expect(response).to have_http_status(:unprocessable_content)
  end
end

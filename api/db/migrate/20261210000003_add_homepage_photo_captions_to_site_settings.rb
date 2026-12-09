class AddHomepagePhotoCaptionsToSiteSettings < ActiveRecord::Migration[8.1]
  # Short visible captions for the homepage photos. The photo's full alt text stays on the <img>;
  # the caption is the short line printed under it (alt text and caption are different jobs).
  def change
    add_column :site_settings, :hero_mosaic_caption, :string, default: "Ambros headquarters · Harmon, Guam"
    add_column :site_settings, :team_media_caption, :string, default: "Ambros family and managers · Harmon, Guam"
  end
end

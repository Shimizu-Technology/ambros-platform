require "rails_helper"
require "rake"

RSpec.describe "current:review_r4_shop" do
  around do |example|
    original = ENV.delete("DRY_RUN")
    Rake.with_application do
      load Rails.root.join("lib/tasks/current_review_r4_shop.rake")
      Rake::Task.define_task(:environment)
      example.run
    end
  ensure
    ENV["DRY_RUN"] = original
  end

  def run_task
    task = Rake::Task["current:review_r4_shop"]
    task.reenable
    task.invoke
  end

  let(:hat) { RewardItem.find_by!(slug: "bud-corduroy-hat") }
  let(:snapback) { RewardItem.find_by!(slug: "bl-nfl-hat") }

  before do
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "test")
    SampleRewardCatalog.ensure!
    [ hat, snapback ].each do |item|
      expect(item.image_path).to eq("merch/#{item.slug}-r4.webp")
      item.update!(image_path: "merch/#{item.slug}.webp", stock_qty: 8)
    end
  end

  it "prints the database, previews by default and updates each old path once" do
    expect { run_task }.to output(/\ADatabase host=.* database=.*\nWould update .*2 field\(s\) would change/m).to_stdout
    expect(hat.reload.image_path).to eq("merch/bud-corduroy-hat.webp")
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/Updated .*2 field\(s\) changed/m).to_stdout
    expect(hat.reload).to have_attributes(image_path: "merch/bud-corduroy-hat-r4.webp", stock_qty: 8)
    expect(snapback.reload.image_path).to eq("merch/bl-nfl-hat-r4.webp")
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
  end

  it "preserves custom photos and non-sample rows" do
    hat.update!(image_path: "merch/replacement.webp")
    snapback.update_columns(is_sample: false)
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
    expect(hat.reload.image_path).to eq("merch/replacement.webp")
    expect(snapback.reload.image_path).to eq("merch/bl-nfl-hat.webp")
  end

  it "refuses production and unknown switches" do
    ENV["DRY_RUN"] = "false"
    expect { run_task }.to raise_error(SystemExit)
    ENV["DRY_RUN"] = "0"
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "production")
    expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError)
  end
end

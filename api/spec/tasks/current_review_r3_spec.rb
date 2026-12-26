require "rails_helper"
require "rake"

RSpec.describe "current:review_r3_content" do
  around do |example|
    original = ENV.delete("DRY_RUN")
    Rake.with_application do
      load Rails.root.join("lib/tasks/current_review_r3.rake")
      Rake::Task.define_task(:environment)
      example.run
    end
  ensure
    ENV["DRY_RUN"] = original
  end

  def run_task
    task = Rake::Task["current:review_r3_content"]
    task.reenable
    task.invoke
  end

  def store(slug, village, address = nil)
    record = PickupStore.find_or_initialize_by(slug: slug)
    record.update!(name: "Synthetic #{slug}", village: village, address: address, pickup_weekdays: [ 2 ], is_sample: false)
    record
  end

  let!(:south) { store("agat-kimchee-store", "Agat") }
  let!(:north) { store("ncs-market", "Dededo", "Y-Sensong Rd, Astumbo, Guam") }
  let(:hat) { RewardItem.find_by!(slug: "bud-winter-hat") }

  before do
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "test")
    SampleRewardCatalog.ensure!
    hat.update!(image_alt: "Budweiser knit winter hat", stock_qty: 8)
  end

  it "prints the target first, previews by default and applies matching fields once" do
    expect { run_task }.to output(/\ADatabase host=.* database=.*\nWould update .*3 field\(s\) would change/m).to_stdout
    expect(south.reload.village).to eq("Agat")
    expect(north.reload.address).to include("Y-Sensong")
    expect(hat.reload.image_alt).to include("knit")
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/Updated .*3 field\(s\) changed/m).to_stdout
    expect(south.reload).to have_attributes(village: "Hågat", name: "Synthetic agat-kimchee-store", pickup_weekdays: [ 2 ])
    expect(north.reload.address).to eq("Y-Sengsong Rd, Astumbo, Guam")
    expect(hat.reload).to have_attributes(image_alt: "Cream Budweiser cap with a red brim", stock_qty: 8)
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
  end

  it "recognizes the previous refresh wording and preserves staff edits" do
    south.update!(village: "Custom village")
    north.update!(address: "New location")
    hat.update!(image_alt: "Cream and red Budweiser snapback")
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/1 field\(s\) changed/).to_stdout
    expect(hat.reload.image_alt).to include("red brim")
    expect(south.reload.village).to eq("Custom village")
    expect(north.reload.address).to eq("New location")
    hat.update!(image_alt: "Custom cap")
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
    expect(hat.reload.image_alt).to eq("Custom cap")
  end

  it "refuses production and unrecognized switches" do
    ENV["DRY_RUN"] = "false"
    expect { run_task }.to raise_error(SystemExit)
    ENV["DRY_RUN"] = "0"
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "production")
    expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError)
  end
end

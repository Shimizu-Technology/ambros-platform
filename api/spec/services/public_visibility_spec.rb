require "rails_helper"

# Slice F0: the admin's "See it on the website" link shows only when the public page would open.
# Each rule here mirrors a public controller by reusing its scope (see PublicVisibility).
RSpec.describe PublicVisibility do
  let!(:guam) { Branch.create!(slug: "spec-pv-guam", name: "Spec Guam", territory_code: "GU", timezone: "Pacific/Guam") }

  def category!(slug, active: true)
    BrandCategory.find_or_create_by!(slug: slug) do |c|
      c.name = slug.titleize
      # The column defaults to true and validation allows true only on regulated slugs.
      c.regulated_category = BrandCategory::REGULATED_SLUGS.include?(slug)
    end.tap { |c| c.update!(active: active) }
  end

  describe ".brand_ids" do
    it "drops a shown brand whose category is hidden (Public::BrandsController#show returns 404)" do
      shown = Brand.create!(slug: "spec-pv-shown", name: "Spec Shown", brand_category: category!("non-alcoholic"))
      hidden_brand = Brand.create!(slug: "spec-pv-hidden", name: "Spec Hidden", brand_category: category!("non-alcoholic"),
                                   active: false)
      in_hidden_category = Brand.create!(slug: "spec-pv-hidden-cat", name: "Spec In Hidden",
                                         brand_category: category!("specialty-other"))
      category!("specialty-other", active: false)

      expect(described_class.brand_ids([ shown, hidden_brand, in_hidden_category ].map(&:id))).to eq(Set[shown.id])
    end

    it "drops sample brands in production only" do
      sample = Brand.create!(slug: "spec-pv-sample", name: "Spec Sample", brand_category: category!("non-alcoholic"), is_sample: true)
      expect(described_class.brand_ids([ sample.id ])).to eq(Set[sample.id])

      allow(PlatformMode).to receive(:current).and_return("production")
      expect(described_class.brand_ids([ sample.id ])).to be_empty
    end
  end

  describe ".job_posting_ids" do
    it "keeps open jobs before their closing time and drops drafts and past deadlines" do
      job = ->(slug, **attrs) { JobPosting.create!({ branch: guam, slug: slug, title: slug.titleize, employment_type: "full_time", summary: "Synthetic", status: "open" }.merge(attrs)) }
      open_job = job.call("spec-pv-open")
      closing_later = job.call("spec-pv-later", closes_at: 2.days.from_now)
      draft = job.call("spec-pv-draft", status: "draft")
      past_deadline = job.call("spec-pv-past", closes_at: 2.days.from_now)
      past_deadline.update_columns(closes_at: 1.minute.ago)

      ids = [ open_job, closing_later, draft, past_deadline ].map(&:id)
      expect(described_class.job_posting_ids(ids)).to eq(Set[open_job.id, closing_later.id])
    end
  end

  describe ".promotion_ids" do
    it "keeps only running promotions (Current's PromoLanding sends scheduled ones to the Drop tab)" do
      brand = promo_brand("spec-pv-lager")
      running = create_promotion!(brands: [ brand ])
      scheduled = create_promotion!(brands: [ brand ], starts_at: 2.days.from_now, ends_at: 9.days.from_now)
      hidden = create_promotion!(brands: [ brand ], active: false)

      expect(described_class.promotion_ids([ running, scheduled, hidden ].map(&:id))).to eq(Set[running.id])
    end
  end

  describe ".announcement_ids" do
    it "keeps live notices for every island or an active island, and drops one whose island is hidden" do
      notice = ->(branch, **attrs) { Announcement.create!({ title: "Spec", body: "Synthetic", branch: branch, timezone: "Pacific/Guam", starts_at: 1.day.ago }.merge(attrs)) }
      everywhere = notice.call(nil)
      on_guam = notice.call(guam)
      hidden_island = Branch.create!(slug: "spec-pv-hidden-island", name: "Spec Hidden", territory_code: "MP", timezone: "Pacific/Guam")
      on_hidden_island = notice.call(hidden_island)
      hidden_island.update!(active: false)
      scheduled = notice.call(nil, starts_at: 1.day.from_now)

      ids = [ everywhere, on_guam, on_hidden_island, scheduled ].map(&:id)
      expect(described_class.announcement_ids(ids)).to eq(Set[everywhere.id, on_guam.id])
    end
  end

  describe ".event_ids" do
    def event!(slug, scope, starts_at:, ends_at: nil, **attrs)
      CuratedEvent.create!({ slug: slug, title: slug.titleize, site_scope: scope, timezone: "Pacific/Guam",
                             starts_at: starts_at, ends_at: ends_at, summary: "Synthetic", source_kind: "curated" }.merge(attrs))
    end

    it "matches Ambros's event page and Current's Events list, which drops events that started before today" do
      now = Time.zone.parse("2026-12-10 12:00 +10:00") # noon in Guam
      travel_to(now) do
        upcoming = event!("spec-pv-upcoming", "both", starts_at: now + 2.days)
        # Started yesterday, ends tomorrow: Ambros still shows it; Current's list doesn't.
        ongoing = event!("spec-pv-ongoing", "both", starts_at: now - 1.day, ends_at: now + 1.day)
        current_only_ongoing = event!("spec-pv-current-ongoing", "current", starts_at: now - 1.day, ends_at: now + 1.day)
        later_today = event!("spec-pv-today", "current", starts_at: now - 2.hours, ends_at: now + 2.hours)
        past = event!("spec-pv-past", "ambros", starts_at: now - 5.days, ends_at: now - 4.days)
        hidden = event!("spec-pv-hidden", "ambros", starts_at: now + 2.days, active: false)

        result = described_class.event_ids([ upcoming, ongoing, current_only_ongoing, later_today, past, hidden ].map(&:id))
        expect(result[:ambros]).to eq(Set[upcoming.id, ongoing.id])
        expect(result[:current]).to eq(Set[upcoming.id, later_today.id])
      end
    end
  end
end

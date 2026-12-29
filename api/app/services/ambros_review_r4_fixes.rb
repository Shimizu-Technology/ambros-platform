# The preview repair and incoming CMS bundles must agree. Only replace exact sample copy.
module AmbrosReviewR4Fixes
  JOB_NOTES = {
    "merchandiser-guam-hq" => "Full-time with island health benefits and paid leave.",
    "marketing-technician-guam-hq" => "Full-time with on-the-job training and benefits.",
    "warehouse-driver-guam-hq" => "Full-time with benefits.",
    "synthetic-warehouse-associate-guam" => "Competitive hourly pay with island benefits package"
  }.freeze
  EXPORT_STOP = "1982-one-million-cases".freeze

  def self.correct(record)
    case record
    when JobPosting
      if JOB_NOTES.key?(record.slug) && record.compensation_note == JOB_NOTES[record.slug]
        record.compensation_note = nil
      end
    when HistoryMilestone
      if record.era_slug == EXPORT_STOP && record.stop_location == "Guam & Chuuk (FSM)"
        record.stop_location = "Guam & Micronesia"
      end
    when SiteSetting
      if [ "Ambros Inc. · Family-owned since 1949", "A Guam family business, founded 1949" ].include?(record.hero_eyebrow)
        record.hero_eyebrow = SiteSetting::DEFAULT_ATTRIBUTES[:hero_eyebrow]
      end
    end
  end
end

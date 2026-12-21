# The reusable compliance and no-purchase-necessary (SASE/AMOE) rules template for Current Guam
# promotions (p2.03). The admin form fills it in with the promotion's own details, so every promo
# starts from the same eligibility, 21+ and free-entry wording, and staff edit from there.
#
# Placeholders: {{title}}, {{brands}}, {{starts_on}}, {{ends_on}} and {{mailing_address}}. The
# admin fills {{mailing_address}} with `mailing_address_placeholder`: the Guam headquarters mailing
# address from the Islands screen, or where to find it while that's empty (never a bracketed
# placeholder). Counsel approves the final rules before any live launch (spec §4 "Demo — Official
# Rules / AMOE required before live launch").
module PromotionComplianceTemplate
  VERSION = "2026-12-v1".freeze
  PLACEHOLDERS = %w[title brands starts_on ends_on mailing_address].freeze

  OFFICIAL_RULES_MARKDOWN = <<~MD.freeze
    **NO PURCHASE NECESSARY TO ENTER OR WIN.** A purchase does not improve your chances of winning.

    **Who can enter.** Guam residents 21 or older at the time of entry. Employees of Ambros Inc., its suppliers, advertising agencies and retail licensees, and the people in their households, can't enter.

    **When.** {{title}} runs from {{starts_on}} to {{ends_on}}, Guam time.

    **Sponsor.** Ambros Inc., with {{brands}}.

    **How to enter.** Scan an eligible Current Guam code, or enter free by mail (see "Free entry by mail").

    **Odds and prizes.** The odds depend on how many eligible entries come in. Prizes can't be transferred or exchanged for cash.

    **21+ · Enjoy responsibly.** Please don't share this promotion with anyone under 21.

    _Template wording. Ambros counsel approves the final official rules before a live launch._
  MD

  SASE_AMOE_INSTRUCTIONS = <<~TXT.freeze
    Free entry by mail (no purchase necessary): hand-print your name, mailing address, phone number and the words "{{title}}" on a 3 × 5 inch card. Mail it in a sealed envelope to {{mailing_address}}, postmarked by {{ends_on}}. One entry per envelope. A mail-in entry has the same chance of winning as any other entry.

    For a free copy of these rules, send a self-addressed stamped envelope (SASE) to the same address before {{ends_on}}.
  TXT

  def self.as_json(*)
    {
      version: VERSION,
      placeholders: PLACEHOLDERS,
      mailing_address_placeholder: HeadquartersMailingAddress.for_rules,
      official_rules_markdown: OFFICIAL_RULES_MARKDOWN,
      sase_amoe_instructions: SASE_AMOE_INSTRUCTIONS
    }
  end
end

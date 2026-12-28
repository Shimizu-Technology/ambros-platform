# The starting wording of the legal texts staff edit on the Legal pages screen (slice L1). A new
# site_settings row gets these; after that the text belongs to staff. The L1 migration filled
# existing rows with the same words, frozen there.
#
# Two Current Guam texts name live facts: the Terms name the member support contact
# (MemberSupportContact) and the Official Rules name the headquarters mailing address
# (HeadquartersMailingAddress). The constants carry the fallback wording; a new row gets
# current_terms / current_official_rules, filled in from the saved settings.
module LegalPageDefaults
  AMBROS_TERMS = <<~MARKDOWN.strip.freeze
    # Terms of Use

    These unified Terms of Use govern access to the Ambros Inc. corporate web experience and the Current Guam consumer platform.

    ## Responsible Beverage Marketing (21+)

    Beverage alcohol content is intended strictly for adults aged 21 and older in Guam, Saipan, Palau and American Samoa. Ambros Inc. follows the DISCUS Digital Code, the Beer Institute Advertising & Marketing Code, and International Alliance for Responsible Drinking (IARD) digital guiding principles.

    ## Tobacco Corporate Information

    Tobacco and nicotine products are for adults 21+. Sale to anyone under 21 is prohibited in Guam (11 GCA Ch. 6). Corporate manufacturer listings are informational only and never eligible for consumer promotions or rewards.
  MARKDOWN

  AMBROS_PRIVACY = <<~MARKDOWN.strip.freeze
    # Privacy Policy

    Ambros Inc. collects only the information needed to respond to wholesale inquiries, review job applications, and operate authorized 21+ consumer programs.

    ## Age checks

    The Ambros Inc. site has no age check and sets no age cookie. Current Guam checks age once, when a member joins Rewards, and never keeps the date of birth.
  MARKDOWN

  APPLICANT_PRIVACY_NOTICE = "Information submitted through Ambros Inc. employment applications is encrypted at rest, " \
                             "accessible only to authorized Human Resources staff, and retained in accordance with " \
                             "applicable employment recordkeeping requirements.".freeze

  # LC-18 (legal-compliance §6.6): on the Careers page, every apply page and the printable
  # application. The contact for accommodations is its own setting (SiteSetting#accommodation_contact).
  EEO_STATEMENT = "Ambros Inc. is an equal opportunity employer. We hire and promote based on qualifications and merit, " \
                  "without regard to race, color, religion, sex (including pregnancy, gender identity or expression), " \
                  "sexual orientation, national origin, ancestry, age, disability, genetic information, or honorably " \
                  "discharged veteran or military status, or any other status protected by federal or Guam law. We don't " \
                  "ask about criminal history on our application; any criminal-history check happens only after a " \
                  "conditional job offer, as Guam law requires. We never ask for your social media or personal email " \
                  "passwords. If you need an accommodation to apply or interview because of a disability, pregnancy or " \
                  "religious practice, contact us.".freeze

  CURRENT_PACKS = JSON.parse(Rails.root.join("config/current_packs.json").read).fetch("packs").freeze
  CURRENT_TERMS_TEMPLATE = <<~MARKDOWN.strip.freeze
    # Who can join

    Current Guam Rewards is for Guam residents 21 and older. We check your date of birth once, when you join, and we don’t keep it. Employees of Ambros Inc., its suppliers, agencies and retail licensees, and people in their households, can’t join.

    # Points

    Scan the card inside #{CURRENT_PACKS} to earn points. Each code adds points to your account once. Points can’t be sold or transferred, and have no cash value.

    If points ever expire, the rule will be posted here before it applies.

    # Rewards and pickup

    Merch is picked up at one of our partner stores. Bring a valid 21+ photo ID and your pickup code. Staff check your ID before handing anything over. A pickup is held for 7 days after its pickup window. If it expires, or you cancel it, the item goes back to inventory and your points are refunded.

    # Drops and prize drawings

    Drops have a release time, a per-member limit and limited stock. Prize drawings run under their own [Official Rules](/rules), including a free way to enter, which are published before any live drawing.

    # Responsible marketing

    Ambros Inc. is committed to complying with all applicable regulations, laws and rules, including those issued by the Beer Institute. Please enjoy responsibly, and never drink and drive.

    # Contact us

    %{support}

    # Changes

    We may update these Terms. The date of the latest version appears on this page.
  MARKDOWN

  CURRENT_PRIVACY = <<~MARKDOWN.strip.freeze
    # What we collect

    The mobile number or email address you sign in with, an optional email for receipts and messages, the date and method of your age check, your points and your pickups. We never store your date of birth, birth year or age.

    # Browsing

    Browsing events, drops and the shop needs no account and asks for nothing. We don’t set an age cookie. When you sign in, we set one cookie that keeps you signed in on this device, so you don’t need a new code every visit. It holds a random sign-in key, not your details, can’t be read by the page, and isn’t used for tracking or ads. It ends when you sign out, close your account, or don’t visit for 30 days. Even if you visit every day, you’ll need to sign in again after 90 days. The app also remembers on this device that you’re signed in, so it knows to check.

    Join and Sign in load Cloudflare Turnstile to check that you’re human and stop bots. Cloudflare receives your IP address, information about your browser and its connection, and the site you’re visiting.

    # Sign-in codes, texts and emails

    We text or email a one-time code to sign you in, to the number or address you choose. A sign-in code is never marketing, and confirming your email doesn’t sign you up for emails. Marketing texts and emails are separate and only sent if you opt in; reply STOP to cancel texts, or use the unsubscribe link in any marketing email.

    # Under 21

    We don’t knowingly collect personal information from anyone under 21. If a date of birth entered at sign-up shows you are under 21, we don’t store it or anything else you submitted.

    # Your choices

    You can close your Rewards account at any time. Closing it removes your contact details and ends your points.

    # Security

    Contact details are encrypted at rest, and pickup staff only see what they need to confirm a pickup.
  MARKDOWN

  CURRENT_OFFICIAL_RULES_TEMPLATE = <<~MARKDOWN.strip.freeze
    # No purchase necessary

    **NO PURCHASE NECESSARY TO ENTER OR WIN.** A purchase does not improve your chances of winning.

    # Who can enter

    Guam residents 21 or older at the time of entry. Employees of Ambros Inc., its suppliers, advertising agencies and retail licensees, and the people in their households, can’t enter.

    # Sponsor

    Ambros Inc. Each prize drawing in the Rewards shop shows its own prize, entry cost in points and drawing date.

    # How to enter

    When a drawing is open, you can enter with points in the Rewards shop or for free by mail.

    # Free entry by mail

    Hand-print your name, mailing address, phone number and the name of the prize drawing on a 3 × 5 inch card. Mail it in a sealed envelope to %{mailing_address}, postmarked by the day before the drawing. One entry per envelope. A mail-in entry has the same chance of winning as any other entry.

    # Odds and prizes

    The odds depend on how many eligible entries come in. Prizes can’t be transferred or exchanged for cash. Winners are told in the app and must show a valid 21+ photo ID to collect.

    # 21+ · Enjoy responsibly

    Please don’t share prize drawings with anyone under 21.
  MARKDOWN

  # The Terms' "Contact us" paragraph for a support contact ({ email:, phone: }).
  # Only allowlisted values reach here (MemberSupportContact), so none can break out of the links.
  def self.support_paragraph(contact)
    email = contact.fetch(:email)
    tel = MemberSupportContact.tel_href(contact[:phone])
    question = "Questions about your account, points or a pickup?"
    unless email
      office = contact[:phone] == MemberSupportContact::DEFAULT[:phone] ? " Ambros HQ" : ""
      return "#{question} Call#{office} at [#{contact[:phone]}](#{tel})."
    end

    "#{question} Email Current Guam at [#{email}](mailto:#{email})" \
      "#{tel ? " or call [#{contact[:phone]}](#{tel})" : ''}."
  end

  def self.current_terms(contact = MemberSupportContact.current)
    format(CURRENT_TERMS_TEMPLATE, support: support_paragraph(contact))
  end

  def self.current_official_rules(mailing_address = HeadquartersMailingAddress.for_rules)
    format(CURRENT_OFFICIAL_RULES_TEMPLATE, mailing_address: mailing_address)
  end

  CURRENT_TERMS = current_terms(MemberSupportContact::DEFAULT).freeze
  CURRENT_OFFICIAL_RULES = current_official_rules(HeadquartersMailingAddress::FALLBACK).freeze
end

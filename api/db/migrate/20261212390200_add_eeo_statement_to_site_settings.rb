# LC-18: the equal opportunity statement and the way to ask for an accommodation, shown on the
# Careers page, on every job's apply page and on the printable application. Staff edit both on the
# Legal pages screen. The existing row gets the starting statement; the contact starts empty, which
# shows the headquarters phone until HR adds its own.
class AddEeoStatementToSiteSettings < ActiveRecord::Migration[8.1]
  STATEMENT = "Ambros Inc. is an equal opportunity employer. We hire and promote based on qualifications and merit, " \
              "without regard to race, color, religion, sex (including pregnancy, gender identity or expression), " \
              "sexual orientation, national origin, ancestry, age, disability, genetic information, or honorably " \
              "discharged veteran or military status, or any other status protected by federal or Guam law. We don't " \
              "ask about criminal history on our application; any criminal-history check happens only after a " \
              "conditional job offer, as Guam law requires. We never ask for your social media or personal email " \
              "passwords. If you need an accommodation to apply or interview because of a disability, pregnancy or " \
              "religious practice, contact us."

  def up
    add_column :site_settings, :eeo_statement, :text
    add_column :site_settings, :accommodation_contact, :string
    execute "UPDATE site_settings SET eeo_statement = #{connection.quote(STATEMENT)} WHERE eeo_statement IS NULL"
  end

  def down
    remove_column :site_settings, :accommodation_contact
    remove_column :site_settings, :eeo_statement
  end
end

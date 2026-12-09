class RefreshTermsNetworkWording < ActiveRecord::Migration[8.1]
  # Data-only (#42 copy decision): existing settings rows keep the old default Terms sentence
  # that named "Oceania". Replace that exact sentence in place, so any other edits an
  # administrator made to the Terms stay untouched. Rows that no longer contain it are skipped.
  OLD_SENTENCE = "Beverage alcohol content is intended strictly for adults aged 21 and older " \
                 "in Guam and applicable Oceania territories."
  NEW_SENTENCE = "Beverage alcohol content is intended strictly for adults aged 21 and older " \
                 "in Guam, Saipan, Palau and American Samoa."

  def up
    replace_sentence(OLD_SENTENCE, NEW_SENTENCE)
  end

  def down
    replace_sentence(NEW_SENTENCE, OLD_SENTENCE)
  end

  private

  def replace_sentence(from, to)
    execute <<~SQL.squish
      UPDATE site_settings
      SET terms_markdown = REPLACE(terms_markdown, #{connection.quote(from)}, #{connection.quote(to)}),
          updated_at = NOW()
      WHERE POSITION(#{connection.quote(from)} IN terms_markdown) > 0
    SQL
  end
end

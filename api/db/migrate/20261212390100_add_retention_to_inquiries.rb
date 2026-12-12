# LC-19: inquiries are kept for 24 months after they're closed (or marked spam), then their
# personal details are removed. The reference, kind, island, status, outcome and dates stay, so
# counts still add up.
#
# closed_at: when it was last closed or marked spam (cleared if it's reopened). Existing closed and
# spam inquiries are dated when they were last updated, the closest date we have.
# legal_hold_at / legal_hold_reason: staff keep an inquiry past the 24 months while a legal matter
# needs it. The reason is encrypted like the other free text.
# anonymized_at: when the details were removed. Those rows have no contact name, email or message,
# so the NOT NULLs become a check that holds for every row that still has its details.
#
# protect_inquiry_notes() gains one exception: the retention job may delete the notes of an
# inquiry it has just anonymized, inside its own transaction (SET LOCAL ambros.inquiry_retention).
# Every other rule is unchanged.
#
# Reversible while no inquiry has been anonymized (the way down puts the NOT NULLs back, which
# those rows can't meet).
class AddRetentionToInquiries < ActiveRecord::Migration[8.1]
  def up
    add_column :inquiries, :closed_at, :datetime
    add_column :inquiries, :legal_hold_at, :datetime
    add_column :inquiries, :legal_hold_reason, :text
    add_column :inquiries, :anonymized_at, :datetime
    change_column_null :inquiries, :contact_name, true
    change_column_null :inquiries, :contact_email, true
    change_column_null :inquiries, :message, true
    add_check_constraint :inquiries,
                         "anonymized_at IS NOT NULL OR (contact_name IS NOT NULL AND contact_email IS NOT NULL AND message IS NOT NULL)",
                         name: "inquiries_details_present_until_anonymized"
    add_index :inquiries, :closed_at, where: "anonymized_at IS NULL AND legal_hold_at IS NULL",
                                      name: "index_inquiries_due_for_retention"

    execute "UPDATE inquiries SET closed_at = updated_at WHERE status IN ('closed', 'spam') AND closed_at IS NULL"
    execute protect_notes_function(allow_retention: true)
  end

  def down
    if select_value("SELECT 1 FROM inquiries WHERE anonymized_at IS NOT NULL LIMIT 1")
      raise ActiveRecord::IrreversibleMigration, "Some inquiries have had their details removed; they can't meet NOT NULL again."
    end

    execute protect_notes_function(allow_retention: false)
    remove_index :inquiries, name: "index_inquiries_due_for_retention"
    remove_check_constraint :inquiries, name: "inquiries_details_present_until_anonymized"
    change_column_null :inquiries, :message, false
    change_column_null :inquiries, :contact_email, false
    change_column_null :inquiries, :contact_name, false
    remove_column :inquiries, :anonymized_at
    remove_column :inquiries, :legal_hold_reason
    remove_column :inquiries, :legal_hold_at
    remove_column :inquiries, :closed_at
  end

  private

  def protect_notes_function(allow_retention:)
    retention_branch = if allow_retention
      <<~SQL
        IF TG_OP = 'DELETE' AND current_setting('ambros.inquiry_retention', true) = 'on'
           AND EXISTS (SELECT 1 FROM public.inquiries WHERE id = OLD.inquiry_id AND anonymized_at IS NOT NULL) THEN
          RETURN OLD;
        END IF;
      SQL
    else
      ""
    end

    <<~SQL
      CREATE OR REPLACE FUNCTION public.protect_inquiry_notes() RETURNS trigger
        LANGUAGE plpgsql
        SET search_path TO 'pg_catalog', 'public', 'pg_temp'
        AS $$
      DECLARE
        marker_env text;
      BEGIN
        IF TG_OP = 'UPDATE' THEN
          IF OLD.author_staff_user_id IS NOT NULL AND NEW.author_staff_user_id IS NULL
             AND NOT EXISTS (SELECT 1 FROM public.staff_users WHERE id = OLD.author_staff_user_id)
             AND NEW.id = OLD.id AND NEW.inquiry_id = OLD.inquiry_id AND NEW.body = OLD.body
             AND NEW.source = OLD.source AND NEW.created_at = OLD.created_at THEN
            RETURN NEW;
          END IF;
          RAISE EXCEPTION 'inquiry notes cannot be changed once added';
        END IF;

        IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.inquiries WHERE id = OLD.inquiry_id) THEN
          RETURN OLD;
        END IF;

      #{retention_branch}
        SELECT platform_environment INTO marker_env FROM public.platform_runtime_markers LIMIT 1;
        IF current_setting('ambros.inquiry_notes_purge', true) = 'on'
           AND marker_env IN ('preview', 'development', 'test') THEN
          IF TG_OP = 'DELETE' THEN
            RETURN OLD;
          END IF;
          RETURN NULL;
        END IF;

        RAISE EXCEPTION 'inquiry notes are append-only; % operations are forbidden (platform_environment=%)',
          TG_OP, COALESCE(marker_env, 'unset');
      END;
      $$;
    SQL
  end
end

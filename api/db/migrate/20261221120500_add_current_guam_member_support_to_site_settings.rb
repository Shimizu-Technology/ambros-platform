# Current Guam's member support contact (MemberSupportContact): the email, optional phone and
# optional label every "Contact Current Guam" message, the Current Guam footer and the Terms name.
# Staff set it on the Legal pages screen. Empty means the island's public inbox
# (MemberSupportContact::DEFAULT_EMAIL), so the existing row needs no backfill.
#
# Live-table safety: nullable columns with no default on a one-row table (catalog only).
class AddCurrentGuamMemberSupportToSiteSettings < ActiveRecord::Migration[8.1]
  def change
    add_column :site_settings, :current_support_email, :string
    add_column :site_settings, :current_support_phone, :string
    add_column :site_settings, :current_support_label, :string
  end
end

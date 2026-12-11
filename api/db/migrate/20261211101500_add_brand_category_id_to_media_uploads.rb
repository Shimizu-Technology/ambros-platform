# The brand kind a photo upload was started with (slice M-Q0 review): staff changing a brand's kind
# before saving pick and upload against the new kind, so finalize must check the same kind the
# picker and the upload check used. Pinned at presign like brand_id (which has no foreign key
# either: a kind deleted meanwhile just falls back to the brand's own). A nullable column with no
# default is a catalog-only change, safe on a live table.
class AddBrandCategoryIdToMediaUploads < ActiveRecord::Migration[8.1]
  def change
    add_column :media_uploads, :brand_category_id, :bigint
  end
end

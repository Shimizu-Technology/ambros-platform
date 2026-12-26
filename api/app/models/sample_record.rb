# One record tagged as sample data in a table with no is_sample column (the sample member, its QR
# test batch and event photos). preview:demo_refresh writes these; sample_data:clear removes the tagged records and
# then their tags.
class SampleRecord < ApplicationRecord
  validates :record_type, presence: true
  validates :record_id, presence: true, uniqueness: { scope: :record_type }

  def self.tag!(record)
    find_or_create_by!(record_type: record.class.name, record_id: record.id)
  rescue ActiveRecord::RecordNotUnique
    retry
  end

  def self.ids_for(model)
    where(record_type: model.name).pluck(:record_id)
  end
end

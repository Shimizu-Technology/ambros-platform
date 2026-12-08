require "rails_helper"

RSpec.describe CareersDocumentPurger do
  it "deletes resumes/ keys individually, continues past S3 failures, and returns non-PII counts and failed keys" do
    storage = PrivateDocumentStorage::MemoryAdapter.new
    PrivateDocumentStorage.adapter = storage

    key1 = "resumes/10/first.pdf"
    key2 = "resumes/10/second.pdf"
    storage.put_object(key: key1, body: "%PDF-1.4\nfirst", content_type: "application/pdf")
    storage.put_object(key: key2, body: "%PDF-1.4\nsecond", content_type: "application/pdf")

    allow(PrivateDocumentStorage).to receive(:delete_object).and_call_original
    allow(PrivateDocumentStorage).to receive(:delete_object).with(key: key1).and_raise(
      Aws::S3::Errors::ServiceError.new(nil, "simulated S3 error")
    )

    expect(Rails.logger).to receive(:error).with("[CareersDocumentPurger] Failed to delete #{key1}: Aws::S3::Errors::ServiceError")

    result = described_class.purge([ key1, key2, "incoming/ignored.pdf", key2, "" ])

    expect(result).to eq(deleted_count: 1, failed_keys: [ key1 ])
    expect(storage.head_object(key: key1)).not_to be_nil
    expect(storage.head_object(key: key2)).to be_nil
  end
end

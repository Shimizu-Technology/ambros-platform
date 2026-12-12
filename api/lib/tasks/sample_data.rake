namespace :sample_data do
  desc "Remove the records tagged as sample data (see SampleDataClear). Deletes on preview, development and " \
       "test (DRY_RUN=1 only counts); on production only counts, unless CONFIRM=clear-sample-data."
  task clear: :environment do
    SampleDataClear.call
  end
end

namespace :sample_data do
  desc "Remove the records tagged as sample data (see SampleDataClear). Only counts unless " \
       "CONFIRM=clear-sample-data; refuses when members without the sample tag have activity on sample records."
  task clear: :environment do
    SampleDataClear.call
  end
end

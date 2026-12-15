namespace :qa_agents do
  desc "Read-only check that every QA staff login (email pattern, which must contain +qa-) holds no Owner and no " \
       "sensitive permission except viewing the activity log, on preview only. Pass the pattern as " \
       "qa_agents:verify[pattern] or PATTERN=...; prints staff ids and roles, never emails. Exits non-zero on failure."
  task :verify, [ :pattern ] => :environment do |_task, args|
    result = QaAgentGuard.call(args[:pattern].presence || ENV["PATTERN"])
    result.lines.each { |line| puts line }
    result.reasons.each { |reason| puts "FAIL  #{reason}" }
    if result.ok?
      puts "QA_AGENTS_OK=yes"
    else
      puts "QA_AGENTS_OK=no"
      exit 1
    end
  end
end

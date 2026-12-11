require "cgi"

# The "new job application" staff alert: its words and link (slice N1a).
#
# Who gets it and how it is sent live in NotificationRecipient and StaffAlertEmail; the send runs
# in StaffAlertJob with retries and is recorded in notification_deliveries.
#
# Personal mail domains (gmail.com and the like) still never get an applicant alert: that privacy
# rule stays. What changed is that it is no longer silent. A skipped personal address is recorded
# as a failed delivery ("personal_address_only") and shows on the Owner's Overview, and the
# "Who gets emails" screen refuses personal addresses before they are saved.
#
# Strictly no applicant details in the email: only the reference, the job title, the island and a
# link that opens the application in the staff admin.
class CareersNotificationService
  class << self
    def application_url(job_application, env: ENV)
      ref = CGI.escape(job_application.public_reference)
      "#{InquiryNotificationService.admin_url(env: env)}/?section=applications&tab=applications&ref=#{ref}"
    end

    # { subject:, lines: } in plain words. StaffAlertEmail adds the test-site notes.
    def content(job_application, env: ENV)
      posting = job_application.job_posting
      branch = job_application.branch
      {
        subject: "New job application for #{posting.title}, #{branch.name} (#{job_application.public_reference})",
        lines: [
          "Someone applied for a job on the Ambros website.",
          "",
          "Job: #{posting.title}",
          "Island: #{branch.name}",
          "Reference: #{job_application.public_reference}",
          "",
          "Open this application:",
          application_url(job_application, env: env),
          "",
          "To keep the applicant's details private, their name, contact details and answers aren't in this email. " \
          "Open the link and sign in to see them."
        ]
      }
    end
  end
end

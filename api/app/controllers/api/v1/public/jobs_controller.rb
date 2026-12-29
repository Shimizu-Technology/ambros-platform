module Api
  module V1
    module Public
      class JobsController < ApplicationController
        def index
          jobs = JobPosting.publicly_open
                           .includes(:branch, :application_form_template)

          branch_slug = params[:branch].to_s.strip.downcase
          if branch_slug.present?
            branch = Branch.active.find_by(slug: branch_slug)
            jobs = branch ? jobs.where(branch_id: branch.id) : jobs.none
          end

          departments = jobs.where.not(department: [ nil, "" ])
                            .reorder(nil)
                            .distinct
                            .pluck(:department)
                            .sort_by(&:downcase)

          department_filter = params[:department].to_s.strip
          if department_filter.present?
            jobs = jobs.where("LOWER(department) = ?", department_filter.downcase)
          end

          render json: {
            jobs: jobs.map { |job| serialize_job_summary(job) },
            departments: departments,
            platform_mode: PlatformMode.current
          }
        end

        def show
          job = find_open_job(params[:slug])
          return render_job_not_found if job.nil?

          site_settings = SiteSetting.current

          render json: {
            job: serialize_job_detail(job),
            applicant_privacy_notice: site_settings.applicant_privacy_notice,
            privacy_notice_version: site_settings.applicant_notice_version,
            platform_mode: PlatformMode.current
          }
        end

        def application_pdf
          job = find_open_job(params[:slug])
          return render_job_not_found if job.nil?

          if (pdf_url = job.trusted_printable_pdf_url)
            redirect_to pdf_url, allow_other_host: true
            return
          end

          site_setting = SiteSetting.current
          pdf_bytes = CareersApplicationPdfBuilder.build(
            job_posting: job,
            privacy_notice: site_setting.applicant_privacy_notice,
            notice_version: site_setting.applicant_notice_version
          )

          response.headers["X-Content-Type-Options"] = "nosniff"
          send_data(
            pdf_bytes,
            filename: "ambros-application-#{job.slug}.pdf",
            type: "application/pdf",
            disposition: "attachment"
          )
        end

        private

        def find_open_job(slug)
          JobPosting.publicly_open
                    .includes(:branch, :application_form_template)
                    .find_by(slug: slug.to_s.strip.downcase)
        end

        def render_job_not_found
          render json: {
            error: "not_found",
            code: "job_not_found",
            message: "We could not find an open position matching that link."
          }, status: :not_found
        end

        def serialize_job_summary(job)
          {
            id: job.id,
            slug: job.slug,
            title: job.title,
            department: job.department,
            employment_type: job.employment_type,
            location_label: job.location_label,
            summary: job.summary,
            qualifications: job.qualifications,
            compensation_note: job.compensation_note,
            published_at: job.published_at&.iso8601,
            closes_at: job.closes_at&.iso8601,
            application_pdf_url: job.application_pdf_path,
            has_external_pdf: job.trusted_printable_pdf_url.present?,
            branch: {
              id: job.branch.id,
              slug: job.branch.slug,
              name: job.branch.name,
              territory_code: job.branch.territory_code,
              timezone: job.branch.timezone
            }
          }
        end

        def serialize_job_detail(job)
          serialize_job_summary(job).merge(
            responsibilities: job.responsibilities,
            effective_fields: job.effective_fields,
            # Sent back with the application: a page opened before HR changed the questions is
            # refused (form_changed) instead of saving answers against keys that now mean
            # something else.
            form_version: job.form_version
          )
        end
      end
    end
  end
end

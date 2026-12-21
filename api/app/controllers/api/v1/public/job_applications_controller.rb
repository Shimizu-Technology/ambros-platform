module Api
  module V1
    module Public
      class JobApplicationsController < ApplicationController
        wrap_parameters false

        def create
          job = JobPosting.includes(:branch, :application_form_template)
                          .find_by(slug: params[:job_slug].to_s.strip.downcase)

          if job.nil?
            render json: {
              error: "not_found",
              code: "job_not_found",
              message: "We could not find a job posting matching that link."
            }, status: :not_found
            return
          end

          unless job.publicly_open?
            render json: {
              error: "validation_failed",
              code: "job_not_open",
              message: "This position is closed and no longer accepting online applications."
            }, status: :unprocessable_content
            return
          end

          attrs = application_params
          # The questions changed after this page loaded: answers could land under a key that now
          # asks something else. (A page from before form_version existed sends none.)
          if attrs[:form_version].present? && attrs[:form_version] != job.form_version
            render json: {
              error: "conflict",
              code: "form_changed",
              message: "This form was updated. Please check your answers.",
              form_version: job.form_version
            }, status: :conflict
            return
          end

          # The applicant privacy notice changed after this page loaded: the applicant must read the
          # new words and consent again. The version stored is always the server's, never the
          # page's. (A page from before the version was sent sends none, and is accepted.)
          site_setting = SiteSetting.current
          shown_notice = attrs[:privacy_notice_version]
          if shown_notice.present? && shown_notice != site_setting.applicant_notice_version
            render json: {
              error: "conflict",
              code: "notice_changed",
              message: "Our applicant privacy notice changed. Please read it and confirm again.",
              privacy_notice_version: site_setting.applicant_notice_version,
              applicant_privacy_notice: site_setting.applicant_privacy_notice
            }, status: :conflict
            return
          end

          turnstile_result = TurnstileVerifier.verify(
            action: "job_application",
            token: attrs[:turnstile_token],
            remote_ip: request.remote_ip
          )
          unless turnstile_result.success?
            render json: {
              error: "validation_failed",
              code: "turnstile_failed",
              message: turnstile_result.error_message,
              details: { turnstile_token: [ turnstile_result.error_message ] }
            }, status: :unprocessable_content
            return
          end

          snapshot_result = CareersAnswerSnapshotBuilder.build(
            fields: job.effective_fields,
            raw_answers: raw_answers_param
          )

          consent_accepted = affirmative_consent?(attrs[:consent_attested])
          application = JobApplication.new(
            job_posting: job,
            branch: job.branch,
            applicant_full_name: attrs[:applicant_full_name],
            applicant_email: attrs[:applicant_email],
            applicant_phone: attrs[:applicant_phone],
            applicant_address: attrs[:applicant_address],
            answers_json: snapshot_result.snapshot,
            consent_attested: consent_accepted,
            consent_attested_at: consent_accepted ? Time.current : nil,
            # The wording shown now, by the version the server keeps (bumped on every edit).
            privacy_notice_version: site_setting.applicant_notice_version,
            retain_until: JobApplication::DEFAULT_RETENTION_PERIOD.from_now,
            submitted_ip_hash: JobApplication.hash_ip(request.remote_ip)
          )

          valid_model = application.valid?
          if !valid_model || !snapshot_result.valid?
            details = application.errors.messages.transform_keys(&:to_s).merge(snapshot_result.errors)
            messages = application.errors.full_messages + snapshot_result.errors.values.flatten
            render json: {
              error: "validation_failed",
              code: "validation_failed",
              message: messages.uniq.to_sentence,
              details: details
            }, status: :unprocessable_content
            return
          end

          raw_tokens = ApplicantDocumentAttacher.normalize_tokens(
            single_token: attrs[:upload_token],
            token_list: application_source[:upload_tokens]
          )
          attached_documents = ApplicantDocumentAttacher.save_with_documents!(
            application: application,
            job: job,
            raw_tokens: raw_tokens
          )
          # The HR alert goes out from StaffAlertJob, with retries (slice N1a).
          NotificationDelivery.queue_for!("new_application", application)

          preview_mode = PlatformMode.current == "preview"
          confirmation_notice =
            if preview_mode
              "Preview Mode — this test submission was routed to a sandbox inbox and was NOT sent to Ambros HR/Sales."
            else
              "Your application has been received and encrypted for review by Ambros Human Resources."
            end

          render json: {
            application: {
              public_reference: application.public_reference,
              job_slug: job.slug,
              job_title: job.title,
              branch_name: job.branch.name,
              submitted_at: application.created_at.iso8601,
              retain_until: application.retain_until.iso8601,
              preview_mode: preview_mode,
              confirmation_notice: confirmation_notice,
              documents_count: attached_documents.size,
              documents: attached_documents.map do |doc|
                {
                  id: doc.id,
                  filename: doc.sanitized_filename,
                  content_type: doc.content_type,
                  byte_size: doc.byte_size
                }
              end
            }
          }, status: :created
        rescue ApplicantDocumentAttacher::AttachmentError => e
          body = { error: "validation_failed", code: e.code, message: e.message }
          # A job that closed mid-submit is about the job, not the attachment: no field to point at.
          body[:details] = { upload_token: [ e.message ] } unless e.code == "job_not_open"
          render json: body, status: :unprocessable_content
        rescue PrivateDocumentStorage::ConfigurationError
          render json: {
            error: "storage_unavailable",
            code: "document_storage_not_configured",
            message: "Document uploads are temporarily unavailable. Please remove the attachment or try again later."
          }, status: :service_unavailable
        rescue PrivateDocumentStorage::StorageUnavailableError, Aws::Errors::ServiceError, Seahorse::Client::NetworkingError
          render json: {
            error: "storage_unavailable",
            code: "storage_unavailable",
            message: "Document storage is temporarily unavailable. Please try again shortly."
          }, status: :service_unavailable
        end

        private

        def application_source
          params[:application].is_a?(ActionController::Parameters) ? params[:application] : params
        end

        def application_params
          application_source.permit(
            :applicant_full_name,
            :applicant_email,
            :applicant_phone,
            :applicant_address,
            :consent_attested,
            :turnstile_token,
            :upload_token,
            :form_version,
            :privacy_notice_version
          )
        end

        def raw_answers_param
          application_source[:answers] || {}
        end

        def affirmative_consent?(value)
          value == true || value.to_s.strip.downcase.in?(%w[true 1 yes])
        end
      end
    end
  end
end

require "securerandom"

module Api
  module V1
    module Admin
      # Slice C5: HR adds a walk-in's paper application to the same inbox, by typing in the answers,
      # attaching a scan of the filled form, or both. Only people who manage applications on the
      # job's island can. The scan goes through the applicant document pipeline (a presigned upload
      # to the private bucket, checked by its bytes, then copied under the application), so it is
      # never public. Consent is HR's word that the applicant signed the printed notice, with the
      # notice version printed on that form; retention is the same as an online application.
      class PaperJobApplicationsController < BaseController
        wrap_parameters false

        SCAN_CONTENT_TYPES = %w[application/pdf image/jpeg image/png image/heic image/heif].freeze
        SCAN_TYPE_MESSAGE = "Attach the scan as a PDF or a photo (JPG, PNG or HEIC).".freeze
        NOTICE_VERSION_MESSAGE = "Type the notice version printed under the privacy notice on the form.".freeze
        NOTICE_MESSAGE = "Tick the box once you've checked the applicant signed the privacy notice on the paper form.".freeze

        before_action :require_manage_somewhere!
        before_action { response.headers["Cache-Control"] = "no-store" }
        before_action :load_job!

        # The questions to type answers into, and the notice version to default to.
        def form
          render json: {
            job: { id: @job.id, title: @job.title, branch_id: @job.branch_id, branch_name: @job.branch.name },
            fields: @job.effective_fields,
            privacy_notice_version: SiteSetting.current.applicant_notice_version
          }
        end

        # A presigned upload for one scan (PDF or photo), the same way an applicant's résumé goes up.
        def upload_tokens
          attrs = params.permit(:filename, :content_type, :byte_size)
          metadata = ApplicantDocumentVerifier.validate_declared_metadata(
            filename: attrs[:filename], content_type: attrs[:content_type], byte_size: attrs[:byte_size]
          )
          unless metadata.valid?
            return render_validation(metadata.error_code, metadata.error_message, file: [ metadata.error_message ])
          end
          unless SCAN_CONTENT_TYPES.include?(metadata.content_type)
            return render_validation("scan_type_not_allowed", SCAN_TYPE_MESSAGE, file: [ SCAN_TYPE_MESSAGE ])
          end

          raw_token = PendingUpload.generate_raw_token
          incoming_key = "incoming/#{SecureRandom.uuid}.#{metadata.extension}"
          presigned = PrivateDocumentStorage.presign_post(
            key: incoming_key,
            content_type: metadata.content_type,
            min_bytes: PrivateDocumentStorage::MIN_BYTE_SIZE,
            max_bytes: PrivateDocumentStorage::MAX_BYTE_SIZE,
            expires_in: PrivateDocumentStorage::UPLOAD_EXPIRES_IN
          )
          expires_at = PendingUpload::DEFAULT_TTL.from_now
          PendingUpload.create!(
            job_posting: @job,
            token_digest: PendingUpload.digest_token(raw_token),
            incoming_object_key: incoming_key,
            original_filename: metadata.sanitized_filename,
            declared_content_type: metadata.content_type,
            declared_byte_size: metadata.byte_size,
            status: "pending",
            expires_at: expires_at
          )

          render json: {
            upload_token: raw_token,
            expires_at: expires_at.iso8601,
            filename: metadata.sanitized_filename,
            content_type: metadata.content_type,
            upload: { url: presigned[:url], fields: presigned[:fields] }
          }, status: :created
        rescue PrivateDocumentStorage::ConfigurationError, PrivateDocumentStorage::StorageUnavailableError,
               Aws::Errors::ServiceError, Seahorse::Client::NetworkingError
          render_storage_unavailable
        end

        def create
          attrs = params.permit(:applicant_full_name, :applicant_email, :applicant_phone, :applicant_address,
                                :notice_signed, :privacy_notice_version, scan_upload_tokens: [])
          unless ActiveModel::Type::Boolean.new.cast(attrs[:notice_signed]) == true
            return render_validation("notice_not_signed", NOTICE_MESSAGE, notice_signed: [ NOTICE_MESSAGE ])
          end

          # The version printed on the form is part of the consent record: never guessed.
          notice_version = attrs[:privacy_notice_version].to_s.strip
          if notice_version.empty?
            return render_validation("notice_version_missing", NOTICE_VERSION_MESSAGE, privacy_notice_version: [ NOTICE_VERSION_MESSAGE ])
          end

          raw_tokens = ApplicantDocumentAttacher.normalize_tokens(single_token: nil, token_list: attrs[:scan_upload_tokens])
          snapshot = CareersAnswerSnapshotBuilder.build(
            fields: @job.effective_fields,
            raw_answers: params[:answers] || {},
            enforce_required: raw_tokens.empty?
          )
          application = JobApplication.new(
            job_posting: @job,
            branch: @job.branch,
            source: "paper",
            entered_by_staff_user: current_staff_user,
            applicant_full_name: attrs[:applicant_full_name],
            applicant_email: attrs[:applicant_email],
            applicant_phone: attrs[:applicant_phone],
            applicant_address: attrs[:applicant_address],
            answers_json: snapshot.snapshot,
            consent_attested: true,
            consent_attested_at: Time.current,
            # The version printed on the paper form (the screen fills in the current one).
            privacy_notice_version: notice_version,
            retain_until: JobApplication::DEFAULT_RETENTION_PERIOD.from_now
          )
          if !application.valid? || !snapshot.valid?
            details = application.errors.messages.transform_keys(&:to_s).merge(snapshot.errors)
            messages = application.errors.full_messages + snapshot.errors.values.flatten
            return render json: { error: "validation_failed", code: "validation_failed", message: messages.uniq.to_sentence, details: details },
                          status: :unprocessable_content
          end

          # No outer transaction: storage work stays outside it, and the audit is written in the
          # attacher's own transaction, so a failed audit removes the rows and the copied scans.
          documents = ApplicantDocumentAttacher.save_with_documents!(
            application: application, job: @job, raw_tokens: raw_tokens, allowed_content_types: SCAN_CONTENT_TYPES
          ) do |attached|
            AuditLog.record!(
              actor: current_staff_user,
              action: "careers.application.paper_added",
              target_type: "JobApplication",
              target_id: application.id,
              metadata: {
                public_reference: application.public_reference,
                branch_id: application.branch_id,
                job_posting_id: @job.id,
                privacy_notice_version: application.privacy_notice_version,
                # A checkbox left unticked (false) isn't something HR typed in.
                answers_typed: snapshot.snapshot.count { |entry| ![ nil, "", false ].include?(entry["answer"]) },
                scans_attached: attached.size
              },
              request_id: request.request_id
            )
          end

          render json: { job_application: { id: application.id, public_reference: application.public_reference, documents_count: documents.size } },
                 status: :created
        rescue ApplicantDocumentAttacher::AttachmentError => e
          render_validation(e.code, e.message, scan_upload_tokens: [ e.message ])
        rescue PrivateDocumentStorage::ConfigurationError, PrivateDocumentStorage::StorageUnavailableError,
               Aws::Errors::ServiceError, Seahorse::Client::NetworkingError
          render_storage_unavailable
        end

        private

        def require_manage_somewhere!
          return if current_ability.can_any?("careers.applications", :manage)

          render_permission_denied("You do not have permission to add employment applications.")
        end

        def load_job!
          raw = params[:job_posting_id].to_s
          @job = /\A\d+\z/.match?(raw) ? JobPosting.includes(:branch, :application_form_template).find_by(id: raw.to_i) : nil
          if @job.nil?
            render json: { error: "not_found", code: "job_not_found", message: "Choose the job they applied for." }, status: :not_found
          elsif !current_ability.can?("careers.applications", :manage, branch_id: @job.branch_id)
            render_auth_error(
              :forbidden,
              error: "forbidden",
              code: "application_scope_forbidden",
              message: "You can only add applications for jobs on your own island."
            )
          end
        end

        def render_validation(code, message, details)
          render json: { error: "validation_failed", code: code, message: message, details: details }, status: :unprocessable_content
        end

        def render_storage_unavailable
          render json: {
            error: "storage_unavailable",
            code: "storage_unavailable",
            message: "Scans can't be stored right now. Try again shortly, or add the application without the scan."
          }, status: :service_unavailable
        end
      end
    end
  end
end

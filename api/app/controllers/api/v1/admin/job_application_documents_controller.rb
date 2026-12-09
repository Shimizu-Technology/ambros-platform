module Api
  module V1
    module Admin
      class JobApplicationDocumentsController < BaseController
        before_action :require_applications_access!

        def download
          application = JobApplication.find_by(id: params[:job_application_id])
          return render_not_found("application_not_found", "Employment application not found.") if application.nil?

          unless current_ability.can?("careers.applications", :view, branch_id: application.branch_id)
            render_auth_error(
              :forbidden,
              error: "forbidden",
              code: "application_scope_forbidden",
              message: "You can only download applicant documents for your assigned Oceania branch."
            )
            return
          end

          document = application.job_application_documents.find_by(id: params[:id])
          return render_not_found("document_not_found", "Applicant document not found.") if document.nil?

          sanitized_filename = document.sanitized_filename
          disposition = PrivateDocumentStorage.attachment_disposition(sanitized_filename)
          mode = params[:mode].to_s.strip.downcase == "stream" ? "stream" : "presigned_url"

          response.headers["X-Content-Type-Options"] = "nosniff"
          response.headers["Cache-Control"] = "no-store"

          if mode == "stream"
            bytes = PrivateDocumentStorage.get_object_bytes(
              key: document.storage_key,
              max_bytes: PrivateDocumentStorage::MAX_BYTE_SIZE
            )
            if bytes.nil?
              return render_not_found("document_object_missing", "Applicant document file could not be located in storage.")
            end

            record_download_audit!(application: application, document: document, mode: mode)
            send_data(
              bytes,
              filename: sanitized_filename,
              type: document.content_type,
              disposition: "attachment"
            )
          else
            download_url = PrivateDocumentStorage.presign_get(
              key: document.storage_key,
              filename: sanitized_filename,
              content_type: document.content_type,
              expires_in: PrivateDocumentStorage::DOWNLOAD_EXPIRES_IN
            )

            record_download_audit!(application: application, document: document, mode: mode)

            render json: {
              download_url: download_url,
              expires_in: PrivateDocumentStorage::DOWNLOAD_EXPIRES_IN,
              filename: sanitized_filename,
              content_type: document.content_type,
              byte_size: document.byte_size,
              content_disposition: disposition
            }
          end
        rescue PrivateDocumentStorage::ConfigurationError
          render json: {
            error: "storage_unavailable",
            code: "document_storage_not_configured",
            message: "Private document storage is not configured in this environment."
          }, status: :service_unavailable
        rescue PrivateDocumentStorage::StorageUnavailableError, Aws::Errors::ServiceError, Seahorse::Client::NetworkingError
          render json: {
            error: "storage_unavailable",
            code: "storage_unavailable",
            message: "Document storage is temporarily unavailable. Please try again shortly."
          }, status: :service_unavailable
        end

        private

        def require_applications_access!
          return if current_ability.can_any?("careers.applications", :view)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You do not have permission to download applicant documents."
          )
        end

        def render_not_found(code, message)
          render json: {
            error: "not_found",
            code: code,
            message: message
          }, status: :not_found
        end

        def record_download_audit!(application:, document:, mode:)
          AuditLog.record!(
            actor: current_staff_user,
            action: "careers.document_downloaded",
            target_type: "JobApplicationDocument",
            target_id: document.id,
            metadata: {
              job_application_id: application.id,
              public_reference: application.public_reference,
              document_id: document.id,
              branch_id: document.branch_id,
              content_type: document.content_type,
              byte_size: document.byte_size,
              mode: mode
            },
            request_id: request.request_id
          )
        end
      end
    end
  end
end

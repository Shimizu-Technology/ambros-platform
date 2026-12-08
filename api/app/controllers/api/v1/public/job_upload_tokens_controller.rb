require "securerandom"

module Api
  module V1
    module Public
      class JobUploadTokensController < ApplicationController
        wrap_parameters false

        def create
          job = JobPosting.find_by(slug: params[:job_slug].to_s.strip.downcase)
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
              message: "This position is closed and no longer accepting document uploads."
            }, status: :unprocessable_content
            return
          end

          attrs = upload_token_params
          metadata = ApplicantDocumentVerifier.validate_declared_metadata(
            filename: attrs[:filename],
            content_type: attrs[:content_type],
            byte_size: attrs[:byte_size]
          )

          unless metadata.valid?
            render json: {
              error: "validation_failed",
              code: metadata.error_code,
              message: metadata.error_message,
              details: { file: [ metadata.error_message ] }
            }, status: :unprocessable_content
            return
          end

          raw_token = PendingUpload.generate_raw_token
          token_digest = PendingUpload.digest_token(raw_token)
          incoming_key = "incoming/#{SecureRandom.uuid}.#{metadata.extension}"
          expires_at = PendingUpload::DEFAULT_TTL.from_now

          presigned = PrivateDocumentStorage.presign_post(
            key: incoming_key,
            content_type: metadata.content_type,
            min_bytes: PrivateDocumentStorage::MIN_BYTE_SIZE,
            max_bytes: PrivateDocumentStorage::MAX_BYTE_SIZE,
            expires_in: PrivateDocumentStorage::UPLOAD_EXPIRES_IN
          )

          PendingUpload.create!(
            job_posting: job,
            token_digest: token_digest,
            incoming_object_key: incoming_key,
            original_filename: metadata.sanitized_filename,
            declared_content_type: metadata.content_type,
            declared_byte_size: metadata.byte_size,
            status: "pending",
            expires_at: expires_at,
            submitted_ip_hash: JobApplication.hash_ip(request.remote_ip)
          )

          render json: {
            upload_token: raw_token,
            expires_at: expires_at.iso8601,
            max_byte_size: PrivateDocumentStorage::MAX_BYTE_SIZE,
            filename: metadata.sanitized_filename,
            content_type: metadata.content_type,
            upload: {
              url: presigned[:url],
              fields: presigned[:fields]
            }
          }, status: :created
        rescue PrivateDocumentStorage::ConfigurationError
          render json: {
            error: "storage_unavailable",
            code: "document_storage_not_configured",
            message: "Document uploads are temporarily unavailable. You can still submit your application without an attachment."
          }, status: :service_unavailable
        rescue PrivateDocumentStorage::StorageUnavailableError, Aws::Errors::ServiceError, Seahorse::Client::NetworkingError
          render json: {
            error: "storage_unavailable",
            code: "storage_unavailable",
            message: "Document storage is temporarily unavailable. Please try again shortly."
          }, status: :service_unavailable
        end

        private

        def upload_token_params
          source = params[:upload_token].is_a?(ActionController::Parameters) ? params[:upload_token] : params
          source.permit(:filename, :content_type, :byte_size)
        end
      end
    end
  end
end

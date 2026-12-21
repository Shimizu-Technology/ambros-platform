require_relative "../../lib/middleware/request_body_limit"

Rails.application.config.middleware.insert_after Rack::Cors, RequestBodyLimit

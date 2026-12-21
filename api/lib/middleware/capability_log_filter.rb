# Rails builds separate requests for the logger and controller. Share only the redacted
# log path between them, leaving PATH_INFO and the parameters used by routing intact.
class CapabilityLogFilter
  PATH = %r{\A(/api/v1/(?:public/(?:unsubscribe|email_confirmation)|admin/members)/)[^/?]+}
  LOG_PATH = "ambros.filtered_path".freeze

  module RequestPath
    def filtered_path
      get_header(LOG_PATH) || super
    end
  end

  def initialize(app)
    @app = app
  end

  def call(rack_env)
    if PATH.match?(rack_env["PATH_INFO"])
      # Member links carry the capability in :id. Restrict this extra filter to these requests.
      rack_env["action_dispatch.parameter_filter"] = Array(rack_env["action_dispatch.parameter_filter"]) + [ /\Aid\z/ ]
      path = rack_env["PATH_INFO"].sub(PATH, '\1[FILTERED]')
      rack_env[LOG_PATH] = ActionDispatch::Request.new(rack_env.merge("PATH_INFO" => path)).filtered_path
    end
    @app.call(rack_env)
  end
end

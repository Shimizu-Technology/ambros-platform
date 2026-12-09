# This configuration file will be evaluated by Puma. The top-level methods that
# are invoked here are part of Puma's configuration DSL. For more information
# about methods provided by the DSL, see https://puma.io/puma/Puma/DSL.html.
#
# Puma starts a configurable number of processes (workers) and each process
# serves each request in a thread from an internal thread pool.
#
# You can control the number of workers using ENV["WEB_CONCURRENCY"]. You
# should only set this value when you want to run 2 or more workers. The
# default is already 1. You can set it to `auto` to automatically start a worker
# for each available processor.
#
# The ideal number of threads per worker depends both on how much time the
# application spends waiting for IO operations and on how much you wish to
# prioritize throughput over latency.
#
# As a rule of thumb, increasing the number of threads will increase how much
# traffic a given process can handle (throughput), but due to CRuby's
# Global VM Lock (GVL) it has diminishing returns and will degrade the
# response time (latency) of the application.
#
# The default is set to 3 threads as it's deemed a decent compromise between
# throughput and latency for the average Rails application.
#
# Any libraries that use a connection pool or another resource pool should
# be configured to provide at least as many connections as the number of
# threads. This includes Active Record's `pool` parameter in `database.yml`.
threads_count = ENV.fetch("RAILS_MAX_THREADS", 3)
threads threads_count, threads_count

# Puma reads WEB_CONCURRENCY on its own and boots cluster mode even for "1" (Render sets it),
# which runs plugins in a master process that has not loaded the app. Run single mode unless
# two or more workers are asked for; for real clusters, preload the app so the master process
# (where the Solid Queue plugin starts below) has the app and its constants loaded.
web_concurrency = ENV.fetch("WEB_CONCURRENCY", "0").to_s.strip.to_i
if web_concurrency > 1
  workers web_concurrency
  preload_app!
else
  workers 0
end

# Specifies the `port` that Puma will listen on to receive requests; default is 3000.
port ENV.fetch("PORT", 3000)

# Allow puma to be restarted by `bin/rails restart` command.
plugin :tmp_restart

# Specify the PID file. Defaults to tmp/pids/server.pid in development.
# In other environments, only set the PID file if requested.
pidfile ENV["PIDFILE"] if ENV["PIDFILE"]

# Run Solid Queue (Active Job backend + config/recurring.yml scheduler) inside this web process,
# so no separate worker or cron service is needed. Async mode runs its supervisor, dispatcher,
# scheduler and worker as threads in the Puma process instead of forked processes, which keeps the
# memory footprint inside a small Render instance. Jobs keep no state in the process: the debounced
# Netlify rebuild's token lives in Postgres (debounce_tokens), so they behave the same with
# clustered Puma (WEB_CONCURRENCY > 1) or a separate bin/jobs process. Set SOLID_QUEUE_IN_PUMA=false
# to boot without it.
unless ENV["SOLID_QUEUE_IN_PUMA"].to_s.strip.downcase == "false"
  plugin :solid_queue
  solid_queue_mode :async
end

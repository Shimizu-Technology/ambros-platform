namespace :cms do
  # Rake tasks run as one-off jobs with no Solid Queue worker. Rebuild the prerendered site
  # synchronously when the task finishes, only when the build hook is configured. A successful
  # rebuild clears the debounce token, so the jobs the model callbacks queued no-op when the web
  # service's worker runs them; if this rebuild fails, those jobs still rebuild later.
  # A failed rebuild never fails the load (the data is already committed): the task still
  # exits 0, but warns with the status, error class and HTTP status so the operator can
  # trigger the build by hand.
  rebuild_prerendered_site = lambda do |reason|
    rebuild = NetlifyRebuildHookService.execute_now(reason: reason)
    case rebuild[:status]
    when :ok, :unconfigured
      puts "Netlify prerender rebuild: #{rebuild[:status]}"
    else
      details = { status: rebuild[:status], error_class: rebuild[:error_class],
                  http_status: rebuild[:http_status] }.compact
      warn "WARNING: Netlify prerender rebuild did not run " \
           "(#{details.map { |k, v| "#{k}=#{v}" }.join(' ')}). " \
           "Trigger the Ambros build hook by hand so the prerendered pages pick up this change."
    end
  end

  desc "Idempotently load a private CMS seed bundle from S3 (CMS_SEED_BUNDLE_KEY) or local CMS_SEED_BUNDLE_PATH"
  task load_seed_bundle: :environment do
    result = CmsSeedBundleLoader.load!
    summary = result[:counts].map { |table, count| "#{table}=#{count}" }.join(" ")
      Array(result[:warnings]).each { |warning| warn "WARNING: #{warning}" }
    puts "CMS seed bundle loaded (#{result[:source]}): #{summary}"
    rebuild_prerendered_site.call("cms:load_seed_bundle")
  end

  desc "Upload a local directory of media files to AWS_S3_MEDIA_BUCKET under CMS_SEED_MEDIA_PREFIX"
  task upload_seed_media: :environment do
    directory = ENV["CMS_SEED_MEDIA_DIR"].to_s.strip
    if directory.empty?
      abort("CMS_SEED_MEDIA_DIR is required (path to local media directory outside git).")
    end

    prefix = ENV.fetch("CMS_SEED_MEDIA_PREFIX", CmsMediaUploader::DEFAULT_PREFIX)
    uploaded = CmsMediaUploader.upload_directory!(directory: directory, prefix: prefix)
    puts JSON.pretty_generate(uploaded)
  end

  # Production promotion runbook note (media object copy):
  #   `cms:promote_content` strips preview `public_url` from promoted `media_assets`
  #   so production ALWAYS resolves media via its own `MEDIA_CDN_BASE_URL` + `object_key`
  #   (never hotlinking preview S3). Before or alongside running `MODE=import` in
  #   production, sync the promoted `object_key` files from the preview media S3 bucket
  #   to the production media S3 bucket (e.g., `aws s3 sync s3://<preview-media-bucket>/
  #   s3://<prod-media-bucket>/` scoped to promoted keys) so every CDN URL resolves.
  desc "Export or import evergreen-only CMS content (MODE=export|import, CMS_PROMOTE_KEY or CMS_PROMOTE_PATH; sync promoted media S3 objects separately)"
  task promote_content: :environment do
    mode = ENV["MODE"].to_s.strip.downcase
    path = ENV["CMS_PROMOTE_PATH"].to_s.strip.presence
    s3_key = path ? nil : ENV.fetch("CMS_PROMOTE_KEY", CmsContentPromoter::DEFAULT_S3_KEY)

    case mode
    when "export"
      bundle = CmsContentPromoter.export(output_path: path, s3_key: s3_key)
      counts = bundle["data"].transform_values { |val| val.is_a?(Array) ? val.size : (val ? 1 : 0) }
      flagged = bundle["flagged_unpromoted_media"]
      target = path || "s3:#{s3_key}"
      puts "CMS evergreen export complete (#{target}): " \
           "#{counts.map { |k, v| "#{k}=#{v}" }.join(' ')} " \
           "flagged_unpromoted_media=#{flagged.size}"
    when "import"
      result = CmsContentPromoter.import!(bundle_path: path, s3_key: s3_key)
      summary = result[:counts].map { |table, count| "#{table}=#{count}" }.join(" ")
      Array(result[:warnings]).each { |warning| warn "WARNING: #{warning}" }
      puts "CMS evergreen import complete (#{result[:source]}): #{summary} " \
           "flagged_unpromoted_media=#{result[:flagged_unpromoted_media_count]}"
      rebuild_prerendered_site.call("cms:promote_content import")
    else
      abort("MODE must be 'export' or 'import' (got #{mode.inspect}).")
    end
  end
end

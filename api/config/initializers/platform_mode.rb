Rails.application.config.after_initialize do
  if PlatformMode.enforced?
    PlatformMode.verify!(skip_db_check: PlatformMode.skip_db_check_for_rake?)
  end
end

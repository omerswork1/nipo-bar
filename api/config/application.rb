require_relative 'boot'
require 'rails'
require 'active_record/railtie'

Bundler.require(*Rails.groups)

module Nipo
  class Application < Rails::Application
    config.load_defaults 7.2
    config.api_only = true
    config.secret_key_base = 'unused' # Rails only runs db tasks here; nothing is signed or encrypted
    config.eager_load = false
    config.logger = ActiveSupport::Logger.new($stdout)
    config.active_record.dump_schema_after_migration = false # the schema lives in db/sql
  end
end

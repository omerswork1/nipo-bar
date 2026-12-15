# Runs the same SQL the db image applies on first start (every CREATE is IF NOT EXISTS, so either order works).
class CreateSchema < ActiveRecord::Migration[7.2]
  def up
    sql = File.read(Rails.root.join('db/sql/001_schema.sql')).lines.reject { |l| l =~ /\A\s*(--|SET NAMES)/ }.join
    sql.split(/;\s*\n/).map(&:strip).reject(&:empty?).each { |stmt| execute stmt }
  end

  def down
    raise ActiveRecord::IrreversibleMigration
  end
end

# The starting shows. Skipped when there are shows already, so it is safe to run twice.
conn = ActiveRecord::Base.connection
if conn.select_value('SELECT COUNT(*) FROM shows').to_i.zero?
  sql = File.read(Rails.root.join('db/sql/002_shows.sql')).lines.reject { |l| l =~ /\A\s*(--|SET NAMES)/ }.join
  conn.execute sql.strip.chomp(';')
  puts "seeded #{conn.select_value('SELECT COUNT(*) FROM shows')} shows"
else
  puts 'shows already seeded'
end

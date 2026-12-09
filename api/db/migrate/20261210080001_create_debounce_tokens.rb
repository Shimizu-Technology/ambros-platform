# Latest trigger token per debounced action (today: the Ambros Netlify rebuild). It lived in
# Rails.cache, which is per instance in production and per process in development, so a queued
# job run after a deploy, or by another process, could not see the token its request wrote and
# dropped the rebuild. In Postgres every process and every later deploy reads the same row.
# Plain DDL in the migration transaction: safe through the Neon pooler.
class CreateDebounceTokens < ActiveRecord::Migration[8.1]
  def change
    create_table :debounce_tokens do |t|
      t.string :key, null: false
      t.string :token, null: false
      t.timestamps

      t.index :key, unique: true
    end
  end
end

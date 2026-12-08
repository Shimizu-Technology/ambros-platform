# This file is auto-generated from the current state of the database. Instead
# of editing this file, please use the migrations feature of Active Record to
# incrementally modify your database, and then regenerate this schema definition.
#
# This file is the source Rails uses to define your schema when running `bin/rails
# db:schema:load`. When creating a new database, `bin/rails db:schema:load` tends to
# be faster and is potentially less error prone than running all of your
# migrations from scratch. Old migrations may fail to apply correctly if those
# migrations use external dependencies or application code.
#
# It's strongly recommended that you check this file into your version control system.

ActiveRecord::Schema[8.1].define(version: 2026_12_08_000001) do
  # These are extensions that must be enabled in order to support this database
  enable_extension "pg_catalog.plpgsql"

  create_table "platform_runtime_markers", force: :cascade do |t|
    t.boolean "singleton_guard", default: true, null: false
    t.string "platform_environment", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["singleton_guard"], name: "index_platform_runtime_markers_on_singleton_guard", unique: true
    t.check_constraint "platform_environment::text = ANY (ARRAY['development'::character varying, 'test'::character varying, 'preview'::character varying, 'production'::character varying]::text[])", name: "platform_runtime_markers_valid_environment"
    t.check_constraint "singleton_guard = true", name: "platform_runtime_markers_singleton_guard_true"
  end
end

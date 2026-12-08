class CreatePlatformRuntimeMarkers < ActiveRecord::Migration[8.1]
  def change
    create_table :platform_runtime_markers do |t|
      t.boolean :singleton_guard, null: false, default: true
      t.string :platform_environment, null: false

      t.timestamps
    end

    add_index :platform_runtime_markers, :singleton_guard, unique: true
    add_check_constraint :platform_runtime_markers,
                         "singleton_guard = true",
                         name: "platform_runtime_markers_singleton_guard_true"
    add_check_constraint :platform_runtime_markers,
                         "platform_environment IN ('development', 'test', 'preview', 'production')",
                         name: "platform_runtime_markers_valid_environment"
  end
end

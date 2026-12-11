# Slice M5 review: when staff unpause a member, the member's app says "Your account is open again"
# once. The stamp is the server's per-member signal (a client-only flag could show it to the wrong
# member on a shared phone).
class AddReopenedAtToConsumerAccounts < ActiveRecord::Migration[8.1]
  def change
    add_column :consumer_accounts, :reopened_at, :datetime
  end
end

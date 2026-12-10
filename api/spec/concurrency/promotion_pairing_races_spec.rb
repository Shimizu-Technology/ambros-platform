require "rails_helper"

# p2.03: the Beer Institute §4.k NA/alcohol pairing rule under concurrency. Real admin requests on
# two threads and two connections, committed data.
#
# Each race pauses the first request right after its pairing check (still inside its transaction),
# then runs the second request, which would create the pair together with the first. Without the
# pairing lock the second one checks against the first's uncommitted (old) data, passes and
# commits, and then the first commits too: the promotion ends up pairing an NA line with its
# alcohol variant. With the lock the second request waits until the first commits, re-reads the
# brands and is refused (422). The pause times out after a few seconds, so the fixed code never
# hangs.
RSpec.describe "Promotion NA/alcohol pairing races" do
  self.use_transactional_tests = false

  FAMILY = "race-pairing-family".freeze
  PAUSE_SECONDS = 3

  before do
    # The test database may be seeded (CI's db:prepare seeds it), so only categories this file
    # created go in the after hook.
    @preexisting_category_ids = BrandCategory.pluck(:id)
    configure_test_clerk_jwks!
    # audit_logs is append-only, so this file doesn't leave committed audit rows behind.
    allow(AuditLog).to receive(:record!)
    @checked = Queue.new
    @second_done = Queue.new
    allow(Promotion).to receive(:na_alcohol_conflicts).and_wrap_original do |original, *args|
      result = original.call(*args)
      if Thread.current[:pairing_racer] == :first && !Thread.current[:pairing_paused]
        Thread.current[:pairing_paused] = true
        @checked << true
        @second_done.pop(timeout: PAUSE_SECONDS)
      end
      result
    end
  end

  after do
    Promotion.where("slug LIKE 'race-pairing-%'").find_each { |p| p.promotion_brands.delete_all }
    Promotion.where("slug LIKE 'race-pairing-%'").delete_all
    Brand.where("slug LIKE 'race-pairing-%'").delete_all
    BrandCategory.where.not(id: @preexisting_category_ids).delete_all
    # By id: staff email is encrypted, so it can't be matched with LIKE.
    ids = @staff_ids || []
    StaffRoleAssignment.where(staff_user_id: ids).delete_all
    StaffUser.where(id: ids).delete_all
  end

  let(:marketer) { staff_with_roles!("current-guam-marketing").tap { |u| (@staff_ids ||= []) << u.id } }
  let(:editor) { staff_with_roles!("ambros-site-editor").tap { |u| (@staff_ids ||= []) << u.id } }

  def brand!(suffix, category_slug, family: nil)
    promo_brand("race-pairing-#{suffix}", category_slug: category_slug, family: family)
  end

  def promotion!(suffix, brands)
    create_promotion!(brands: brands, slug: "race-pairing-#{suffix}")
  end

  def call(user, method, path, body)
    env = Rack::MockRequest.env_for(
      "http://www.example.com#{path}",
      method: method, input: body.to_json,
      "CONTENT_TYPE" => "application/json", "HTTP_ACCEPT" => "application/json",
      "HTTP_AUTHORIZATION" => "Bearer #{build_staff_jwt(sub: user.clerk_user_id, mfa: true)}",
      "REMOTE_ADDR" => "203.0.113.52"
    )
    status, _headers, rack_body = Rails.application.call(env)
    text = +""
    rack_body.each { |chunk| text << chunk }
    rack_body.close if rack_body.respond_to?(:close)
    [ status, (JSON.parse(text) rescue {}) ]
  end

  def set_brands(promotion, brands)
    -> { call(marketer, "PATCH", "/api/v1/admin/promotions/#{promotion.id}", { promotion: { brand_ids: brands.map(&:id) } }) }
  end

  def set_category(brand, slug)
    category = reward_category(slug)
    -> { call(editor, "PATCH", "/api/v1/admin/brands/#{brand.id}", { brand_category_id: category.id }) }
  end

  def set_family(brand, family)
    -> { call(editor, "PATCH", "/api/v1/admin/brands/#{brand.id}", { brand_family_id: family }) }
  end

  def racer(tag, request)
    Thread.new do
      Thread.current[:pairing_racer] = tag
      ActiveRecord::Base.connection_pool.with_connection { [ :ok, request.call ] }
    rescue Exception => e # rubocop:disable Lint/RescueException
      [ :error, e ]
    end
  end

  # Runs `first` until it has made its pairing check, then runs `second` to completion (or until
  # it blocks behind `first`), then lets `first` commit. Returns both [status, body] results.
  def race(first, second)
    marketer
    editor
    a = racer(:first, first)
    raise "the first request never reached its pairing check" unless @checked.pop(timeout: 15)

    b = racer(:second, second)
    b_result = b.join(PAUSE_SECONDS + 1) ? b.value : nil
    @second_done << true
    a.join(30) || raise("first request did not finish")
    b_result ||= (b.join(30) && b.value) || raise("second request did not finish")
    [ a.value, b_result ].map do |kind, value|
      raise value if kind == :error

      value
    end
  end

  def pairs_on(promotion)
    Promotion.na_alcohol_conflicts(Brand.includes(:brand_category).joins(:promotion_brands)
                                        .where(promotion_brands: { promotion_id: promotion.id }).to_a)
  end

  it "a promotion adding a brand while that brand joins the NA line's family: one 422, no pair" do
    zero = brand!("zero", "non-alcoholic", family: FAMILY)
    lager = brand!("lager", "beer")
    promo = promotion!("a", [ zero ])

    (first, _), (second, body) = race(set_brands(promo, [ zero, lager ]), set_family(lager, FAMILY))

    expect(first).to eq(200)
    expect(second).to eq(422)
    expect(body.to_s).to include("alcohol variant")
    expect(pairs_on(promo)).to be_empty
  end

  it "two brand edits that together pair a promotion's NA line with its alcohol variant: one 422, no pair" do
    na = brand!("na", "non-alcoholic")
    beer = brand!("beer", "beer")
    promo = promotion!("b", [ na, beer ])

    (first, _), (second, _) = race(set_family(na, FAMILY), set_family(beer, FAMILY))

    expect(first).to eq(200)
    expect(second).to eq(422)
    expect(pairs_on(promo)).to be_empty
  end

  it "a brand joining the family while a promotion adds it re-reads the brand under the lock: one 422, no pair" do
    zero = brand!("zero2", "non-alcoholic", family: FAMILY)
    lager = brand!("lager2", "beer")
    elsewhere = promotion!("c-other", [ lager ])
    promo = promotion!("c", [ zero ])

    (first, _), (second, body) = race(set_family(lager, FAMILY), set_brands(promo, [ zero, lager ]))

    expect(first).to eq(200)
    expect(second).to eq(422)
    expect(body["message"]).to include("alcohol variant")
    expect(pairs_on(promo)).to be_empty
    expect(pairs_on(elsewhere)).to be_empty
  end

  # Two edits to the SAME brand: one moves it into beer, the other puts it in the NA line's
  # family. Each is fine alone; together the promotion would pair the NA line with its alcohol
  # variant. The second edit must check the brand's committed row plus its own change, not the
  # stale values it loaded.
  [ [ "division first", :category ], [ "family first", :family ] ].each do |label, first_change|
    it "two edits to the same brand (#{label}) that together create a pair: one 422, no pair" do
      zero = brand!("zero-#{first_change}", "non-alcoholic", family: FAMILY)
      snack = brand!("snack-#{first_change}", "sweets-snacks")
      promo = promotion!("d-#{first_change}", [ zero, snack ])
      to_beer = set_category(snack, "beer")
      to_family = set_family(snack, FAMILY)

      (first, _), (second, _) = first_change == :category ? race(to_beer, to_family) : race(to_family, to_beer)

      expect(first).to eq(200)
      expect(second).to eq(422)
      expect(pairs_on(promo)).to be_empty
      expect(Brand.find(snack.id).slice(:brand_family_id, :brand_category_id).values)
        .not_to eq([ FAMILY, reward_category("beer").id ])
    end
  end
end

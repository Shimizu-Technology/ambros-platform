# The one 21+ rule for Current Guam Rewards. Ages are evaluated on the calendar date in Pacific/Guam.
#
# This is a pure function: it never touches the database, never sends anything and never logs the
# date it is given. It returns only a verdict, never the date, so the date of birth cannot leave
# this module. ConsumerSignup calls it first, before any row is written or any OTP is sent.
module ConsumerAgePolicy
  MINIMUM_AGE = 21
  TIME_ZONE = "Pacific/Guam".freeze
  ISO_DATE_FORMAT = /\A(\d{4})-(\d{2})-(\d{2})\z/
  EARLIEST_BIRTH_YEAR = 1900

  # code: :ok, :invalid_birth_date or :under_21. Deliberately carries no date.
  Result = Data.define(:code) do
    def ok?
      code == :ok
    end
  end

  module_function

  def evaluate(raw_birth_date, now: Time.current)
    birth_date = parse(raw_birth_date)
    today = today_in_guam(now: now)
    return Result.new(code: :invalid_birth_date) if birth_date.nil?
    return Result.new(code: :invalid_birth_date) if birth_date > today
    return Result.new(code: :invalid_birth_date) if birth_date.year < EARLIEST_BIRTH_YEAR

    Result.new(code: today >= twenty_first_birthday(birth_date) ? :ok : :under_21)
  end

  def today_in_guam(now: Time.current)
    now.in_time_zone(TIME_ZONE).to_date
  end

  # A Feb 29 birthday turns 21 on Mar 1 when the 21st-birthday year is not a leap year.
  def twenty_first_birthday(birth_date)
    year = birth_date.year + MINIMUM_AGE
    if birth_date.month == 2 && birth_date.day == 29 && !Date.leap?(year)
      Date.new(year, 3, 1)
    else
      Date.new(year, birth_date.month, birth_date.day)
    end
  end

  # Accepts only a strict YYYY-MM-DD string with a 4-digit year and a real calendar date.
  def parse(raw_birth_date)
    return nil unless raw_birth_date.is_a?(String)

    match = ISO_DATE_FORMAT.match(raw_birth_date.strip)
    return nil unless match

    year, month, day = match.captures.map(&:to_i)
    return nil unless Date.valid_date?(year, month, day)

    Date.new(year, month, day)
  end
end

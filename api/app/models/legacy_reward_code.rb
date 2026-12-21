class LegacyRewardCode < ApplicationRecord
  belongs_to :legacy_reward_batch

  # Same fixed-width grammar as Current. No groups, escapes, alternation or variable repeats.
  ATOM = /\G(?:[A-Za-z0-9_-]|\[[A-Za-z0-9_-]+\])(?:\{([1-9]\d{0,2})\})?/

  def self.compile(pattern)
    source = pattern.fetch("code")
    insensitive = pattern.fetch("caseInsensitive", false)
    raise ArgumentError unless [ true, false ].include?(insensitive) && source.is_a?(String) && source.size.between?(1, 128)

    offset = width = 0
    while offset < source.length
      atom = ATOM.match(source, offset)
      raise ArgumentError, "Unsafe legacy Rewards pattern" unless atom

      width += (atom[1] || "1").to_i
      raise ArgumentError, "Legacy Rewards code too long" if width > 128

      offset = atom.end(0)
    end
    Regexp.new("\\A(?:#{source})\\z", insensitive ? Regexp::IGNORECASE : 0, timeout: 0.01)
  end

  FORMATS = JSON.parse(Rails.root.join("config/legacy_reward_patterns.json").read).map { |p| compile(p) }.freeze

  def self.lookup_digests(raw)
    return [] unless raw.is_a?(String) && raw.bytesize <= 128 && raw.match?(/\A[!-~]+\z/)

    format = FORMATS.find { |regex| regex.match?(raw) }
    return [] unless format

    RewardQrToken.lookup_digests("legacy:v1:#{format.casefold? ? raw.upcase : raw}")
  end

  def self.digest(raw)
    lookup_digests(raw).first
  end
end

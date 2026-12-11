#!/usr/bin/env bash
# Rebuilds the macron-only cuts of Current Guam's two fonts (p3.02) from the installed fontsource
# latin-ext files. Guam content names things like "Fōkai": without these, one "ō" pulls the whole
# 21-24 KB latin-ext file onto the first paint; with them it pulls 2.7 KB, and the full latin-ext
# file still covers every other accented letter. Needs fonttools and brotli:
#   python3 -m venv .venv-fonts && .venv-fonts/bin/pip install fonttools brotli
#   PYFTSUBSET=.venv-fonts/bin/pyftsubset scripts/subset-current-fonts.sh
# --name-IDs='*' keeps every name record the upstream file has (copyright and the OFL license
# URL; upstream carries no license-description record), and the full OFL text ships next to the
# fonts and in apps/current/dist/licenses/ (from apps/current/public/licenses/).
# Keep UNICODES in step with the macron @font-face unicode-range in packages/current-cards/src/fonts.css.
set -euo pipefail
cd "$(dirname "$0")/.."
PYFTSUBSET="${PYFTSUBSET:-pyftsubset}"
UNICODES="U+0100-0101,U+0112-0113,U+012A-012B,U+014C-014D,U+016A-016B"
OUT=packages/current-cards/src/fonts
LICENSES=apps/current/public/licenses
mkdir -p "$OUT" "$LICENSES"
for family in oswald schibsted-grotesk; do
  pkg=$(node -p "require('path').dirname(require.resolve('@fontsource-variable/$family/package.json', { paths: ['packages/current-cards'] }))")
  "$PYFTSUBSET" "$pkg/files/$family-latin-ext-wght-normal.woff2" --unicodes="$UNICODES" \
    --layout-features='*' --name-IDs='*' --name-languages='*' --name-legacy \
    --flavor=woff2 --output-file="$OUT/$family-macron-wght-normal.woff2"
  cp "$pkg/LICENSE" "$OUT/$family-OFL.txt"
  cp "$pkg/LICENSE" "$LICENSES/$family-OFL.txt"
done
ls -l "$OUT"

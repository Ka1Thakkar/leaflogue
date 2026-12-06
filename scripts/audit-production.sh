#!/usr/bin/env bash
# Fails on high or critical advisories in production dependencies. npm audit
# also exits non-zero when it cannot reach the registry; only that case is
# retried, so a real finding still fails on the first report.
set -euo pipefail
for attempt in 1 2 3; do
  if report="$(npm audit --omit=dev --audit-level=high --json)"; then
    exit 0
  fi
  if node -e 'const r = JSON.parse(process.argv[1]); process.exit(r.metadata && r.metadata.vulnerabilities ? 0 : 1)' "$report" 2>/dev/null; then
    npm audit --omit=dev --audit-level=high || true
    exit 1
  fi
  echo "npm audit returned no report (attempt $attempt); retrying" >&2
  sleep $((attempt * 5))
done
echo "npm audit could not reach the registry after three attempts" >&2
exit 1

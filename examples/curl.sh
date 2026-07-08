#!/usr/bin/env bash
# Punk over raw HTTP — no SDK, no client library.
#
# Requires:  curl, jq
# Run:       export PUNK_API_KEY=pk_...  # from https://app.punktechnologies.com
#            bash examples/curl.sh
#
# The gateway speaks the OpenAI chat-completions protocol, so anything that
# can POST JSON can use Punk. Identity rides on X-Punk-* request headers;
# Punk's routing decision comes back on x-punk-run-id / x-punk-route
# response headers. Provider keys live in Punk's hosted dashboard/BYOK vault,
# not in this app.

set -euo pipefail

BASE="${PUNK_BASE_URL:-https://app.punktechnologies.com}"
if [[ -z "${PUNK_API_KEY:-}" ]]; then
  echo "Set PUNK_API_KEY from https://app.punktechnologies.com before running this example." >&2
  exit 1
fi
AUTH_HEADER=(-H "Authorization: Bearer $PUNK_API_KEY")

# --- 1. An OpenAI-compatible chat completion with Punk headers ---------------
echo "== chat completion =="
HEADERS_FILE="$(mktemp)"
curl -sS -D "$HEADERS_FILE" "$BASE/v1/chat/completions" \
  "${AUTH_HEADER[@]}" \
  -H "Content-Type: application/json" \
  -H "X-Punk-App: examples" \
  -H "X-Punk-Agent: curl-example" \
  -H "X-Punk-Subject: user-1" \
  -d '{
    "model": "gpt-4o-mini",
    "temperature": 0,
    "messages": [
      {"role": "system", "content": "Classify the ticket: billing, bug, or how-to. Answer with one word."},
      {"role": "user", "content": "I was charged twice this month."}
    ]
  }' | jq -r '.choices[0].message.content'

# Punk's decision is in the response headers.
RUN_ID="$(grep -i '^x-punk-run-id:' "$HEADERS_FILE" | awk '{print $2}' | tr -d '\r')"
ROUTE="$(grep -i '^x-punk-route:' "$HEADERS_FILE" | awk '{print $2}' | tr -d '\r')"
rm -f "$HEADERS_FILE"
echo "run:   $RUN_ID"
echo "route: $ROUTE"     # "live" first; rerun this script and it's "exact_cache"

# --- 2. The run: full trace, side effects, status -----------------------------
echo
echo "== run detail =="
curl -sS "$BASE/api/v1/runs/$RUN_ID" \
  "${AUTH_HEADER[@]}" \
  | jq '{status: .run.status, route: .run.route, costUsd: .run.costUsd, savedUsd: .run.savedUsd, events: [.events[].type]}'

# --- 3. The route explanation: why Punk chose this path -----------------------
# Every served response is explainable: route, reason, rejected alternatives,
# policy verdict, cache/artifact details, estimated savings, fallback.
echo
echo "== route explanation =="
curl -sS "$BASE/api/v1/runs/$RUN_ID" "${AUTH_HEADER[@]}" | jq '.run.routeExplanation'

# --- 4. The savings rollup -----------------------------------------------------
echo
echo "== savings =="
curl -sS "$BASE/api/v1/savings" \
  "${AUTH_HEADER[@]}" \
  | jq '{totalRuns, optimizedRuns, totalCostUsd, totalSavedUsd, cacheHitRate, somTokensSaved}'

# More API: /api/v1/patterns, /api/v1/artifacts, /api/v1/cache/stats,
# /api/v1/audit — and the dashboard at https://app.punktechnologies.com.

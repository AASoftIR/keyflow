#!/usr/bin/env bash
# Usage: serv00.sh FILE ...; check the authenticated receipt, not just HTTP status.
set -euo pipefail
: "${SERV00_UPLOAD_URL:?Missing SERV00_UPLOAD_URL in aasoft-delivery}"
: "${SERV00_UPLOAD_TOKEN:?Missing SERV00_UPLOAD_TOKEN in aasoft-delivery}"
endpoint=$(python3 -c 'import os,urllib.parse as u; x=u.urlsplit(os.environ["SERV00_UPLOAD_URL"]); assert x.scheme=="https" and x.hostname and not x.username and not x.password and not x.fragment,"HTTPS endpoint required"; q=[(k,v) for k,v in u.parse_qsl(x.query,keep_blank_values=True) if k!="api"]; print(u.urlunsplit(x._replace(query=u.urlencode(q+[("api","upload")]))))')
repo="${CIRCLE_PROJECT_USERNAME:?}/${CIRCLE_PROJECT_REPONAME:?}"
receipt=$(mktemp); trap 'rm -f "$receipt"' EXIT
failed=0
for f in "$@"; do
  if [[ ! -s "$f" ]]; then echo "Missing/empty upload: $(basename "$f")"; failed=1; continue; fi
  hash=$(sha256sum "$f" | cut -d' ' -f1); size=$(stat -c %s "$f")
  echo "Serv00: $(basename "$f") ($size bytes)"
  if curl --silent --show-error --fail-with-body --output "$receipt" --retry 3 --retry-delay 3 --connect-timeout 30 --max-time 1800 \
    -H "Authorization: Bearer $SERV00_UPLOAD_TOKEN" -F "file=@$f" \
    -F "repository=$repo" -F "branch=${CIRCLE_BRANCH:-}" -F "commit=${CIRCLE_SHA1:-}" \
    -F "run_id=${CIRCLE_WORKFLOW_ID:-}" -F "run_number=${CIRCLE_BUILD_NUM:-}" \
    -F "workflow=keyflow-native" -F "job=${CIRCLE_JOB:-}" -F "tag=${CIRCLE_TAG:-${CIRCLE_BRANCH:-}}" "$endpoint" && \
    python3 -c 'import json,sys; r=json.load(open(sys.argv[1])); a=r.get("artifact") or {}; sys.exit(0 if r.get("ok") is True and a.get("sha256")==sys.argv[2] and a.get("name")==sys.argv[3] and a.get("repository")==sys.argv[4] and a.get("size")==int(sys.argv[5]) else 1)' "$receipt" "$hash" "$(basename "$f")" "$repo" "$size" >/dev/null 2>&1; then
    echo "Serv00 verified: $(basename "$f") SHA256=$hash"
  else
    echo "WARNING: Serv00 upload/receipt verification failed for $(basename "$f")"; failed=1
  fi
done
exit "$failed"

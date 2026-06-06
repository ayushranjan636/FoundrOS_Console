#!/usr/bin/env bash
# Point console.foundros.space at the FoundrOS EC2 instance via Cloudflare API.
# Requires: CF_API_TOKEN with Zone.DNS Edit for foundros.space
set -euo pipefail

export AWS_PROFILE="${AWS_PROFILE:-foundros}"
REGION="${AWS_REGION:-$(aws configure get region 2>/dev/null || echo ap-south-1)}"
STACK_NAME="${STACK_NAME:-FoundrOsStack}"
DOMAIN="${DOMAIN:-console.foundros.space}"
ZONE_NAME="${ZONE_NAME:-foundros.space}"

CF_API_TOKEN="${CF_API_TOKEN:-${CLOUDFLARE_API_TOKEN:-}}"
if [[ -z "$CF_API_TOKEN" && -f "$HOME/.foundros/cloudflare.env" ]]; then
  # shellcheck disable=SC1090
  source "$HOME/.foundros/cloudflare.env"
fi

if [[ -z "$CF_API_TOKEN" ]]; then
  echo "ERROR: Set CF_API_TOKEN (Cloudflare API token with Zone.DNS Edit)."
  echo "Create at: https://dash.cloudflare.com/profile/api-tokens"
  exit 1
fi

TARGET="${TARGET:-}"
if [[ -z "$TARGET" ]]; then
  TARGET="$(aws ec2 describe-instances --region "$REGION" \
    --filters "Name=tag:Name,Values=foundros-console" "Name=instance-state-name,Values=running" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' --output text 2>/dev/null || true)"
fi
if [[ -z "$TARGET" || "$TARGET" == "None" ]]; then
  TARGET="$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='LoadBalancerDns'].OutputValue" --output text" 2>/dev/null || true)"
fi

ZONE_ID="$(curl -s -H "Authorization: Bearer ${CF_API_TOKEN}" \
  "https://api.cloudflare.com/client/v4/zones?name=${ZONE_NAME}" | \
  python3 -c "import sys,json; d=json.load(sys.stdin); print(d['result'][0]['id'] if d.get('result') else '')")"

if [[ -z "$ZONE_ID" ]]; then
  echo "ERROR: Could not find Cloudflare zone: $ZONE_NAME"
  exit 1
fi

upsert_record() {
  local type="$1" name="$2" content="$3" proxied="${4:-true}"
  local existing
  existing="$(curl -s -H "Authorization: Bearer ${CF_API_TOKEN}" \
    "https://api.cloudflare.com/client/v4/zones/${ZONE_ID}/dns_records?type=${type}&name=${name}")"
  local record_id
  record_id="$(echo "$existing" | python3 -c "import sys,json; r=json.load(sys.stdin).get('result',[]); print(r[0]['id'] if r else '')")"
  local payload
  payload="$(python3 - <<PY
import json
print(json.dumps({
  "type": "$type",
  "name": "$name",
  "content": "$content",
  "proxied": ${proxied} == "true",
  "ttl": 1,
}))
PY
)"
  if [[ -n "$record_id" ]]; then
    curl -s -X PUT "https://api.cloudflare.com/client/v4/zones/${ZONE_ID}/dns_records/${record_id}" \
      -H "Authorization: Bearer ${CF_API_TOKEN}" -H "Content-Type: application/json" \
      --data "$payload" | python3 -c "import sys,json; d=json.load(sys.stdin); sys.exit(0 if d.get('success') else 1)"
    echo "Updated ${type} ${name} -> ${content}"
  else
    curl -s -X POST "https://api.cloudflare.com/client/v4/zones/${ZONE_ID}/dns_records" \
      -H "Authorization: Bearer ${CF_API_TOKEN}" -H "Content-Type: application/json" \
      --data "$payload" | python3 -c "import sys,json; d=json.load(sys.stdin); sys.exit(0 if d.get('success') else 1)"
    echo "Created ${type} ${name} -> ${content}"
  fi
}

echo "==> Cloudflare zone: $ZONE_ID"
echo "==> Target: $TARGET"
if [[ "$TARGET" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  upsert_record "A" "$DOMAIN" "$TARGET" "true"
else
  upsert_record "CNAME" "$DOMAIN" "$TARGET" "true"
fi

# Optional ACM DNS validation records
CERT_ARN="$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='CertificateArn'].OutputValue" --output text" 2>/dev/null || true)"
if [[ -n "$CERT_ARN" && "$CERT_ARN" != "None" ]]; then
  echo "==> Adding ACM validation CNAME(s) if pending..."
  aws acm describe-certificate --certificate-arn "$CERT_ARN" --region "$REGION" \
    --query 'Certificate.DomainValidationOptions' --output json | python3 - <<'PY'
import json, sys, subprocess, os
opts = json.load(sys.stdin)
zone_id = os.environ["ZONE_ID"]
token = os.environ["CF_API_TOKEN"]
for o in opts:
    if o.get("ValidationStatus") == "SUCCESS":
        continue
    rr = o["ResourceRecord"]
    name, content = rr["Name"].rstrip("."), rr["Value"].rstrip(".")
    payload = json.dumps({"type":"CNAME","name":name,"content":content,"proxied":False,"ttl":300})
    subprocess.run([
        "curl","-s","-X","POST",f"https://api.cloudflare.com/client/v4/zones/{zone_id}/dns_records",
        "-H",f"Authorization: Bearer {token}","-H","Content-Type: application/json",
        "--data",payload,
    ], check=False)
    print(f"ACM validation: {name} -> {content}")
PY
fi

echo "Done. https://${DOMAIN} should resolve within a few minutes."

#!/usr/bin/env bash
# Deploy FoundrOS on a single EC2 instance (Docker + S3 + ECR)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export AWS_PROFILE="${AWS_PROFILE:-foundros}"
DOMAIN="${DOMAIN:-console.foundros.space}"
INSTANCE_TYPE="${INSTANCE_TYPE:-t3.small}"
APP_URL="${APP_URL:-https://${DOMAIN}}"
DATA_BUCKET="${DATA_BUCKET:-}"

cd "$ROOT"

REGION="${AWS_REGION:-$(aws configure get region 2>/dev/null || echo ap-south-1)}"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
BUCKET="${DATA_BUCKET:-foundros-data-${ACCOUNT}}"
ROLE_NAME=foundros-ec2-role
PROFILE_NAME=foundros-ec2-profile
SG_NAME=foundros-console-sg
TAG_NAME=foundros-console

echo "==> FoundrOS EC2 deploy"
echo "    Profile: $AWS_PROFILE | Region: $REGION | Account: $ACCOUNT"
aws sts get-caller-identity --output table

# --- S3 ---
if ! aws s3api head-bucket --bucket "$BUCKET" --region "$REGION" 2>/dev/null; then
  echo "==> Creating S3 bucket: $BUCKET"
  if [[ "$REGION" == "us-east-1" ]]; then
    aws s3api create-bucket --bucket "$BUCKET" --region "$REGION"
  else
    aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" \
      --create-bucket-configuration "LocationConstraint=$REGION"
  fi
  aws s3api put-public-access-block --bucket "$BUCKET" --region "$REGION" \
    --public-access-block-configuration '{
      "BlockPublicAcls": true,
      "IgnorePublicAcls": true,
      "BlockPublicPolicy": true,
      "RestrictPublicBuckets": true
    }'
fi

if [[ -f "$ROOT/backend/data/FoundrOS.db" ]]; then
  echo "==> Uploading local database to S3"
  aws s3 cp "$ROOT/backend/data/FoundrOS.db" "s3://${BUCKET}/data/FoundrOS.db" --region "$REGION"
  aws s3 sync "$ROOT/backend/data/uploads/" "s3://${BUCKET}/data/uploads/" --region "$REGION" 2>/dev/null || true
fi

# --- Secrets Manager ---
if [[ -f "$ROOT/backend/.env" ]]; then
  echo "==> Syncing backend/.env → Secrets Manager (foundros/app)"
  python3 - <<'PY' "$ROOT/backend/.env"
import json, subprocess, sys
from pathlib import Path

keys = {
    "JWT_SECRET", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "SARVAM_API_KEY",
    "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET",
}
values = {}
for line in Path(sys.argv[1]).read_text().splitlines():
    line = line.strip()
    if not line or line.startswith("#") or "=" not in line:
        continue
    k, v = line.split("=", 1)
    if k in keys:
        values[k] = v.strip().strip('"').strip("'")

if not values.get("JWT_SECRET"):
    import secrets
    values["JWT_SECRET"] = secrets.token_urlsafe(48)

payload = json.dumps(values)
try:
    subprocess.check_call([
        "aws", "secretsmanager", "create-secret",
        "--name", "foundros/app", "--secret-string", payload,
    ])
except subprocess.CalledProcessError:
    subprocess.check_call([
        "aws", "secretsmanager", "put-secret-value",
        "--secret-id", "foundros/app", "--secret-string", payload,
    ])
print("Secret foundros/app ready")
PY
fi

# --- ECR ---
for repo in foundros-backend foundros-frontend; do
  aws ecr describe-repositories --repository-names "$repo" --region "$REGION" >/dev/null 2>&1 || \
    aws ecr create-repository --repository-name "$repo" --region "$REGION" >/dev/null
done

BACKEND_URI="${ACCOUNT}.dkr.ecr.${REGION}.amazonaws.com/foundros-backend"
FRONTEND_URI="${ACCOUNT}.dkr.ecr.${REGION}.amazonaws.com/foundros-frontend"

echo "==> Building and pushing Docker images (linux/amd64)"
aws ecr get-login-password --region "$REGION" | \
  docker login --username AWS --password-stdin "${ACCOUNT}.dkr.ecr.${REGION}.amazonaws.com"

docker build --platform linux/amd64 -t "${BACKEND_URI}:latest" "$ROOT/backend"
docker push "${BACKEND_URI}:latest"
docker build --platform linux/amd64 --build-arg NGINX_CONF=nginx.aws.conf \
  -t "${FRONTEND_URI}:latest" "$ROOT/frontend"
docker push "${FRONTEND_URI}:latest"

# --- IAM ---
aws iam create-role --role-name "$ROLE_NAME" --assume-role-policy-document '{
  "Version":"2012-10-17",
  "Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]
}' 2>/dev/null || true

aws iam attach-role-policy --role-name "$ROLE_NAME" \
  --policy-arn arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly 2>/dev/null || true
aws iam attach-role-policy --role-name "$ROLE_NAME" \
  --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore 2>/dev/null || true

cat > /tmp/foundros-ec2-policy.json <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject","s3:PutObject","s3:ListBucket","s3:DeleteObject"],
      "Resource": ["arn:aws:s3:::${BUCKET}", "arn:aws:s3:::${BUCKET}/*"]
    },
    {
      "Effect": "Allow",
      "Action": ["secretsmanager:GetSecretValue"],
      "Resource": "arn:aws:secretsmanager:${REGION}:${ACCOUNT}:secret:foundros/*"
    }
  ]
}
EOF
aws iam put-role-policy --role-name "$ROLE_NAME" --policy-name foundros-ec2-inline \
  --policy-document file:///tmp/foundros-ec2-policy.json 2>/dev/null || true

aws iam create-instance-profile --instance-profile-name "$PROFILE_NAME" 2>/dev/null || true
aws iam add-role-to-instance-profile --instance-profile-name "$PROFILE_NAME" \
  --role-name "$ROLE_NAME" 2>/dev/null || true
sleep 5

# --- Security group (default VPC) ---
VPC_ID="$(aws ec2 describe-vpcs --region "$REGION" --filters Name=isDefault,Values=true \
  --query 'Vpcs[0].VpcId' --output text)"
SG_ID="$(aws ec2 describe-security-groups --region "$REGION" \
  --filters "Name=group-name,Values=$SG_NAME" "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' --output text 2>/dev/null || true)"

if [[ -z "$SG_ID" || "$SG_ID" == "None" ]]; then
  SG_ID="$(aws ec2 create-security-group --group-name "$SG_NAME" \
    --description "FoundrOS console HTTP/HTTPS" --vpc-id "$VPC_ID" --region "$REGION" \
    --query GroupId --output text)"
  aws ec2 authorize-security-group-ingress --group-id "$SG_ID" --region "$REGION" \
    --protocol tcp --port 80 --cidr 0.0.0.0/0
  aws ec2 authorize-security-group-ingress --group-id "$SG_ID" --region "$REGION" \
    --protocol tcp --port 443 --cidr 0.0.0.0/0
fi

# --- User data ---
USERDATA_FILE="$(mktemp)"
sed -e "s|__REGION__|$REGION|g" \
    -e "s|__ACCOUNT__|$ACCOUNT|g" \
    -e "s|__BUCKET__|$BUCKET|g" \
    -e "s|__APP_URL__|$APP_URL|g" \
    "$ROOT/scripts/templates/ec2-userdata.sh" > "$USERDATA_FILE"

# --- Replace existing instance ---
OLD_ID="$(aws ec2 describe-instances --region "$REGION" \
  --filters "Name=tag:Name,Values=$TAG_NAME" "Name=instance-state-name,Values=running,pending" \
  --query 'Reservations[0].Instances[0].InstanceId' --output text 2>/dev/null || true)"
if [[ -n "$OLD_ID" && "$OLD_ID" != "None" ]]; then
  echo "==> Terminating previous instance: $OLD_ID"
  aws ec2 terminate-instances --instance-ids "$OLD_ID" --region "$REGION" >/dev/null
  aws ec2 wait instance-terminated --instance-ids "$OLD_ID" --region "$REGION"
fi

SUBNET_ID="$(aws ec2 describe-subnets --region "$REGION" \
  --filters "Name=vpc-id,Values=$VPC_ID" "Name=default-for-az,Values=true" \
  --query 'Subnets[0].SubnetId' --output text)"
AMI="$(aws ssm get-parameters --names /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64 \
  --region "$REGION" --query 'Parameters[0].Value' --output text)"

echo "==> Launching EC2 ($INSTANCE_TYPE)"
INSTANCE_ID="$(aws ec2 run-instances \
  --image-id "$AMI" \
  --instance-type "$INSTANCE_TYPE" \
  --iam-instance-profile "Name=$PROFILE_NAME" \
  --subnet-id "$SUBNET_ID" \
  --associate-public-ip-address \
  --security-group-ids "$SG_ID" \
  --user-data "file://$USERDATA_FILE" \
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=$TAG_NAME}]" \
  --region "$REGION" \
  --query 'Instances[0].InstanceId' --output text)"
rm -f "$USERDATA_FILE"

aws ec2 wait instance-running --instance-ids "$INSTANCE_ID" --region "$REGION"
PUBLIC_IP="$(aws ec2 describe-instances --instance-ids "$INSTANCE_ID" --region "$REGION" \
  --query 'Reservations[0].Instances[0].PublicIpAddress' --output text)"

echo ""
echo "============================================"
echo "FoundrOS EC2 deployment"
echo "  Instance:  $INSTANCE_ID"
echo "  Public IP: $PUBLIC_IP"
echo "  App URL:   $APP_URL"
echo "  S3 bucket: $BUCKET"
echo ""
echo "Cloudflare DNS (foundros.space):"
echo "  CNAME  $DOMAIN  →  $PUBLIC_IP"
echo "  (or A record to $PUBLIC_IP)"
echo "  SSL mode: Flexible (HTTPS at Cloudflare → HTTP on EC2)"
echo ""
echo "Health check (wait 2–3 min after launch):"
echo "  curl http://${PUBLIC_IP}/api/v1/health"
echo "============================================"

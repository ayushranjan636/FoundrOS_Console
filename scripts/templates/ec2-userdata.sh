#!/bin/bash
set -euxo pipefail
exec > /var/log/foundros-userdata.log 2>&1

REGION="__REGION__"
ACCOUNT="__ACCOUNT__"
BUCKET="__BUCKET__"
APP_URL="__APP_URL__"

dnf install -y docker
systemctl enable docker
systemctl start docker

aws ecr get-login-password --region "$REGION" | \
  docker login --username AWS --password-stdin "${ACCOUNT}.dkr.ecr.${REGION}.amazonaws.com"

BACKEND="${ACCOUNT}.dkr.ecr.${REGION}.amazonaws.com/foundros-backend:latest"
FRONTEND="${ACCOUNT}.dkr.ecr.${REGION}.amazonaws.com/foundros-frontend:latest"

docker pull "$BACKEND"
docker pull "$FRONTEND"

mkdir -p /opt/foundros/data
docker rm -f foundros-backend foundros-frontend 2>/dev/null || true

if aws secretsmanager describe-secret --secret-id foundros/app --region "$REGION" >/dev/null 2>&1; then
  SECRET=$(aws secretsmanager get-secret-value --secret-id foundros/app --region "$REGION" --query SecretString --output text)
  python3 -c "import json,sys; s=json.loads(sys.argv[1]); open('/opt/foundros/backend.env','w').write('\n'.join(f'{k}={v}' for k,v in s.items() if v))" "$SECRET"
else
  touch /opt/foundros/backend.env
fi

cat >> /opt/foundros/backend.env <<EOF
DATABASE_URL=sqlite:///./data/FoundrOS.db
S3_DATA_BUCKET=${BUCKET}
S3_DATA_PREFIX=data
CORS_ORIGINS=${APP_URL}
FRONTEND_URL=${APP_URL}
API_PUBLIC_URL=${APP_URL}
GOOGLE_REDIRECT_URI=${APP_URL}/api/v1/integrations/google/callback
GOOGLE_AUTH_REDIRECT_URI=${APP_URL}/api/v1/auth/google/callback
EOF

docker run -d --name foundros-backend --restart always \
  -p 80:80 -p 8000:8000 \
  --env-file /opt/foundros/backend.env \
  -v /opt/foundros/data:/app/data \
  "$BACKEND"

for i in $(seq 1 60); do
  curl -sf http://127.0.0.1:8000/api/v1/health && break
  sleep 2
done

docker run -d --name foundros-frontend --restart always \
  --network container:foundros-backend \
  "$FRONTEND"

echo "FoundrOS ready on port 80"

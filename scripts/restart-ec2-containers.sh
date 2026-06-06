#!/usr/bin/env bash
set -euo pipefail
export AWS_PROFILE="${AWS_PROFILE:-foundros}"
REGION="${AWS_REGION:-ap-south-1}"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
INSTANCE_ID="${1:-i-0a9661f2e88eee595}"
BACKEND="${ACCOUNT}.dkr.ecr.${REGION}.amazonaws.com/foundros-backend:latest"
FRONTEND="${ACCOUNT}.dkr.ecr.${REGION}.amazonaws.com/foundros-frontend:latest"

CMD_ID=$(aws ssm send-command \
  --instance-ids "$INSTANCE_ID" \
  --document-name AWS-RunShellScript \
  --parameters "commands=[
    'set -e',
    'REGION=$REGION',
    'ACCOUNT=$ACCOUNT',
    'aws ecr get-login-password --region \$REGION | docker login --username AWS --password-stdin \${ACCOUNT}.dkr.ecr.\${REGION}.amazonaws.com',
    'docker pull $BACKEND',
    'docker pull $FRONTEND',
    'docker rm -f foundros-frontend foundros-backend 2>/dev/null || true',
    'docker run -d --name foundros-backend --restart always -p 80:80 -p 8000:8000 --env-file /opt/foundros/backend.env -v /opt/foundros/data:/app/data $BACKEND',
    'for i in \$(seq 1 30); do curl -sf http://127.0.0.1:8000/api/v1/health && break; sleep 2; done',
    'docker run -d --name foundros-frontend --restart always --network container:foundros-backend $FRONTEND',
    'curl -sf http://127.0.0.1:8000/api/v1/health && echo DEPLOY_OK'
  ]" \
  --query Command.CommandId --output text)

echo "Restart command: $CMD_ID"
sleep 20
aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" \
  --query '{Status:Status,Stdout:StandardOutputContent,Stderr:StandardErrorContent}' --output json

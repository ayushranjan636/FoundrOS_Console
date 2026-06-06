#!/usr/bin/env bash
# Remove FoundrOS EC2 deployment resources
set -euo pipefail

export AWS_PROFILE="${AWS_PROFILE:-foundros}"
REGION="${AWS_REGION:-$(aws configure get region 2>/dev/null || echo ap-south-1)}"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
BUCKET="${DATA_BUCKET:-foundros-data-${ACCOUNT}}"
TAG_NAME=foundros-console

echo "==> Destroying FoundrOS EC2 resources (profile: $AWS_PROFILE)"

# EC2
IDS="$(aws ec2 describe-instances --region "$REGION" \
  --filters "Name=tag:Name,Values=$TAG_NAME" \
  --query 'Reservations[*].Instances[?State.Name!=`terminated`].InstanceId' --output text)"
if [[ -n "$IDS" ]]; then
  echo "Terminating: $IDS"
  aws ec2 terminate-instances --instance-ids $IDS --region "$REGION"
  aws ec2 wait instance-terminated --instance-ids $IDS --region "$REGION"
fi

# S3
if aws s3api head-bucket --bucket "$BUCKET" --region "$REGION" 2>/dev/null; then
  read -r -p "Delete S3 bucket $BUCKET and all data? [y/N] " ans
  if [[ "${ans,,}" == "y" ]]; then
    aws s3 rm "s3://${BUCKET}" --recursive --region "$REGION" || true
    export BUCKET REGION
    while true; do
      V=$(aws s3api list-object-versions --bucket "$BUCKET" --region "$REGION" --output json --max-items 500)
      N=$(echo "$V" | python3 -c "import json,sys; d=json.load(sys.stdin); print(len(d.get('Versions',[]))+len(d.get('DeleteMarkers',[])))")
      [[ "$N" == "0" ]] && break
      echo "$V" | python3 -c "
import json,sys,subprocess,os
d=json.load(sys.stdin)
objs=[{'Key':i['Key'],'VersionId':i['VersionId']} for k in ('Versions','DeleteMarkers') for i in d.get(k,[]) or []]
if objs: subprocess.check_call(['aws','s3api','delete-objects','--bucket',os.environ['BUCKET'],'--delete',json.dumps({'Objects':objs,'Quiet':True}),'--region',os.environ['REGION']])
"
    done
    aws s3 rb "s3://${BUCKET}" --force --region "$REGION" || true
  fi
fi

# ECR
for repo in foundros-backend foundros-frontend; do
  aws ecr delete-repository --repository-name "$repo" --force --region "$REGION" 2>/dev/null && echo "Deleted ECR $repo" || true
done

# Secret
aws secretsmanager delete-secret --secret-id foundros/app \
  --force-delete-without-recovery --region "$REGION" 2>/dev/null && echo "Deleted secret" || true

# Security group
SG_ID="$(aws ec2 describe-security-groups --region "$REGION" \
  --filters "Name=group-name,Values=foundros-console-sg" \
  --query 'SecurityGroups[0].GroupId' --output text 2>/dev/null || true)"
[[ -n "$SG_ID" && "$SG_ID" != "None" ]] && aws ec2 delete-security-group --group-id "$SG_ID" --region "$REGION" 2>/dev/null || true

# IAM
aws iam remove-role-from-instance-profile --instance-profile-name foundros-ec2-profile \
  --role-name foundros-ec2-role 2>/dev/null || true
aws iam delete-instance-profile --instance-profile-name foundros-ec2-profile 2>/dev/null || true
aws iam delete-role-policy --role-name foundros-ec2-role --policy-name foundros-ec2-inline 2>/dev/null || true
aws iam detach-role-policy --role-name foundros-ec2-role \
  --policy-arn arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly 2>/dev/null || true
aws iam detach-role-policy --role-name foundros-ec2-role \
  --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore 2>/dev/null || true
aws iam delete-role --role-name foundros-ec2-role 2>/dev/null || true

echo "Done."

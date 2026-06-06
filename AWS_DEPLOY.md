# AWS deployment (EC2)

FoundrOS runs on a **single EC2 instance** with Docker. Data (SQLite + uploads) is backed up to **S3**. This avoids ECS Fargate vCPU limits and is simpler to operate.

## Architecture

```
Internet → Cloudflare (HTTPS) → EC2 :80
                                  ├── nginx (frontend)
                                  └── FastAPI (backend)
                                        ↕ sync every 5 min
                                   S3 bucket (data/)
```

| Component | Purpose |
|-----------|---------|
| EC2 `t3.small` | Runs backend + frontend containers |
| ECR | Stores Docker images |
| S3 | Durable SQLite DB + uploads |
| Secrets Manager | `foundros/app` — JWT + API keys |
| IAM user **FoundrOS** | Deploy via CLI (`foundros` profile) |

**Estimated cost:** ~$15–20/month (EC2 + S3), no ALB or NAT Gateway.

## Prerequisites

1. **IAM user** `FoundrOS` with permissions for EC2, ECR, S3, Secrets Manager, IAM (role/instance profile), SSM.
2. **AWS CLI** profile:

```bash
aws configure --profile foundros
# Access key + secret for IAM user FoundrOS
# Region: ap-south-1 (or your choice)
```

3. Verify:

```bash
AWS_PROFILE=foundros aws sts get-caller-identity
# arn:aws:iam::...:user/FoundrOS
```

4. **Docker** running locally (to build images).
5. **`backend/.env`** with production keys (optional but recommended).

## Deploy

```bash
chmod +x scripts/deploy-ec2.sh scripts/destroy-ec2.sh
./scripts/deploy-ec2.sh
```

Defaults:

- Profile: `foundros`
- Domain env: `https://console.foundros.space`
- S3 bucket: `foundros-data-<account-id>`
- Instance: `t3.small` in default VPC with public IP

Overrides:

```bash
DOMAIN=console.foundros.space \
APP_URL=https://console.foundros.space \
INSTANCE_TYPE=t3.small \
./scripts/deploy-ec2.sh
```

## DNS (Cloudflare)

`foundros.space` is on Cloudflare. After deploy, add:

| Type | Name | Target |
|------|------|--------|
| A or CNAME | `console` | EC2 **public IP** from script output |

Cloudflare **SSL/TLS mode:** Flexible (HTTPS to users, HTTP to EC2 on port 80).

Or set `CF_API_TOKEN` and run:

```bash
./scripts/setup-cloudflare-dns.sh
```

(Uses A record when target is an IP.)

## OAuth redirect URIs

Use your public app URL:

- `https://console.foundros.space/api/v1/auth/google/callback`
- `https://console.foundros.space/api/v1/integrations/google/callback`

See `GOOGLE_SETUP.md` and `INTEGRATIONS.md`.

## Redeploy after code changes

```bash
./scripts/deploy-ec2.sh
```

Rebuilds images, pushes to ECR, and launches a **new** EC2 instance (old one is terminated).

## Logs on the server

```bash
INSTANCE_ID=$(aws ec2 describe-instances --profile foundros \
  --filters Name=tag:Name,Values=foundros-console Name=instance-state-name,Values=running \
  --query 'Reservations[0].Instances[0].InstanceId' --output text)

aws ssm start-session --profile foundros --target "$INSTANCE_ID"
# then: sudo tail -f /var/log/foundros-userdata.log
#       sudo docker logs -f foundros-backend
```

## Tear down

```bash
./scripts/destroy-ec2.sh
```

## IAM policy (minimum)

Attach a policy like this to user `FoundrOS` (adjust account/region):

- `ec2:*` (or scoped: RunInstances, Describe*, TerminateInstances, security groups)
- `ecr:*` (repositories `foundros-*`)
- `s3:*` (bucket `foundros-data-*`)
- `secretsmanager:*` (secret `foundros/app`)
- `iam:CreateRole`, `iam:PutRolePolicy`, `iam:CreateInstanceProfile`, `iam:AddRoleToInstanceProfile`, `iam:PassRole`
- `ssm:StartSession` (optional, for debugging)

#!/bin/bash
# Uploads what `npm run build` and `npm run build:server` made. Used by the Deploy workflow, and
# works from any machine that is logged in to AWS:  ./infra/deploy.sh resi-game
set -euo pipefail
cd "$(dirname "$0")/.."
STACK=${1:-resi-game}
export AWS_PAGER="" AWS_REGION=${AWS_REGION:-sa-east-1}

out() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
SITE=$(out SiteBucket) RELEASES=$(out ReleaseBucket) DISTRIBUTION=$(out DistributionId) INSTANCE=$(out InstanceId) URL=$(out Url)

# The server package. Only pages of this site may connect to it.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp dist-server/server.mjs condo.glb infra/idle-check.sh "$work/"
printf 'ALLOWED_ORIGINS=%s\nMAX_ROOMS=%s\n' "$URL" "$(out MaxRooms)" > "$work/release.env"
tar -czf "$work/release.tar.gz" -C "$work" server.mjs condo.glb idle-check.sh release.env
aws s3 cp --only-show-errors "$work/release.tar.gz" "s3://$RELEASES/release.tar.gz"

# The page. Assets have a hash in their name and never change; index.html points at the current ones.
aws s3 sync --only-show-errors dist "s3://$SITE" --exclude index.html --cache-control 'public,max-age=31536000,immutable'
aws s3 cp --only-show-errors dist/index.html "s3://$SITE/index.html" --cache-control 'no-cache' --content-type 'text/html; charset=utf-8'
aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION" --paths / /index.html > /dev/null

# A sleeping instance picks the new version up when it wakes. A running one is restarted, which
# ends the games in progress.
state=$(aws ec2 describe-instances --instance-ids "$INSTANCE" --query 'Reservations[0].Instances[0].State.Name' --output text)
if [ "$state" = running ]; then
  id=$(aws ssm send-command --instance-ids "$INSTANCE" --document-name AWS-RunShellScript \
    --parameters 'commands=["systemctl restart resi.service && sleep 4 && curl -sf --retry 10 --retry-connrefused --retry-delay 2 http://127.0.0.1:8080/health"]' \
    --query Command.CommandId --output text)
  aws ssm wait command-executed --command-id "$id" --instance-id "$INSTANCE" || true
  aws ssm get-command-invocation --command-id "$id" --instance-id "$INSTANCE" --query '[Status,StandardOutputContent,StandardErrorContent]' --output text | tee "$work/result"
  grep -q '^Success' "$work/result"
else
  echo "The instance is $state; it will start with this version."
fi
echo "Deployed to $URL"

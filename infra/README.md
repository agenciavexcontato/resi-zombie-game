# Hosting on AWS (sa-east-1)

    browser ── https ──> CloudFront ─┬─ /          S3, the page
                                     ├─ /ws        EC2, the game server (WebSocket)
                                     └─ /api/wake  Lambda, starts the EC2 instance

CloudFront gives the page and the WebSocket one HTTPS address, so no domain, certificate or load
balancer is needed. The instance accepts traffic from CloudFront only and has no SSH port.

## Nobody playing, nothing running

`idle-check.sh` runs on the instance every 30 seconds and switches it off after 5 minutes without
anybody in a room. Opening the multiplayer menu wakes it, which takes about a minute. The page shows
that it is waiting. If the game server stops answering for 15 minutes the instance also switches
itself off.

## Setting it up, once

1. Log in with `aws login`, and check CloudFront's address list for the region. If the id is not
   `pl-5da64334`, add `CloudFrontPrefixList=<id>` to the overrides in step 2.

       aws ec2 describe-managed-prefix-lists --region sa-east-1 \
         --filters Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing \
         --query 'PrefixLists[0].PrefixListId'

2. Create everything. This is the step that starts costing money.

       aws cloudformation deploy --region sa-east-1 --stack-name resi-game \
         --template-file infra/template.yaml --capabilities CAPABILITY_IAM \
         --parameter-overrides InstanceType=c7g.medium

   If the account already has an identity provider for GitHub, also pass
   `GitHubOidcProviderArn=<its arn>`.

3. Save the role for GitHub, then run the Deploy workflow (or push to `main`).

       aws cloudformation describe-stacks --region sa-east-1 --stack-name resi-game \
         --query "Stacks[0].Outputs[?OutputKey=='DeployRoleArn'].OutputValue" --output text \
         | gh secret set AWS_DEPLOY_ROLE_ARN
       gh workflow run deploy.yml

The game is at the `Url` output of the stack.

## The address people use

<https://almeidiano.github.io/resi-zombie-game/> is one small page, `pages/index.html`, that shows
the CloudFront site inside it. No game files are on GitHub Pages. Invite links use this address.
CloudFront lets only that site embed the game (`FramedBy`). If the stack is ever created again, put
its new `Url` in `pages/index.html`.

## Secrets

This repository is public, so nothing secret may be committed, not even in a branch. The only
secret is `AWS_DEPLOY_ROLE_ARN`, under Settings > Secrets and variables > Actions. It is not a key:
GitHub proves to AWS that a run belongs to the `main` branch of this repository and gets credentials
that expire. Pull requests, forks included, cannot use it. Do not create access keys for this.

## Deploying

Every push to `main` deploys. If the instance is running it restarts, which **ends the games in
progress**. If it is asleep it stays asleep and starts with the new version next time.

## Which instance

The server is one Node.js process on one thread, so a second vCPU would mostly sit idle.

| | c7g.medium (default) | t4g.small |
| --- | --- | --- |
| CPU | 1 vCPU, always all of it | 2 vCPU, a share of each, more while credits last |
| Price per hour, on demand | about $0.0555 | about $0.027 |

Prices are from third-party listings in December 2026; check them on the AWS pricing page. While the
instance is off you still pay for its disk and its fixed address, a few dollars a month.

With 4 rooms of 16 bots, the server used 37% of one core on average and 51% at peak on a Ryzen 5
3500U laptop. It has not been measured on Graviton, so run `npm run loadtest` there before raising
`MaxRooms` above 4. Each player downloads about 21 KB/s, or 1.2 GB per hour for a full room.

To look inside the instance: `aws ssm start-session --target <InstanceId>`, then
`journalctl -u resi -u resi-idle`. When zombies freeze for a moment, `journalctl -u resi | grep paused`
tells whether it was the server or one player's connection. The score table (Tab) shows the same live:
if only `updates` is high it was the connection, otherwise the server or that player's browser.

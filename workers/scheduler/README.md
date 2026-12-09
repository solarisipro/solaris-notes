# solaris-notes-scheduler

Cloudflare Worker Cron Trigger that reliably dispatches GitHub Actions `workflow_dispatch` for `solarisipro/solaris-notes`:

- `0 */2 * * *` → `digest.yml` (`count: "1"`, `mode: "direct"`) every 2 hours
- `15 * * * *` → `radar.yml` (no `inputs`) every hour

## Setup

1. Create a GitHub **Fine-grained Personal Access Token** (`https://github.com/settings/personal-access-tokens/new`):
   - **Repository access**: Only select repositories → `solarisipro/solaris-notes`
   - **Repository permissions**: `Actions` → **Read and write**
2. Set the secret on the Worker:

```bash
cd /Users/bomingyang/repository/SolarisLabs/solaris-notes/workers/scheduler
../../node_modules/.bin/wrangler secret put GH_DISPATCH_TOKEN
```

3. Deploy (or re-deploy) the Worker:

```bash
../../node_modules/.bin/wrangler deploy
```

4. Verify status JSON shows `"tokenConfigured": true`:

```bash
curl -sS https://solaris-notes-scheduler.<your-subdomain>.workers.dev
```

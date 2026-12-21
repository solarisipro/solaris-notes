/**
 * Cloudflare Worker Cron Scheduler for solaris-notes.
 * Triggers GitHub Actions workflow_dispatch on exact cron schedules so
 * digests refresh every 2 hours and AI social radar refreshes hourly.
 */

const DIGEST_CRON = '0 2,12 * * *';
const RADAR_CRON = '15 */6 * * *';
export const SUB_REMIND_CRON = '0 1 * * *';

/**
 * Resolve which GitHub Actions workflow(s) to dispatch for a given cron expression.
 * Omit `inputs` on workflows without workflow_dispatch inputs (GitHub API returns 422 otherwise).
 */
export function resolveDispatchTargets(cron, env = {}) {
  const digestWorkflow = env.DIGEST_WORKFLOW || 'digest.yml';
  const radarWorkflow = env.RADAR_WORKFLOW || 'radar.yml';
  const digestCount = String(env.DIGEST_COUNT || '1');

  if (cron === RADAR_CRON) {
    return [{ workflow: radarWorkflow }];
  }

  if (String(env.DIGEST_ENABLED || 'false').toLowerCase() !== 'true') {
    return [];
  }

  return [
    {
      workflow: digestWorkflow,
      inputs: {
        count: digestCount,
        mode: 'pr',
        confirm_manual: 'YES',
      },
    },
  ];
}

/**
 * Trigger a single GitHub Actions workflow_dispatch event.
 */
export async function dispatchWorkflow({ repo, ref, token, workflow, inputs, fetchImpl = fetch }) {
  const endpoint = `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`;
  const body = inputs ? { ref, inputs } : { ref };

  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'solaris-notes-scheduler',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to dispatch ${workflow} (HTTP ${res.status}): ${errText.slice(0, 300)}`);
  }
}

/**
 * Trigger the daily subscription expiry reminder endpoint on Pages Functions.
 */
export async function triggerSubscriptionReminders({ url, secret, fetchImpl = fetch }) {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'User-Agent': 'solaris-notes-scheduler',
      'Content-Type': 'application/json',
    },
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to trigger subscription reminders (HTTP ${res.status}): ${errText.slice(0, 300)}`);
  }
  return res.json().catch(() => ({ ok: true }));
}

export default {
  async fetch(_req, env) {
    return Response.json({
      ok: true,
      worker: 'solaris-notes-scheduler',
      repo: env.GITHUB_REPO || 'solarisipro/solaris-notes',
      schedules: {
        digest: DIGEST_CRON,
        radar: RADAR_CRON,
        subRemind: SUB_REMIND_CRON,
      },
      tokenConfigured: Boolean(env.GH_DISPATCH_TOKEN),
      subRemindConfigured: Boolean(env.SUB_REMIND_URL && env.SUB_REMIND_SECRET),
    });
  },

  async scheduled(controller, env, ctx) {
    if (controller.cron === SUB_REMIND_CRON) {
      if (!env.SUB_REMIND_URL || !env.SUB_REMIND_SECRET) {
        console.warn('SUB_REMIND_URL or SUB_REMIND_SECRET is not configured; skipping daily subscription reminder.');
        return;
      }
      ctx.waitUntil(
        triggerSubscriptionReminders({
          url: env.SUB_REMIND_URL,
          secret: env.SUB_REMIND_SECRET,
        }),
      );
      return;
    }

    if (!env.GH_DISPATCH_TOKEN) {
      const msg = 'Missing GH_DISPATCH_TOKEN secret; run `wrangler secret put GH_DISPATCH_TOKEN` in workers/scheduler.';
      console.error(msg);
      throw new Error(msg);
    }

    const repo = env.GITHUB_REPO || 'solarisipro/solaris-notes';
    const ref = env.GITHUB_REF || 'main';
    const targets = resolveDispatchTargets(controller.cron, env);

    ctx.waitUntil(
      Promise.all(
        targets.map((target) =>
          dispatchWorkflow({
            repo,
            ref,
            token: env.GH_DISPATCH_TOKEN,
            workflow: target.workflow,
            inputs: target.inputs,
          }),
        ),
      ),
    );
  },
};

/**
 * GET /api/admin/karvethium-stats
 * 超管专用：查询 KARVETHIUM（烬誓界）近 7 天 / 近 30 天匿名转化漏斗与分案件完案率。
 */

import { jsonResponse } from '../../_lib/auth.js';
import { requireSuperAdmin } from '../../_lib/rbac.js';

export async function onRequestGet({ request, env }) {
  const auth = await requireSuperAdmin(request, env);
  if (auth.errorResponse) return auth.errorResponse;
  if (!env?.DB) {
    return jsonResponse({ error: 'Database is not configured.' }, 503);
  }

  const now = Date.now();
  const since7d = new Date(now - 7 * 86400 * 1000).toISOString();
  const since30d = new Date(now - 30 * 86400 * 1000).toISOString();

  try {
    const summary7 = await env.DB.prepare(
      `SELECT
         COUNT(DISTINCT session_hash) AS active_sessions,
         SUM(CASE WHEN event_name = 'case_open' THEN 1 ELSE 0 END) AS case_opens,
         SUM(CASE WHEN event_name = 'case_solved' THEN 1 ELSE 0 END) AS case_solves,
         SUM(CASE WHEN event_name = 'ai_analyze' THEN 1 ELSE 0 END) AS ai_calls,
         SUM(CASE WHEN event_name = 'hint_used' THEN 1 ELSE 0 END) AS hint_calls,
         SUM(CASE WHEN event_name = 'share_copied' THEN 1 ELSE 0 END) AS share_copies,
         SUM(CASE WHEN event_name = 'daily_open' THEN 1 ELSE 0 END) AS daily_opens,
         SUM(CASE WHEN event_name = 'pet_leap' THEN 1 ELSE 0 END) AS pet_leaps,
         SUM(CASE WHEN event_name = 'pet_sniff' THEN 1 ELSE 0 END) AS pet_sniffs
       FROM karvethium_events
       WHERE created_at >= ?`,
    )
      .bind(since7d)
      .first();

    const summary30 = await env.DB.prepare(
      `SELECT
         COUNT(DISTINCT session_hash) AS active_sessions,
         SUM(CASE WHEN event_name = 'case_open' THEN 1 ELSE 0 END) AS case_opens,
         SUM(CASE WHEN event_name = 'case_solved' THEN 1 ELSE 0 END) AS case_solves
       FROM karvethium_events
       WHERE created_at >= ?`,
    )
      .bind(since30d)
      .first();

    const funnelRows = await env.DB.prepare(
      `SELECT event_name, COUNT(DISTINCT session_hash) AS sessions
       FROM karvethium_events
       WHERE created_at >= ?
         AND event_name IN ('case_open', 'clue_found', 'contradiction_hit', 'case_solved')
       GROUP BY event_name`,
    )
      .bind(since7d)
      .all();

    const funnelMap = {};
    for (const r of funnelRows?.results || []) {
      funnelMap[r.event_name] = Number(r.sessions) || 0;
    }

    const byCaseRows = await env.DB.prepare(
      `SELECT
         case_id,
         SUM(CASE WHEN event_name = 'case_open' THEN 1 ELSE 0 END) AS opens,
         SUM(CASE WHEN event_name = 'contradiction_hit' THEN 1 ELSE 0 END) AS cracks,
         SUM(CASE WHEN event_name = 'ai_analyze' THEN 1 ELSE 0 END) AS ai_calls,
         SUM(CASE WHEN event_name = 'case_solved' THEN 1 ELSE 0 END) AS solves
       FROM karvethium_events
       WHERE created_at >= ? AND case_id IS NOT NULL
       GROUP BY case_id
       ORDER BY opens DESC`,
    )
      .bind(since30d)
      .all();

    const caseOpens7d = Number(summary7?.case_opens) || 0;
    const caseSolves7d = Number(summary7?.case_solves) || 0;
    const solveRate7d = caseOpens7d > 0 ? Math.round((caseSolves7d / caseOpens7d) * 1000) / 10 : 0;

    let waitlistCount = 0;
    try {
      const wlRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM karvethium_waitlist').first();
      waitlistCount = Number(wlRow?.cnt) || 0;
    } catch {
      waitlistCount = 0;
    }

    let feedbackSummary = { total: 0, easy: 0, just_right: 0, stuck: 0 };
    let recentFeedback = [];
    try {
      const fbSum = await env.DB.prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN rating = 'easy' THEN 1 ELSE 0 END) AS easy,
           SUM(CASE WHEN rating = 'just_right' THEN 1 ELSE 0 END) AS just_right,
           SUM(CASE WHEN rating = 'stuck' THEN 1 ELSE 0 END) AS stuck
         FROM karvethium_feedback`,
      ).first();
      feedbackSummary = {
        total: Number(fbSum?.total) || 0,
        easy: Number(fbSum?.easy) || 0,
        just_right: Number(fbSum?.just_right) || 0,
        stuck: Number(fbSum?.stuck) || 0,
      };
      const fbRows = await env.DB.prepare(
        `SELECT case_id, rating, stage, note, lang, created_at
         FROM karvethium_feedback
         ORDER BY created_at DESC
         LIMIT 10`,
      ).all();
      recentFeedback = (fbRows?.results || []).map((r) => ({
        caseId: r.case_id,
        rating: r.rating,
        stage: r.stage,
        note: r.note || '',
        lang: r.lang || 'zh',
        createdAt: r.created_at,
      }));
    } catch {
      // migration 0017 not applied yet
    }

    return jsonResponse(
      {
        windowDays: { primary: 7, breakdown: 30 },
        waitlistCount,
        feedbackSummary,
        recentFeedback,
        activeSessions7d: Number(summary7?.active_sessions) || 0,
        activeSessions30d: Number(summary30?.active_sessions) || 0,
        caseOpens7d,
        caseSolves7d,
        solveRate7d,
        aiCalls7d: Number(summary7?.ai_calls) || 0,
        hintCalls7d: Number(summary7?.hint_calls) || 0,
        shareCopies7d: Number(summary7?.share_copies) || 0,
        dailyOpens7d: Number(summary7?.daily_opens) || 0,
        petSniffs7d: Number(summary7?.pet_sniffs) || 0,
        petLeaps7d: Number(summary7?.pet_leaps) || 0,
        funnel7d: [
          { step: 'case_open', label: '启封案件', sessions: funnelMap.case_open || 0 },
          { step: 'clue_found', label: '发现线索', sessions: funnelMap.clue_found || 0 },
          { step: 'contradiction_hit', label: '击破破绽', sessions: funnelMap.contradiction_hit || 0 },
          { step: 'case_solved', label: '成功结案', sessions: funnelMap.case_solved || 0 },
        ],
        byCase: (byCaseRows?.results || []).map((r) => {
          const opens = Number(r.opens) || 0;
          const solves = Number(r.solves) || 0;
          return {
            caseId: r.case_id,
            opens,
            cracks: Number(r.cracks) || 0,
            aiCalls: Number(r.ai_calls) || 0,
            solves,
            solveRate: opens > 0 ? Math.round((solves / opens) * 1000) / 10 : 0,
          };
        }),
      },
      200,
    );
  } catch {
    return jsonResponse(
      { error: 'Karvethium telemetry table is not ready. Run migration 0015 first.' },
      503,
    );
  }
}

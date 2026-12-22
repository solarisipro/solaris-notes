/**
 * GET / PUT /api/pet/save
 * 云端灵宠存档读写接口（鉴权前置 + 64KB 上限 + 白名单清洗 + 乐观锁 409 冲突保护）。
 */

import { getCurrentUser, jsonResponse } from '../../_lib/auth.js';
import { MAX_SAVE_BYTES, getUtf8ByteLength, sanitizePetSave } from '../../_lib/pet-save.js';

export async function onRequestGet({ request, env }) {
  const user = await getCurrentUser(request, env);
  if (!user) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  if (!env?.DB) {
    return jsonResponse({ error: 'Database unavailable' }, 503);
  }
  try {
    const row = await env.DB.prepare(
      'SELECT save_json, revision, updated_at FROM pet_saves WHERE user_id = ? LIMIT 1',
    )
      .bind(user.id)
      .first();
    if (!row) {
      return jsonResponse({ save: null, revision: 0, updatedAt: null }, 200);
    }
    let parsed = null;
    try {
      parsed = JSON.parse(row.save_json);
    } catch {
      parsed = null;
    }
    return jsonResponse(
      {
        save: parsed,
        revision: Number(row.revision) || 1,
        updatedAt: row.updated_at || null,
      },
      200,
    );
  } catch {
    return jsonResponse({ error: 'Failed to load pet save' }, 500);
  }
}

export async function onRequestPut({ request, env }) {
  // 先鉴权后解析 JSON
  const user = await getCurrentUser(request, env);
  if (!user) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  if (!env?.DB) {
    return jsonResponse({ error: 'Database unavailable' }, 503);
  }

  let body;
  try {
    const rawText = await request.text();
    if (getUtf8ByteLength(rawText) > MAX_SAVE_BYTES + 4096) {
      return jsonResponse({ error: 'Request body too large' }, 400);
    }
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  if (!body || typeof body !== 'object' || !body.save) {
    return jsonResponse({ error: 'Missing save object' }, 400);
  }

  const check = sanitizePetSave(body.save);
  if (!check.ok) {
    return jsonResponse({ error: check.error || 'Invalid save payload' }, 400);
  }

  const nowIso = new Date().toISOString();
  const saveJson = JSON.stringify(check.save);
  if (getUtf8ByteLength(saveJson) > MAX_SAVE_BYTES) {
    return jsonResponse({ error: 'Save payload exceeds 64KB limit' }, 400);
  }

  const { activeSpecies, activeStage, highestFloor, petCount } = check.summary;
  const hasBaseRev = body.baseRevision !== undefined && body.baseRevision !== null;
  const baseRevision = hasBaseRev ? Number(body.baseRevision) : null;
  const force = body.force === true;

  try {
    const existing = await env.DB.prepare(
      'SELECT revision, save_json, updated_at FROM pet_saves WHERE user_id = ? LIMIT 1',
    )
      .bind(user.id)
      .first();

    if (existing) {
      const currentRev = Number(existing.revision) || 1;
      if (hasBaseRev && !force && currentRev !== baseRevision) {
        let remoteSave = null;
        try {
          remoteSave = JSON.parse(existing.save_json);
        } catch {
          remoteSave = null;
        }
        return jsonResponse(
          {
            error: 'Save revision conflict',
            conflict: true,
            revision: currentRev,
            save: remoteSave,
            updatedAt: existing.updated_at || null,
          },
          409,
        );
      }

      const nextRev = currentRev + 1;
      await env.DB.prepare(
        `UPDATE pet_saves
         SET save_version = ?, revision = ?, save_json = ?,
             active_species = ?, active_stage = ?, highest_floor = ?,
             pet_count = ?, updated_at = ?
         WHERE user_id = ?`,
      )
        .bind(
          check.save.version,
          nextRev,
          saveJson,
          activeSpecies,
          activeStage,
          highestFloor,
          petCount,
          nowIso,
          user.id,
        )
        .run();

      return jsonResponse({ ok: true, revision: nextRev, updatedAt: nowIso, save: check.save }, 200);
    }

    const initialRev = 1;
    await env.DB.prepare(
      `INSERT INTO pet_saves (
         user_id, save_version, revision, save_json,
         active_species, active_stage, highest_floor, pet_count,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        user.id,
        check.save.version,
        initialRev,
        saveJson,
        activeSpecies,
        activeStage,
        highestFloor,
        petCount,
        nowIso,
        nowIso,
      )
      .run();

    return jsonResponse({ ok: true, revision: initialRev, updatedAt: nowIso, save: check.save }, 200);
  } catch {
    return jsonResponse({ error: 'Failed to save pet data' }, 500);
  }
}

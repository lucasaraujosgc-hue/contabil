// Config geral (app_config) e preferências por colaborador (agent_prefs), em JSON.
export async function getConfig(db, key, fallback = null) {
    const row = await db.prepare('SELECT value FROM app_config WHERE key = ?').get(key);
    if (!row || row.value == null) return fallback;
    try { return JSON.parse(row.value); } catch { return fallback; }
}

export async function setConfig(db, key, value) {
    await db.prepare(
        `INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`
    ).run(key, JSON.stringify(value));
}

export async function getPref(db, agentId, key, fallback = null) {
    const row = await db.prepare('SELECT value FROM agent_prefs WHERE agent_id = ? AND key = ?').get(agentId, key);
    if (!row || row.value == null) return fallback;
    try { return JSON.parse(row.value); } catch { return fallback; }
}

export async function setPref(db, agentId, key, value) {
    await db.prepare(
        `INSERT INTO agent_prefs (agent_id, key, value, updated_at) VALUES (?, ?, ?, now())
         ON CONFLICT (agent_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`
    ).run(agentId, key, JSON.stringify(value));
}

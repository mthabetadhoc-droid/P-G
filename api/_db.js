const fs = require('fs');
const path = require('path');
const { neon } = require('@neondatabase/serverless');
const { hashPassword } = require('./_auth');

let sqlClient = null;
let bootstrapPromise = null;

function getSql() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL environment variable is not set. Add your Neon PostgreSQL connection string in Vercel Project Settings.');
  }
  if (!sqlClient) {
    sqlClient = neon(process.env.DATABASE_URL);
  }
  return sqlClient;
}

function formatDisplayDate(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : String(iso || '');
}

function computeDayStats(visits) {
  let checks = 0, oos = 0;
  const stores = new Set();
  for (const v of visits) {
    stores.add(String(v[0]));
    const bits = String(v[2] || '');
    for (let i = 0; i < bits.length; i++) {
      const ch = bits.charCodeAt(i);
      if (ch === 46) continue;
      checks++;
      if (ch === 49) oos++;
    }
  }
  return {
    visits: visits.length,
    stores: stores.size,
    checks,
    oos,
    oosPct: checks ? Number(((oos / checks) * 100).toFixed(2)) : 0
  };
}

function loadSeedData() {
  const seedPath = path.join(process.cwd(), 'data', 'seed-base-data.json');
  if (!fs.existsSync(seedPath)) return null;
  return JSON.parse(fs.readFileSync(seedPath, 'utf8'));
}

async function seedBaselineDataset(sql, uploadedBy = 'system-seed') {
  const seed = loadSeedData();
  if (!seed || !Array.isArray(seed.dates) || !Array.isArray(seed.stores) || !Array.isArray(seed.skus)) return 0;

  await sql`
    INSERT INTO pg_master (key, payload_json, updated_by, updated_at)
    VALUES ('stores', ${JSON.stringify(seed.stores)}::jsonb, ${uploadedBy}, NOW())
    ON CONFLICT (key) DO UPDATE SET
      payload_json = EXCLUDED.payload_json,
      updated_by = EXCLUDED.updated_by,
      updated_at = NOW()
  `;

  await sql`
    INSERT INTO pg_master (key, payload_json, updated_by, updated_at)
    VALUES ('skus', ${JSON.stringify(seed.skus)}::jsonb, ${uploadedBy}, NOW())
    ON CONFLICT (key) DO UPDATE SET
      payload_json = EXCLUDED.payload_json,
      updated_by = EXCLUDED.updated_by,
      updated_at = NOW()
  `;

  const skuCodes = seed.skus.map(s => String(s.skuCode || s.skuAr));
  const visitsByDate = new Map();
  seed.dates.forEach(d => visitsByDate.set(d, []));

  for (const v of (seed.visits || [])) {
    const dt = seed.dates[v[0]];
    const st = seed.stores[v[1]];
    if (!dt || !st) continue;
    visitsByDate.get(dt).push([String(st.code), String(v[2] || ''), String(v[3] || '')]);
  }

  let inserted = 0;
  for (const [dt, dayVisits] of visitsByDate.entries()) {
    const stats = computeDayStats(dayVisits);
    await sql`
      INSERT INTO pg_audit_days (report_date, display_date, source, sku_codes_json, visits_json, stats_json, uploaded_by, saved_at)
      VALUES (
        ${dt},
        ${formatDisplayDate(dt)},
        'builtin',
        ${JSON.stringify(skuCodes)}::jsonb,
        ${JSON.stringify(dayVisits)}::jsonb,
        ${JSON.stringify(stats)}::jsonb,
        ${uploadedBy},
        NOW()
      )
      ON CONFLICT (report_date) DO UPDATE SET
        display_date = EXCLUDED.display_date,
        source = EXCLUDED.source,
        sku_codes_json = EXCLUDED.sku_codes_json,
        visits_json = EXCLUDED.visits_json,
        stats_json = EXCLUDED.stats_json,
        uploaded_by = EXCLUDED.uploaded_by,
        saved_at = NOW()
    `;
    inserted++;
  }
  return inserted;
}

async function runBootstrap() {
  const sql = getSql();

  await sql`
    CREATE TABLE IF NOT EXISTS portal_users (
      id SERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('client', 'admin')),
      display_label TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS pg_audit_days (
      report_date TEXT PRIMARY KEY,
      display_date TEXT,
      source TEXT NOT NULL DEFAULT 'upload',
      sku_codes_json JSONB NOT NULL,
      visits_json JSONB NOT NULL,
      stats_json JSONB,
      uploaded_by TEXT,
      saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS pg_master (
      key TEXT PRIMARY KEY,
      payload_json JSONB NOT NULL,
      updated_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS auth_audit_log (
      id SERIAL PRIMARY KEY,
      username TEXT NOT NULL,
      role TEXT,
      action TEXT NOT NULL,
      details TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  // Seed default Client (pg / 1234) & Admin (admin / adhoc27) accounts with salted scrypt hashes
  const existingUsers = await sql`SELECT username FROM portal_users`;
  const userSet = new Set(existingUsers.map(u => u.username));

  if (!userSet.has('pg')) {
    const clientPass = process.env.SEED_CLIENT_PASS || '1234';
    await sql`
      INSERT INTO portal_users (username, password_hash, role, display_label)
      VALUES ('pg', ${hashPassword(clientPass)}, 'client', 'P&G Client')
      ON CONFLICT (username) DO NOTHING
    `;
  }

  if (!userSet.has('admin')) {
    const adminPass = process.env.SEED_ADMIN_PASS || 'adhoc27';
    await sql`
      INSERT INTO portal_users (username, password_hash, role, display_label)
      VALUES ('admin', ${hashPassword(adminPass)}, 'admin', 'ADHOC Admin')
      ON CONFLICT (username) DO NOTHING
    `;
  }

  // Seed initial P&G base dataset (12 days + stores + skus) if pg_audit_days is empty
  const dayCountRows = await sql`SELECT COUNT(*)::int AS cnt FROM pg_audit_days`;
  const dayCount = dayCountRows[0] ? dayCountRows[0].cnt : 0;
  if (dayCount === 0) {
    await seedBaselineDataset(sql, 'system-seed');
  }
}

async function ensureDbReady() {
  if (!bootstrapPromise) {
    bootstrapPromise = runBootstrap().catch(err => {
      bootstrapPromise = null;
      throw err;
    });
  }
  await bootstrapPromise;
  return getSql();
}

async function logAudit(sql, username, role, action, details) {
  try {
    await sql`
      INSERT INTO auth_audit_log (username, role, action, details)
      VALUES (${String(username || 'unknown')}, ${role || null}, ${action}, ${details || null})
    `;
  } catch (e) {
    // Non-fatal logging error
  }
}

module.exports = {
  getSql,
  ensureDbReady,
  seedBaselineDataset,
  computeDayStats,
  formatDisplayDate,
  logAudit
};

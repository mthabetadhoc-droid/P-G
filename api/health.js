const { ensureDbReady } = require('./_db');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const sql = await ensureDbReady();
    const [d] = await sql`SELECT COUNT(*)::int AS cnt FROM pg_audit_days`;
    const [u] = await sql`SELECT COUNT(*)::int AS cnt FROM portal_users`;
    const [m] = await sql`SELECT COUNT(*)::int AS cnt FROM pg_master`;
    return res.status(200).json({
      ok: true,
      database: 'neon-postgresql',
      portal: 'ADHOC x P&G Egypt 2026',
      daysCount: d ? d.cnt : 0,
      masterTables: m ? m.cnt : 0,
      usersCount: u ? u.cnt : 0
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err.message || 'Could not connect to Neon PostgreSQL'
    });
  }
};

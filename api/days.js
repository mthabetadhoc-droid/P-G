const { ensureDbReady, seedBaselineDataset, computeDayStats, formatDisplayDate, logAudit } = require('./_db');
const { getSession, readJsonBody } = require('./_auth');

module.exports = async function handler(req, res) {
  const session = getSession(req);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }

  try {
    const sql = await ensureDbReady();

    if (req.method === 'GET') {
      const masterRows = await sql`
        SELECT key, payload_json, updated_by, EXTRACT(EPOCH FROM updated_at) * 1000 AS updated_at_ms
        FROM pg_master
      `;
      let stores = [], skus = [];
      let latestUpdatedAt = 0;
      for (const mr of masterRows) {
        if (mr.key === 'stores' && Array.isArray(mr.payload_json)) stores = mr.payload_json;
        if (mr.key === 'skus' && Array.isArray(mr.payload_json)) skus = mr.payload_json;
        latestUpdatedAt = Math.max(latestUpdatedAt, Math.round(Number(mr.updated_at_ms) || 0));
      }

      const dayRows = await sql`
        SELECT
          report_date,
          display_date,
          source,
          sku_codes_json,
          visits_json,
          stats_json,
          uploaded_by,
          EXTRACT(EPOCH FROM saved_at) * 1000 AS saved_at_ms
        FROM pg_audit_days
        ORDER BY report_date ASC
      `;

      const days = dayRows.map(r => {
        const ts = Math.round(Number(r.saved_at_ms) || Date.now());
        latestUpdatedAt = Math.max(latestUpdatedAt, ts);
        return {
          date: r.report_date,
          displayDate: r.display_date || formatDisplayDate(r.report_date),
          source: r.source || 'upload',
          skuCodes: Array.isArray(r.sku_codes_json) ? r.sku_codes_json : [],
          visits: Array.isArray(r.visits_json) ? r.visits_json : [],
          stats: r.stats_json || null,
          uploadedBy: r.uploaded_by || '',
          savedAt: ts
        };
      });

      return res.status(200).json({
        ok: true,
        storage: 'neon',
        updatedAt: latestUpdatedAt || Date.now(),
        stores,
        skus,
        days
      });
    }

    if (req.method === 'POST') {
      if (session.role !== 'admin') {
        return res.status(403).json({ error: 'Admin privileges required to update P&G portal data.' });
      }
      const body = await readJsonBody(req);

      // Action 1: Reset to built-in seed baseline
      if (body && body.action === 'reseed') {
        await sql`DELETE FROM pg_audit_days`;
        const count = await seedBaselineDataset(sql, session.user);
        await logAudit(sql, session.user, session.role, 'reseed_baseline', `Restored ${count} baseline days`);
        return res.status(200).json({ ok: true, restoredDays: count });
      }

      // Action 2: Master table upload (stores with GPS OR skus list)
      if (body && (body.masterKey === 'stores' || body.masterKey === 'skus')) {
        if (!Array.isArray(body.payload)) {
          return res.status(400).json({ error: 'Invalid master payload array.' });
        }
        await sql`
          INSERT INTO pg_master (key, payload_json, updated_by, updated_at)
          VALUES (${body.masterKey}, ${JSON.stringify(body.payload)}::jsonb, ${session.user}, NOW())
          ON CONFLICT (key) DO UPDATE SET
            payload_json = EXCLUDED.payload_json,
            updated_by = EXCLUDED.updated_by,
            updated_at = NOW()
        `;
        await logAudit(sql, session.user, session.role, `master_${body.masterKey}_upload`, `${body.payload.length} items`);
        return res.status(200).json({ ok: true, masterKey: body.masterKey, count: body.payload.length });
      }

      // Action 3: Batch or single daily report upload
      const dayList = Array.isArray(body && body.days) ? body.days : (body && body.date ? [body] : []);
      if (!dayList.length) {
        return res.status(400).json({ error: 'Missing daily payload.' });
      }

      let savedDays = 0;
      for (const day of dayList) {
        const reportDate = String(day.date || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate) || !Array.isArray(day.visits) || !Array.isArray(day.skuCodes)) {
          return res.status(400).json({ error: `Invalid daily report payload for date: ${reportDate}` });
        }
        const displayDate = String(day.displayDate || formatDisplayDate(reportDate));
        const source = day.source === 'builtin' ? 'builtin' : 'upload';
        const stats = day.stats || computeDayStats(day.visits);

        await sql`
          INSERT INTO pg_audit_days (report_date, display_date, source, sku_codes_json, visits_json, stats_json, uploaded_by, saved_at)
          VALUES (
            ${reportDate},
            ${displayDate},
            ${source},
            ${JSON.stringify(day.skuCodes)}::jsonb,
            ${JSON.stringify(day.visits)}::jsonb,
            ${JSON.stringify(stats)}::jsonb,
            ${session.user},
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
        savedDays++;
      }

      await logAudit(sql, session.user, session.role, 'day_upload', `${savedDays} day(s): ${dayList.map(d => d.date).join(', ')}`);
      return res.status(200).json({ ok: true, savedDays, dates: dayList.map(d => d.date) });
    }

    if (req.method === 'DELETE') {
      if (session.role !== 'admin') {
        return res.status(403).json({ error: 'Admin privileges required to delete daily data.' });
      }
      const urlObj = new URL(req.url, 'http://localhost');
      const reportDate = String(urlObj.searchParams.get('date') || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
        return res.status(400).json({ error: 'Missing or invalid date parameter.' });
      }

      const cntRows = await sql`SELECT COUNT(*)::int AS cnt FROM pg_audit_days`;
      if ((cntRows[0] ? cntRows[0].cnt : 0) <= 1) {
        return res.status(400).json({ error: 'Cannot delete the only remaining report day in the database.' });
      }

      await sql`DELETE FROM pg_audit_days WHERE report_date = ${reportDate}`;
      await logAudit(sql, session.user, session.role, 'day_delete', reportDate);
      return res.status(200).json({ ok: true, deleted: reportDate });
    }

    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('API /api/days error:', err);
    return res.status(500).json({ error: err.message || 'Database error' });
  }
};

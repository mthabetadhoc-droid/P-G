const { ensureDbReady, logAudit } = require('./_db');
const {
  normalizeUsername,
  verifyPassword,
  createSessionToken,
  setSessionCookie,
  readJsonBody
} = require('./_auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const body = await readJsonBody(req);
    const username = normalizeUsername(body.username);
    const password = String(body.password || '').trim();

    if (!username || !password) {
      return res.status(400).json({ error: 'Please enter both username and password.' });
    }

    const sql = await ensureDbReady();
    const rows = await sql`
      SELECT username, password_hash, role, display_label
      FROM portal_users
      WHERE username = ${username}
      LIMIT 1
    `;

    const userRow = rows[0];
    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      await logAudit(sql, username, null, 'login_fail', 'Invalid credentials');
      return res.status(401).json({ error: 'Invalid username or password. Please try again.' });
    }

    const sessionUser = {
      user: userRow.username,
      role: userRow.role,
      label: userRow.display_label
    };
    const token = createSessionToken(sessionUser);
    setSessionCookie(req, res, token);
    await logAudit(sql, sessionUser.user, sessionUser.role, 'login_ok', 'P&G workspace authenticated');

    return res.status(200).json({ ok: true, user: sessionUser });
  } catch (err) {
    console.error('POST /api/login error:', err);
    return res.status(500).json({
      error: err && err.message && err.message.includes('DATABASE_URL')
        ? err.message
        : 'Server authentication error. Check Neon DATABASE_URL.'
    });
  }
};

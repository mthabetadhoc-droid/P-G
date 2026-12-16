const { getSession } = require('./_auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const session = getSession(req);
  if (!session) {
    return res.status(200).json({ authenticated: false, user: null });
  }
  return res.status(200).json({ authenticated: true, user: session });
};

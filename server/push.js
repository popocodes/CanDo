// Push notifications to Android phones through Firebase Cloud Messaging (free). No extra packages:
// the Google service-account key is used to sign a login token, then messages go to the FCM HTTP v1 API.
// Off (and harmless) until FCM_SERVICE_ACCOUNT points at the key file. See DEPLOY.md.
const crypto = require('crypto');
const fs = require('fs');
const { run, all } = require('./db');

let account = null, cached = null;
function load() {
  if (account !== null) return account;
  try {
    const raw = process.env.FCM_SERVICE_ACCOUNT_JSON || (process.env.FCM_SERVICE_ACCOUNT ? fs.readFileSync(process.env.FCM_SERVICE_ACCOUNT, 'utf8') : '');
    account = raw ? JSON.parse(raw) : false;
    if (account && !(account.client_email && account.private_key && account.project_id)) account = false;
  } catch (e) { console.warn('[push] key file not usable:', e.message); account = false; }
  return account;
}
const configured = () => !!load();

const b64 = x => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
async function accessToken() {
  if (cached && cached.exp > Date.now() + 60000) return cached.token;
  const a = load(), now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', typ: 'JWT' });
  const body = b64({ iss: a.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), a.private_key).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${body}.${sig}` })
  });
  const out = await res.json();
  if (!res.ok || !out.access_token) throw new Error(out.error_description || out.error || 'Google login failed');
  cached = { token: out.access_token, exp: Date.now() + (out.expires_in || 3600) * 1000 };
  return cached.token;
}

async function sendOne(token, title, body) {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${load().project_id}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token, notification: { title, body }, android: { priority: 'HIGH', notification: { channel_id: 'cando_alerts', sound: 'default' } } } })
  });
  if (res.ok) return true;
  const out = await res.json().catch(() => ({}));
  const status = out?.error?.status;
  if (status === 'NOT_FOUND' || status === 'UNREGISTERED' || (status === 'INVALID_ARGUMENT' && /registration token/i.test(out?.error?.message || ''))) return 'gone';
  throw new Error(out?.error?.message || `FCM ${res.status}`);
}

// Tell every parent phone that signed up for notifications.
async function notifyParent(title, body) {
  if (!configured()) return;
  const rows = await all(`SELECT token FROM push_tokens WHERE role = 'parent'`);
  for (const { token } of rows) {
    try { if ((await sendOne(token, title, body)) === 'gone') await run(`DELETE FROM push_tokens WHERE token = ?`, [token]); }
    catch (e) { console.warn('[push] send failed:', e.message); }
  }
}

async function migrate() {
  await run(`CREATE TABLE IF NOT EXISTS push_tokens (token TEXT PRIMARY KEY, role TEXT NOT NULL DEFAULT 'parent', created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
}
const register = (token, role = 'parent') => run(`INSERT INTO push_tokens (token, role) VALUES (?, ?) ON CONFLICT(token) DO UPDATE SET role = excluded.role`, [token, role]);
const unregister = token => run(`DELETE FROM push_tokens WHERE token = ?`, [token]);

module.exports = { configured, notifyParent, migrate, register, unregister, _sendOne: sendOne };

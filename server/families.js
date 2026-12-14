// The list of families on this server: which secret key belongs to which family, and which email.
// Kept in its own small database (families.db next to cando.db). Each family's data is in its own file (see db.js).
const crypto = require('crypto');
const path = require('path');
const sqlite3 = require('sqlite3');
const { inFamily } = require('./db');

const file = path.join(path.dirname(process.env.CANDO_DB || path.join(__dirname, '..', 'cando.db')), 'families.db');
const reg = new sqlite3.Database(file);
const q = (m, sql, p = []) => new Promise((ok, no) => reg[m](sql, p, function (e, r) { e ? no(e) : ok(m === 'run' ? this : r); }));

let prepare = async () => {}; // set by index.js: creates the tables inside a new family database
const ready = new Set();

async function init(setup, mainEmail) {
  prepare = setup;
  await q('run', `CREATE TABLE IF NOT EXISTS families (id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, email TEXT UNIQUE, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  if (!(await q('get', `SELECT id FROM families WHERE id = 'main'`))) await q('run', `INSERT INTO families (id, key) VALUES ('main', ?)`, [crypto.randomBytes(24).toString('hex')]);
  if (mainEmail) await q('run', `UPDATE families SET email = ? WHERE id = 'main' AND email IS NULL`, [mainEmail]).catch(() => {});
}
// Make sure the tables of one family exist (once per run).
async function open(id) {
  if (ready.has(id)) return;
  await inFamily(id, prepare);
  ready.add(id);
}
const byKey = async key => (key && /^[a-f0-9]{48}$/.test(String(key)) ? (await q('get', `SELECT id FROM families WHERE key = ?`, [String(key)]))?.id : null) || null;
const byEmail = email => q('get', `SELECT id, key FROM families WHERE email = ?`, [email]);
const keyOf = async id => (await q('get', `SELECT key FROM families WHERE id = ?`, [id]))?.key;
const ids = async () => (await q('all', `SELECT id FROM families`)).map(r => r.id);

async function create(email) {
  const id = crypto.randomBytes(8).toString('hex'), key = crypto.randomBytes(24).toString('hex');
  await q('run', `INSERT INTO families (id, key, email) VALUES (?, ?, ?)`, [id, key, email]);
  await open(id);
  return { id, key };
}
async function setEmail(id, email) { await q('run', `UPDATE families SET email = ? WHERE id = ?`, [email, id]); }
const emailTaken = async (email, id) => { const r = await byEmail(email); return !!r && r.id !== id; };

module.exports = { init, open, byKey, byEmail, keyOf, ids, create, setEmail, emailTaken };

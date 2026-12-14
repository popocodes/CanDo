// CanDo! UI core: server data, routing and shared components.
(() => {
'use strict';
const standalone = !!window.Capacitor || location.protocol === 'file:';
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } }
};
// The Android build ships a default server address (js/config.js); it can be changed in the app.
const base = () => standalone ? (store.get('cando_server') || window.CANDO_SERVER || '') : '';

// Which family this phone belongs to. The server gives a secret key at sign-up, log-in or pairing.
// Phones that were used before families existed keep working on the original data ("legacy").
if (!store.get('cando_boot')) {
  store.set('cando_boot', '1');
  if (!store.get('cando_family') && ['cando_state', 'cando_kid', 'cando_signed_in', 'cando_pin_hash'].some(k => store.get(k))) store.set('cando_legacy', '1');
}
function setFamily(key, sameData) {
  if (!key || key === store.get('cando_family')) return;
  if (sameData && store.get('cando_legacy') === '1') { store.set('cando_family', key); store.set('cando_legacy', null); setTimeout(() => listen(), 0); return; } // the original family, just getting its key
  // a different family: forget everything remembered from the last one
  for (const k of Object.keys(localStorage)) if (/^(cando_(state|queue|pin_hash|kid|role|signed_in|rem_sig|push_token|push)|cando_place:)/.test(k)) store.set(k, null);
  store.set('cando_family', key); store.set('cando_legacy', null); setTimeout(() => listen(), 0);
  S.data = null; S.kidId = null; S.pin = null; S.tmp = {};
}

const S = {
  data: null,
  pin: null,                          // parent PIN, memory only
  kidId: +store.get('cando_kid') || null,
  tmp: {}                             // per-flow scratch values
};

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sfx = (name) => { try { window.sounds && window.sounds[name] && window.sounds[name](); } catch { /* sound is optional */ } };
// The speaker button on a step mutes Popo's narration until it is tapped again.
let stepAudio = null;
const muted = () => store.get('cando_muted') === '1';
const voice = (cat, onEnd) => { try { if (S.data?.prefs.cadet.narration && !muted()) window.sounds?.playVoice(cat, onEnd); } catch { /* optional */ } };
function stopNarration() { try { window.sounds?.stopVoice(); } catch { /* optional */ } stepAudio?.pause(); stepAudio = null; }

// ---------- offline first ----------
// The app keeps the last family data on the phone, so kids and parents can use it without internet.
// Every change made offline is shown straight away, saved in a queue on the phone, and sent to the
// server in order as soon as it answers again (checked every few seconds). Then fresh data comes back.
// Only things that need the server by nature stay online: sign-in, pairing, payments, adding a cadet, PIN changes.
const STATE_KEY = 'cando_state', QUEUE_KEY = 'cando_queue', PIN_KEY = 'cando_pin_hash';
const ONLINE_ONLY = /^\/api\/(v2\/auth\/|pairing\/|v2\/billing\/|v2\/push\/|ntfy|settings\/|v2\/pin$|v2\/kids$)/;
const readJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const queue = () => readJson(QUEUE_KEY, []);
const saveQueue = q => localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
const saveState = () => { try { localStorage.setItem(STATE_KEY, JSON.stringify(S.data)); } catch { /* storage full: keep going */ } };
const pending = () => queue().length;

// same rule as the server: a quest counts 1 when every step is done, ½ when skipped
function starsOf(m) {
  if (!m.steps.some(s => s.quest_num != null)) return m.stars_reward || 0;
  const qs = new Map();
  for (const s of m.steps) qs.set(s.quest_num, [...(qs.get(s.quest_num) || []), s]);
  let t = 0;
  for (const q of qs.values()) t += q.some(s => s.is_skipped) ? 0.5 : q.every(s => s.is_completed) ? 1 : 0;
  return t;
}
const nowIso = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
let tempSeq = 0;
const tempId = () => -(Date.now() % 1e9) - (++tempSeq);

// Make the saved data look like the server will, once the queued action reaches it.
// Returns a temporary id when the action creates something (so later actions can point at it).
function applyLocal(url, method, body = {}) {
  const d = S.data; if (!d) return;
  const path = url.replace(/^\/api\/(v2\/)?/, '');
  const [a, rawId, c] = path.split('/'), id = +rawId;
  const m = d.missions?.find(x => x.id === id), k = d.kids?.find(x => x.id === id);
  const done = () => { if (m) m.stars = starsOf(m); };
  const isId = /^-?\d+$/.test(rawId || '');
  switch (`${method} ${a}${isId ? (c ? '/' + c : '/:id') : rawId ? '/' + rawId : ''}`) {
    case 'POST missions/step': if (m) { const st = m.steps.find(x => x.step_num === body.step_num); if (st) st.is_completed = body.done ? 1 : 0; if (m.status === 'assigned') m.status = 'in_progress'; m.current_step = body.step_num; done(); } break;
    case 'POST missions/quest': if (m) { for (const st of m.steps) if (st.quest_num === body.quest_num) { st.is_skipped = body.skipped ? 1 : 0; st.is_completed = body.skipped ? 0 : 1; } done(); } break;
    case 'POST missions/low-battery': if (m) m.is_low_battery = body.on ? 1 : 0; break;
    case 'POST missions/pause': if (m) m.is_paused = body.paused ? 1 : 0; break;
    case 'POST missions/extra-round': if (m) m.extra_round_used = 1; break;
    case 'POST missions/submit': if (m) { m.status = 'pending_approval'; m.proof_photo = body.photo; } break;
    case 'POST missions/needs-fixing': if (m) { m.status = 'needs_fixing'; m.redo_count = 1; } break;
    case 'POST missions/verify': if (m) { m.status = 'completed'; m.completed_at = nowIso(); const kk = d.kids.find(x => x.id === m.kid_id); if (kk) kk.stars += m.stars; } break;
    case 'DELETE chores/:id': d.missions = d.missions.filter(x => x.id !== id); break;
    case 'POST routines/stop': for (const x of d.missions) if (x.kid_id === body.kid_id && x.room_template_id === body.room_id) x.repeat_days = ''; break;
    case 'POST missions': {
      const room = d.rooms.find(r => r.id === body.room_id); if (!room) return;
      const tid = tempId(), short = d.prefs?.cadet?.shortOnly;
      const steps = []; let n = 0;
      (body.quests || []).forEach((qi, i) => {
        const q = room.quests[qi]; if (!q) return;
        let list = body.steps?.[qi] === undefined ? q.steps : q.steps.filter((_, si) => body.steps[qi].includes(si));
        if (short && q.steps.length > 1) list = [[`${q.title}.`, null, q.steps[0][2]]];
        for (const [text, hint, pose] of list) steps.push({ chore_id: tid, step_num: ++n, text, popo_hint: hint, pose, quest_num: i + 1, quest_title: q.title, is_completed: 0, is_skipped: 0 });
      });
      d.missions.unshift({ id: tid, kid_id: body.kid_id, room_template_id: room.id, room_name: room.name, title: room.planet, stars_reward: (body.quests || []).length, status: 'assigned',
        scheduled_date: body.date || null, scheduled_time: body.time || null, location_photo: body.location_photo || null, repeat_days: (body.repeat || []).join(','), is_paused: 0, is_low_battery: 0, extra_round_used: 0, redo_count: 0, created_at: nowIso(), steps, stars: 0 });
      return tid;
    }
    case 'PUT kids/:id': if (k) Object.assign(k, { name: body.name ?? k.name, age: body.age ?? k.age, avatar: body.avatar ?? k.avatar }); break;
    case 'DELETE kids/:id': d.kids = d.kids.filter(x => x.id !== id); d.missions = d.missions.filter(x => x.kid_id !== id); break;
    case 'POST wardrobe/buy': { const it = d.wardrobe.find(i => i.key === body.item); if (k && it && !k.owned.includes(it.key)) { k.owned.push(it.key); k.stars -= it.cost; } break; }
    case 'PUT wardrobe/look': if (k) k.look = { ...body }; break;
    case 'POST perks': { const tid = tempId(); d.perks.push({ id: tid, title: body.title, icon: '🎁', star_cost: +body.cost, description: '', daily_limit: Math.max(1, +body.limit || 1) }); return tid; }
    case 'DELETE perks/:id': d.perks = d.perks.filter(x => x.id !== id); break;
    case 'POST perks/request': { const pk = d.perks.find(x => x.id === id), kk = d.kids.find(x => x.id === body.kid_id); if (!pk || !kk) return; const tid = tempId(); kk.stars -= pk.star_cost; d.requests.unshift({ id: tid, kid_id: kk.id, reward_id: pk.id, title: pk.title, star_cost: pk.star_cost, status: 'pending', created_at: nowIso() }); return tid; }
    case 'POST requests/decide': { const r = d.requests.find(x => x.id === id); if (r && r.status === 'pending') { r.status = body.approve ? 'approved' : 'denied'; if (!body.approve) { const kk = d.kids.find(x => x.id === r.kid_id); if (kk) kk.stars += r.star_cost; } } break; }
    case 'POST requests/use': { const r = d.requests.find(x => x.id === id); if (r) r.status = 'used'; break; }
    case 'PUT prefs': for (const g of Object.keys(body)) d.prefs[g] = { ...d.prefs[g], ...body[g] }; break;
    case 'POST alerts': { const tid = tempId(); d.alerts.unshift({ id: tid, kid_id: body.kid_id, type: body.type, title: body.title, message: body.message, is_read: 0, created_at: nowIso() }); return tid; }
    case 'PUT alerts/read': { const al = d.alerts.find(x => x.id === id); if (al) al.is_read = 1; break; }
    case 'DELETE alerts/clear': d.alerts = []; break;
    case 'DELETE alerts/:id': d.alerts = d.alerts.filter(x => x.id !== id); break;
  }
}
async function hashPin(pin) {
  const data = new TextEncoder().encode('cando-pin:' + pin);
  if (crypto?.subtle) return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(b => b.toString(16).padStart(2, '0')).join('');
  let h = 5381; for (const b of data) h = (h * 33 + b) >>> 0; return 'x' + h; // very old webviews
}
const rememberPin = async pin => { if (/^\d{4}$/.test(String(pin))) localStorage.setItem(PIN_KEY, await hashPin(String(pin))); };
// Check the Parent PIN with the server; offline, check it against the copy kept on this phone.
async function checkPin(pin) {
  try { await send('/api/settings/verify-pin', 'POST', { pin }); await rememberPin(pin); return true; }
  catch (e) {
    if (e.status === 401) return false;
    const saved = localStorage.getItem(PIN_KEY);
    if (!e.offline || !saved) throw e;
    return saved === await hashPin(String(pin));
  }
}
async function send(url, method, body, pin = S.pin) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (pin) headers['x-parent-pin'] = pin;
  if (store.get('cando_family')) headers['x-family'] = store.get('cando_family'); else if (store.get('cando_legacy') === '1') headers['x-legacy'] = '1';
  let res;
  try {
    res = await fetch(base() + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    const e = new Error('offline'); e.offline = true; throw e;
  }
  const out = await res.json().catch(() => null);
  if (!res.ok || out === null) {
    const e = new Error(out?.error || 'The CanDo! server did not answer properly.');
    e.status = res.status; e.code = out?.code; e.offline = out === null;
    if (e.code === 'BAD_FAMILY') { store.set('cando_family', null); store.set('cando_state', null); setTimeout(() => location.reload(), 50); }
    throw e;
  }
  // keep the offline PIN copy in step when the PIN is set or changed
  if (/^\/api\/(settings\/pin|v2\/pin|v2\/auth\/new-pin)$/.test(url)) rememberPin(body?.newPin ?? body?.pin);
  return out;
}
// Send what was done offline, oldest first. Stops at "still offline"; drops actions the server refuses
// (for example a mission that was already sent from another phone). Ids made offline are swapped for real ones.
let flushing = null;
function flush() {
  if (flushing) return flushing;
  flushing = (async () => {
    let q = queue();
    while (q.length) {
      const op = q[0];
      let out = null;
      try { out = await send(op.url, op.method, op.body, op.pin); }
      catch (e) { if (e.offline) break; console.warn('[sync] dropped', op.url, e.message); }
      q = queue().slice(1);
      if (op.temp && out?.id) {
        const t = String(op.temp), real = String(out.id);
        q = q.map(x => ({ ...x, url: x.url.split('/').map(p => p === t ? real : p).join('/'), body: x.body === undefined ? undefined : JSON.parse(JSON.stringify(x.body).replace(new RegExp(`(?<![\\d-])${t}(?!\\d)`, 'g'), real)) }));
      }
      saveQueue(q);
    }
    return q.length === 0;
  })().finally(() => { flushing = null; });
  return flushing;
}
async function api(url, { method = 'GET', body } = {}) {
  // while older changes wait to be sent, new ones join the queue so the order never changes
  if (method !== 'GET' && !ONLINE_ONLY.test(url) && pending() && S.data) return enqueue(url, method, body);
  try {
    return await send(url, method, body);
  } catch (e) {
    if (!e.offline || method === 'GET' || ONLINE_ONLY.test(url) || !S.data) throw e;
    return enqueue(url, method, body);
  }
}
function enqueue(url, method, body) {
  const temp = applyLocal(url, method, body);
  try { saveQueue([...queue(), { url, method, body, pin: S.pin || null, temp: temp || null, at: Date.now() }]); }
  catch { const e = new Error('The phone is out of space to save this. Connect to the internet and try again.'); throw e; }
  saveState(); S.offline = true; document.body.classList.add('is-offline');
  return { ok: true, queued: true, id: temp };
}
async function load() {
  const synced = await flush().catch(() => false);
  try {
    if (!synced) throw Object.assign(new Error('offline'), { offline: true });
    S.data = await send('/api/v2/state', 'GET');
    S.offline = false; saveState();
  } catch (e) {
    const saved = readJson(STATE_KEY, null);
    if (!e.offline || !saved) throw e;
    if (!S.data) S.data = saved; // keep what is on screen (it already has the offline changes)
    S.offline = true;
  }
  document.body.classList.toggle('calm', !!S.data.prefs.cadet.calmMotion);
  document.body.classList.toggle('is-offline', !!S.offline);
  cachePlaces();
  syncReminders();
}

// ---------- routing: #name?key=value, so the phone's back button works ----------
const screens = {};
const screen = (name, fn) => { screens[name] = fn; };
let current = null, cleanup = null, trail = [], drawn = '';

function parseHash() {
  const [name, query] = location.hash.slice(1).split('?');
  return { name: name || 'splash', p: Object.fromEntries(new URLSearchParams(query || '')) };
}
function href(name, p) { const q = new URLSearchParams(p || {}).toString(); return '#' + name + (q ? '?' + q : ''); }
function go(name, p, { replace } = {}) {
  const next = href(name, p);
  if (location.hash === next) return render();
  if (replace) { history.replaceState(null, '', next); render(); } else location.hash = next;
}
function back(fallback) { if (trail.length > 1) history.back(); else go(fallback || 'role', null, { replace: true }); }

const root = () => document.getElementById('app');

function render({ refresh } = {}) {
  let { name, p } = parseHash();
  if (!S.data && !['offline', 'splash'].includes(name)) {
    if (name.startsWith('a.')) S.deepLink = location.hash; // emailed, sign-in and payment links
    name = 'splash';
  }
  if (name.startsWith('p.') && !S.pin && !name.startsWith('p.pin')) return go('p.pin', null, { replace: true });
  if (name.startsWith('c.') && !['c.login', 'c.scan', 'c.lost', 'c.offline'].includes(name) && !kid()) return go('c.login', null, { replace: true });
  const view = screens[name] || screens.role;
  const scrollTop = refresh ? root().querySelector('.scroll')?.scrollTop : 0;
  const v = view(p);
  if (!v) return; // the screen redirected
  if (cleanup) { cleanup(); cleanup = null; }
  if (!refresh) closeModal();
  const keepModal = refresh ? root().querySelector('.overlay') : null;
  current = { name, p, view: v };
  drawn = JSON.stringify(S.data);
  if (!refresh) { const h = href(name, p); if (trail[trail.length - 2] === h) trail.pop(); else if (trail[trail.length - 1] !== h) trail.push(h); }
  root().innerHTML = `<main class="screen ${v.cls || ''}">${v.html}</main>`;
  if (keepModal) root().appendChild(keepModal);
  if (scrollTop) root().querySelector('.scroll').scrollTop = scrollTop;
  if (v.mount) cleanup = v.mount(root()) || null;
}

// Re-render after live changes, but never under someone's fingers (forms, camera, game).
async function refresh() {
  try { await load(); } catch { return; }
  // redraw only when something really changed, so frequent checks never flicker or replay animations
  if (current?.view.live && JSON.stringify(S.data) !== drawn) render({ refresh: true });
}

// ---------- actions ----------
const globalActs = {
  go: (el) => go(el.dataset.to, el.dataset.q ? Object.fromEntries(new URLSearchParams(el.dataset.q)) : null),
  back: (el) => back(el.dataset.to),
  close: () => closeModal()
};
let modalActs = {};
let busy = false;
document.addEventListener('click', async (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const name = el.dataset.act;
  const fn = (el.closest('.overlay') && modalActs[name]) || current?.view.on?.[name] || globalActs[name];
  if (!fn || busy) return;
  busy = true;
  sfx('playButtonTap');
  try { await fn(el, ev); }
  catch (err) {
    if (err.offline) go(location.hash.startsWith('#c.') ? 'c.offline' : 'offline');
    else if (err.status === 401) { S.pin = null; toast('Please enter your PIN again.'); go('p.pin'); }
    else toast(err.message);
  } finally { busy = false; }
});
document.addEventListener('submit', ev => ev.preventDefault());

function modal(html, acts = {}) {
  closeModal();
  modalActs = acts;
  const o = document.createElement('div');
  o.className = 'overlay';
  o.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  root().appendChild(o);
  return o;
}
function closeModal() { root()?.querySelectorAll('.overlay').forEach(o => o.remove()); modalActs = {}; }
function toast(msg) {
  root().querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
  root().appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

// ---------- data helpers ----------
const kid = (id) => S.data?.kids.find(k => k.id === (id === undefined ? S.kidId : +id));
function setKid(id) { S.kidId = id ? +id : null; store.set('cando_kid', id ? String(id) : null); }
const mission = id => S.data.missions.find(m => m.id === +id);
const room = id => S.data.rooms.find(r => r.id === id);
const OPEN = ['assigned', 'in_progress', 'needs_fixing'];
const dueMissions = (kidId) => S.data.missions.filter(m => m.kid_id === kidId && OPEN.includes(m.status) && !m.is_paused && (!m.scheduled_date || m.scheduled_date <= S.data.today)).sort((a, b) => a.id - b.id);
// Low Battery Mode shows only two quests: any already started, topped up to two (same rule as the server).
function activeSteps(m) {
  if (!m.is_low_battery || !m.steps.some(s => s.quest_num != null)) return m.steps;
  const nums = [...new Set(m.steps.map(s => s.quest_num))];
  const started = nums.filter(n => m.steps.some(s => s.quest_num === n && (s.is_completed || s.is_skipped)));
  const keep = new Set([...started, ...nums.filter(n => !started.includes(n))].slice(0, Math.max(2, started.length)));
  return m.steps.filter(s => keep.has(s.quest_num));
}
function quests(m) {
  const map = new Map();
  for (const s of activeSteps(m)) {
    const n = s.quest_num ?? s.step_num;
    if (!map.has(n)) map.set(n, { num: n, title: s.quest_title || s.text, steps: [] });
    map.get(n).steps.push(s);
  }
  return [...map.values()].map(q => ({ ...q, skipped: q.steps.some(s => s.is_skipped), done: q.steps.every(s => s.is_completed) }));
}
const nextStep = m => activeSteps(m).find(s => !s.is_completed && !s.is_skipped);
const parseDate = v => new Date(String(v).replace(' ', 'T') + (String(v).includes('Z') || !String(v).includes(' ') ? '' : 'Z'));
function ago(v) {
  const min = Math.max(0, Math.round((Date.now() - parseDate(v)) / 60000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  return min < 2880 ? 'Yesterday' : parseDate(v).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// ---------- components ----------
const PATHS = {
  back: '<path d="M15 5l-7 7 7 7"/>', next: '<path d="M9 5l7 7-7 7"/>', left: '<path d="M20 12H4m7-7l-7 7 7 7"/>', right: '<path d="M4 12h16m-7-7l7 7-7 7"/>',
  home: '<path d="M4 11l8-7 8 7v8a1 1 0 01-1 1h-4v-5h-6v5H5a1 1 0 01-1-1z"/>', flag: '<path d="M6 21V4h12l-3 4 3 4H6"/>', inbox: '<path d="M4 13l3-8h10l3 8v6H4zm0 0h5l1 2h4l1-2h5"/>',
  bag: '<path d="M5 9h14l-1 11H6zm4 0V7a3 3 0 016 0v2"/>', gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6l2.1 2.1m0-12.8l-2.1 2.1m-8.6 8.6l-2.1 2.1"/>',
  bell: '<path d="M6 16v-5a6 6 0 0112 0v5l2 2H4zm4 4h4"/>', plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>', camera: '<path d="M4 8h4l2-3h4l2 3h4v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  mail: '<path d="M4 6h16v12H4zm0 1l8 6 8-6"/>', user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>', lock: '<path d="M6 11h12v9H6zm2 0V8a4 4 0 018 0v3"/>',
  sound: '<path d="M4 10v4h4l5 4V6L8 10zm12-1a4 4 0 010 6m2-9a8 8 0 010 12"/>', mute: '<path d="M4 10v4h4l5 4V6L8 10zm12 0l5 5m0-5l-5 5"/>', pause: '<path d="M9 6v12M15 6v12"/>', play: '<path d="M8 5l11 7-11 7z" fill="currentColor"/>',
  shield: '<path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"/>', calendar: '<path d="M5 6h14v14H5zm0 4h14M9 4v4m6-4v4"/>', trash: '<path d="M5 7h14M10 7V5h4v2m-7 0l1 13h8l1-13"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18-3-3-3-15 0-18"/>', help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 113.5 2.3c-.8.4-1 .9-1 1.7m0 3v.1"/>',
  logout: '<path d="M10 4H5v16h5m4-12l4 4-4 4m4-4H9"/>', chart: '<path d="M5 20V11m7 9V4m7 16v-7"/>', check: '<path d="M5 12l5 5 9-10"/>', key: '<circle cx="8" cy="12" r="4"/><path d="M12 12h9m-3 0v4"/>',
  qr: '<path d="M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h2v2h-2zm4 4h2v2h-2zm0-4h2m-6 6h2"/>'
};
const PICTURES = { mail: 'icons/email.svg', lock: 'icons/password.svg' };
const art = p => `assets/ui/${p}${/\.\w+$/.test(p) ? '' : '.png'}`;
const pic = (p, cls = '') => `<img class="${cls}" src="${art(p)}" alt="">`;
// designer icons first, then picture icons, then the simple line icons above
const icon = n => window.CANDO_ICONS?.[n] ? `<svg class="gicon" viewBox="0 0 56 56" fill="none" aria-hidden="true">${window.CANDO_ICONS[n]}</svg>`
  : PICTURES[n] ? pic(PICTURES[n], 'picon')
  : `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${PATHS[n] || ''}</svg>`;
const popo = (pose, cls = '') => `<img class="popo ${cls}" src="${art('popo/' + pose)}" alt="">`;
const roomImg = (id, cls) => pic(`rooms/${S.data.rooms.some(r => r.id === id) ? id : 'bedroom'}.svg`, cls);
const AVATARS = ['bear', 'bunny', 'fox', 'panda'];
// cadets made by the old app have a picture path saved instead of one of these names
const avatar = (value, cls = '') => `<span class="avatar ${cls}">${pic(`avatars/${AVATARS.includes(value) ? value : 'bear'}.svg`)}</span>`;
const btn = (label, act, opts = {}) => `<button type="button" class="btn ${opts.cls || ''}" data-act="${act}" ${opts.attrs || ''} ${opts.disabled ? 'disabled' : ''}>${label}${opts.arrow ? icon('next') : ''}</button>`;
const to = (label, name, opts = {}, q) => btn(label, 'go', { ...opts, attrs: `data-to="${name}" ${q ? `data-q="${esc(new URLSearchParams(q))}"` : ''}` });
const link = (label, act, attrs = '') => `<button type="button" class="link" data-act="${act}" ${attrs}>${label}</button>`;
const top = ({ backTo, logo = true, right = '' } = {}) => `<div class="top">${backTo !== undefined ? `<button type="button" class="icon-btn back" data-act="back" data-to="${backTo}" aria-label="Back">${icon('back')}</button>` : ''}${logo ? `<img class="logo" src="${art('brand/wordmark')}" alt="CanDo!">` : ''}<div class="right">${right}</div></div>`;
const stepper = (n, total) => `<div class="steps"><div class="dots">${Array.from({ length: total }, (_, i) => `<i class="${i + 1 === n ? 'on' : i + 1 < n ? 'past' : ''}"></i>`).join('')}</div>Step ${n} of ${total}</div>`;
function item({ lead = '', title, text = '', end, act, attrs = '' }) {
  const tag = act ? 'button type="button"' : 'div';
  return `<${tag} class="item" ${act ? `data-act="${act}"` : ''} ${attrs}>${lead}<span class="body"><b>${title}</b>${text ? `<small>${text}</small>` : ''}</span>${end ?? (act ? icon('next') : '')}</${act ? 'button' : 'div'}>`;
}
const ico = n => `<span class="tile-ico">${PATHS[n] ? icon(n) : n}</span>`;
const goAttr = (name, q) => `data-to="${name}" ${q ? `data-q="${esc(new URLSearchParams(q))}"` : ''}`;
const toggle = (on, act, label, attrs = '') => `<button type="button" class="switch" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" data-act="${act}" ${attrs}></button>`;
const field = (ic, name, placeholder, value = '', extra = '') => `<label class="field">${icon(ic)}<input name="${name}" placeholder="${placeholder}" aria-label="${placeholder}" value="${esc(value)}" autocomplete="off" ${extra}></label>`;
const val = name => root().querySelector(`[name="${name}"]`)?.value.trim() || '';
const note = (pose, title, text) => `<div class="card popo-note"><img src="${art('popo/' + pose)}" alt=""><div><h3>${title}</h3><p class="small">${text}</p></div></div>`;
// Popo in a circle with one of the designer's status badges on its corner
const popoBadge = (pose, state) => `<div class="badge-art">${pic('popo/' + pose, 'who')}${pic(state.includes('/') ? state : `state/${state}.svg`, 'badge')}</div>`;
function stateCard({ pose, state, title, text, actions }) {
  return `<div class="state-card">${popoBadge(pose, state)}<h2>${title}</h2><p class="sub">${text}</p>${actions}</div>`;
}

// ---------- Popo's how-to animations ----------
// One per Bedroom micro-step (see scripts/importGuides.py). Other rooms have none yet.
// Her recordings that read a step out loud, e.g. q1_s1: 'assets/guides/bedroom/q1_s1.mp3'.
// None yet: until then Popo's general clips play instead (never a computer voice).
const STEP_RECORDINGS = {};
function guideFor(m, step) {
  if (m?.room_template_id !== 'bedroom') return null;
  const quests = room('bedroom')?.quests || [];
  const q = quests.findIndex(x => x.title === step.quest_title);
  if (q < 0) return null;
  // "Short missions only" turns a whole quest into one step: show how the quest starts.
  const s = Math.max(0, quests[q].steps.findIndex(x => x[0] === step.text));
  const key = `q${q + 1}_s${s + 1}`;
  const clip = STEP_RECORDINGS[key];
  if (clip && window.sounds) window.sounds.voiceCategories[`step_${key}`] = [{ url: encodeURI(clip), text: step.text }];
  return { gif: `assets/guides/bedroom/${key}.webp`, narration: clip ? `step_${key}` : null, key };
}

// Play a step's own recording: assets/narration/bedroom/q1_s1.mp3 and so on.
function playStep(guide) {
  if (!guide?.key) return false;
  stopNarration();
  stepAudio = new Audio(`assets/narration/bedroom/${guide.key}.mp3`);
  stepAudio.play().catch(() => { stepAudio = null; if (S.data?.prefs.cadet.narration) window.sounds?.playVoice('replay'); });
  return true;
}
// Her quest start / finish lines (assets/narration/bedroom/q2_start.mp3, q1_done.mp3 ...).
// Plays the lines in order, then onEnd. Missing lines are skipped; if none play, `fallback` voice is used.
const QUEST_LINES = new Set(['q1_done', 'q2_start', 'q2_done', 'q3_start', 'q3_done', 'q4_start', 'q4_done', 'q5_start']);
function questLines(names, fallback, onEnd) {
  const list = names.filter(n => QUEST_LINES.has(n));
  if (!list.length) return fallback ? window.sounds?.playVoice(fallback, onEnd) : onEnd?.();
  if (muted() || !S.data?.prefs.cadet.narration) return onEnd?.();
  stopNarration();
  const next = () => {
    const n = list.shift();
    if (!n) return onEnd?.();
    const a = stepAudio = new Audio(`assets/narration/bedroom/${n}.mp3`);
    a.onended = () => { if (stepAudio === a) next(); };
    a.play().catch(next);
  };
  next();
}
// ---------- the parent's photo of where a chore happens ----------
// Shown on the cadet's screen. A copy is kept on the phone so it still shows with no internet.
const PLACE_PREFIX = 'cando_place:';
function placeSrc(m) {
  const path = m?.location_photo;
  if (!path) return '';
  if (path.startsWith('data:')) return path;
  return localStorage.getItem(PLACE_PREFIX + path) || (standalone ? base() + '/' : '') + path;
}
async function cachePlaces() {
  const wanted = new Set((S.data?.missions || []).filter(m => OPEN.includes(m.status) && m.location_photo && !m.location_photo.startsWith('data:')).map(m => m.location_photo));
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(PLACE_PREFIX) && !wanted.has(k.slice(PLACE_PREFIX.length))) { localStorage.removeItem(k); i--; } }
  for (const path of wanted) {
    if (localStorage.getItem(PLACE_PREFIX + path)) continue;
    try {
      const blob = await (await fetch((standalone ? base() + '/' : '') + path)).blob();
      const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
      localStorage.setItem(PLACE_PREFIX + path, data);
    } catch { /* offline or storage full: the normal address still works when online */ }
  }
}
// A photo picked or taken by a parent -> a small JPEG data address.
function pickPhoto(file) {
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { try { ok(toJpeg(img, img.naturalWidth, img.naturalHeight, 960, 0.78)); } catch (e) { no(e); } URL.revokeObjectURL(url); };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error('That picture could not be opened.')); };
    img.src = url;
  });
}

// ---------- camera ----------
async function startCamera(video) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('no-camera');
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  video.srcObject = stream;
  await video.play().catch(() => {});
  return () => stream.getTracks().forEach(t => t.stop());
}
function toJpeg(source, w, h, max = 1280, quality = 0.82) {
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}

// ---------- real phone notifications (the Android app) ----------
// Kid reminders are scheduled on the phone itself, so they work without internet.
// Parent alerts (photo sent, help, reward) arrive as push messages from the server (Firebase).
const plugin = name => window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.[name] : null;
const minutesOf = label => { const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(label || ''); return m ? ((+m[1] % 12) + (m[3].toUpperCase() === 'PM' ? 12 : 0)) * 60 + +m[2] : null; };
const hashId = str => { let h = 5381; for (const ch of str) h = (h * 33 + ch.charCodeAt(0)) >>> 0; return 1 + (h % 2147483000); };
const DAY_CODES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const dayKeyOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// The gentle reminders for one cadet: 10 minutes before each planned mission, for the next week.
function reminderPlan(data, kidId, now = new Date()) {
  const out = new Map();
  if (!data?.prefs?.cadet?.reminders) return [];
  const mine = (data.missions || []).filter(m => m.kid_id === kidId && m.scheduled_time && minutesOf(m.scheduled_time) != null);
  const started = (room, date) => mine.some(m => m.room_template_id === room && m.scheduled_date === date && m.status !== 'assigned');
  const add = (m, date) => {
    if (started(m.room_template_id, date)) return;
    const [y, mo, d] = date.split('-').map(Number), mins = minutesOf(m.scheduled_time);
    const at = new Date(y, mo - 1, d, 0, mins - 10);
    if (at.getTime() < now.getTime() + 5000 || at.getTime() > now.getTime() + 8 * 864e5) return;
    out.set(`${m.room_template_id}|${date}`, { id: hashId(`${kidId}|${m.room_template_id}|${date}`), at, title: 'Gentle reminder', body: `${m.room_name} time is coming at ${m.scheduled_time}. Popo is ready when you are!` });
  };
  for (const m of mine) if (m.status === 'assigned' && !m.is_paused && m.scheduled_date) add(m, m.scheduled_date);
  const latest = new Map();
  for (const m of mine) if (m.repeat_days && (!latest.has(m.room_template_id) || m.id > latest.get(m.room_template_id).id)) latest.set(m.room_template_id, m);
  for (const m of latest.values()) {
    const days = m.repeat_days.split(',');
    if (m.is_paused) continue;
    for (let i = 0; i < 8; i++) { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i); if (days.includes(DAY_CODES[d.getDay()])) add(m, dayKeyOf(d)); }
  }
  return [...out.values()].sort((a, b) => a.at - b.at);
}
let remBusy = false;
async function syncReminders() {
  const LN = plugin('LocalNotifications');
  if (!LN || remBusy || store.get('cando_role') !== 'kid' || !S.kidId || !S.data) return;
  const plan = reminderPlan(S.data, S.kidId), sig = JSON.stringify(plan.map(p => [p.id, +p.at, p.body]));
  if (sig === store.get('cando_rem_sig')) return;
  remBusy = true;
  try {
    if (plan.length) {
      let perm = await LN.checkPermissions();
      if (perm.display !== 'granted') perm = await LN.requestPermissions();
      if (perm.display !== 'granted') return;
      await LN.createChannel({ id: 'cando_reminders', name: 'Mission reminders', description: 'A gentle nudge before a mission', importance: 4, vibration: true }).catch(() => {});
    }
    const pending = await LN.getPending().catch(() => ({ notifications: [] }));
    if (pending.notifications?.length) await LN.cancel({ notifications: pending.notifications.map(n => ({ id: n.id })) });
    if (plan.length) await LN.schedule({ notifications: plan.map(p => ({ id: p.id, title: p.title, body: p.body, channelId: 'cando_reminders', smallIcon: 'ic_stat_popo', schedule: { at: p.at, allowWhileIdle: true } })) });
    store.set('cando_rem_sig', sig);
  } catch (e) { console.warn('[reminders]', e.message || e); }
  finally { remBusy = false; }
}

// Parent push: the phone gets a token from Google and gives it to our server.
const pushReady = () => !!(plugin('PushNotifications') && window.CANDO_PUSH);
let pushListening = false;
async function enablePush() {
  const P = plugin('PushNotifications');
  if (!P || !window.CANDO_PUSH) return 'unavailable';
  const st = await api('/api/v2/push/status').catch(() => null);
  if (!st) return 'offline';
  if (!st.available) return 'server-off';
  let perm = await P.checkPermissions();
  if (perm.receive !== 'granted') perm = await P.requestPermissions();
  if (perm.receive !== 'granted') return 'denied';
  await P.createChannel({ id: 'cando_alerts', name: 'CanDo! alerts', description: 'Photos, help requests and rewards', importance: 5, visibility: 1, vibration: true }).catch(() => {});
  if (!pushListening) {
    pushListening = true;
    P.addListener('registration', t => api('/api/v2/push/register', { method: 'POST', body: { token: t.value } }).then(() => store.set('cando_push_token', t.value)).catch(() => {}));
    P.addListener('registrationError', e => console.warn('[push]', e.error || e));
  }
  await P.register();
  store.set('cando_push', '1');
  return 'on';
}
async function disablePush() {
  store.set('cando_push', '0');
  const token = store.get('cando_push_token');
  if (token) await api('/api/v2/push/unregister', { method: 'POST', body: { token } }).catch(() => {});
  await plugin('PushNotifications')?.unregister?.().catch(() => {});
}
const autoPush = () => { if (pushReady() && store.get('cando_push') !== '0') enablePush().catch(() => {}); };

// ---------- live updates ----------
let live = null; // { es, url }
function listen() {
  if (typeof EventSource === 'undefined' || (standalone && !base())) return;
  const fam = store.get('cando_family'), q = fam ? `?fam=${fam}` : store.get('cando_legacy') === '1' ? '?fam=legacy' : null;
  if (q === null) { live?.es.close(); live = null; return; } // not signed in: nothing to listen to
  const url = base() + '/api/events' + q;
  if (live?.url === url) return;
  live?.es.close();
  const es = new EventSource(url);
  live = { es, url };
  let timer;
  es.onmessage = (m) => {
    let type; try { type = JSON.parse(m.data).type; } catch { return; }
    if (type === 'connected') return;
    if (type === 'cadet_paired') window.dispatchEvent(new CustomEvent('cadet-paired', { detail: JSON.parse(m.data).payload }));
    clearTimeout(timer);
    timer = setTimeout(refresh, 250);
  };
}
// Cloudflare quick tunnels do not pass server-sent events through, so also check regularly.
let checking = false;
setInterval(async () => {
  if (checking || document.hidden || !S.data) return;
  checking = true;
  try { await refresh(); } finally { checking = false; }
}, 4000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.data) refresh(); music(); });
// Background music: soft, looping, quieter while Popo talks. Phones only allow sound after the first tap.
let bgm = null, tapped = false;
function music() {
  const on = tapped && !muted() && !document.hidden && S.data?.prefs.cadet.music !== false && !current?.name?.startsWith('c.bubbles');
  if (!on) { bgm?.pause(); return; }
  if (!bgm) { bgm = new Audio('assets/music/app_bg_music.mp3'); bgm.loop = true; }
  const talking = [window.sounds?.currentVoiceAudio, stepAudio].some(a => a && !a.paused);
  bgm.volume = talking ? 0.06 : 0.18;
  if (bgm.paused) bgm.play().catch(() => {});
}
document.addEventListener('pointerdown', () => { tapped = true; music(); }, true);
setInterval(music, 500);

window.CanDo = {
  S, standalone, base, activeSteps, store, esc, api, load, refresh, screen, go, back, render, modal, closeModal, toast, sfx, voice,
  kid, setKid, mission, room, dueMissions, quests, nextStep, OPEN, ago, parseDate, dayKey,
  guideFor, playStep, questLines, QUEST_LINES, setFamily, checkPin, pending, placeSrc, pickPhoto, enablePush, disablePush, autoPush, pushReady, reminderPlan, muted, stopNarration, icon, art, pic, popo, popoBadge, roomImg, avatar, AVATARS, btn, to, link, top, stepper, item, ico, goAttr, toggle, field, val, note, stateCard, startCamera, toJpeg, listen,
  currentName: () => current?.name
};
window.addEventListener('hashchange', () => render());
// Any phone or tablet: the design is drawn for a 412-wide phone, so bigger screens scale it up
// to fill the screen (in both directions), and wide screens get a wider layout instead of side bars.
document.documentElement.classList.toggle('dark', store.get('cando_dark') === '1');
function fit() {
  const w = innerWidth, h = innerHeight, el = root();
  const k = Math.max(1, Math.min(w / 412, h / 760, 2.2));
  el.style.zoom = k === 1 ? '' : k;
  el.style.width = k === 1 ? '' : `${w / k}px`;
  el.style.height = k === 1 ? '' : `${h / k}px`;
  el.classList.toggle('wide', w / k > 560);
  // clouds: the full band across a phone, never more than a quarter of a wide screen's height
  el.style.setProperty('--cloud-h', `${Math.min((w / k) * 217 / 412, (h / k) * .26)}px`);
}
addEventListener('resize', fit); fit();
// Android's back button: close a pop-up, otherwise go back one screen, and leave the app only from a start screen.
const nativeApp = window.Capacitor?.Plugins?.App;
nativeApp?.addListener('backButton', ({ canGoBack }) => {
  if (root().querySelector('.overlay')) closeModal();
  else if (['splash', 'role', 'c.home', 'p.home', 'offline'].includes(parseHash().name) || !canGoBack) nativeApp.exitApp();
  else history.back();
});
})();

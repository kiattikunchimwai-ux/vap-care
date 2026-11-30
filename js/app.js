// ตัวควบคุมหลักของแอพ VAP Care
import * as S from './store.js';
import * as C from './clock.js';
import * as D from './dashboard.js';
import { icon } from './icons.js';
import * as M from './mqtt-link.js';
import { angleStatus, oralCareDue, hhmm, latestOralSlot, angleLabel } from './logic.js';

const $ = s => document.querySelector(s);
const TITLES = {
  overview: 'ภาพรวมการดูแลผู้ป่วย',
  sim: 'ตัวจำลอง 3D',
  patients: 'ข้อมูลผู้ป่วย',
  alerts: 'การแจ้งเตือน',
  settings: 'ตั้งค่า',
};

S.load();
C.initClock();
applyTheme(localGet('vapcare.theme') || 'auto');
paintIcons(document);

let page = 'overview';
let sim = null;           // โมดูล 3D (โหลดเมื่อเปิดหน้าแรกครั้ง)
const deviceStatus = {};  // id -> 'online' | 'offline'

function localGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function localSet(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }

function paintIcons(root) {
  root.querySelectorAll('[data-icon]').forEach(el => {
    if (!el.firstElementChild) el.innerHTML = icon(el.dataset.icon);
  });
}

function applyTheme(t) {
  if (t === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  localSet('vapcare.theme', t);
}

// ---------------- นำทาง ----------------
function go(p) {
  page = p;
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('active', b.dataset.page === p));
  document.querySelectorAll('.page').forEach(s => s.classList.toggle('active', s.id === 'page-' + p));
  $('#pageTitle').textContent = TITLES[p];
  if (p === 'sim') ensureSim();
  renderPage(true);
  if (location.hash !== '#' + p) { try { history.replaceState(null, '', '#' + p); } catch { /* ignore */ } }
}

function renderPage(force = false) {
  if (page === 'overview') D.renderOverview(force);
  else if (page === 'patients') D.renderPatients();
  else if (page === 'alerts') D.renderAlerts();
  else if (page === 'settings' && force) D.renderSettings(deviceStatus);
  else if (page === 'sim' && sim) sim.renderPanel();
}

async function ensureSim() {
  if (sim) { sim.resize(); return; }
  try {
    const mod = await import('./sim3d.js');
    sim = mod;
    await mod.init($('#simStage'), $('#simPanel'), { ack });
    $('#simLoading').remove();
  } catch (e) {
    console.error(e);
    $('#simLoading').textContent = 'โหลดฉาก 3D ไม่สำเร็จ (ต้องต่ออินเทอร์เน็ตครั้งแรกเพื่อโหลด Three.js)';
  }
}

// ---------------- การกระทำ ----------------
export function ack(id) {
  const b = S.getBed(id);
  if (!b || !oralCareDue(C.now(), b.oralAckAt)) return;
  S.ackOralCare(id, C.now());
  S.logEvent({ t: C.now(), bedNo: b.bedNo, type: 'oral_ack', detail: `รอบ ${hhmm(latestOralSlot(C.now()))} น.` });
  toast(`BED ${b.bedNo}: บันทึกการดูแลช่องปากแล้ว`, true);
}

document.addEventListener('click', async e => {
  unlockAudio();
  const nav = e.target.closest('#nav button');
  if (nav) return go(nav.dataset.page);
  if (e.target.closest('#bellBtn')) return go('alerts');
  if (e.target.closest('[data-close]')) return e.target.closest('dialog').close();

  const ts = e.target.closest('[data-theme-set]');
  if (ts) { applyTheme(ts.dataset.themeSet); return D.renderSettings(deviceStatus); }

  const btn = e.target.closest('[data-action]');
  if (btn) {
    const id = btn.dataset.id;
    switch (btn.dataset.action) {
      case 'add': return D.openBedForm();
      case 'edit': return D.openBedForm(id);
      case 'delete': if (await D.confirmDelete(id)) toast('ลบข้อมูลแล้ว', true); return;
      case 'view':
        S.selectBed(id);
        return $('#detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
      case 'ack': return ack(id);
      case 'reset':
        S.reset(C.now()); resetTracking(); C.resetToReal();
        toast('รีเซ็ตข้อมูลตัวอย่างแล้ว', true);
        return D.renderSettings(deviceStatus);
      case 'notif-perm':
        if ('Notification' in window) await Notification.requestPermission();
        return D.renderSettings(deviceStatus);
    }
  }
  const row = e.target.closest('[data-select]');
  if (row) S.selectBed(row.dataset.select);
});

document.addEventListener('change', e => {
  const s = e.target.closest('[data-setting]');
  if (s) S.setSetting(s.dataset.setting, s.checked);
  const did = e.target.closest('[data-device-id]');
  if (did) {
    S.updateBed(did.dataset.deviceId, { deviceId: did.value.trim() });
    D.renderSettings(deviceStatus);
  }
  const ip = e.target.closest('[data-device-ip]');
  if (ip) {
    S.updateBed(ip.dataset.deviceIp, { deviceIp: ip.value.trim() });
    D.renderSettings(deviceStatus);
  }
});

$('#searchInput').addEventListener('input', () => D.renderOverview());
$('#bedForm').addEventListener('submit', e => {
  e.preventDefault();
  if (D.submitBedForm()) { $('#bedDialog').close(); toast('บันทึกข้อมูลแล้ว', true); }
});

S.onChange((_, kind) => {
  if (kind === 'event' && page !== 'alerts') return;
  renderPage(kind === 'beds' || kind === 'select');
  if (sim && kind !== 'event') sim.sync();
});

// ---------------- แจ้งเตือน ----------------
function toast(msg, ok = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (ok ? ' ok' : '');
  el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 4000);
}

let audio = null;
function unlockAudio() {
  if (audio) return;
  try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* ignore */ }
}
function beep(times = 3) {
  if (!audio || !S.getState().settings.sound) return;
  for (let i = 0; i < times; i++) {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 1760; o.type = 'square';
    const t = audio.currentTime + i * 0.25;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.08, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    o.connect(g).connect(audio.destination);
    o.start(t); o.stop(t + 0.16);
  }
}

function sysNotify(title, body) {
  try {
    if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
      navigator.serviceWorker?.ready.then(r => r.showNotification(title, { body, icon: 'icons/icon-192.png', tag: title }))
        .catch(() => new Notification(title, { body }));
    }
  } catch { /* ignore */ }
}

// ติดตามการเปลี่ยนสถานะ (หน่วง 1.5 วินาทีเพื่อไม่บันทึกซ้ำตอนกำลังลากมุม)
let tracked = new Map();
function resetTracking() { tracked = new Map(); }

function monitor() {
  const now = C.now();
  const real = Date.now();
  for (const b of S.getState().beds) {
    const ok = angleStatus(b.angle) === 'ok';
    const due = oralCareDue(now, b.oralAckAt);
    let t = tracked.get(b.id);
    if (!t) { tracked.set(b.id, { ok, due, cand: ok, since: real }); continue; }

    if (ok !== t.cand) { t.cand = ok; t.since = real; }
    if (t.cand !== t.ok && real - t.since > 1500) {
      t.ok = t.cand;
      const a = Math.round(b.angle);
      S.logEvent({ t: now, bedNo: b.bedNo, type: t.ok ? 'angle_ok' : 'angle_bad', detail: `${a}° ${angleLabel(angleStatus(a))}` });
      if (!t.ok) {
        toast(`BED ${b.bedNo}: มุมหัวเตียง ${a}° นอกช่วง 30–45°`);
        beep(); sysNotify(`BED ${b.bedNo}: มุมหัวเตียงนอกช่วง`, `${a}° — ปรับให้อยู่ระหว่าง 30–45°`);
      }
    }
    if (due !== t.due) {
      t.due = due;
      if (due) {
        const slot = hhmm(latestOralSlot(now));
        S.logEvent({ t: now, bedNo: b.bedNo, type: 'oral_due', detail: `รอบ ${slot} น.` });
        toast(`BED ${b.bedNo}: ถึงเวลาแปรงฟัน/ล้างปากด้วย NSS (${slot} น.)`);
        beep(); sysNotify(`BED ${b.bedNo}: ถึงเวลาดูแลช่องปาก`, `แปรงฟันและทำความสะอาดด้วย NSS รอบ ${slot} น.`);
      }
    }
  }
}

function tick() {
  const now = C.now();
  const d = new Date(now);
  $('#clockText').textContent = `${d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' })} | ${hhmm(now)} น.`;
  const sp = C.getSpeed();
  $('#speedBadge').hidden = C.isLive();
  $('#speedBadge').textContent = sp === 1 ? 'เวลาจำลอง' : `เวลาจำลอง ×${sp}`;

  monitor();
  const n = D.activeAlerts(now).length;
  $('#bellDot').hidden = n === 0;
  $('#navBadge').hidden = n === 0;
  $('#navBadge').textContent = n;
  renderPage();
}
setInterval(tick, 500);
tick();

// ---------------- อุปกรณ์จริง ESP32 ----------------
const lastAckCount = {};
async function pollDevices() {
  for (const b of S.getState().beds) {
    if (!b.deviceIp) continue;
    const base = `http://${b.deviceIp}`;
    try {
      const r = await fetch(`${base}/api/state`, { signal: AbortSignal.timeout(1500), cache: 'no-store' });
      const js = await r.json();
      const prevOnline = deviceStatus[b.id] === 'online';
      deviceStatus[b.id] = 'online';
      if (typeof js.angle === 'number') S.setAngle(b.id, js.angle);
      // ปุ่มบนกล่องถูกกด → บันทึกว่าทำแล้ว
      if (lastAckCount[b.id] !== undefined && js.ackCount > lastAckCount[b.id]) ack(b.id);
      lastAckCount[b.id] = js.ackCount;
      // ส่งสถานะแจ้งเตือนช่องปากจากระบบไปให้กล่อง
      const due = oralCareDue(C.now(), S.getBed(b.id).oralAckAt) ? 1 : 0;
      if (js.oralDue !== due) await fetch(`${base}/api/oral?due=${due}`, { method: 'POST', signal: AbortSignal.timeout(1500) });
      if (!prevOnline && page === 'settings') D.renderSettings(deviceStatus);
    } catch {
      const was = deviceStatus[b.id];
      deviceStatus[b.id] = 'offline';
      if (was === 'online' && page === 'settings') D.renderSettings(deviceStatus);
    }
  }
  setTimeout(pollDevices, 1000);
}
pollDevices();
M.start(ack);
setInterval(() => { if (page === 'settings') D.renderSettingsStatus(); }, 1000);

// ---------------- PWA ----------------
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* ignore */ });
}
let installEvt = null;
const UA = navigator.userAgent;
const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
const isInApp = /Line\/|FBAN|FBAV|Instagram|MicroMessenger/i.test(UA);
const isAndroid = /Android/.test(UA);

// แถบแนะนำการติดตั้งบนมือถือ (ปิดได้ จำไว้ 3 วัน)
function installBanner(html, withBtn) {
  let hideUntil = 0;
  try { hideUntil = +localStorage.getItem('vapcare.installHide') || 0; } catch { /* ignore */ }
  if (isStandalone || Date.now() < hideUntil) return;
  let el = $('#installBanner');
  if (!el) {
    el = document.createElement('div');
    el.id = 'installBanner';
    el.className = 'install-banner';
    document.body.appendChild(el);
  }
  el.innerHTML = `<img src="icons/icon-192.png" alt=""><div class="ib-text">${html}</div>` +
    (withBtn ? '<button class="btn btn-primary" data-ib="install">ติดตั้ง</button>' : '') +
    '<button class="ib-close" data-ib="close" aria-label="ปิด">✕</button>';
  el.onclick = async e => {
    const a = e.target.closest('[data-ib]')?.dataset.ib;
    if (a === 'close') {
      el.remove();
      try { localStorage.setItem('vapcare.installHide', Date.now() + 3 * 864e5); } catch { /* ignore */ }
    } else if (a === 'install' && installEvt) {
      installEvt.prompt();
      const r = await installEvt.userChoice;
      installEvt = null;
      if (r.outcome === 'accepted') el.remove();
    }
  };
}

if (!isStandalone) {
  if (isInApp) {
    installBanner('<b>เปิดใน Chrome / Safari ก่อน</b><br>แตะ <b>⋯</b> หรือ <b>⋮</b> มุมขวา แล้วเลือก <b>“เปิดในเบราว์เซอร์”</b> จึงจะติดตั้งแอพได้');
  } else if (isIOS) {
    installBanner('<b>ติดตั้ง VAP Care บน iPhone</b><br>แตะปุ่มแชร์ <b>⬆︎</b> ด้านล่าง → เลื่อนหา <b>“เพิ่มไปยังหน้าจอโฮม”</b> → <b>เพิ่ม</b>');
  } else if (isAndroid) {
    // ถ้า Chrome ยังไม่พร้อมติดตั้ง ให้บอกวิธีผ่านเมนู
    setTimeout(() => { if (!installEvt) installBanner('<b>ติดตั้ง VAP Care</b><br>แตะ <b>⋮</b> มุมขวาบน → <b>“ติดตั้งแอป”</b> หรือ <b>“เพิ่มลงในหน้าจอหลัก”</b>'); }, 4000);
  }
}

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installEvt = e;
  $('#installBtn').hidden = false;
  if (isAndroid) installBanner('<b>ติดตั้ง VAP Care</b><br>ใช้เหมือนแอพทั่วไป มีไอคอนบนหน้าจอ', true);
});
window.addEventListener('appinstalled', () => { $('#installBanner')?.remove(); $('#installBtn').hidden = true; });
$('#installBtn').addEventListener('click', async () => {
  if (!installEvt) return;
  installEvt.prompt();
  await installEvt.userChoice;
  installEvt = null;
  $('#installBtn').hidden = true;
});

const start = location.hash.slice(1);
go(TITLES[start] ? start : 'overview');
window.addEventListener('hashchange', () => {
  const h = location.hash.slice(1);
  if (TITLES[h] && h !== page) go(h);
});

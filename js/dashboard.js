// หน้า Dashboard: ภาพรวม, ข้อมูลผู้ป่วย, การแจ้งเตือน, ตั้งค่า
import * as S from './store.js';
import * as C from './clock.js';
import { angleStatus, angleLabel, oralCareDue, latestOralSlot, nextOralSlot, hhmm, thaiDate, etTubeDays } from './logic.js';
import { icon } from './icons.js';
import * as M from './mqtt-link.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function bedView(bed, now) {
  const angle = Math.round(bed.angle);
  const st = angleStatus(angle);
  const due = oralCareDue(now, bed.oralAckAt);
  return { ...bed, angleR: angle, st, ok: st === 'ok', due, slot: latestOralSlot(now) };
}

// ---------------- ภาพรวม ----------------
let lastKey = '';
export function renderOverview(force = false) {
  const now = C.now();
  const st = S.getState();
  const q = ($('#searchInput').value || '').trim().toLowerCase();
  const views = st.beds.map(b => bedView(b, now));
  const key = JSON.stringify([views.map(v => [v.id, v.bedNo, v.name, v.age, v.diagnosis, v.comorbidities, v.etTubeDate, v.angleR, v.due, v.oralAckAt]), st.selectedId, q, Math.floor(now / 60000)]);
  if (!force && key === lastKey) return;
  lastKey = key;

  const okN = views.filter(v => v.ok).length;
  const dueN = views.filter(v => v.due).length;
  $('#stats').innerHTML = [
    ['blue', 'bed', 'เตียงที่ติดตาม', views.length],
    ['green', 'gauge', 'มุมอยู่ในช่วง', okN],
    ['red', 'alert', 'มุมนอกช่วง', views.length - okN],
    ['pink', 'brush', 'รอดูแลช่องปาก', dueN],
  ].map(([c, i, l, n]) => `<div class="stat ${c}"><span class="s-ic">${icon(i)}</span><div><div class="s-label">${l}</div><div class="s-val">${n}</div></div></div>`).join('');

  const shown = views.filter(v => !q || v.name.toLowerCase().includes(q) || v.bedNo.toLowerCase().includes(q) || `bed ${v.bedNo}`.includes(q));
  $('#bedTable').innerHTML =
    `<div class="row head"><span>เตียง</span><span>ชื่อผู้ป่วย</span><span>มุมหัวเตียง</span><span>สถานะมุม</span><span>ดูแลช่องปาก</span><span>จัดการ</span></div>` +
    (shown.length ? shown.map(v => `
      <div class="row ${v.id === st.selectedId ? 'selected' : ''}" data-select="${v.id}">
        <span class="cell-bed">${icon('bed')}BED ${esc(v.bedNo)}</span>
        <span class="cell-name">${esc(v.name)}</span>
        <span class="pill angle ${v.ok ? 'ok' : 'bad blink-box'}">${v.angleR}°</span>
        <span class="status ${v.ok ? 'ok' : 'bad blink'}">${icon(v.ok ? 'check' : 'alert')}${angleLabel(v.st)}</span>
        <span class="oral ${v.due ? 'due blink' : 'done'}">${v.due ? icon('bell') + 'ถึงเวลา ' + hhmm(v.slot) : icon('check') + 'ทำแล้ว ' + hhmm(v.oralAckAt)}</span>
        <span class="actions">
          <button class="btn sq blue" data-action="view" data-id="${v.id}" title="ดู">${icon('eye')}</button>
          <button class="btn sq blue" data-action="edit" data-id="${v.id}" title="แก้ไข">${icon('pencil')}</button>
          <button class="btn sq red" data-action="delete" data-id="${v.id}" title="ลบ">${icon('trash')}</button>
        </span>
      </div>`).join('') : `<div class="empty">${views.length ? 'ไม่พบเตียงที่ค้นหา' : 'ยังไม่มีเตียง — กด “เพิ่มเตียง”'}</div>`);

  const sel = views.find(v => v.id === st.selectedId);
  $('#detail').innerHTML = sel ? detailCards(sel, now) : '';
}

function bedFigure(angle, ok) {
  // ภาพเตียงแบบเส้น: ช่วงหัวเตียงยกตามมุมจริง + เส้นโค้งบอกมุม
  const a = Math.min(80, Math.max(0, angle)) * Math.PI / 180;
  const hx = 78, hy = 118, L = 66;
  const P = (d, h = 0) => [hx - d * Math.cos(a) + h * Math.sin(a), hy - d * Math.sin(a) - h * Math.cos(a)];
  const [ex, ey] = P(L);
  const col = ok ? '#1f9d94' : '#e03131';
  const r = 44, ax = hx - r * Math.cos(a), ay = hy - r * Math.sin(a);
  const [bx, by] = P(52, 14);   // ศีรษะผู้ป่วย
  const [tx, ty] = P(20, 9);    // ลำตัว
  const la = (angle / 2) * Math.PI / 180, lr = r + 26;
  const f = n => n.toFixed(1);
  return `<svg class="bedfig" viewBox="0 0 200 175" aria-label="มุมหัวเตียง ${angle} องศา">
    <path d="M${hx - r - 6} ${hy} H${hx}" stroke="#9fb3c8" stroke-width="2" stroke-dasharray="4 4"/>
    <path d="M${hx - r} ${hy} A${r} ${r} 0 0 1 ${f(ax)} ${f(ay)}" stroke="${col}" stroke-width="3" fill="none" stroke-dasharray="5 4"/>
    <g stroke="#5b8fd6" stroke-width="7" stroke-linecap="round" fill="none">
      <path d="M${hx} ${hy} L190 ${hy}"/><path d="M${hx} ${hy} L${f(ex)} ${f(ey)}"/>
      <path d="M12 ${hy + 22} H190 M30 ${hy + 22} v20 M175 ${hy + 22} v20 M${hx} ${hy} v22 M186 ${hy} v22"/>
    </g>
    <circle cx="30" cy="${hy + 46}" r="7" fill="#5b8fd6"/><circle cx="175" cy="${hy + 46}" r="7" fill="#5b8fd6"/>
    <rect x="${hx}" y="${hy - 15}" width="104" height="11" rx="5.5" fill="#8fd3cf"/>
    <line x1="${hx}" y1="${hy - 9}" x2="${f(tx)}" y2="${f(ty)}" stroke="#8fd3cf" stroke-width="13" stroke-linecap="round"/>
    <circle cx="${f(bx)}" cy="${f(by)}" r="11" fill="#8fd3cf"/>
    <text x="${f(Math.max(2, hx - lr * Math.cos(la) - 16))}" y="${f(hy - lr * Math.sin(la) + 6)}" font-size="20" font-weight="700" fill="${col}" font-family="Prompt, sans-serif">${angle}°</text>
  </svg>`;
}

function detailCards(v, now) {
  const days = etTubeDays(v.etTubeDate, now);
  const etDate = v.etTubeDate ? new Date(v.etTubeDate + 'T00:00').toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '-';
  return `
  <div class="card">
    <div class="card-head">${icon('user')}ข้อมูลผู้ป่วย • BED ${esc(v.bedNo)}</div>
    <div class="kv"><b>ชื่อ:</b><span>${esc(v.name)}</span></div>
    <div class="kv"><b>อายุ:</b><span>${esc(v.age)} ปี</span></div>
    <div class="kv"><b>ข้อวินิจฉัย:</b><span>${esc(v.diagnosis) || '-'}</span></div>
    <div class="kv"><b>โรคประจำตัว:</b><span>${esc(v.comorbidities) || '-'}</span></div>
    <div class="kv"><b>วันที่เริ่มใส่ ET tube:</b><span>${etDate}${days ? ` <small>(วันที่ ${days})</small>` : ''}</span></div>
    <div class="card-foot">
      <button class="btn btn-ghost" data-action="edit" data-id="${v.id}">${icon('pencil')}แก้ไขข้อมูล</button>
      <button class="btn btn-ghost-red sq" data-action="delete" data-id="${v.id}" title="ลบ">${icon('trash')}</button>
    </div>
  </div>
  <div class="card">
    <div class="card-head">${icon('bed')}มุมหัวเตียงปัจจุบัน</div>
    <div class="angle-view">
      ${bedFigure(v.angleR, v.ok)}
      <div class="angle-big">
        <div class="num ${v.ok ? 'ok' : 'bad'}">${v.angleR}°</div>
        <div class="badge ${v.ok ? 'ok' : 'bad blink'}">${icon(v.ok ? 'check' : 'alert')}${v.ok ? 'อยู่ในช่วง 30–45°' : angleLabel(v.st)}</div>
        <small>อัปเดตล่าสุด ${hhmm(now)} น.</small>
      </div>
    </div>
  </div>
  <div class="card">
    <div class="card-head">${icon('brush')}แจ้งเตือนดูแลช่องปาก</div>
    <div class="oral-card">
      <div class="oral-title">${icon('brush')}<span>แปรงฟันและทำความสะอาด<br>ช่องปากด้วย NSS</span></div>
      <div class="sched">06:00 / 18:00 น. • ทุก 12 ชั่วโมง</div>
      ${v.due
        ? `<div class="oral-state due">${icon('bell', 'blink-ic')}ถึงเวลาดูแลรอบ ${hhmm(v.slot)} น.</div>`
        : `<div class="oral-state done">${icon('check')}ทำแล้ว ${hhmm(v.oralAckAt)} น. • รอบถัดไป ${hhmm(nextOralSlot(now))} น.</div>`}
      <button class="btn btn-primary btn-block" data-action="ack" data-id="${v.id}" ${v.due ? '' : 'disabled'}>บันทึกว่าทำแล้ว / ปิดแจ้งเตือน</button>
      <small>ปิดเฉพาะการเตือนช่องปาก ไม่ปิดการเตือนมุมเตียง</small>
    </div>
  </div>`;
}

// ---------------- ข้อมูลผู้ป่วย ----------------
export function renderPatients() {
  const now = C.now();
  const views = S.getState().beds.map(b => bedView(b, now));
  $('#patientGrid').innerHTML = views.length ? views.map(v => {
    const days = etTubeDays(v.etTubeDate, now);
    return `<div class="p-card ${v.ok && !v.due ? '' : 'bad'}">
      <div class="p-card-top"><span class="cell-bed">${icon('bed')}BED ${esc(v.bedNo)}</span>
        <span class="actions"><button class="btn sq blue" data-action="edit" data-id="${v.id}" title="แก้ไข">${icon('pencil')}</button><button class="btn sq red" data-action="delete" data-id="${v.id}" title="ลบ">${icon('trash')}</button></span></div>
      <div class="kv"><b>ชื่อ</b><span>${esc(v.name)}</span></div>
      <div class="kv"><b>อายุ</b><span>${esc(v.age)} ปี</span></div>
      <div class="kv"><b>ข้อวินิจฉัย</b><span>${esc(v.diagnosis) || '-'}</span></div>
      <div class="kv"><b>โรคประจำตัว</b><span>${esc(v.comorbidities) || '-'}</span></div>
      <div class="kv"><b>เริ่มใส่ ET tube</b><span>${v.etTubeDate ? thaiDate(new Date(v.etTubeDate + 'T00:00').getTime()) : '-'}${days ? ` (วันที่ ${days})` : ''}</span></div>
      <div class="kv"><b>มุม / ช่องปาก</b><span><span class="tag ${v.ok ? 'green' : 'red'}">${v.angleR}° ${angleLabel(v.st)}</span> <span class="tag ${v.due ? 'red' : 'green'}">${v.due ? 'ถึงเวลาดูแล' : 'ทำแล้ว'}</span></span></div>
    </div>`;
  }).join('') : `<div class="empty">ยังไม่มีเตียง</div>`;
}

// ---------------- การแจ้งเตือน ----------------
const EV = {
  angle_bad: ['red', 'มุมหัวเตียงนอกช่วง'],
  angle_ok: ['green', 'ปรับมุมเข้าช่วงแล้ว'],
  oral_due: ['red', 'ถึงเวลาดูแลช่องปาก'],
  oral_ack: ['green', 'ดูแลช่องปากแล้ว'],
};

export function activeAlerts(now = C.now()) {
  const out = [];
  for (const b of S.getState().beds) {
    const v = bedView(b, now);
    if (!v.ok) out.push({ kind: 'angle', v, text: `มุมหัวเตียง ${v.angleR}° (${angleLabel(v.st)})` });
    if (v.due) out.push({ kind: 'oral', v, text: `ถึงเวลาแปรงฟัน/ล้างปากด้วย NSS รอบ ${hhmm(v.slot)} น.` });
  }
  return out;
}

export function renderAlerts() {
  const al = activeAlerts();
  $('#activeAlerts').innerHTML = al.length ? al.map(a => `
    <div class="alert-item">${icon(a.kind === 'angle' ? 'alert' : 'bell', 'blink-ic')}
      <div class="grow"><b>BED ${esc(a.v.bedNo)} • ${esc(a.v.name)}</b><small>${a.text}</small></div>
      ${a.kind === 'oral' ? `<button class="btn btn-primary sm" data-action="ack" data-id="${a.v.id}">ทำแล้ว / ปิดเตือน</button>` : `<span class="tag red">ปรับมุมเตียงเพื่อปิดเตือน</span>`}
    </div>`).join('') : `<div class="empty">${icon('check')} ไม่มีการแจ้งเตือนค้าง</div>`;

  const ev = S.getState().events.slice(0, 100);
  $('#eventLog').innerHTML = ev.length ? `<table class="log"><thead><tr><th>เวลา (จำลอง)</th><th>เตียง</th><th>รายละเอียด</th><th>เหตุการณ์</th></tr></thead><tbody>${ev.map(e => {
    const [c, l] = EV[e.type] || ['green', e.type];
    return `<tr><td>${thaiDate(e.t)} ${hhmm(e.t)}</td><td>BED ${esc(e.bedNo)}</td><td>${esc(e.detail || '')}</td><td><span class="tag ${c}">${l}</span></td></tr>`;
  }).join('')}</tbody></table>` : `<div class="empty">ยังไม่มีประวัติ</div>`;
}

// ---------------- ตั้งค่า ----------------
export function renderSettings(deviceStatus = {}) {
  const st = S.getState();
  const theme = document.documentElement.dataset.theme || 'auto';
  $('#settingsPanel').innerHTML = `
    <div class="panel-head"><h2>${icon('settings', '')}ตั้งค่า</h2></div>
    <div class="set-row"><div><b>เสียงแจ้งเตือน</b><p>มีเสียงบี๊ปเมื่อมีการแจ้งเตือนใหม่</p></div>
      <label class="switch"><input type="checkbox" data-setting="sound" ${st.settings.sound ? 'checked' : ''}><span></span></label></div>
    <div class="set-row"><div><b>แจ้งเตือนบนมือถือ/เบราว์เซอร์</b><p>แสดง notification ของระบบเมื่อมีการแจ้งเตือนใหม่</p></div>
      <button class="btn btn-ghost sm" data-action="notif-perm">${'Notification' in window && Notification.permission === 'granted' ? 'อนุญาตแล้ว' : 'ขออนุญาต'}</button></div>
    <div class="set-row"><div><b>ธีม</b><p>สว่าง / มืด / ตามเครื่อง</p></div>
      <div class="seg" style="min-width:240px">${[['auto', 'ตามเครื่อง'], ['light', 'สว่าง'], ['dark', 'มืด']].map(([k, l]) => `<button data-theme-set="${k}" class="${theme === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="set-row" style="display:block"><div><b>เชื่อมต่อกล่องเซ็นเซอร์ผ่านอินเทอร์เน็ต (MQTT) — ใช้กับ Wokwi และ ESP32 จริง</b>
      <p>ใส่ “รหัสอุปกรณ์” ให้ตรงกับ <code>DEVICE_ID</code> ในเฟิร์มแวร์ (ค่าเริ่มต้นของ BED 01 คือ <code>poy-bed01-7k3q</code>) • broker: ${M.brokerUrl} • สถานะ broker: <span id="mqttBroker"></span></p></div>
      ${st.beds.map(b => `<div class="dev-row" style="margin-top:8px"><b style="min-width:80px">BED ${esc(b.bedNo)}</b>
        <input data-device-id="${b.id}" placeholder="รหัสอุปกรณ์ เช่น poy-bed01-7k3q" value="${esc(b.deviceId || '')}" style="width:220px">
        <span class="dev-state" data-mqtt-state="${b.id}"></span></div>`).join('')}
    </div>
    <div class="set-row" style="display:block"><div><b>เชื่อมต่อในวง WiFi เดียวกัน (ทางเลือก)</b><p>ใส่ IP ของกล่องเซ็นเซอร์ (เห็นบนจอ OLED ตอนเปิดเครื่อง) เพื่อรับค่ามุมจริง — มือถือ/คอมต้องอยู่ WiFi เดียวกับอุปกรณ์ และเปิดหน้านี้ผ่าน http:// (ไม่ใช่ https)</p></div>
      ${st.beds.map(b => `<div class="dev-row" style="margin-top:8px"><b style="min-width:80px">BED ${esc(b.bedNo)}</b>
        <input data-device-ip="${b.id}" placeholder="เช่น 192.168.1.50" value="${esc(b.deviceIp || '')}" inputmode="decimal">
        <span class="dev-state" style="color:${deviceStatus[b.id] === 'online' ? 'var(--green)' : 'var(--muted)'}">${b.deviceIp ? (deviceStatus[b.id] === 'online' ? '● ออนไลน์' : '○ ยังไม่เชื่อมต่อ') : 'ใช้ตัวจำลอง'}</span></div>`).join('')}
    </div>
    <div class="set-row"><div><b>รีเซ็ตข้อมูลตัวอย่าง</b><p>ลบข้อมูลทั้งหมดและกลับไปใช้ 4 เตียงตัวอย่าง</p></div>
      <button class="btn btn-ghost-red sm" data-action="reset">${icon('refresh')}รีเซ็ต</button></div>`;
}

export function renderSettingsStatus() {
  const br = document.getElementById('mqttBroker');
  if (!br) return;
  br.innerHTML = M.isConnected() ? '<b style="color:var(--green)">เชื่อมต่อแล้ว</b>' : 'กำลังเชื่อมต่อ…';
  document.querySelectorAll('[data-mqtt-state]').forEach(el => {
    const b = S.getBed(el.dataset.mqttState);
    if (!b?.deviceId) { el.textContent = 'ไม่ได้ผูกกล่อง'; el.style.color = 'var(--muted)'; return; }
    const on = M.deviceOnline(b.id);
    el.textContent = on ? '● กล่องออนไลน์' : '○ รอสัญญาณจากกล่อง';
    el.style.color = on ? 'var(--green)' : 'var(--muted)';
  });
}

// ---------------- ฟอร์ม ----------------
let editingId = null;
export function openBedForm(id = null) {
  editingId = id;
  const f = $('#bedForm');
  f.reset();
  $('#formErr').hidden = true;
  $('#bedDialogTitle').textContent = id ? 'แก้ไขข้อมูลผู้ป่วย' : 'เพิ่มเตียง';
  if (id) {
    const b = S.getBed(id);
    for (const k of ['bedNo', 'name', 'age', 'diagnosis', 'comorbidities', 'etTubeDate']) f.elements[k].value = b[k] ?? '';
  } else {
    const d = new Date(C.now());
    f.elements.etTubeDate.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const nums = S.getState().beds.map(b => parseInt(b.bedNo, 10)).filter(n => !isNaN(n));
    f.elements.bedNo.value = String((nums.length ? Math.max(...nums) : 0) + 1).padStart(2, '0');
  }
  $('#bedDialog').showModal();
}

export function submitBedForm() {
  const f = $('#bedForm');
  const data = Object.fromEntries(new FormData(f));
  data.bedNo = data.bedNo.trim();
  data.name = data.name.trim();
  data.age = Number(data.age);
  const dup = S.getState().beds.find(b => b.bedNo === data.bedNo && b.id !== editingId);
  if (dup) {
    $('#formErr').textContent = `เลขเตียง ${data.bedNo} มีอยู่แล้ว`;
    $('#formErr').hidden = false;
    return false;
  }
  if (editingId) S.updateBed(editingId, data);
  else S.addBed(data, C.now());
  return true;
}

export async function confirmDelete(id) {
  const b = S.getBed(id);
  if (!b) return false;
  const dlg = $('#confirmDialog');
  $('#confirmText').innerHTML = `ลบ <b>BED ${esc(b.bedNo)} • ${esc(b.name)}</b> และข้อมูลทั้งหมดของเตียงนี้?`;
  dlg.returnValue = '';
  dlg.showModal();
  await new Promise(r => dlg.addEventListener('close', r, { once: true }));
  if (dlg.returnValue === 'yes') { S.deleteBed(id); return true; }
  return false;
}

// เชื่อมกล่องเซ็นเซอร์ (Wokwi หรือ ESP32 จริง) ↔ Dashboard/ตัวจำลอง 3D ผ่าน MQTT
//   กล่อง → แอพ : vapcare/<deviceId>/state  {"angle":35.2,"oralDue":0,"ackCount":3,"sim":1}
//   แอพ → กล่อง : vapcare/<deviceId>/cmd    "oral=1|0", "angle=35"
// ใช้ broker สาธารณะฟรี — ใช้กับข้อมูลสมมติเท่านั้น
import * as S from './store.js';
import * as C from './clock.js';
import { oralCareDue } from './logic.js';

const BROKER = 'wss://broker.hivemq.com:8884/mqtt';
const LIB = 'https://cdn.jsdelivr.net/npm/mqtt@5.10.1/dist/mqtt.esm.js';

let client = null;
let connecting = false;
let onAck = () => {};
const subs = new Set();
const info = {};          // bedId -> { lastSeen, ackCount, sim, deviceAngle }
const lastLocal = {};     // bedId -> เวลาที่ผู้ใช้ปรับมุมในแอพล่าสุด
const lastSentAngle = {};
const lastSentOral = {};

export const brokerUrl = BROKER;
export const isConnected = () => !!client?.connected;
export function deviceOnline(bedId) {
  const i = info[bedId];
  return !!i && Date.now() - i.lastSeen < 8000;
}
export const deviceInfo = bedId => info[bedId];

const linked = () => S.getState().beds.filter(b => b.deviceId);
const topic = (id, k) => `vapcare/${id}/${k}`;

async function ensureClient() {
  if (client || connecting || !linked().length) return;
  connecting = true;
  try {
    const mod = await import(LIB);
    const mqtt = mod.default || mod;
    client = mqtt.connect(BROKER, { clientId: 'vapcare-web-' + Math.random().toString(16).slice(2, 10), reconnectPeriod: 3000 });
    client.on('connect', () => { subs.clear(); syncSubs(); });
    client.on('message', onMessage);
  } catch (e) {
    console.warn('MQTT ใช้งานไม่ได้', e);
  } finally {
    connecting = false;
  }
}

function syncSubs() {
  if (!client?.connected) return;
  const want = new Set(linked().map(b => topic(b.deviceId, 'state')));
  for (const t of want) if (!subs.has(t)) { client.subscribe(t); subs.add(t); }
  for (const t of [...subs]) if (!want.has(t)) { client.unsubscribe(t); subs.delete(t); }
}

function send(deviceId, msg) {
  if (client?.connected) client.publish(topic(deviceId, 'cmd'), msg);
}

function onMessage(t, payload) {
  const devId = t.split('/')[1];
  const bed = S.getState().beds.find(b => b.deviceId === devId);
  if (!bed) return;
  let js;
  try { js = JSON.parse(payload.toString()); } catch { return; }
  const prev = info[bed.id];
  info[bed.id] = { lastSeen: Date.now(), ackCount: js.ackCount, sim: js.sim, deviceAngle: js.angle };

  // มุมจากกล่อง → แอพ (ถ้าผู้ใช้ไม่ได้กำลังลากในแอพ)
  if (typeof js.angle === 'number' && Date.now() - (lastLocal[bed.id] || 0) > 2000) {
    const a = Math.round(js.angle);
    if (a !== Math.round(bed.angle)) {
      lastSentAngle[bed.id] = a;            // ไม่ต้องส่งค่านี้กลับไปที่กล่องอีก
      S.setAngle(bed.id, a);
    }
  }
  // ปุ่มบนกล่องถูกกด → บันทึกว่าดูแลช่องปากแล้ว
  if (prev && js.ackCount > prev.ackCount) onAck(bed.id);
  // ส่งสถานะเตือนช่องปากของระบบไปให้กล่อง ถ้ายังไม่ตรงกัน
  const due = oralCareDue(C.now(), S.getBed(bed.id).oralAckAt) ? 1 : 0;
  if (js.oralDue !== due) { send(bed.deviceId, `oral=${due}`); lastSentOral[bed.id] = due; }
}

// ผู้ใช้ปรับมุมในตัวจำลอง 3D / Dashboard → ส่งไปที่กล่อง
let angleTimer = null;
function onStore(_, kind) {
  if (kind === 'beds') { ensureClient(); syncSubs(); }
  if (kind !== 'angle' || !client?.connected) return;
  clearTimeout(angleTimer);
  angleTimer = setTimeout(() => {
    for (const b of linked()) {
      const a = Math.round(b.angle);
      if (lastSentAngle[b.id] === a) continue;
      lastSentAngle[b.id] = a;
      lastLocal[b.id] = Date.now();
      send(b.deviceId, `angle=${a}`);
    }
  }, 80);
}

// ส่งสถานะเตือนช่องปากซ้ำทุก 2 วินาที (กล่องจะกลับไปใช้ตารางของตัวเองถ้าไม่ได้ยินจากแอพ 30 วินาที)
function heartbeat() {
  ensureClient();
  if (client?.connected) {
    for (const b of linked()) {
      const due = oralCareDue(C.now(), b.oralAckAt) ? 1 : 0;
      send(b.deviceId, `oral=${due}`);
      lastSentOral[b.id] = due;
      // กล่องกำลังใช้มุมจาก 3D → ส่งซ้ำเป็น keepalive (ถ้ามีคนขยับเซ็นเซอร์จริง กล่องจะออกจากโหมดนี้เอง)
      if (info[b.id]?.sim === 1 && deviceOnline(b.id)) send(b.deviceId, `angle=${Math.round(b.angle)}`);
    }
  }
}

export function start(ackHandler) {
  onAck = ackHandler;
  S.onChange(onStore);
  // เมื่อกดบันทึกในแอพ ให้ไฟบนกล่องดับทันที
  S.onChange((_, kind) => {
    if (kind !== 'oral' || !client?.connected) return;
    for (const b of linked()) {
      const due = oralCareDue(C.now(), b.oralAckAt) ? 1 : 0;
      if (lastSentOral[b.id] !== due) { send(b.deviceId, `oral=${due}`); lastSentOral[b.id] = due; }
    }
  });
  ensureClient();
  setInterval(heartbeat, 2000);
}

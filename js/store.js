// ชั้นข้อมูล (เฟสนี้เก็บใน localStorage) — ภายหลังสลับเป็น Firebase / รับค่าจาก ESP32 ได้โดยแก้ไฟล์นี้ที่เดียว
import { latestOralSlot } from './logic.js';

const KEY = 'vapcare.v1';
export const DEFAULT_DEVICE_ID = 'poy-bed01-7k3q';   // ต้องตรงกับ DEVICE_ID ในเฟิร์มแวร์
const listeners = new Set();
let state = null;

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

function todayISO(offsetDays = 0, now = Date.now()) {
  const d = new Date(now);
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function demoState(now = Date.now()) {
  const slot = latestOralSlot(now);
  const done = slot + 5 * 60000;          // ทำแล้วหลังถึงรอบ 5 นาที
  const missed = slot - 12 * 3600000 + 5 * 60000; // ทำรอบก่อน แต่ยังไม่ทำรอบนี้
  const mk = (bedNo, name, age, diagnosis, comorbidities, etDays, angle, oralAckAt) => ({
    id: uid(), bedNo, name, age, diagnosis, comorbidities,
    etTubeDate: todayISO(-etDays, now), angle, oralAckAt,
  });
  return {
    beds: [
      mk('01', 'ผู้ป่วยตัวอย่าง 01', 65, 'ภาวะหายใจล้มเหลว', 'เบาหวาน', 0, 35, missed),
      mk('02', 'ผู้ป่วยตัวอย่าง 02', 72, 'ปอดอักเสบ', 'ความดันโลหิตสูง', 3, 25, done),
      mk('03', 'ผู้ป่วยตัวอย่าง 03', 58, 'หลังผ่าตัดช่องท้อง', 'ไตวายเรื้อรัง', 5, 50, missed),
      mk('04', 'ผู้ป่วยตัวอย่าง 04', 80, 'หัวใจล้มเหลว', 'เบาหวาน, ไขมันในเลือดสูง', 2, 40, done + 3 * 60000),
    ],
    events: [],
    selectedId: null,
    settings: { sound: true, noise: true },
    clock: null,
  };
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) state = JSON.parse(raw);
  } catch { /* storage ใช้ไม่ได้ ใช้ข้อมูลตัวอย่างแทน */ }
  if (!state || !Array.isArray(state.beds)) state = demoState();
  state.settings ??= { sound: true, noise: true };
  state.events ??= [];
  if (!state.mqttInit) {   // ผูก BED 01 กับกล่องใน Wokwi ให้อัตโนมัติ (ครั้งแรก)
    const b1 = state.beds.find(b => b.bedNo === '01');
    if (b1 && !b1.deviceId) b1.deviceId = DEFAULT_DEVICE_ID;
    state.mqttInit = true;
  }
  if (!state.selectedId || !state.beds.some(b => b.id === state.selectedId)) {
    state.selectedId = state.beds[0]?.id ?? null;
  }
  return state;
}

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore */ }
  }, 150);
}

function emit(kind) {
  persist();
  for (const fn of listeners) fn(state, kind);
}

export const getState = () => state;
export const onChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };

export const getBed = id => state.beds.find(b => b.id === id);
export const selectedBed = () => getBed(state.selectedId);

export function selectBed(id) {
  state.selectedId = id;
  emit('select');
}

export function addBed(data, now) {
  const bed = { id: uid(), angle: 30, oralAckAt: now, ...data };
  state.beds.push(bed);
  state.beds.sort((a, b) => a.bedNo.localeCompare(b.bedNo, 'th', { numeric: true }));
  state.selectedId = bed.id;
  emit('beds');
  return bed;
}

export function updateBed(id, data) {
  Object.assign(getBed(id), data);
  state.beds.sort((a, b) => a.bedNo.localeCompare(b.bedNo, 'th', { numeric: true }));
  emit('beds');
}

export function deleteBed(id) {
  state.beds = state.beds.filter(b => b.id !== id);
  if (state.selectedId === id) state.selectedId = state.beds[0]?.id ?? null;
  emit('beds');
}

/** รับค่ามุมจากเซ็นเซอร์ (ตัวจำลอง / ESP32 ในอนาคต) */
export function setAngle(id, angle, silent = false) {
  const bed = getBed(id);
  if (!bed) return;
  bed.angle = Math.max(0, Math.min(80, angle));
  if (!silent) emit('angle');
}

export function ackOralCare(id, now) {
  const bed = getBed(id);
  if (!bed) return;
  bed.oralAckAt = now;
  emit('oral');
}

export function logEvent(ev) {
  state.events.unshift(ev);
  if (state.events.length > 300) state.events.length = 300;
  emit('event');
}

export function setSetting(k, v) {
  state.settings[k] = v;
  emit('settings');
}

export function setClock(clock) {
  state.clock = clock;
  persist();
}

export function reset(now) {
  state = demoState(now);
  state.selectedId = state.beds[0].id;
  state.beds[0].deviceId = DEFAULT_DEVICE_ID;
  state.mqttInit = true;
  emit('beds');
}

/** แจ้งทุกฟังก์ชันที่ฟังอยู่ (ใช้หลังแก้มุมแบบ silent) */
export const notify = kind => emit(kind);

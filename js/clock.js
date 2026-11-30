// นาฬิกาจำลอง: เร่งเวลา/กระโดดเวลาได้ เพื่อเดโมการแจ้งเตือน 06:00 / 18:00
import { setClock, getState } from './store.js';

let baseSim = Date.now();
let baseReal = Date.now();
let speed = 1;

export function initClock() {
  const c = getState().clock;
  if (c && typeof c.baseSim === 'number') {
    // เวลาจำลองเดินต่อจากที่ค้างไว้
    baseSim = c.baseSim + (Date.now() - c.baseReal) * (c.speed || 1);
    baseReal = Date.now();
    speed = c.speed || 1;
    save();
  }
}

function save() {
  setClock({ baseSim, baseReal, speed });
}

export const now = () => baseSim + (Date.now() - baseReal) * speed;
export const getSpeed = () => speed;
export const isLive = () => speed === 1 && Math.abs(now() - Date.now()) < 2000;

export function setSpeed(s) {
  baseSim = now();
  baseReal = Date.now();
  speed = s;
  save();
}

/** กระโดดไปเวลา hh:mm ของวันจำลองปัจจุบัน (ถ้าเลยมาแล้วไปวันถัดไป) */
export function jumpTo(h, m) {
  const cur = new Date(now());
  const t = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate(), h, m, 0, 0);
  if (t.getTime() <= cur.getTime()) t.setDate(t.getDate() + 1);
  baseSim = t.getTime();
  baseReal = Date.now();
  save();
}

export function resetToReal() {
  baseSim = Date.now();
  baseReal = Date.now();
  speed = 1;
  save();
}

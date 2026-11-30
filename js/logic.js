// กฎกลางของระบบ VAP — ใช้ร่วมกันทั้งตัวจำลอง 3D, Dashboard และ (อนาคต) เฟิร์มแวร์ ESP32
export const ANGLE_MIN = 30;
export const ANGLE_MAX = 45;
export const ORAL_CARE_HOURS = [6, 18]; // 06:00 และ 18:00 น.

/** สถานะมุมหัวเตียง: 'ok' | 'low' | 'high' */
export function angleStatus(deg) {
  const d = Math.round(deg);
  if (d < ANGLE_MIN) return 'low';
  if (d > ANGLE_MAX) return 'high';
  return 'ok';
}

export function angleLabel(status) {
  return status === 'ok' ? 'อยู่ในช่วง'
    : status === 'low' ? `ต่ำกว่า ${ANGLE_MIN}°`
    : `มากกว่า ${ANGLE_MAX}°`;
}

/** รอบดูแลช่องปากล่าสุดที่ผ่านมาแล้ว (ms) ณ เวลา now */
export function latestOralSlot(now) {
  const d = new Date(now);
  const candidates = [];
  for (const dayOffset of [0, -1]) {
    for (const h of ORAL_CARE_HOURS) {
      const c = new Date(d.getFullYear(), d.getMonth(), d.getDate() + dayOffset, h, 0, 0, 0);
      if (c.getTime() <= now) candidates.push(c.getTime());
    }
  }
  return Math.max(...candidates);
}

/** รอบถัดไป (ms) */
export function nextOralSlot(now) {
  return latestOralSlot(now) + 12 * 3600 * 1000;
}

/** ถึงเวลาดูแลช่องปากแล้วแต่ยังไม่กดบันทึก? */
export function oralCareDue(now, lastAck) {
  return (lastAck ?? 0) < latestOralSlot(now);
}

export function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function thaiDate(ms) {
  return new Date(ms).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** จำนวนวันที่ใส่ ET tube (นับวันแรกเป็นวันที่ 1) */
export function etTubeDays(etTubeDate, now) {
  if (!etTubeDate) return null;
  const [y, m, d] = etTubeDate.split('-').map(Number);
  const start = new Date(y, m - 1, d).getTime();
  const n = new Date(now);
  const today = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
  const days = Math.floor((today - start) / 86400000) + 1;
  return days > 0 ? days : 0;
}

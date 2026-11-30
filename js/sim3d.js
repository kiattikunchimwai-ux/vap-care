// ตัวจำลอง 3D: เตียงผู้ป่วย + กล่องเซ็นเซอร์วัดมุม (จำลอง ESP32 + MPU6050 + OLED + LED)
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import * as S from './store.js';
import * as C from './clock.js';
import { angleStatus, angleLabel, oralCareDue, latestOralSlot, nextOralSlot, hhmm, ANGLE_MIN, ANGLE_MAX } from './logic.js';
import { icon } from './icons.js';
import * as M from './mqtt-link.js';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const D2R = Math.PI / 180;
const HINGE = new THREE.Vector3(-0.2, 0.62, 0);

let renderer, scene, camera, controls, stage, panel, opts;
let headGroup, sensorBtn, ledAngle, ledOral, lightAngle, lightOral, oledTex, oledCtx, signTex, signCtx;
let arcCurrent, arcLabel, arcLabelCtx, arcLabelTex, tubeMesh;
const pickHead = [];
let shownAngle = 30;
let lastOledKey = '', lastArc = -1, lastSign = '', lastTubeAngle = -1;
let drag = null;
let camAnim = null;

const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05, ...o });

function canvasTex(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return [c.getContext('2d'), tex];
}

function box(w, h, d, m, r = 0) {
  const g = r ? new RoundedBoxGeometry(w, h, d, 3, r) : new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(g, m);
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}
function cyl(rt, rb, h, m, seg = 20) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m);
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}

// ---------------- ฉาก ----------------
function buildRoom() {
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), mat(0xdfe6ec, { roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(14, 5), mat(0xeef3f7, { roughness: 1 }));
  wall.position.set(0, 2.5, -1.8);
  wall.receiveShadow = true;
  scene.add(wall);
  const stripe = new THREE.Mesh(new THREE.PlaneGeometry(14, 0.12), mat(0x1f9d94));
  stripe.position.set(0, 1.1, -1.79);
  scene.add(stripe);
}

function buildBed() {
  const metal = mat(0xc9d2da, { metalness: 0.5, roughness: 0.35 });
  const dark = mat(0x5a6672, { metalness: 0.3, roughness: 0.5 });
  const sheet = mat(0xf4f7fa, { roughness: 0.95 });
  const panelMat = mat(0xd9e4ec, { roughness: 0.5 });

  // โครงล่าง + ขา + ล้อ
  const frame = box(2.0, 0.1, 0.9, metal, 0.03);
  frame.position.set(0, 0.47, 0);
  scene.add(frame);
  for (const x of [-0.9, 0.9]) for (const z of [-0.38, 0.38]) {
    const leg = cyl(0.03, 0.03, 0.36, metal);
    leg.position.set(x, 0.27, z);
    const wheel = cyl(0.06, 0.06, 0.04, dark);
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(x, 0.06, z);
    scene.add(leg, wheel);
  }
  // หัวเตียง / ปลายเตียง
  const headboard = box(0.05, 0.55, 0.92, panelMat, 0.02);
  headboard.position.set(-1.02, 0.82, 0);
  const footboard = box(0.05, 0.45, 0.92, panelMat, 0.02);
  footboard.position.set(1.02, 0.77, 0);
  scene.add(headboard, footboard);

  // ป้ายเลขเตียงบนหัวเตียง
  [signCtx, signTex] = canvasTex(256, 96);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.15), new THREE.MeshBasicMaterial({ map: signTex }));
  sign.position.set(-0.994, 0.95, 0);
  sign.rotation.y = Math.PI / 2;
  scene.add(sign);

  // ฟูกช่วงขา (คงที่)
  const footMat = box(1.2, 0.16, 0.88, sheet, 0.05);
  footMat.position.set(0.4, HINGE.y, 0);
  scene.add(footMat);
  const blanket = box(1.05, 0.12, 0.66, mat(0xffffff, { roughness: 1 }), 0.05);
  blanket.position.set(0.42, HINGE.y + 0.12, 0);
  scene.add(blanket);
  const feet = box(0.1, 0.12, 0.5, mat(0xffffff, { roughness: 1 }), 0.04);
  feet.position.set(0.92, HINGE.y + 0.15, 0);
  scene.add(feet);

  // ช่วงหัวเตียง (หมุนได้ที่บานพับ)
  headGroup = new THREE.Group();
  headGroup.position.copy(HINGE);
  scene.add(headGroup);
  const backrest = box(0.82, 0.04, 0.86, metal, 0.015);
  backrest.position.set(-0.41, -0.1, 0);
  const headMat = box(0.82, 0.16, 0.88, sheet, 0.05);
  headMat.position.set(-0.41, 0, 0);
  headGroup.add(backrest, headMat);
  pickHead.push(headMat, backrest);

  // ราวกั้นข้างช่วงหัว
  for (const z of [-0.47, 0.47]) {
    const rail = box(0.55, 0.04, 0.03, metal, 0.012);
    rail.position.set(-0.42, 0.2, z);
    const p1 = cyl(0.012, 0.012, 0.2, metal); p1.position.set(-0.22, 0.1, z);
    const p2 = cyl(0.012, 0.012, 0.2, metal); p2.position.set(-0.62, 0.1, z);
    headGroup.add(rail, p1, p2);
    pickHead.push(rail);
  }

  // ผู้ป่วย
  const gown = mat(0x8fb6dc, { roughness: 0.9 });
  const skin = mat(0xe3b48f, { roughness: 0.8 });
  const pillow = box(0.26, 0.08, 0.52, mat(0xffffff, { roughness: 1 }), 0.035);
  pillow.position.set(-0.68, 0.12, 0);
  const torso = box(0.56, 0.18, 0.42, gown, 0.08);
  torso.position.set(-0.32, 0.17, 0);
  const neck = cyl(0.045, 0.045, 0.08, skin);
  neck.rotation.z = Math.PI / 2;
  neck.position.set(-0.62, 0.2, 0);
  const headM = new THREE.Mesh(new THREE.SphereGeometry(0.1, 24, 18), skin);
  headM.scale.set(1.05, 0.95, 0.9);
  headM.position.set(-0.71, 0.24, 0);
  headM.castShadow = true;
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.102, 24, 18, 0, Math.PI * 2, 0, Math.PI / 2), mat(0x5b5f66));
  hair.rotation.z = Math.PI / 2;
  hair.scale.set(1.05, 0.95, 0.9);
  hair.position.set(-0.715, 0.24, 0);
  headGroup.add(pillow, torso, neck, headM, hair);
  for (const z of [-0.25, 0.25]) {
    const arm = box(0.5, 0.08, 0.09, gown, 0.04);
    arm.position.set(-0.3, 0.13, z);
    headGroup.add(arm);
  }
  pickHead.push(pillow, torso, headM);
  // พลาสเตอร์ยึดท่อ
  const tape = box(0.02, 0.012, 0.18, mat(0xffffff), 0.004);
  tape.position.set(-0.64, 0.33, 0);
  headGroup.add(tape);
}

function buildVentilator() {
  const g = new THREE.Group();
  g.position.set(-1.45, 0, -1.25);
  const metal = mat(0xc9d2da, { metalness: 0.5, roughness: 0.35 });
  const pole = cyl(0.025, 0.025, 1.0, metal);
  pole.position.y = 0.5;
  const base = cyl(0.25, 0.25, 0.04, mat(0x5a6672));
  base.position.y = 0.05;
  const body = box(0.42, 0.36, 0.3, mat(0xf2f5f8), 0.03);
  body.position.y = 1.15;
  // หน้าจอเครื่องช่วยหายใจ
  const [ctx, tex] = canvasTex(256, 160);
  ctx.fillStyle = '#0b1622'; ctx.fillRect(0, 0, 256, 160);
  ctx.strokeStyle = '#3ce07b'; ctx.lineWidth = 3; ctx.beginPath();
  for (let x = 0; x < 256; x++) { const y = 50 - 28 * Math.max(0, Math.sin(x / 18)) ** 3; x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  ctx.stroke();
  ctx.strokeStyle = '#ffd43b'; ctx.beginPath();
  for (let x = 0; x < 256; x++) { const y = 110 - 20 * Math.sin(x / 18); x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  ctx.stroke();
  ctx.fillStyle = '#e8f6ff'; ctx.font = 'bold 22px sans-serif'; ctx.fillText('VENT  PEEP 5  FiO2 40%', 8, 152);
  tex.needsUpdate = true;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.22), new THREE.MeshBasicMaterial({ map: tex }));
  screen.position.set(0, 1.17, 0.151);
  g.add(pole, base, body, screen);
  g.rotation.y = 0.5;
  scene.add(g);
  g.updateMatrixWorld();
  return g.localToWorld(new THREE.Vector3(0.12, 1.0, 0.15));
}

function buildIV() {
  const metal = mat(0xc9d2da, { metalness: 0.5, roughness: 0.35 });
  const pole = cyl(0.015, 0.015, 1.9, metal);
  pole.position.set(-1.2, 0.95, 0.7);
  const hook = cyl(0.01, 0.01, 0.3, metal);
  hook.rotation.z = Math.PI / 2;
  hook.position.set(-1.2, 1.88, 0.7);
  const bag = box(0.12, 0.2, 0.04, new THREE.MeshStandardMaterial({ color: 0xd8f0ff, transparent: true, opacity: 0.75, roughness: 0.2 }), 0.02);
  bag.position.set(-1.07, 1.72, 0.7);
  scene.add(pole, hook, bag);
}

let ventPort;
function updateTube() {
  if (Math.abs(lastTubeAngle - shownAngle) < 0.2) return;
  lastTubeAngle = shownAngle;
  headGroup.updateMatrixWorld();
  const mouth = headGroup.localToWorld(new THREE.Vector3(-0.64, 0.33, 0));
  const up = headGroup.localToWorld(new THREE.Vector3(-0.6, 0.48, -0.05));
  const mid = new THREE.Vector3().lerpVectors(up, ventPort, 0.5).add(new THREE.Vector3(0, 0.12, 0));
  const curve = new THREE.CatmullRomCurve3([mouth, up, mid, ventPort]);
  const geo = new THREE.TubeGeometry(curve, 48, 0.014, 10, false);
  if (tubeMesh) { tubeMesh.geometry.dispose(); tubeMesh.geometry = geo; }
  else {
    tubeMesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xcfe6ff, roughness: 0.25, transparent: true, opacity: 0.9 }));
    tubeMesh.castShadow = true;
    scene.add(tubeMesh);
  }
}

// กล่องเซ็นเซอร์ติดข้างพนักหลัง (เหมือนภาพ device-concept.jpg)
function buildSensor() {
  const g = new THREE.Group();
  g.position.set(-0.42, -0.02, 0.475);
  headGroup.add(g);
  const shell = box(0.17, 0.12, 0.045, mat(0xf3f5f7, { roughness: 0.4 }), 0.015);
  shell.position.z = 0.022;
  g.add(shell);
  // ตัวยึด
  for (const x of [-0.095, 0.095]) {
    const ear = box(0.025, 0.05, 0.01, mat(0xcfd5db), 0.004);
    ear.position.set(x, 0.02, 0.005);
    g.add(ear);
  }
  // จอ OLED
  [oledCtx, oledTex] = canvasTex(256, 128);
  const bezel = box(0.105, 0.052, 0.004, mat(0x111418), 0.004);
  bezel.position.set(0, 0.022, 0.046);
  const oled = new THREE.Mesh(new THREE.PlaneGeometry(0.096, 0.046), new THREE.MeshBasicMaterial({ map: oledTex }));
  oled.position.set(0, 0.022, 0.0485);
  g.add(bezel, oled);
  // LED
  const ledGeo = new THREE.SphereGeometry(0.008, 16, 12);
  ledAngle = new THREE.Mesh(ledGeo, new THREE.MeshStandardMaterial({ color: 0x2ee66b, emissive: 0x2ee66b, emissiveIntensity: 1 }));
  ledAngle.position.set(-0.035, -0.027, 0.045);
  ledOral = new THREE.Mesh(ledGeo, new THREE.MeshStandardMaterial({ color: 0x552222, emissive: 0xff2a2a, emissiveIntensity: 0 }));
  ledOral.position.set(0.035, -0.027, 0.045);
  g.add(ledAngle, ledOral);
  lightAngle = new THREE.PointLight(0x2ee66b, 0.05, 0.35);
  lightAngle.position.set(-0.035, -0.027, 0.07);
  lightOral = new THREE.PointLight(0xff2a2a, 0, 0.35);
  lightOral.position.set(0.035, -0.027, 0.07);
  g.add(lightAngle, lightOral);
  // ป้ายชื่อ LED
  const [lctx, ltex] = canvasTex(256, 40);
  lctx.fillStyle = '#f3f5f7'; lctx.fillRect(0, 0, 256, 40);
  lctx.fillStyle = '#333'; lctx.font = 'bold 16px sans-serif'; lctx.textAlign = 'center';
  lctx.fillText('ANGLE', 68, 27); lctx.fillText('ORAL CARE', 188, 27);
  ltex.needsUpdate = true;
  const lbl = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.0234), new THREE.MeshBasicMaterial({ map: ltex }));
  lbl.position.set(0, -0.047, 0.0452);
  g.add(lbl);
  // ปุ่มกด (ปิดแจ้งเตือนช่องปาก) อยู่ด้านบนกล่อง
  sensorBtn = cyl(0.012, 0.012, 0.012, mat(0xe03131, { roughness: 0.4 }));
  sensorBtn.position.set(0.05, 0.066, 0.022);
  const ring = cyl(0.016, 0.016, 0.004, mat(0x888f96));
  ring.position.set(0.05, 0.061, 0.022);
  g.add(ring, sensorBtn);
}

function buildArc() {
  // แถบเป้าหมาย 30–45° (เขียว) + มุมปัจจุบัน แสดงที่ข้างเตียงตรงบานพับ
  const g = new THREE.Group();
  g.position.set(HINGE.x, HINGE.y, 0.6);
  scene.add(g);
  const r0 = 0.24, r1 = 0.28;
  const band = new THREE.Mesh(
    new THREE.RingGeometry(r0, r1, 32, 1, Math.PI - ANGLE_MAX * D2R, (ANGLE_MAX - ANGLE_MIN) * D2R),
    new THREE.MeshBasicMaterial({ color: 0x1f9e4a, transparent: true, opacity: 0.55, side: THREE.DoubleSide }));
  const base = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 48, 1, Math.PI - 80 * D2R, 80 * D2R),
    new THREE.MeshBasicMaterial({ color: 0xe03131, transparent: true, opacity: 0.18, side: THREE.DoubleSide }));
  arcCurrent = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.22, 48, 1, Math.PI - 30 * D2R, 30 * D2R),
    new THREE.MeshBasicMaterial({ color: 0x1f9e4a, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
  g.add(base, band, arcCurrent);
  [arcLabelCtx, arcLabelTex] = canvasTex(256, 128);
  arcLabel = new THREE.Sprite(new THREE.SpriteMaterial({ map: arcLabelTex, depthTest: false }));
  arcLabel.scale.set(0.16, 0.08, 1);
  arcLabel.renderOrder = 10;
  g.add(arcLabel);
}

// ---------------- อัปเดตทุกเฟรม ----------------
function drawOled(angle, st, due, now) {
  const key = `${angle}|${st}|${due}|${hhmm(now)}`;
  if (key === lastOledKey) return;
  lastOledKey = key;
  const c = oledCtx;
  c.fillStyle = '#05080b'; c.fillRect(0, 0, 256, 128);
  c.fillStyle = '#e8f6ff';
  c.font = 'bold 64px ui-monospace, Consolas, monospace';
  c.textAlign = 'center';
  c.fillText(`${angle}°`, 128, 70);
  c.font = 'bold 22px ui-monospace, Consolas, monospace';
  c.fillStyle = st === 'ok' ? '#7dffa8' : '#ff8080';
  c.textAlign = 'left';
  c.fillText(st === 'ok' ? 'OK 30-45' : st === 'low' ? 'LOW <30' : 'HIGH >45', 8, 118);
  c.textAlign = 'right';
  c.fillStyle = due ? '#ff8080' : '#9fb3c8';
  c.fillText(due ? 'ORAL!' : hhmm(now), 248, 118);
  oledTex.needsUpdate = true;
}

function drawSign(bed) {
  const key = bed ? bed.bedNo : '-';
  if (key === lastSign) return;
  lastSign = key;
  signCtx.fillStyle = '#1f6f8b'; signCtx.fillRect(0, 0, 256, 96);
  signCtx.fillStyle = '#fff'; signCtx.font = 'bold 56px Prompt, sans-serif'; signCtx.textAlign = 'center';
  signCtx.fillText(`BED ${key}`, 128, 68);
  signTex.needsUpdate = true;
}

function updateArc(angle, ok) {
  if (angle === lastArc) return;
  lastArc = angle;
  arcCurrent.geometry.dispose();
  arcCurrent.geometry = new THREE.RingGeometry(0.18, 0.22, 48, 1, Math.PI - Math.max(angle, 0.5) * D2R, Math.max(angle, 0.5) * D2R);
  arcCurrent.material.color.set(ok ? 0x1f9e4a : 0xe03131);
  const a = (angle / 2) * D2R;
  arcLabel.position.set(-0.1 * Math.cos(Math.max(a, 12 * D2R)) + 0.02, 0.1 * Math.sin(Math.max(a, 12 * D2R)) + 0.05, 0.05);
  const c = arcLabelCtx;
  c.clearRect(0, 0, 256, 128);
  c.fillStyle = ok ? 'rgba(31,158,74,.92)' : 'rgba(224,49,49,.92)';
  c.beginPath(); c.roundRect(28, 14, 200, 96, 24); c.fill();
  c.fillStyle = '#fff'; c.font = 'bold 72px Prompt, sans-serif'; c.textAlign = 'center';
  c.fillText(`${angle}°`, 128, 88);
  arcLabelTex.needsUpdate = true;
}

function frame() {
  requestAnimationFrame(frame);
  const bed = S.selectedBed();
  const target = bed ? bed.angle : 30;
  shownAngle += (target - shownAngle) * 0.2;
  if (Math.abs(target - shownAngle) < 0.05) shownAngle = target;
  headGroup.rotation.z = -shownAngle * D2R;

  const now = C.now();
  const a = Math.round(bed ? bed.angle : 30);
  const st = angleStatus(a);
  const due = bed ? oralCareDue(now, bed.oralAckAt) : false;
  const on = (Date.now() % 1000) < 550;

  // LED มุม: เขียวค้างเมื่ออยู่ในช่วง / แดงกระพริบเมื่อนอกช่วง
  if (st === 'ok') {
    ledAngle.material.color.set(0x2ee66b); ledAngle.material.emissive.set(0x2ee66b);
    ledAngle.material.emissiveIntensity = 1.2; lightAngle.color.set(0x2ee66b); lightAngle.intensity = 0.05;
  } else {
    ledAngle.material.color.set(on ? 0xff3030 : 0x552222); ledAngle.material.emissive.set(0xff2020);
    ledAngle.material.emissiveIntensity = on ? 1.6 : 0; lightAngle.color.set(0xff2020); lightAngle.intensity = on ? 0.02 : 0;
  }
  // LED ช่องปาก: แดงกระพริบเมื่อถึงเวลา
  ledOral.material.color.set(due && on ? 0xff3030 : 0x552222);
  ledOral.material.emissiveIntensity = due && on ? 1.6 : 0;
  lightOral.intensity = due && on ? 0.02 : 0;
  sensorBtn.position.y += ((sensorBtn.userData.pressed ? 0.062 : 0.066) - sensorBtn.position.y) * 0.3;

  drawOled(a, st, due, now);
  drawSign(bed);
  updateArc(a, st === 'ok');
  updateTube();

  if (camAnim) {
    camAnim.t = Math.min(1, camAnim.t + 0.04);
    const k = 1 - (1 - camAnim.t) ** 3;
    camera.position.lerpVectors(camAnim.p0, camAnim.p1, k);
    controls.target.lerpVectors(camAnim.t0, camAnim.t1, k);
    if (camAnim.t >= 1) camAnim = null;
  }
  controls.update();
  renderer.render(scene, camera);
}

// ---------------- การโต้ตอบ ----------------
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function pick(ev, objs) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.intersectObjects(objs, false)[0];
}

function onDown(ev) {
  const bed = S.selectedBed();
  if (!bed) return;
  if (pick(ev, [sensorBtn])) {
    sensorBtn.userData.pressed = true;
    setTimeout(() => { sensorBtn.userData.pressed = false; }, 200);
    opts.ack(bed.id);
    ev.stopImmediatePropagation();
    return;
  }
  if (pick(ev, pickHead)) {
    ev.stopImmediatePropagation();
    drag = { y: ev.clientY, a: bed.angle, id: bed.id };
    controls.enabled = false;
    renderer.domElement.setPointerCapture(ev.pointerId);
    renderer.domElement.style.cursor = 'ns-resize';
  }
}
function onMove(ev) {
  if (drag) {
    const h = renderer.domElement.clientHeight || 500;
    S.setAngle(drag.id, Math.round(drag.a + (drag.y - ev.clientY) * (120 / h) * 1.0));
    return;
  }
  const hover = pick(ev, [sensorBtn]) ? 'pointer' : pick(ev, pickHead) ? 'ns-resize' : '';
  renderer.domElement.style.cursor = hover;
}
function onUp() {
  if (!drag) return;
  drag = null;
  controls.enabled = true;
  renderer.domElement.style.cursor = '';
}

function flyTo(pos, target) {
  camAnim = { t: 0, p0: camera.position.clone(), p1: pos, t0: controls.target.clone(), t1: target };
}
const VIEWS = {
  all: () => flyTo(new THREE.Vector3(2.6, 2.0, 3.0), new THREE.Vector3(0, 0.7, 0)),
  sensor: () => {
    headGroup.updateMatrixWorld();
    const s = headGroup.localToWorld(new THREE.Vector3(-0.42, -0.02, 0.5));
    flyTo(s.clone().add(new THREE.Vector3(0.25, 0.18, 0.75)), s);
  },
  side: () => flyTo(new THREE.Vector3(-0.1, 0.9, 3.2), new THREE.Vector3(-0.1, 0.8, 0)),
};

// ---------------- แผงควบคุม ----------------
let panelBedsKey = '';
function buildPanel() {
  panel.innerHTML = `
    <div class="panel"><h3>${icon('bed')}เตียงในตัวจำลอง</h3><select id="simBed"></select><div id="simLink" style="font-size:13px;margin-top:8px"></div></div>
    <div class="panel">
      <h3>${icon('gauge')}ปรับมุมหัวเตียง</h3>
      <div class="range-row"><input type="range" id="simAngle" min="0" max="80" step="1" aria-label="มุมหัวเตียง"><span class="range-val" id="simAngleVal"></span></div>
      <div class="zone-bar"><i></i></div><div class="zone-lbl"><span>0°</span><span>30°</span><span>45°</span><span>80°</span></div>
      <div class="quick">${[15, 25, 30, 35, 45, 50, 60].map(v => `<button class="btn btn-ghost" data-sim-angle="${v}">${v}°</button>`).join('')}</div>
    </div>
    <div class="panel">
      <h3>${icon('cube')}กล่องเซ็นเซอร์ (จำลอง)</h3>
      <div class="leds"><div class="oled" id="simOled"></div>
        <div class="led" id="simLedA"><i></i>ANGLE</div><div class="led" id="simLedO"><i></i>ORAL CARE</div></div>
      <div id="simStatus" style="font-size:14px;margin:6px 0 10px"></div>
      <button class="btn btn-primary" style="width:100%" id="simPress">กดปุ่มบนกล่อง (ปิดเตือนช่องปาก)</button>
    </div>
    <div class="panel">
      <h3>${icon('clock')}นาฬิกาจำลอง</h3>
      <div class="sim-clock" id="simClock"></div>
      <div class="seg" style="margin:10px 0">${[1, 60, 600].map(s => `<button data-speed="${s}">×${s}</button>`).join('')}</div>
      <div class="quick"><button class="btn btn-ghost" data-jump="5:59">ไป 05:59</button><button class="btn btn-ghost" data-jump="17:59">ไป 17:59</button><button class="btn btn-ghost" data-jump="real">เวลาจริง</button></div>
    </div>
    <div class="panel">
      <h3>${icon('eye')}มุมกล้อง</h3>
      <div class="quick"><button class="btn btn-ghost" data-view="all">มุมมองรวม</button><button class="btn btn-ghost" data-view="side">ด้านข้าง</button><button class="btn btn-ghost" data-view="sensor">ซูมกล่องเซ็นเซอร์</button></div>
    </div>`;

  panel.querySelector('#simBed').addEventListener('change', e => { if (e.target.value) S.selectBed(e.target.value); });
  panel.querySelector('#simAngle').addEventListener('input', e => {
    const b = S.selectedBed();
    if (b) S.setAngle(b.id, Number(e.target.value));
  });
  panel.querySelector('#simPress').addEventListener('click', () => {
    const b = S.selectedBed();
    if (!b) return;
    sensorBtn.userData.pressed = true;
    setTimeout(() => { sensorBtn.userData.pressed = false; }, 200);
    opts.ack(b.id);
  });
  panel.addEventListener('click', e => {
    const a = e.target.closest('[data-sim-angle]');
    const b = S.selectedBed();
    if (a && b) S.setAngle(b.id, Number(a.dataset.simAngle));
    const sp = e.target.closest('[data-speed]');
    if (sp) C.setSpeed(Number(sp.dataset.speed));
    const j = e.target.closest('[data-jump]');
    if (j) {
      if (j.dataset.jump === 'real') C.resetToReal();
      else { const [h, m] = j.dataset.jump.split(':').map(Number); C.jumpTo(h, m); }
    }
    const v = e.target.closest('[data-view]');
    if (v) VIEWS[v.dataset.view]();
    renderPanel();
  });
}

export function sync() {
  const beds = S.getState().beds;
  const key = beds.map(b => b.id + b.bedNo + b.name).join('|') + S.getState().selectedId;
  if (key !== panelBedsKey) {
    panelBedsKey = key;
    panel.querySelector('#simBed').innerHTML = beds.length
      ? beds.map(b => `<option value="${b.id}" ${b.id === S.getState().selectedId ? 'selected' : ''}>BED ${esc(b.bedNo)} • ${esc(b.name)}</option>`).join('')
      : '<option value="">ยังไม่มีเตียง</option>';
  }
  renderPanel();
}

export function renderPanel() {
  if (!panel) return;
  const bed = S.selectedBed();
  const now = C.now();
  const a = Math.round(bed ? bed.angle : 0);
  const st = angleStatus(a);
  const due = bed ? oralCareDue(now, bed.oralAckAt) : false;
  const slider = panel.querySelector('#simAngle');
  if (document.activeElement !== slider) slider.value = a;
  slider.disabled = !bed;
  const val = panel.querySelector('#simAngleVal');
  val.textContent = `${a}°`;
  val.style.color = st === 'ok' ? 'var(--green)' : 'var(--red)';
  panel.querySelector('#simOled').textContent = `${a}°`;
  panel.querySelector('#simLedA').className = 'led ' + (st === 'ok' ? 'green' : 'red');
  panel.querySelector('#simLedO').className = 'led ' + (due ? 'red' : '');
  panel.querySelector('#simStatus').innerHTML = bed
    ? `มุม: <b style="color:${st === 'ok' ? 'var(--green)' : 'var(--red)'}">${angleLabel(st)}</b><br>ช่องปาก: ${due ? `<b style="color:var(--red)">ถึงเวลารอบ ${hhmm(latestOralSlot(now))} น.</b>` : `ทำแล้ว ${hhmm(bed.oralAckAt)} น. • รอบถัดไป ${hhmm(nextOralSlot(now))} น.`}`
    : 'ยังไม่มีเตียง';
  panel.querySelector('#simPress').disabled = !due;
  const link = panel.querySelector('#simLink');
  if (!bed?.deviceId) link.innerHTML = '<span style="color:var(--muted)">ไม่ได้เชื่อมกล่องจริง/Wokwi (ตั้งค่าได้ที่หน้า ตั้งค่า)</span>';
  else if (M.deviceOnline(bed.id)) link.innerHTML = `<b style="color:var(--green)">● เชื่อมกับกล่อง ${esc(bed.deviceId)} แล้ว</b><br><span style="color:var(--muted)">ลากมุมที่นี่ → ไฟในกล่องเปลี่ยนตาม • กดปุ่มที่กล่อง → ปิดเตือนที่นี่</span>`;
  else link.innerHTML = `<span style="color:var(--muted)">○ รอสัญญาณจากกล่อง ${esc(bed.deviceId)}${M.isConnected() ? '' : ' (กำลังต่อ MQTT…)'}</span>`;
  const d = new Date(now);
  panel.querySelector('#simClock').innerHTML = `${hhmm(now)}:${String(d.getSeconds()).padStart(2, '0')}<small>${d.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}${C.isLive() ? ' • เวลาจริง' : ' • เวลาจำลอง'}</small>`;
  panel.querySelectorAll('[data-speed]').forEach(b => b.classList.toggle('on', Number(b.dataset.speed) === C.getSpeed()));
}

export function resize() {
  if (!renderer) return;
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

export async function init(stageEl, panelEl, options) {
  stage = stageEl; panel = panelEl; opts = options;
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  stage.prepend(renderer.domElement);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(40, 1, 0.05, 50);
  camera.position.set(2.6, 2.0, 3.0);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.7, 0);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.minDistance = 0.3;
  controls.maxDistance = 7;

  scene.add(new THREE.HemisphereLight(0xffffff, 0xb8c4cf, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(2.5, 4.5, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3 });
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  buildRoom();
  buildBed();
  buildSensor();
  buildArc();
  buildIV();
  ventPort = buildVentilator();

  renderer.domElement.addEventListener('pointerdown', onDown, true);
  renderer.domElement.addEventListener('pointermove', onMove);
  renderer.domElement.addEventListener('pointerup', onUp);
  renderer.domElement.addEventListener('pointercancel', onUp);
  new ResizeObserver(resize).observe(stage);

  shownAngle = S.selectedBed()?.angle ?? 30;
  buildPanel();
  sync();
  resize();
  frame();
}

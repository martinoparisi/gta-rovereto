// Tastiera + mouse (pointer lock) + gamepad, uniti in un unico stato di comandi per frame.
import { G } from './g.js';
import { clamp } from './util.js';

const held = new Set(), down = new Set();
const mouse = { dx: 0, dy: 0, wheel: 0, b: [false, false, false], bDown: [false, false, false] };
export const C = {
  moveX: 0, moveY: 0, lookX: 0, lookY: 0, accel: 0, brake: 0, steer: 0,
  fire: false, firePressed: false, aim: false, sprint: false, jump: false, handbrake: false, horn: false,
  crouch: false, enter: false, reload: false, radio: false, radioPrev: false, map: false, phone: false, switchChar: false, cam: false,
  pause: false, action: false, cover: false, wNext: false, wPrev: false, wheel: false, slot: -1, lookBack: false, pad: false,
  up: false, downK: false, left: false, right: false, ok: false, back: false,
};
let canvas, padPrev = [];
export const isLocked = () => document.pointerLockElement === canvas || lockFailed || !!window.__test;
// se il browser rifiuta il blocco del puntatore (es. pagina in un frame), il mouse muove comunque la camera
let lockFailed = false;
export function lockPointer() {
  if (document.pointerLockElement === canvas) return;
  try {
    canvas.requestPointerLock?.()?.catch?.(() => (lockFailed = true));
  } catch {
    lockFailed = true;
  }
}
export function initInput(cv) {
  canvas = cv;
  document.addEventListener('pointerlockerror', () => (lockFailed = true));
  document.addEventListener('pointerlockchange', () => document.pointerLockElement === canvas && (lockFailed = false));
  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (!e.repeat) down.add(e.code);
    held.add(e.code);
    if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'F1'].includes(e.code)) e.preventDefault();
  });
  addEventListener('keyup', (e) => held.delete(e.code));
  addEventListener('blur', () => held.clear());
  addEventListener('mousemove', (e) => {
    if (!isLocked()) return;
    mouse.dx += e.movementX;
    mouse.dy += e.movementY;
  });
  addEventListener('mousedown', (e) => {
    if (e.button > 2) return;
    mouse.b[e.button] = true;
    mouse.bDown[e.button] = true;
  });
  addEventListener('mouseup', (e) => e.button <= 2 && (mouse.b[e.button] = false));
  addEventListener('wheel', (e) => (mouse.wheel += Math.sign(e.deltaY)), { passive: true });
  addEventListener('contextmenu', (e) => e.preventDefault());
}
const K = (...codes) => codes.some((c) => held.has(c));
const D = (...codes) => codes.some((c) => down.has(c));
const dz = (v, d = 0.18) => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));

export function pollInput(dt) {
  const s = G.settings.sens, inv = G.settings.invertY ? -1 : 1;
  let mx = (K('KeyD', 'ArrowRight') ? 1 : 0) - (K('KeyA', 'ArrowLeft') ? 1 : 0);
  let my = (K('KeyW', 'ArrowUp') ? 1 : 0) - (K('KeyS', 'ArrowDown') ? 1 : 0);
  C.lookX = mouse.dx * 0.0022 * s;
  C.lookY = mouse.dy * 0.0022 * s * inv;
  C.fire = mouse.b[0] && isLocked();
  C.firePressed = mouse.bDown[0] && isLocked();
  C.aim = mouse.b[2] && isLocked();
  C.accel = K('KeyW', 'ArrowUp') ? 1 : 0;
  C.brake = K('KeyS', 'ArrowDown') ? 1 : 0;
  C.sprint = K('ShiftLeft', 'ShiftRight');
  C.jump = D('Space');
  C.handbrake = K('Space');
  C.horn = K('KeyE');
  C.crouch = D('KeyC', 'ControlLeft');
  C.enter = D('KeyF', 'Enter') && !G.uiOpen;
  C.reload = D('KeyR');
  C.radio = D('KeyQ') && G.player?.vehicle;
  C.radioPrev = false;
  C.cover = D('KeyQ') && !G.player?.vehicle;
  C.map = D('KeyM');
  C.phone = D('KeyT', 'Backquote');
  C.switchChar = D('KeyZ');
  C.cam = D('KeyV');
  C.pause = D('Escape', 'KeyP');
  C.action = D('KeyE');
  C.lookBack = K('KeyX');
  C.wNext = mouse.wheel > 0;
  C.wheel = K('Tab');
  C.wPrev = mouse.wheel < 0;
  C.slot = -1;
  for (let i = 0; i < 7; i++) if (down.has('Digit' + (i + 1))) C.slot = i;
  C.up = D('ArrowUp', 'KeyW');
  C.downK = D('ArrowDown', 'KeyS');
  C.left = D('ArrowLeft', 'KeyA');
  C.right = D('ArrowRight', 'KeyD');
  C.ok = D('Enter', 'Space', 'KeyE');
  C.back = D('Escape', 'Backspace');
  C.pad = false;

  // gamepad (mappatura standard)
  const gp = navigator.getGamepads?.().find((g) => g && g.mapping === 'standard');
  if (gp) {
    const b = (i) => gp.buttons[i]?.pressed, bv = (i) => gp.buttons[i]?.value || 0, bd = (i) => b(i) && !padPrev[i];
    const lx = dz(gp.axes[0]), ly = dz(gp.axes[1]), rx = dz(gp.axes[2], 0.12), ry = dz(gp.axes[3], 0.12);
    const any = lx || ly || rx || ry || gp.buttons.some((x) => x.pressed);
    if (any) {
      C.pad = true;
      G.usingPad = true;
    }
    if (lx || ly) (mx = lx), (my = -ly);
    C.lookX += rx * 2.6 * s * dt;
    C.lookY += ry * 1.9 * s * dt * inv;
    if (bv(7) > 0.1) (C.accel = bv(7)), (C.fire = true);
    if (bd(7)) C.firePressed = true;
    if (bv(6) > 0.1) (C.brake = bv(6)), (C.aim = true);
    if (b(0)) (C.sprint = true), (C.handbrake = true);
    if (bd(2)) C.jump = true;
    if (b(2) && G.player?.vehicle) C.horn = true;
    if (bd(3)) C.enter = true;
    if (bd(1)) (C.reload = true), (C.cover = !G.player?.vehicle), (C.back = true);
    if (bd(10)) C.crouch = true;
    if (b(11)) C.lookBack = true;
    if (b(4)) C.wheel = true;
    if (bd(5)) C.wNext = true;
    if (bd(8)) C.map = true;
    if (bd(9)) C.pause = true;
    if (bd(12)) (C.phone = true), (C.up = true);
    if (bd(13)) (C.switchChar = !G.uiOpen), (C.downK = true);
    if (bd(14)) (C.radioPrev = !!G.player?.vehicle), (C.left = true);
    if (bd(15)) (C.radio = !!G.player?.vehicle), (C.right = true);
    if (bd(0)) C.ok = true;
    if (bd(0) && !G.player?.vehicle) C.action = true;
    padPrev = gp.buttons.map((x) => x.pressed);
  }
  const L = Math.hypot(mx, my);
  if (L > 1) (mx /= L), (my /= L);
  C.moveX = mx;
  C.moveY = my;
  C.steer = clamp(mx, -1, 1);
  if (C.pad && (C.lookX || C.lookY)) G.usingPad = true;
  else if (mouse.dx || mouse.dy) G.usingPad = false;
}
export function endFrame() {
  down.clear();
  mouse.dx = mouse.dy = mouse.wheel = 0;
  mouse.bDown[0] = mouse.bDown[1] = mouse.bDown[2] = false;
}

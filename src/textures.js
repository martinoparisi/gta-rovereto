// Texture procedurali disegnate su canvas all'avvio: niente immagini esterne.
import * as THREE from 'three';
import { rng } from './util.js';

const cv = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};
export function canvasTex(c, { srgb = true, repeat = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}
// colore da un canvas + maschera (alfa) da un altro: la canvas premoltiplica e perderebbe il colore sotto alfa 0
export function maskedTex(color, mask, { flip = true, repeat = true } = {}) {
  const w = color.width, h = color.height;
  const a = color.getContext('2d').getImageData(0, 0, w, h).data;
  const m = mask.getContext('2d').getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const s = y * w * 4, d = (flip ? h - 1 - y : y) * w * 4;
    for (let x = 0; x < w * 4; x += 4) {
      out[d + x] = a[s + x];
      out[d + x + 1] = a[s + x + 1];
      out[d + x + 2] = a[s + x + 2];
      out[d + x + 3] = m[s + x];
    }
  }
  const t = new THREE.DataTexture(out, w, h);
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
function noise(ctx, w, h, amt, seed = 1) {
  const r = rng(seed), img = ctx.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * amt;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

// ---------- facciate: 8 campate × 8 piani, piano terra in basso ----------
const SHUTTER = { res: '#4e6b45', res2: '#6d4c34', res3: '#8d8f8c' };
const LIT = ['#ffd08a', '#ffe2ae', '#fff3da', '#ffc878', '#d8e6ff', '#ffdca0'];
export function facade(style, seed, size = 1024) {
  const S = size / 8, k = S / 128, r = rng(seed);
  const col = cv(size, size), msk = cv(size, size), emi = cv(size, size);
  const c = col.getContext('2d'), m = msk.getContext('2d'), e = emi.getContext('2d');
  e.fillStyle = '#000';
  e.fillRect(0, 0, size, size);
  m.fillStyle = '#fff';
  m.fillRect(0, 0, size, size);
  c.fillStyle = style === 'ind' ? '#d6d8d9' : style === 'stone' ? '#ddd5c6' : style === 'com' ? '#ebebe8' : '#f1ede5';
  c.fillRect(0, 0, size, size);
  const R = (x, y, w, h, color, tint = 0) => {
    c.fillStyle = color;
    c.fillRect(x * k, y * k, w * k, h * k);
    m.fillStyle = tint ? '#fff' : '#000';
    m.fillRect(x * k, y * k, w * k, h * k);
  };
  const L = (x, y, w, h, color) => {
    e.fillStyle = color;
    e.fillRect(x * k, y * k, w * k, h * k);
  };
  const lit = (p) => (r() < p ? LIT[Math.floor(r() * LIT.length)] : null);

  if (style === 'stone') {
    for (let y = 0; y < 1024; y += 32) {
      let x = -((y / 32) % 2) * 30;
      while (x < 1024) {
        const w = 44 + r() * 50, s = 200 + r() * 40;
        c.fillStyle = `rgb(${s},${s - 6},${s - 18})`;
        c.fillRect(x * k, y * k, (w - 3) * k, 29 * k);
        x += w;
      }
    }
    for (let f = 1; f < 8; f++)
      for (const b of [1, 5]) {
        if (f % 2) continue;
        const y0 = (7 - f) * 128, x = b * 128 + 52;
        R(x, y0 + 30, 24, 60, '#2a2724');
        c.fillStyle = '#2a2724';
        c.beginPath();
        c.arc((x + 12) * k, (y0 + 30) * k, 12 * k, Math.PI, 0);
        c.fill();
        const l = lit(0.3);
        if (l) L(x + 2, y0 + 32, 20, 56, l);
      }
    R(3 * 128 + 20, 896 + 20, 216, 108, '#3b2a20');
    c.fillStyle = '#3b2a20';
    c.beginPath();
    c.arc((3 * 128 + 128) * k, (896 + 24) * k, 108 * k, Math.PI, 0);
    c.fill();
  } else if (style === 'ind') {
    for (let x = 0; x < 1024; x += 8) {
      c.fillStyle = 'rgba(0,0,0,0.08)';
      c.fillRect(x * k, 0, 3 * k, size);
    }
    for (const f of [1, 3, 5]) {
      const y0 = (7 - f) * 128;
      R(0, y0 + 50, 1024, 34, '#3a444c');
      for (let x = 0; x < 1024; x += 64) R(x, y0 + 50, 4, 34, '#6b6f72');
      for (let x = 0; x < 1024; x += 64) {
        const l = lit(0.15);
        if (l) L(x + 4, y0 + 50, 60, 34, l);
      }
    }
    for (let b = 0; b < 8; b++) {
      const x0 = b * 128;
      if (b % 2 === 0) {
        R(x0 + 10, 896 + 22, 108, 106, '#9b9c98');
        for (let y = 896 + 26; y < 1024; y += 9) R(x0 + 10, y, 108, 2, '#7d7e7a');
      } else R(x0 + 50, 896 + 50, 30, 78, '#6c7176');
    }
  } else if (style === 'com') {
    for (let f = 1; f < 8; f++) {
      const y0 = (7 - f) * 128;
      R(0, y0 + 28, 1024, 74, '#34414c');
      for (let x = 0; x < 1024; x += 64) {
        R(x, y0 + 28, 4, 74, '#5a5f63');
        const l = lit(0.3);
        if (l) L(x + 4, y0 + 30, 60, 70, l);
      }
    }
    R(0, 896 + 18, 1024, 110, '#2e3a43');
    for (let x = 0; x < 1024; x += 64) {
      R(x, 896 + 18, 5, 110, '#4d5155');
      if (r() < 0.7) L(x + 5, 896 + 20, 59, 106, '#fff4e2');
    }
  } else {
    // residenziale italiano: intonaco, cornici, persiane
    const sh = SHUTTER[style] || SHUTTER.res;
    R(0, 7 * 128 - 9, 1024, 9, '#ddd6c8');
    for (let f = 1; f < 8; f++) {
      const y0 = (7 - f) * 128;
      for (let b = 0; b < 8; b++) {
        const x = b * 128 + 41, y = y0 + 28, w = 46, h = 72;
        R(x - 6, y - 6, w + 12, h + 12, '#ece7dd');
        R(x - 9, y + h + 5, w + 18, 6, '#e0d9cc');
        R(x, y, w, h, '#2a323b');
        c.fillStyle = 'rgba(255,255,255,0.07)';
        c.fillRect(x * k, y * k, w * 0.5 * k, h * k);
        R(x + w / 2 - 1, y, 2, h, '#d9d4c9');
        R(x, y + 26, w, 2, '#d9d4c9');
        const s = r();
        const panel = (px, py, pw, ph) => {
          R(px, py, pw, ph, sh);
          for (let yy = py + 3; yy < py + ph - 2; yy += 5) {
            c.fillStyle = 'rgba(0,0,0,0.22)';
            c.fillRect(px * k, yy * k, pw * k, 1.5 * k);
          }
        };
        if (s < 0.42) {
          panel(x - 30, y - 3, 22, h + 6);
          panel(x + w + 8, y - 3, 22, h + 6);
        } else if (s < 0.72) {
          panel(x, y, w / 2 - 1, h);
          panel(x + w / 2 + 1, y, w / 2 - 1, h);
        }
        if (r() < 0.16) {
          R(x - 14, y + h + 2, w + 28, 7, '#d3ccbf');
          for (let bx = x - 12; bx < x + w + 12; bx += 6) R(bx, y + h - 26, 2, 28, '#33302d');
          R(x - 13, y + h - 28, w + 26, 3, '#33302d');
        }
        if (s >= 0.42 && s < 0.72) continue;
        const l = lit(0.36);
        if (l) {
          L(x, y, w, h, l);
          L(x + w / 2 - 1, y, 2, h, '#000');
          L(x, y + 26, w, 2, '#000');
        }
      }
    }
    // piano terra: negozi, portoni, garage
    R(0, 896 + 114, 1024, 14, '#bcb5a8');
    const signs = ['#2f5d3f', '#7d2b2b', '#24425f', '#8c6a2a', '#3d3d3d', '#5b2f5c'];
    for (let b = 0; b < 8; b++) {
      const x0 = b * 128, y0 = 896, t = r();
      if (t < 0.42) {
        R(x0 + 10, y0 + 12, 108, 15, signs[Math.floor(r() * signs.length)]);
        R(x0 + 12, y0 + 32, 104, 96, '#262a2e');
        R(x0 + 16, y0 + 36, 96, 88, '#3a4652');
        R(x0 + 62, y0 + 36, 4, 92, '#262a2e');
        if (r() < 0.65) {
          L(x0 + 16, y0 + 36, 96, 88, '#fff1d8');
          L(x0 + 62, y0 + 36, 4, 92, '#000');
        }
        if (r() < 0.5) L(x0 + 10, y0 + 12, 108, 15, '#ffe9b8');
      } else if (t < 0.66) {
        R(x0 + 33, y0 + 30, 62, 98, '#e3ddd1');
        R(x0 + 39, y0 + 40, 50, 88, '#5b3b26');
        c.fillStyle = '#5b3b26';
        c.beginPath();
        c.arc((x0 + 64) * k, (y0 + 42) * k, 25 * k, Math.PI, 0);
        c.fill();
        R(x0 + 63, y0 + 44, 2, 84, '#3e281a');
      } else if (t < 0.82) {
        R(x0 + 12, y0 + 38, 104, 90, '#8e8d89');
        for (let y = y0 + 42; y < y0 + 128; y += 8) R(x0 + 12, y, 104, 2, '#74736f');
      } else {
        R(x0 + 44, y0 + 42, 40, 40, '#2a323b');
        for (let bx = x0 + 47; bx < x0 + 84; bx += 7) R(bx, y0 + 42, 2, 40, '#222');
      }
    }
  }
  noise(c, size, size, style === 'ind' ? 10 : 16, seed);
  const emissive = canvasTex(emi);
  return { map: maskedTex(col, msk), emissive };
}

export function roofTiles() {
  const c = cv(256, 256), x = c.getContext('2d'), r = rng(7);
  x.fillStyle = '#d6c3b0';
  x.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 8; row++) {
    const y = row * 32, off = (row % 2) * 13;
    for (let col = -1; col < 11; col++) {
      const px = col * 26 + off, s = 0.85 + r() * 0.3;
      const g = x.createLinearGradient(px, 0, px + 26, 0);
      g.addColorStop(0, `rgba(60,30,20,${0.45 * s})`);
      g.addColorStop(0.5, `rgba(255,240,225,${0.25 * s})`);
      g.addColorStop(1, `rgba(60,30,20,${0.5 * s})`);
      x.fillStyle = g;
      x.fillRect(px, y, 26, 32);
    }
    x.fillStyle = 'rgba(40,20,10,0.35)';
    x.fillRect(0, y + 28, 256, 4);
  }
  noise(x, 256, 256, 22, 3);
  return canvasTex(c);
}
export function flatRoof() {
  const c = cv(256, 256), x = c.getContext('2d'), r = rng(9);
  x.fillStyle = '#b9b7b1';
  x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 40; i++) {
    x.fillStyle = `rgba(0,0,0,${0.03 + r() * 0.05})`;
    x.fillRect(r() * 256, r() * 256, 10 + r() * 60, 10 + r() * 60);
  }
  noise(x, 256, 256, 40, 4);
  return canvasTex(c);
}
export function asphalt(kind) {
  const c = cv(256, 512), x = c.getContext('2d'), r = rng(kind.length * 31);
  x.fillStyle = '#4b4b4d';
  x.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 8; i++) {
    x.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '120,120,120'},${0.04 + r() * 0.06})`;
    x.fillRect(r() * 256, r() * 512, 20 + r() * 90, 20 + r() * 140);
  }
  x.fillStyle = 'rgba(0,0,0,0.07)';
  x.fillRect(38, 0, 40, 512);
  x.fillRect(178, 0, 40, 512);
  const paint = 'rgba(236,236,228,0.92)';
  x.fillStyle = paint;
  if (kind === 'main' || kind === 'oneway') {
    x.fillRect(7, 0, 5, 512);
    x.fillRect(244, 0, 5, 512);
  }
  if (kind === 'main') x.fillRect(125, 0, 6, 190);
  noise(x, 256, 512, 30, 5);
  return canvasTex(c);
}
export function porphyry() {
  const c = cv(256, 256), x = c.getContext('2d'), r = rng(11);
  x.fillStyle = '#4f4843';
  x.fillRect(0, 0, 256, 256);
  const cols = ['#8f7f74', '#9b8a7c', '#7f726a', '#a08f82', '#887a70', '#94827a', '#8a8079'];
  for (let y = 0; y < 256; y += 16)
    for (let i = -1; i < 17; i++) {
      x.fillStyle = cols[Math.floor(r() * cols.length)];
      const px = i * 16 + ((y / 16) % 2) * 8 + (r() - 0.5) * 2;
      x.fillRect(px + 1, y + 1 + (r() - 0.5) * 2, 14, 14);
    }
  noise(x, 256, 256, 22, 6);
  return canvasTex(c);
}
export function plainTex(base, amt, seed, lines = 0) {
  const c = cv(256, 256), x = c.getContext('2d');
  x.fillStyle = base;
  x.fillRect(0, 0, 256, 256);
  if (lines) {
    x.fillStyle = 'rgba(0,0,0,0.18)';
    for (let i = 0; i < 256; i += lines) {
      x.fillRect(i, 0, 2, 256);
      x.fillRect(0, i, 256, 2);
    }
  }
  noise(x, 256, 256, amt, seed);
  return canvasTex(c);
}
export function stoneWall() {
  const c = cv(256, 256), x = c.getContext('2d'), r = rng(13);
  x.fillStyle = '#6d6a64';
  x.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 32) {
    let px = -((y / 32) % 2) * 20;
    while (px < 256) {
      const w = 30 + r() * 40, s = 150 + r() * 50;
      x.fillStyle = `rgb(${s},${s - 4},${s - 12})`;
      x.fillRect(px, y, w - 3, 29);
      px += w;
    }
  }
  noise(x, 256, 256, 24, 8);
  return canvasTex(c);
}
export function railTex() {
  const c = cv(128, 256), x = c.getContext('2d');
  x.fillStyle = '#7d766c';
  x.fillRect(0, 0, 128, 256);
  noise(x, 128, 256, 60, 9);
  x.fillStyle = '#5b4a3c';
  for (let y = 4; y < 256; y += 21) x.fillRect(18, y, 92, 10);
  x.fillStyle = '#3d3d3f';
  x.fillRect(38, 0, 6, 256);
  x.fillRect(84, 0, 6, 256);
  x.fillStyle = '#b9b9bd';
  x.fillRect(39, 0, 3, 256);
  x.fillRect(85, 0, 3, 256);
  return canvasTex(c);
}
// rumore tileabile in scala di grigi (dettaglio terreno), lineare
export function detailNoise() {
  const N = 256, c = cv(N, N), x = c.getContext('2d'), img = x.createImageData(N, N);
  const per = (s) => {
    const h = (i, j) => {
      i = ((i % s) + s) % s;
      j = ((j % s) + s) % s;
      let v = Math.imul(i, 374761393) + Math.imul(j, 668265263) + s * 97;
      v = Math.imul(v ^ (v >>> 13), 1274126177);
      return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
    };
    return (px, py) => {
      const fx = (px / N) * s, fy = (py / N) * s, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
      const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
      return (h(i, j) * (1 - su) + h(i + 1, j) * su) * (1 - sv) + (h(i, j + 1) * (1 - su) + h(i + 1, j + 1) * su) * sv;
    };
  };
  const o = [per(4), per(8), per(16), per(32), per(64)];
  for (let p = 0; p < N * N; p++) {
    const px = p % N, py = (p / N) | 0;
    const v = o[0](px, py) * 0.3 + o[1](px, py) * 0.25 + o[2](px, py) * 0.2 + o[3](px, py) * 0.15 + o[4](px, py) * 0.1;
    img.data[p * 4] = img.data[p * 4 + 1] = img.data[p * 4 + 2] = v * 255;
    img.data[p * 4 + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  return { tex: canvasTex(c, { srgb: false }), canvas: c };
}
// normal map dall'altezza del rumore (acqua)
export function normalFrom(noiseCanvas, strength = 2) {
  const N = noiseCanvas.width, d = noiseCanvas.getContext('2d').getImageData(0, 0, N, N).data;
  const c = cv(N, N), x = c.getContext('2d'), img = x.createImageData(N, N);
  const h = (i, j) => d[(((j + N) % N) * N + ((i + N) % N)) * 4] / 255;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const dx = (h(i + 1, j) - h(i - 1, j)) * strength, dy = (h(i, j + 1) - h(i, j - 1)) * strength, l = Math.hypot(dx, dy, 1);
      const p = (j * N + i) * 4;
      img.data[p] = (-dx / l) * 127 + 128;
      img.data[p + 1] = (-dy / l) * 127 + 128;
      img.data[p + 2] = (1 / l) * 127 + 128;
      img.data[p + 3] = 255;
    }
  x.putImageData(img, 0, 0);
  return canvasTex(c, { srgb: false });
}
export function glowTex() {
  const c = cv(64, 64), x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  return canvasTex(c, { repeat: false });
}
export function zebraTex() {
  // opaca (asfalto fra le strisce): con l'alpha test spariva da lontano
  const c = cv(64, 16), x = c.getContext('2d');
  x.fillStyle = '#4d4d4f';
  x.fillRect(0, 0, 64, 16);
  x.fillStyle = '#e6e6e0';
  x.fillRect(2, 0, 30, 16);
  noise(x, 64, 16, 26, 9);
  return canvasTex(c);
}

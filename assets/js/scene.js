/* scene.js — синтетические аэроснимки поля с объектами и лёгкий детектор (формат вывода как у YOLOv8) */
(function () {
  'use strict';
  const { mulberry32, gaussFactory, makeNoise, clamp } = window.UI;

  /* ---------- поле пшеницы (вид сверху) ---------- */
  function field(w, h, seed, opts) {
    opts = Object.assign({ rowPeriod: 7, stress: 0.35, soil: 0.12, scale: 1 / 180, angle: 0 }, opts || {});
    const nz = makeNoise(seed), nz2 = makeNoise(seed + 101), rng = mulberry32(seed + 7);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true }), img = ctx.createImageData(w, h), d = img.data;
    const health = new Float32Array(w * h);
    const ca = Math.cos(opts.angle), sa = Math.sin(opts.angle);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      // «здоровье» посевов: 1 — здоровые, 0 — сильный стресс
      let hv = nz(x * opts.scale, y * opts.scale, 4);
      hv = clamp((hv - 0.5) * 2.6 + 0.5 + (0.35 - opts.stress), 0, 1);
      const soilN = nz2(x * opts.scale * 1.3, y * opts.scale * 1.3, 3);
      const soil = soilN < opts.soil ? 1 : soilN < opts.soil + 0.05 ? (opts.soil + 0.05 - soilN) / 0.05 : 0;
      health[i] = hv * (1 - soil);
      const u = x * ca + y * sa;
      const row = 0.86 + 0.14 * Math.cos(2 * Math.PI * u / opts.rowPeriod);
      const grain = 0.93 + rng() * 0.14;
      // цвет: здоровые — зелёные, стресс — жёлто-бурые, почва — коричневая
      let r = 196 - 120 * hv, g = 170 + 10 * hv, b = 70 - 20 * hv;
      r = r * (1 - soil) + 128 * soil; g = g * (1 - soil) + 98 * soil; b = b * (1 - soil) + 70 * soil;
      const k = row * grain;
      d[i * 4] = clamp(r * k, 0, 255); d[i * 4 + 1] = clamp(g * k, 0, 255); d[i * 4 + 2] = clamp(b * k, 0, 255); d[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return { canvas: cv, health };
  }

  /* ---------- объекты ---------- */
  const TYPES = {
    tractor: { name: 'Трактор', en: 'tractor', size: [36, 20], obstacle: false, height: 3.2 },
    car:     { name: 'Автомобиль', en: 'car', size: [26, 12], obstacle: false, height: 1.6 },
    person:  { name: 'Человек', en: 'person', size: [7, 7], obstacle: false, height: 1.75 },
    cow:     { name: 'Корова', en: 'cow', size: [20, 9], obstacle: false, height: 1.4 },
    tree:    { name: 'Дерево', en: 'tree', size: [26, 26], obstacle: true, height: 9 },
    pole:    { name: 'Опора ЛЭП', en: 'power_pole', size: [10, 10], obstacle: true, height: 22 }
  };
  const TYPE_KEYS = Object.keys(TYPES);
  const CLASS_COLORS = { tractor: '#e4572e', car: '#2e86de', person: '#f9c80e', cow: '#9b5de5', tree: '#17a34a', pole: '#ff6fb5' };

  function drawObject(ctx, type, x, y, ang, rng) {
    const [L, W] = TYPES[type].size;
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    // тень (слабая, смещена на юго-восток)
    ctx.save(); ctx.rotate(-ang); ctx.globalAlpha = 0.18; ctx.fillStyle = '#000';
    if (type === 'pole') { ctx.fillRect(2, 2, 34, 3); } else if (type === 'tree') { ctx.beginPath(); ctx.ellipse(7, 7, W / 2, W / 2.3, 0, 0, Math.PI * 2); ctx.fill(); }
    else { ctx.fillRect(-L / 2 + 3, -W / 2 + 3, L, W); }
    ctx.restore();
    if (type === 'tractor') {
      const body = ['#c0392b', '#2d8a3e', '#1f5fa8'][Math.floor(rng() * 3)];
      ctx.fillStyle = '#141414'; ctx.fillRect(-L / 2 + 2, -W / 2 - 1, 9, W + 2); ctx.fillRect(L / 2 - 10, -W / 2, 7, W);
      ctx.fillStyle = body; ctx.fillRect(-L / 2 + 4, -W / 2 + 3, L - 6, W - 6);
      ctx.fillStyle = '#e8eef2'; ctx.fillRect(-L / 2 + 6, -W / 2 + 4, 11, W - 8);
      ctx.fillStyle = '#26323a'; ctx.fillRect(-L / 2 + 8, -W / 2 + 6, 7, W - 12);
    } else if (type === 'car') {
      const body = ['#f2f2f2', '#2b2f36', '#2b6cb0', '#b7b7b7', '#a0201c'][Math.floor(rng() * 5)];
      ctx.fillStyle = body; roundRect(ctx, -L / 2, -W / 2, L, W, 4); ctx.fill();
      ctx.fillStyle = '#1c2630'; ctx.fillRect(L / 2 - 9, -W / 2 + 2, 4, W - 4); ctx.fillRect(-L / 2 + 4, -W / 2 + 2, 3, W - 4);
    } else if (type === 'person') {
      const shirt = ['#ff3b30', '#0a84ff', '#ffffff', '#ff9500', '#5e5ce6'][Math.floor(rng() * 5)];
      ctx.fillStyle = shirt; ctx.beginPath(); ctx.ellipse(0, 0, 4, 3, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#3b2a20'; ctx.beginPath(); ctx.arc(0, 0, 2, 0, Math.PI * 2); ctx.fill();
    } else if (type === 'cow') {
      const pied = rng() < 0.5;
      ctx.fillStyle = pied ? '#f4f1ec' : '#5a3419'; ctx.beginPath(); ctx.ellipse(0, 0, L / 2 - 2, W / 2, 0, 0, Math.PI * 2); ctx.fill();
      if (pied) { ctx.fillStyle = '#151515'; ctx.beginPath(); ctx.ellipse(-3, -1, 4, 3, 0.4, 0, Math.PI * 2); ctx.fill(); ctx.beginPath(); ctx.ellipse(4, 2, 3, 2, 0, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = pied ? '#222' : '#3b210f'; ctx.beginPath(); ctx.ellipse(L / 2 - 1, 0, 3.2, 2.6, 0, 0, Math.PI * 2); ctx.fill();
    } else if (type === 'tree') {
      for (let k = 0; k < 7; k++) {
        const a = rng() * Math.PI * 2, r = rng() * W * 0.15;
        ctx.fillStyle = ['#1f4d22', '#24592a', '#183f1c'][k % 3];
        ctx.beginPath(); ctx.arc(Math.cos(a) * r, Math.sin(a) * r, W * (0.24 + rng() * 0.1), 0, Math.PI * 2); ctx.fill();
      }
    } else if (type === 'pole') {
      ctx.fillStyle = '#9aa3aa'; ctx.fillRect(-L / 2, -W / 2, L, W);
      ctx.strokeStyle = '#4b555c'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(-L / 2, -W / 2); ctx.lineTo(L / 2, W / 2); ctx.moveTo(L / 2, -W / 2); ctx.lineTo(-L / 2, W / 2); ctx.stroke();
    }
    ctx.restore();
  }
  function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function rotatedBox(type, x, y, ang) {
    const [L, W] = TYPES[type].size; const c = Math.abs(Math.cos(ang)), s = Math.abs(Math.sin(ang));
    const bw = L * c + W * s, bh = L * s + W * c;
    return { x: x - bw / 2, y: y - bh / 2, w: bw, h: bh };
  }

  /* кадр: поле + случайные объекты (с эталонной разметкой) */
  function render(w, h, seed, opts) {
    opts = Object.assign({ nObjects: 9, stress: 0.35 }, opts || {});
    const rng = mulberry32(seed * 7919 + 13);
    const f = field(w, h, seed, { stress: opts.stress, angle: rng() * 0.4 - 0.2 });
    const ctx = f.canvas.getContext('2d');
    const objects = [];
    let guard = 0;
    while (objects.length < opts.nObjects && guard++ < 500) {
      const type = opts.types ? opts.types[objects.length % opts.types.length] : TYPE_KEYS[Math.floor(rng() * TYPE_KEYS.length)];
      const ang = type === 'tree' || type === 'pole' ? 0 : rng() * Math.PI;
      const x = 30 + rng() * (w - 60), y = 30 + rng() * (h - 60);
      const box = rotatedBox(type, x, y, ang);
      if (objects.some(o => !(box.x > o.box.x + o.box.w + 14 || box.x + box.w + 14 < o.box.x || box.y > o.box.y + o.box.h + 14 || box.y + box.h + 14 < o.box.y))) continue;
      objects.push({ type, x, y, ang, box });
    }
    objects.forEach(o => drawObject(ctx, o.type, o.x, o.y, o.ang, rng));
    return { canvas: f.canvas, health: f.health, objects };
  }

  /* ---------- детектор: предложения регионов + классификатор Random Forest ---------- */
  function segment(imgData, opts) {
    opts = Object.assign({ block: 16, thr: 48, minArea: 20 }, opts || {});
    const { width: w, height: h, data: d } = imgData, B = opts.block;
    const bw = Math.ceil(w / B), bh = Math.ceil(h / B);
    const bg = new Float32Array(bw * bh * 3);
    const buf = [[], [], []];
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      buf[0].length = buf[1].length = buf[2].length = 0;
      for (let y = by * B; y < Math.min(h, by * B + B); y += 2) for (let x = bx * B; x < Math.min(w, bx * B + B); x += 2) {
        const i = (y * w + x) * 4; buf[0].push(d[i]); buf[1].push(d[i + 1]); buf[2].push(d[i + 2]);
      }
      for (let c = 0; c < 3; c++) { buf[c].sort((a, b) => a - b); bg[(by * bw + bx) * 3 + c] = buf[c][buf[c].length >> 1]; }
    }
    // сглаживание 3x3 подавляет зерно и текстуру рядков
    const sm = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let a0 = 0, a1 = 0, a2 = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const i = (yy * w + xx) * 4; a0 += d[i]; a1 += d[i + 1]; a2 += d[i + 2]; n++;
      }
      const q = (y * w + x) * 3; sm[q] = a0 / n; sm[q + 1] = a1 / n; sm[q + 2] = a2 / n;
    }
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const fx = clamp(x / B - 0.5, 0, bw - 1), fy = clamp(y / B - 0.5, 0, bh - 1);
      const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(bw - 1, x0 + 1), y1 = Math.min(bh - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
      const i = (y * w + x) * 3; let dist = 0;
      for (let c = 0; c < 3; c++) {
        const v = (bg[(y0 * bw + x0) * 3 + c] * (1 - tx) + bg[(y0 * bw + x1) * 3 + c] * tx) * (1 - ty) + (bg[(y1 * bw + x0) * 3 + c] * (1 - tx) + bg[(y1 * bw + x1) * 3 + c] * tx) * ty;
        dist += (sm[i + c] - v) ** 2;
      }
      mask[y * w + x] = Math.sqrt(dist) > opts.thr ? 1 : 0;
    }
    // морфология: эрозия убирает одиночные шумовые пиксели, двойная дилатация восстанавливает и склеивает части объекта
    const morph = (src, erode) => {
      const out = new Uint8Array(w * h);
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        let s = erode ? 1 : 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const v = src[(y + dy) * w + x + dx]; if (erode) s &= v; else s |= v; }
        out[y * w + x] = s;
      }
      return out;
    };
    const opened = morph(morph(mask, true), false);
    for (let i = 0; i < w * h; i++) mask[i] = opened[i];
    const m2 = morph(opened, false);
    // связные компоненты
    const lab = new Int32Array(w * h), blobs = [], stack = [];
    let id = 0;
    for (let p = 0; p < w * h; p++) {
      if (!m2[p] || lab[p]) continue;
      id++; let minx = w, miny = h, maxx = 0, maxy = 0, area = 0, sr = 0, sg = 0, sb = 0, dark = 0, core = 0;
      stack.push(p); lab[p] = id;
      while (stack.length) {
        const q = stack.pop(), x = q % w, y = (q / w) | 0;
        area++; if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
        if (mask[q]) { core++; const i = q * 4; sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; if (d[i] + d[i + 1] + d[i + 2] < 180) dark++; }
        if (x > 0 && m2[q - 1] && !lab[q - 1]) { lab[q - 1] = id; stack.push(q - 1); }
        if (x < w - 1 && m2[q + 1] && !lab[q + 1]) { lab[q + 1] = id; stack.push(q + 1); }
        if (y > 0 && m2[q - w] && !lab[q - w]) { lab[q - w] = id; stack.push(q - w); }
        if (y < h - 1 && m2[q + w] && !lab[q + w]) { lab[q + w] = id; stack.push(q + w); }
      }
      if (area < opts.minArea || core < 6) continue;
      const bwid = maxx - minx + 1, bhei = maxy - miny + 1;
      const mr = sr / core, mg = sg / core, mb = sb / core, mx = Math.max(mr, mg, mb), mn = Math.min(mr, mg, mb);
      blobs.push({
        box: { x: minx, y: miny, w: bwid, h: bhei },
        feat: [Math.max(bwid, bhei), Math.min(bwid, bhei), core, core / (bwid * bhei), mr, mg, mb, (mr + mg + mb) / 3, dark / core, mx ? (mx - mn) / mx : 0]
      });
    }
    return { blobs, mask };
  }
  const FEATURE_NAMES = ['длина', 'ширина', 'площадь', 'заполнение', 'R', 'G', 'B', 'яркость', 'доля тёмных', 'насыщенность'];

  function iou(a, b) {
    const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    return inter / (a.w * a.h + b.w * b.h - inter || 1);
  }
  function nms(dets, thr) {
    const s = dets.slice().sort((a, b) => b.conf - a.conf), keep = [];
    for (const d of s) if (!keep.some(k => k.cls === d.cls && iou(k.box, d.box) > thr)) keep.push(d);
    return keep;
  }

  // обучение классификатора регионов на синтетических кадрах с разметкой
  let trained = null;
  function trainDetector(nScenes, w, h) {
    nScenes = nScenes || 14; w = w || 640; h = h || 420;
    const X = [], y = [];
    for (let s = 0; s < nScenes; s++) {
      const sc = render(w, h, 1000 + s, { nObjects: 12, stress: 0.25 + (s % 4) * 0.1 });
      const im = sc.canvas.getContext('2d').getImageData(0, 0, w, h);
      const { blobs } = segment(im);
      blobs.forEach(b => {
        let best = -1, bi = 0;
        sc.objects.forEach((o, k) => { const v = iou(b.box, o.box); if (v > bi) { bi = v; best = k; } });
        X.push(b.feat); y.push(bi > 0.3 ? TYPE_KEYS.indexOf(sc.objects[best].type) : TYPE_KEYS.length); // последний класс — фон
      });
    }
    const model = window.ML.randomForest(X, y, { nTrees: 30, maxDepth: 9, rng: mulberry32(42) });
    trained = { model, nSamples: X.length, nScenes, classes: TYPE_KEYS.concat(['background']) };
    return trained;
  }
  function detect(canvas, opts) {
    opts = Object.assign({ conf: 0.45, iou: 0.5 }, opts || {});
    if (!trained) trainDetector();
    const t0 = performance.now();
    const im = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const { blobs, mask } = segment(im);
    let dets = [];
    blobs.forEach(b => {
      const p = trained.model.proba(b.feat);
      const k = p.indexOf(Math.max(...p.slice(0, TYPE_KEYS.length)));
      if (p[k] >= opts.conf) dets.push({ cls: TYPE_KEYS[k], conf: p[k], box: b.box, pBg: p[TYPE_KEYS.length] });
    });
    const before = dets.length;
    dets = nms(dets, opts.iou);
    return { dets, raw: blobs.length, beforeNms: before, ms: performance.now() - t0, mask };
  }
  function evaluate(dets, objects, thr) {
    thr = thr || 0.5; const used = new Set(); let tp = 0;
    const matches = dets.map(d => {
      let best = -1, bi = 0;
      objects.forEach((o, k) => { if (used.has(k) || o.type !== d.cls) return; const v = iou(d.box, o.box); if (v > bi) { bi = v; best = k; } });
      if (bi >= thr) { used.add(best); tp++; return { iou: bi, ok: true }; }
      return { iou: bi, ok: false };
    });
    return { tp, fp: dets.length - tp, fn: objects.length - tp, precision: dets.length ? tp / dets.length : 0, recall: objects.length ? tp / objects.length : 0, matches };
  }
  function drawDetections(ctx, dets, scale) {
    scale = scale || 1;
    ctx.save(); ctx.lineWidth = 2; ctx.font = '600 11px "JetBrains Mono", monospace'; ctx.textBaseline = 'top';
    dets.forEach(d => {
      const c = CLASS_COLORS[d.cls], b = d.box;
      ctx.strokeStyle = c; ctx.strokeRect(b.x * scale - 2, b.y * scale - 2, b.w * scale + 4, b.h * scale + 4);
      const label = `${TYPES[d.cls].en} ${d.conf.toFixed(2)}`, tw = ctx.measureText(label).width + 6;
      const ly = b.y * scale - 17 < 0 ? b.y * scale + b.h * scale + 3 : b.y * scale - 17;
      ctx.fillStyle = c; ctx.fillRect(b.x * scale - 2, ly, tw, 15);
      ctx.fillStyle = '#0b0f12'; ctx.fillText(label, b.x * scale + 1, ly + 2);
    });
    ctx.restore();
  }

  window.Scene = { field, render, drawObject, TYPES, TYPE_KEYS, CLASS_COLORS, segment, FEATURE_NAMES, trainDetector, detect, evaluate, iou, nms, drawDetections, get trained() { return trained; } };
})();

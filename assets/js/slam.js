/* slam.js — EKF-SLAM по точечным ориентирам + карта занятости (log-odds) по 2D-лидару */
(function () {
  'use strict';
  const { mulberry32, gaussFactory, clamp } = UI;

  const WORLD = {
    w: 120, h: 90,
    rects: [
      { name: 'Ангар', x0: 20, x1: 42, y0: 58, y1: 76, height: 9, color: '#8a96a3' },
      { name: 'Склад', x0: 78, x1: 100, y0: 12, y1: 26, height: 6, color: '#a3927a' },
      { name: 'Комбайн', x0: 86, x1: 94, y0: 58, y1: 63, height: 4, color: '#c9a227' },
      { name: 'Стог', x0: 58, x1: 64, y0: 4, y1: 10, height: 3, color: '#d8c27a' }
    ],
    marks: [ // ориентиры для EKF-SLAM: деревья и опоры
      { x: 14, y: 22, r: 2.5, kind: 'tree' }, { x: 36, y: 36, r: 2, kind: 'tree' }, { x: 60, y: 47, r: 0.8, kind: 'pole' },
      { x: 70, y: 80, r: 2.2, kind: 'tree' }, { x: 106, y: 46, r: 0.8, kind: 'pole' }, { x: 102, y: 78, r: 2.4, kind: 'tree' },
      { x: 3, y: 70, r: 2, kind: 'tree' }, { x: 48, y: 16, r: 0.8, kind: 'pole' }, { x: 115, y: 8, r: 2, kind: 'tree' }, { x: 75, y: 60, r: 0.8, kind: 'pole' },
      { x: 30, y: 48, r: 0.8, kind: 'pole' }, { x: 90, y: 42, r: 0.8, kind: 'pole' }, { x: 118, y: 50, r: 1.5, kind: 'tree' },
      { x: 62, y: 88, r: 0.8, kind: 'pole' }, { x: 24, y: 88, r: 0.8, kind: 'pole' }, { x: 2, y: 52, r: 0.8, kind: 'pole' }, { x: 40, y: 24, r: 1.8, kind: 'tree' }
    ],
    route: [[10, 46], [30, 28], [52, 30], [72, 32], [108, 30], [112, 66], [80, 72], [50, 84], [12, 84], [8, 60], [10, 46]],
    heightAt(x, y) {
      for (const r of WORLD.rects) if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) return r.height;
      for (const m of WORLD.marks) if (Math.hypot(x - m.x, y - m.y) <= m.r + 0.3) return m.kind === 'tree' ? 9 : 12;
      return 0;
    }
  };

  // пересечение луча с препятствиями
  function rayCast(x, y, a, maxR) {
    const dx = Math.cos(a), dy = Math.sin(a); let best = maxR;
    for (const r of WORLD.rects) { // слэб-метод
      let t0 = -Infinity, t1 = Infinity;
      for (const [o, d, lo, hi] of [[x, dx, r.x0, r.x1], [y, dy, r.y0, r.y1]]) {
        if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) { t0 = Infinity; break; } }
        else { let ta = (lo - o) / d, tb = (hi - o) / d; if (ta > tb) [ta, tb] = [tb, ta]; t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); }
      }
      if (t0 <= t1 && t0 > 0 && t0 < best) best = t0;
    }
    for (const m of WORLD.marks) {
      const fx = x - m.x, fy = y - m.y, b = fx * dx + fy * dy, c = fx * fx + fy * fy - m.r * m.r, disc = b * b - c;
      if (disc >= 0) { const t = -b - Math.sqrt(disc); if (t > 0 && t < best) best = t; }
    }
    return best;
  }

  function create(opts) {
    opts = Object.assign({ seed: 9, laps: 2, dt: 0.1, v: 2.5, nRays: 90, maxR: 20, res: 0.5, odoNoise: 1 }, opts || {});
    const rng = mulberry32(opts.seed), g = gaussFactory(rng);
    const GW = Math.round(WORLD.w / opts.res), GH = Math.round(WORLD.h / opts.res);
    const gridS = new Float32Array(GW * GH), gridO = new Float32Array(GW * GH);
    const r0 = WORLD.route[0], r1 = WORLD.route[1];
    const th0 = Math.atan2(r1[1] - r0[1], r1[0] - r0[0]);
    const truth = { x: r0[0], y: r0[1], th: th0 }, odo = { x: r0[0], y: r0[1], th: th0 };
    // EKF: состояние [x, y, θ, m1x, m1y, ...]
    let mu = [r0[0], r0[1], th0], P = [[0.01, 0, 0], [0, 0.01, 0], [0, 0, 0.001]];
    const lmIndex = new Map(); // id ориентира -> позиция в векторе состояния
    const sR = 0.15, sB = 1.5 * Math.PI / 180, vBias = 1 + 0.02 * opts.odoNoise, wBias = 0.0025 * opts.odoNoise;
    const st = { t: 0, wp: 1, lap: 0, done: false, trueTraj: [], odoTraj: [], slamTraj: [], lastScan: [], obs: [], ate: { s: 0, o: 0, n: 0 } };

    const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
    function updateGrid(grid, px, py, pth, scan) {
      const L_OCC = 0.85, L_FREE = -0.4;
      for (const s of scan) {
        const a = pth + s.a, ex = px + Math.cos(a) * s.r, ey = py + Math.sin(a) * s.r;
        const n = Math.ceil(s.r / (opts.res * 0.7));
        for (let k = 0; k < n; k++) {
          const cx = Math.floor((px + (ex - px) * k / n) / opts.res), cy = Math.floor((py + (ey - py) * k / n) / opts.res);
          if (cx < 0 || cy < 0 || cx >= GW || cy >= GH) break;
          const i = cy * GW + cx; grid[i] = Math.max(-5, grid[i] + L_FREE);
        }
        if (s.r < opts.maxR - 0.01) {
          const cx = Math.floor(ex / opts.res), cy = Math.floor(ey / opts.res);
          if (cx >= 0 && cy >= 0 && cx < GW && cy < GH) { const i = cy * GW + cx; grid[i] = Math.min(5, grid[i] + L_OCC - L_FREE); }
        }
      }
    }
    function visible(x, y, m) {
      const d = Math.hypot(m.x - x, m.y - y);
      return rayCast(x, y, Math.atan2(m.y - y, m.x - x), d) >= d - m.r - 0.05;
    }
    function step() {
      if (st.done) return;
      const dt = opts.dt;
      // --- управление по маршруту (истинное движение) ---
      const wp = WORLD.route[st.wp], dx = wp[0] - truth.x, dy = wp[1] - truth.y;
      if (Math.hypot(dx, dy) < 1.5) {
        st.wp++;
        if (st.wp >= WORLD.route.length) { st.lap++; st.wp = 1; if (st.lap >= opts.laps) { st.done = true; return; } }
      }
      const w = clamp(2.2 * wrap(Math.atan2(dy, dx) - truth.th), -1.2, 1.2), v = opts.v;
      truth.x += v * dt * Math.cos(truth.th); truth.y += v * dt * Math.sin(truth.th); truth.th = wrap(truth.th + w * dt);
      // --- одометрия (IMU + скорость) с шумом и смещением ---
      const vm = v * vBias + g() * 0.05 * v * opts.odoNoise, wm = w + wBias + g() * 0.03 * opts.odoNoise;
      odo.x += vm * dt * Math.cos(odo.th); odo.y += vm * dt * Math.sin(odo.th); odo.th = wrap(odo.th + wm * dt);
      // --- EKF: прогноз ---
      const th = mu[2], N = mu.length;
      mu[0] += vm * dt * Math.cos(th); mu[1] += vm * dt * Math.sin(th); mu[2] = wrap(th + wm * dt);
      const G = [[1, 0, -vm * dt * Math.sin(th)], [0, 1, vm * dt * Math.cos(th)], [0, 0, 1]];
      const qv = (0.06 * v * dt * opts.odoNoise) ** 2 + (0.03 * v * dt * opts.odoNoise) ** 2, qw = (0.035 * dt * opts.odoNoise) ** 2 + (0.02 * dt * opts.odoNoise) ** 2;
      const Q = [[qv, 0, 0], [0, qv, 0], [0, 0, qw]];
      // P_rr = G P_rr G^T + Q ; P_rm = G P_rm
      const Prr = [0, 1, 2].map(i => [0, 1, 2].map(j => P[i][j]));
      const GP = ML.M.mul(G, Prr), nPrr = ML.M.add(ML.M.mul(GP, ML.M.T(G)), Q);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) P[i][j] = nPrr[i][j];
      for (let j = 3; j < N; j++) {
        const c = [P[0][j], P[1][j], P[2][j]];
        for (let i = 0; i < 3; i++) { const v2 = G[i][0] * c[0] + G[i][1] * c[1] + G[i][2] * c[2]; P[i][j] = v2; P[j][i] = v2; }
      }
      // --- скан лидара (истинная поза + шум) ---
      const scan = [];
      for (let k = 0; k < opts.nRays; k++) {
        const a = -Math.PI + k * 2 * Math.PI / opts.nRays;
        let r = rayCast(truth.x, truth.y, truth.th + a, opts.maxR);
        if (r < opts.maxR) r = Math.max(0.1, r + g() * 0.05);
        scan.push({ a, r });
      }
      st.lastScan = scan;
      // --- наблюдения ориентиров (дальность, пеленг) и коррекция EKF ---
      st.obs = [];
      WORLD.marks.forEach((m, id) => {
        const d = Math.hypot(m.x - truth.x, m.y - truth.y);
        if (d > 24 || d < 1 || !visible(truth.x, truth.y, m)) return;
        const z = [d + g() * sR, wrap(Math.atan2(m.y - truth.y, m.x - truth.x) - truth.th + g() * sB)];
        st.obs.push(id);
        if (!lmIndex.has(id)) { // инициализация нового ориентира в векторе состояния
          const n = mu.length, ang = mu[2] + z[1];
          mu.push(mu[0] + z[0] * Math.cos(ang), mu[1] + z[0] * Math.sin(ang));
          const Gx = [[1, 0, -z[0] * Math.sin(ang)], [0, 1, z[0] * Math.cos(ang)]];
          const Gz = [[Math.cos(ang), -z[0] * Math.sin(ang)], [Math.sin(ang), z[0] * Math.cos(ang)]];
          const Rz = [[sR * sR, 0], [0, sB * sB]];
          const Pxx = [0, 1, 2].map(i => [0, 1, 2].map(j => P[i][j]));
          const Pll = ML.M.add(ML.M.mul(ML.M.mul(Gx, Pxx), ML.M.T(Gx)), ML.M.mul(ML.M.mul(Gz, Rz), ML.M.T(Gz)));
          const Plx = ML.M.mul(Gx, [0, 1, 2].map(i => P[i].slice())); // 2 x n
          P.forEach((row, i) => row.push(Plx[0][i], Plx[1][i]));
          P.push(Plx[0].concat(Pll[0]), Plx[1].concat(Pll[1]));
          lmIndex.set(id, n);
          return;
        }
        const j = lmIndex.get(id), n = mu.length;
        const ddx = mu[j] - mu[0], ddy = mu[j + 1] - mu[1], q = ddx * ddx + ddy * ddy, sq = Math.sqrt(q);
        const zh = [sq, wrap(Math.atan2(ddy, ddx) - mu[2])];
        // разреженный якобиан H (2 x n)
        const H = [new Array(n).fill(0), new Array(n).fill(0)];
        H[0][0] = -ddx / sq; H[0][1] = -ddy / sq; H[1][0] = ddy / q; H[1][1] = -ddx / q; H[1][2] = -1;
        H[0][j] = ddx / sq; H[0][j + 1] = ddy / sq; H[1][j] = -ddy / q; H[1][j + 1] = ddx / q;
        const idx = [0, 1, 2, j, j + 1];
        const PHt = P.map(row => [0, 1].map(r => idx.reduce((s, c) => s + row[c] * H[r][c], 0))); // n x 2
        const S = [[0, 0], [0, 0]];
        for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) S[a][b] = idx.reduce((s, c) => s + H[a][c] * PHt[c][b], 0) + (a === b ? (a ? sB * sB : sR * sR) : 0);
        const det = S[0][0] * S[1][1] - S[0][1] * S[1][0], Si = [[S[1][1] / det, -S[0][1] / det], [-S[1][0] / det, S[0][0] / det]];
        const innov = [z[0] - zh[0], wrap(z[1] - zh[1])];
        if (innov[0] * (Si[0][0] * innov[0] + Si[0][1] * innov[1]) + innov[1] * (Si[1][0] * innov[0] + Si[1][1] * innov[1]) > 25) return; // ворота
        const K = PHt.map(r => [r[0] * Si[0][0] + r[1] * Si[1][0], r[0] * Si[0][1] + r[1] * Si[1][1]]);
        for (let i = 0; i < n; i++) mu[i] += K[i][0] * innov[0] + K[i][1] * innov[1];
        mu[2] = wrap(mu[2]);
        // P = P - K (H P) ; H P = (P H^T)^T
        for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) P[a][b] -= K[a][0] * PHt[b][0] + K[a][1] * PHt[b][1];
        // симметризация и защита диагонали — численная устойчивость
        for (let a = 0; a < n; a++) { P[a][a] = Math.max(P[a][a], 1e-6); for (let b = a + 1; b < n; b++) { const v = (P[a][b] + P[b][a]) / 2; P[a][b] = v; P[b][a] = v; } }
      });
      updateGrid(gridS, mu[0], mu[1], mu[2], scan);
      updateGrid(gridO, odo.x, odo.y, odo.th, scan);
      st.t += dt;
      st.ate.s += (mu[0] - truth.x) ** 2 + (mu[1] - truth.y) ** 2; st.ate.o += (odo.x - truth.x) ** 2 + (odo.y - truth.y) ** 2; st.ate.n++;
      if (Math.round(st.t / dt) % 3 === 0) { st.trueTraj.push([truth.x, truth.y]); st.odoTraj.push([odo.x, odo.y]); st.slamTraj.push([mu[0], mu[1]]); }
    }
    function landmarks() {
      const out = [];
      lmIndex.forEach((j, id) => out.push({ id, x: mu[j], y: mu[j + 1], pxx: P[j][j], pyy: P[j + 1][j + 1], pxy: P[j][j + 1], truth: WORLD.marks[id] }));
      return out;
    }
    function mapAccuracy(grid) { // сравнение с эталонной картой по известным клеткам
      let known = 0, correct = 0;
      for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) {
        const l = grid[cy * GW + cx]; if (Math.abs(l) < 0.5) continue; known++;
        const occTrue = WORLD.heightAt((cx + 0.5) * opts.res, (cy + 0.5) * opts.res) > 0;
        let near = occTrue;
        if (!near && l > 0) for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1 && !near; dx++) near = WORLD.heightAt((cx + 0.5 + dx) * opts.res, (cy + 0.5 + dy) * opts.res) > 0;
        if ((l > 0) === occTrue || (l > 0 && near)) correct++;
      }
      return { known: known / (GW * GH), acc: known ? correct / known : 0 };
    }
    return { opts, st, truth, odo, get mu() { return mu; }, get P() { return P; }, step, landmarks, gridS, gridO, GW, GH, mapAccuracy,
      ate: () => ({ slam: Math.sqrt(st.ate.s / Math.max(1, st.ate.n)), odo: Math.sqrt(st.ate.o / Math.max(1, st.ate.n)) }) };
  }

  /* ---------- отрисовка ---------- */
  function drawGrid(ctx, sim, grid, W, H) {
    const img = ctx.createImageData(sim.GW, sim.GH);
    for (let cy = 0; cy < sim.GH; cy++) for (let cx = 0; cx < sim.GW; cx++) {
      const l = grid[cy * sim.GW + cx], p = 1 - 1 / (1 + Math.exp(l)), v = Math.round(255 * (1 - p));
      const i = ((sim.GH - 1 - cy) * sim.GW + cx) * 4;
      if (Math.abs(l) < 0.05) { img.data[i] = 190; img.data[i + 1] = 196; img.data[i + 2] = 200; }
      else { img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = Math.min(255, v + 6); }
      img.data[i + 3] = 255;
    }
    const tmp = document.createElement('canvas'); tmp.width = sim.GW; tmp.height = sim.GH; tmp.getContext('2d').putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false; ctx.drawImage(tmp, 0, 0, W, H); ctx.imageSmoothingEnabled = true;
  }
  function draw3D(ctx, sim, W, H, P) {
    ctx.fillStyle = P.surface || '#fff'; ctx.fillRect(0, 0, W, H);
    const s = 3.1, ox = W * 0.47, oy = 70, cos = Math.cos(Math.PI / 6), sin = Math.sin(Math.PI / 6);
    const iso = (x, y, z) => [ox + (x - y) * cos * s, oy + (x + y) * sin * s - z * s * 0.9];
    const res = sim.opts.res;
    // основание
    const base = [[0, 0], [WORLD.w, 0], [WORLD.w, WORLD.h], [0, WORLD.h]].map(([x, y]) => iso(x, WORLD.h - y, 0));
    ctx.fillStyle = '#d9cf9a'; ctx.beginPath(); base.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill();
    // свободные исследованные клетки
    ctx.fillStyle = 'rgba(255,255,255,.35)';
    const cells = [];
    for (let cy = 0; cy < sim.GH; cy++) for (let cx = 0; cx < sim.GW; cx++) {
      const l = sim.gridS[cy * sim.GW + cx];
      if (l > 1) { const x = (cx + 0.5) * res, y = (cy + 0.5) * res; let h = WORLD.heightAt(x, y); if (!h) for (let k = 0; k < 9 && !h; k++) h = WORLD.heightAt(x + (k % 3 - 1) * res, y + ((k / 3 | 0) - 1) * res); cells.push([cx, cy, h || 2]); }
    }
    // сортировка «от дальнего к ближнему»
    cells.sort((a, b) => (a[0] + (sim.GH - a[1])) - (b[0] + (sim.GH - b[1])));
    for (const [cx, cy, h] of cells) {
      const x = cx * res, y = WORLD.h - (cy + 1) * res, z = h, r = res;
      const t = [iso(x, y, z), iso(x + r, y, z), iso(x + r, y + r, z), iso(x, y + r, z)];
      const hue = h >= 9 ? [70, 120, 80] : h >= 6 ? [140, 130, 110] : [150, 140, 90];
      const f = (pts, k) => { ctx.fillStyle = `rgb(${hue.map(c => Math.round(c * k)).join(',')})`; ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill(); };
      f([iso(x, y + r, z), iso(x + r, y + r, z), iso(x + r, y + r, 0), iso(x, y + r, 0)], 0.75);
      f([iso(x + r, y, z), iso(x + r, y + r, z), iso(x + r, y + r, 0), iso(x + r, y, 0)], 0.6);
      f(t, 1.05);
    }
    // траектория дрона на высоте 6 м
    ctx.strokeStyle = '#0e6a86'; ctx.lineWidth = 1.6; ctx.beginPath();
    sim.st.slamTraj.forEach(([x, y], i) => { const p = iso(x, WORLD.h - y, 6); i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }); ctx.stroke();
  }

  window.SLAM = { WORLD, create, rayCast, drawGrid, draw3D };
})();

(function () {
  'use strict';
  const { $, $$, bindRange, metric, setupCanvas, chart, palette, geo, SITE, fmt, mulberry32, gaussFactory, makeLog, clamp, store } = UI;
  const P = palette();
  const FW = 640, FH = 420, SH = 2200, GSD = 2 * 40 * Math.tan(42 * Math.PI / 180) / FW; // м/пикс.
  const DT = 0.5; // с между кадрами
  const ctx = setupCanvas($('#frame'), FW, FH);
  const off = document.createElement('canvas'); off.width = FW; off.height = FH; const octx = off.getContext('2d', { willReadFrequently: true });
  const log = makeLog($('#log'), 400);
  let exgThr = 0.19;
  bindRange('exg', v => exgThr = v, v => fmt(v, 2));

  /* ---------------- мир: полоса поля с объектами ---------------- */
  let strip, statics, movers, drone, stats, tracks, nextTrackId, series, adaptK, lastDecision, finished, frameNo;
  function buildWorld() {
    strip = Scene.field(FW, SH, 77, { stress: 0.42 }).canvas;
    const sctx = strip.getContext('2d'), r = mulberry32(5);
    statics = [{ type: 'tree', x: 520, y: 1650 }, { type: 'pole', x: 326, y: 980 }, { type: 'pole', x: 96, y: 975 }, { type: 'tree', x: 150, y: 520 }, { type: 'tree', x: 470, y: 260 }];
    statics.forEach(s => Scene.drawObject(sctx, s.type, s.x, s.y, 0, r));
    movers = [
      { id: 1, type: 'tractor', x: 450, y: 1950, vx: 0, vy: -12, turn: 0 },
      { id: 2, type: 'person', x: 200, y: 1380, vx: 10, vy: -2, turn: 0.25 },
      { id: 3, type: 'cow', x: 380, y: 720, vx: -5, vy: 4, turn: 0.35 },
      { id: 4, type: 'car', x: 36, y: 120, vx: 0, vy: 55, turn: 0 }
    ];
    drone = { y: SH - FH / 2 - 10, v: 6, vBase: 6, alt: 40, lateral: 0 };
    stats = { frames: 0, dropped: 0, dets: 0, anomFrames: 0, msgs: 0, decisions: 0, actions: {} };
    tracks = []; nextTrackId = 1; series = { lab: [], I: [], v: [], an: [] }; adaptK = 1; lastDecision = null; finished = false; frameNo = 0;
  }
  const rngMove = mulberry32(99), gMove = gaussFactory(rngMove), gNoise = gaussFactory(mulberry32(1234));
  function moveWorld() {
    movers.forEach(m => {
      if (m.turn) { const a = gMove() * m.turn * DT, c = Math.cos(a), s = Math.sin(a); const vx = m.vx * c - m.vy * s, vy = m.vx * s + m.vy * c; m.vx = vx; m.vy = vy; }
      m.x = clamp(m.x + m.vx * DT, 20, FW - 20); m.y += m.vy * DT;
      if (m.x <= 20 || m.x >= FW - 20) m.vx = -m.vx;
    });
    drone.y -= drone.v / GSD * DT;
  }
  function composeFrame() {
    const top = Math.round(drone.y - FH / 2);
    octx.drawImage(strip, 0, top, FW, FH, 0, 0, FW, FH);
    movers.forEach(m => { const yy = m.y - top; if (yy > -30 && yy < FH + 30) Scene.drawObject(octx, m.type, m.x, yy, Math.atan2(m.vy, m.vx), mulberry32(m.id)); });
    return top;
  }

  /* ---------------- проверка аномалий текстуры (индекс ExG) ---------------- */
  // чистая функция: блоки 40×40 с индексом ExG ниже порога (без блоков, занятых объектами)
  function exgBlocks(d, w, h, thr, dets) {
    const B = 40, out = []; let n = 0;
    for (let by = 0; by < (h / B | 0); by++) for (let bx = 0; bx < (w / B | 0); bx++) {
      const x0 = bx * B, y0 = by * B;
      if ((dets || []).some(t => t.box.x < x0 + B && t.box.x + t.box.w > x0 && t.box.y < y0 + B && t.box.y + t.box.h > y0)) continue;
      let s = 0, k = 0;
      for (let y = y0; y < y0 + B; y += 3) for (let x = x0; x < x0 + B; x += 3) { const i = (y * w + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2]; s += (2 * g - r - b) / (r + g + b + 1); k++; }
      n++; const exg = s / k; if (exg < thr) out.push({ x: x0, y: y0, exg });
    }
    return { blocks: out, frac: out.length / Math.max(1, n) };
  }
  function textureAnomalies(dets) { return exgBlocks(octx.getImageData(0, 0, FW, FH).data, FW, FH, exgThr, dets); }
  const ANOM_TRIGGER = 0.12; // доля аномальных блоков, при которой кадр считается аномальным
  // ветвление блок-схемы (рисунок 2): путь по блокам для заданного кадра
  function route(frameOk, nObjects, anomFrac) {
    const p = ['get', 'q1'];
    if (!frameOk) return p.concat('cont');
    p.push('detect', 'anom', 'gps', 'q2');
    if (!nObjects && anomFrac <= ANOM_TRIGGER) return p;
    p.push('msg');
    if (!nObjects) return p.concat('send');
    return p.concat('ctrl', 'ai', 'dec', 'adapt', 'fb', 'adapt2');
  }
  function buildMessage(frame, lat, lon, dets, anomFrac) {
    return { frame, lat: +lat.toFixed(6), lon: +lon.toFixed(6), objects: dets.map(d => d.cls), anomaly_pct: +(anomFrac * 100).toFixed(1) };
  }
  function adaptStep(k, dPrev, dNow) { return dNow >= dPrev - 0.2 ? Math.max(1, k * 0.9) : Math.min(1.6, k * 1.2); }

  /* ---------------- CNN–LSTM ---------------- */
  const SEQ = 8; let model = null, nnInfo = null;
  function genSeq(r, g) { // траектория: скорость 0–3 м/с, случайный поворот, шум детекции
    let sp = r() * 3, hd = r() * Math.PI * 2, x = 0, y = 0; const pos = [];
    const turnRate = (r() - 0.5) * 0.6, jitter = 0.15 + r() * 0.3;
    for (let k = 0; k < SEQ + 2; k++) { hd += turnRate * DT + g() * jitter * DT; sp = clamp(sp + g() * 0.2, 0, 3.2); x += sp * Math.cos(hd) * DT; y += sp * Math.sin(hd) * DT; pos.push([x, y]); }
    const noisy = pos.map(p => [p[0] + g() * 0.15, p[1] + g() * 0.15]);
    const disp = []; for (let k = 1; k <= SEQ; k++) disp.push([(noisy[k][0] - noisy[k - 1][0]) / 2, (noisy[k][1] - noisy[k - 1][1]) / 2]);
    const target = [(pos[SEQ + 1][0] - pos[SEQ][0]) / 2, (pos[SEQ + 1][1] - pos[SEQ][1]) / 2];
    return { disp, target };
  }
  async function trainNN() {
    if (!NN.available()) { $('#nn-status').textContent = 'TensorFlow.js недоступен: прогноз выполняется моделью постоянной скорости в EKF.'; NN.unavailableMessage($('#nn-table')); return; }
    const r = mulberry32(31), g = gaussFactory(r), X = [], Y = [];
    for (let i = 0; i < 1000; i++) { const s = genSeq(r, g); X.push(s.disp); Y.push(s.target); }
    const Xt = [], Yt = []; for (let i = 0; i < 300; i++) { const s = genSeq(r, g); Xt.push(s.disp); Yt.push(s.target); }
    model = NN.build({ seqLen: SEQ, nFeat: 2, nOut: 2, filters: 12, units: 20, lr: 0.01 });
    const lossChart = chart($('#ch-loss'), { type: 'line', data: { labels: [], datasets: [{ label: 'обучение', data: [], borderColor: P.accent, pointRadius: 0 }, { label: 'валидация', data: [], borderColor: P.wheat, pointRadius: 0 }] }, options: { animation: false, scales: { x: { title: { display: true, text: 'эпоха' } }, y: { type: 'logarithmic', title: { display: true, text: 'MSE' } } } } });
    const t0 = performance.now();
    await NN.train(model, X, Y, { epochs: 14, batchSize: 100, onEpoch: (ep, l) => {
      lossChart.data.labels.push(ep + 1); lossChart.data.datasets[0].data.push(l.loss); lossChart.data.datasets[1].data.push(l.val_loss); lossChart.update('none');
      $('#nn-status').textContent = `Обучение CNN–LSTM: эпоха ${ep + 1}/14, MSE ${l.loss.toExponential(2)}`;
    } });
    const pred = NN.predict(model, Xt);
    let eNN = 0, eCV = 0, eAvg = 0;
    Yt.forEach((y, i) => {
      const d = Xt[i], last = d[SEQ - 1], avg = [0, 1].map(c => (d[SEQ - 1][c] + d[SEQ - 2][c] + d[SEQ - 3][c]) / 3);
      eNN += Math.hypot(pred[i][0] - y[0], pred[i][1] - y[1]) * 2; eCV += Math.hypot(last[0] - y[0], last[1] - y[1]) * 2; eAvg += Math.hypot(avg[0] - y[0], avg[1] - y[1]) * 2;
    });
    nnInfo = { nn: eNN / Yt.length, cv: eCV / Yt.length, avg: eAvg / Yt.length, params: model.countParams(), sec: (performance.now() - t0) / 1000 };
    $('#nn-table').innerHTML = `<tr><th>Прогноз смещения на 0,5 с (300 тестовых треков)</th><th class="num">Ошибка, м</th></tr>
      <tr><td>Последнее смещение (модель постоянной скорости)</td><td class="num">${fmt(nnInfo.cv, 3)}</td></tr>
      <tr><td>Среднее 3 последних смещений</td><td class="num">${fmt(nnInfo.avg, 3)}</td></tr>
      <tr><td><b>CNN–LSTM</b> (${nnInfo.params} параметров, обучение ${fmt(nnInfo.sec, 1)} с)</td><td class="num"><b>${fmt(nnInfo.nn, 3)}</b></td></tr>`;
    store('nn7', nnInfo);
  }
  function nnPredictBatch(dispSeqs) {
    if (!model) return dispSeqs.map(d => [d[SEQ - 1][0], d[SEQ - 1][1]]);
    return NN.predict(model, dispSeqs);
  }

  /* ---------------- трекинг + EKF ---------------- */
  const M = ML.M;
  function newTrack(det, wx, wy) {
    return { id: nextTrackId++, cls: det.cls, hist: [[wx, wy]], x: [wx, wy, 0, 0], P: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 4, 0], [0, 0, 0, 4]], miss: 0, pred: [] };
  }
  function ekfStep(tr, z, nnDisp) {
    const F = [[1, 0, DT, 0], [0, 1, 0, DT], [0, 0, 1, 0], [0, 0, 0, 1]], Q = [[0.05, 0, 0, 0], [0, 0.05, 0, 0], [0, 0, 0.3, 0], [0, 0, 0, 0.3]];
    let x = tr.x.slice();
    if (nnDisp) x = [x[0] + nnDisp[0] * 2, x[1] + nnDisp[1] * 2, nnDisp[0] * 2 / DT, nnDisp[1] * 2 / DT]; // модель движения от CNN–LSTM
    else x = [x[0] + x[2] * DT, x[1] + x[3] * DT, x[2], x[3]];
    let Pk = M.add(M.mul(M.mul(F, tr.P), M.T(F)), Q);
    if (z) {
      const H = [[1, 0, 0, 0], [0, 1, 0, 0]], R = [[0.09, 0], [0, 0.09]];
      const S = M.add(M.mul(M.mul(H, Pk), M.T(H)), R), K = M.mul(M.mul(Pk, M.T(H)), M.inv(S));
      const y = [z[0] - x[0], z[1] - x[1]];
      x = x.map((v, i) => v + K[i][0] * y[0] + K[i][1] * y[1]);
      Pk = M.mul(M.sub(M.eye(4), M.mul(K, H)), Pk);
    }
    tr.x = x; tr.P = Pk;
  }
  function dispSeq(tr) {
    const h = tr.hist.slice(-(SEQ + 1)); const d = [];
    for (let k = 1; k < h.length; k++) d.push([(h[k][0] - h[k - 1][0]) / 2, (h[k][1] - h[k - 1][1]) / 2]);
    while (d.length < SEQ) d.unshift([0, 0]);
    return d;
  }

  /* ---------------- нечёткий вывод Мамдани ---------------- */
  const F = ML.fuzzy;
  const FS = {
    inputs: {
      dist: { range: [0, 60], terms: { near: F.trapmf(0, 0, 5, 10), mid: F.trimf(6, 14, 24), far: F.trapmf(18, 28, 60, 60) } },
      danger: { range: [0, 1], terms: { low: F.trapmf(0, 0, 0.25, 0.45), mid: F.trimf(0.3, 0.55, 0.8), high: F.trapmf(0.65, 0.85, 1, 1) } },
      anom: { range: [0, 100], terms: { none: F.trapmf(0, 0, 5, 12), mod: F.trimf(6, 18, 32), strong: F.trapmf(24, 40, 100, 100) } }
    },
    output: { range: [0, 100], terms: { none: F.trapmf(0, 0, 8, 22), corr: F.trimf(12, 35, 55), man: F.trimf(45, 65, 85), stop: F.trapmf(75, 90, 100, 100) } },
    rules: [
      { if: { dist: 'near', danger: 'high' }, then: 'stop' }, { if: { dist: 'near', danger: 'mid' }, then: 'man' }, { if: { dist: 'near', danger: 'low' }, then: 'corr' },
      { if: { dist: 'mid', danger: 'high' }, then: 'man' }, { if: { dist: 'mid', danger: 'mid' }, then: 'corr' }, { if: { dist: 'mid', danger: 'low' }, then: 'corr', w: 0.6 },
      { if: { anom: 'strong' }, then: 'man' }, { if: { anom: 'mod' }, then: 'corr' }, { if: { dist: 'far', anom: 'none' }, then: 'none' }
    ]
  };
  const DANGER = { person: 0.9, cow: 0.75, tractor: 0.55, car: 0.6, tree: 0.3, pole: 0.3 };

  /* ---------------- блок-схема ---------------- */
  const tempo = () => +$('#tempo').value;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function visit(id, share) {
    $$('.flow .nd.on').forEach(n => n.classList.remove('on'));
    const n = $('#n-' + id); if (n) { n.classList.add('on'); n.classList.add('seen'); }
    await sleep(tempo() * (share || 0.08));
  }

  /* ---------------- один проход алгоритма ---------------- */
  let busy = false;
  async function processFrame() {
    if (busy || finished) return; busy = true;
    try {
      frameNo++;
      const t = (frameNo * DT).toFixed(1) + ' c';
      await visit('get');
      moveWorld();
      if (drone.y - FH / 2 < 0) { await finish(); return; }
      const top = composeFrame();
      stats.frames++;
      await visit('q1');
      if (gNoise() > 1.6) { // ≈5% кадров теряется в радиоканале
        stats.dropped++; await visit('cont', 0.12); log.add(`Кадр ${frameNo} не получен (потеря пакетов) → continue`, 'warn', t);
        drawFrame([], { blocks: [] }, top); pushSeries(0); return;
      }
      await visit('detect');
      const det = Scene.detect(off, { conf: 0.45, iou: 0.5 });
      stats.dets += det.dets.length;
      await visit('anom');
      const an = textureAnomalies(det.dets);
      await visit('gps');
      const gpsE = -150 + gNoise() * 1.2, gpsN = -300 + (SH - drone.y) * GSD + gNoise() * 1.2;
      const ll = geo.offset(SITE.lat, SITE.lon, gpsE, gpsN);
      // обновление треков (мировые координаты, м)
      const toW = d => [(d.box.x + d.box.w / 2) * GSD, (SH - (d.box.y + d.box.h / 2 + top)) * GSD];
      const used = new Set();
      tracks.forEach(tr => tr._z = null);
      det.dets.forEach(d => {
        const w = toW(d); let best = null, bd = 6;
        tracks.forEach(tr => { if (used.has(tr) || tr.cls !== d.cls) return; const dd = Math.hypot(tr.x[0] - w[0], tr.x[1] - w[1]); if (dd < bd) { bd = dd; best = tr; } });
        if (best) { used.add(best); best._z = w; best._det = d; } else { const tr = newTrack(d, w[0], w[1]); tr._z = w; tr._det = d; tr._new = true; tracks.push(tr); used.add(tr); }
      });
      await visit('q2');
      const hasObj = det.dets.length > 0, hasAn = an.frac > ANOM_TRIGGER;
      if (hasAn) stats.anomFrames++;
      if (!hasObj && !hasAn) {
        log.add(`Кадр ${frameNo}: объектов и аномалий нет → следующий кадр`, '', t);
        tracks = tracks.filter(tr => ++tr.miss < 4);
        drawFrame(det.dets, an, top); pushSeries(0); restoreSpeed(); return;
      }
      await visit('msg');
      const msg = buildMessage(frameNo, ll.lat, ll.lon, det.dets, an.frac);
      if (!hasObj) {
        await visit('send', 0.12); stats.msgs++;
        log.add(`Аномалия текстуры ${fmt(an.frac * 100, 0)}% кадра → сообщение оператору ${JSON.stringify(msg)}`, 'info', t);
        drawFrame(det.dets, an, top); pushSeries(0, an.frac); restoreSpeed(); return;
      }
      await visit('ctrl');
      // EKF + CNN–LSTM для всех треков (пакетно)
      const active = tracks.filter(tr => tr._z || tr.miss < 3);
      const ready = active.filter(tr => tr.hist.length > 2);
      const nnD = ready.length ? nnPredictBatch(ready.map(dispSeq)) : [];
      active.forEach(tr => {
        const k = ready.indexOf(tr); ekfStep(tr, tr._z, k >= 0 ? nnD[k] : null);
        if (tr._z) { tr.hist.push([tr.x[0], tr.x[1]]); tr.miss = 0; } else tr.miss++;
      });
      tracks = tracks.filter(tr => tr.miss < 4);
      // прогноз на 3 с вперёд (6 шагов, авторегрессия)
      const fut = ready.length ? ready.map(tr => ({ tr, seq: dispSeq(tr), pos: [tr.x[0], tr.x[1]], pts: [] })) : [];
      for (let s = 0; s < 6 && fut.length; s++) {
        const d = nnPredictBatch(fut.map(f => f.seq));
        fut.forEach((f, i) => { f.pos = [f.pos[0] + d[i][0] * 2, f.pos[1] + d[i][1] * 2]; f.pts.push(f.pos.slice()); f.seq = f.seq.slice(1).concat([d[i]]); });
      }
      fut.forEach(f => f.tr.pred = f.pts);
      await visit('ai', 0.12);
      // оценка самого опасного объекта: минимальное сближение с дроном за 3 с
      const dW = [FW / 2 * GSD, (SH - drone.y) * GSD];
      let worst = null;
      tracks.filter(tr => tr._z).forEach(tr => {
        const pts = [[tr.x[0], tr.x[1]]].concat(tr.pred || []);
        let dmin = Infinity; pts.forEach((p, k) => { const dy = dW[1] + drone.v * DT * k; dmin = Math.min(dmin, Math.hypot(p[0] - dW[0], p[1] - dy)); });
        const lateral = Math.abs(tr.x[0] - dW[0]), ahead = tr.x[1] - dW[1];
        let danger = DANGER[tr.cls];
        if (Scene.TYPES[tr.cls].obstacle && lateral < 10 && ahead > -2) danger = 1; // препятствие на курсе
        else if (!Scene.TYPES[tr.cls].obstacle && drone.alt >= 60) danger *= 0.6;   // после набора высоты риск для наземных объектов ниже
        const res = F.mamdani(FS, { dist: Math.min(dmin, 60), danger, anom: an.frac * 100 });
        if (!worst || res.value > worst.I) worst = { tr, I: res.value, dmin, danger, lateral, ahead };
      });
      if (!worst) { pushSeries(0, an.frac); drawFrame(det.dets, an, top); return; }
      await visit('dec');
      const I = Math.min(100, worst.I * adaptK);
      const name = Scene.TYPES[worst.tr.cls].name;
      let action;
      if (I < 25) action = 'Продолжить полёт по маршруту';
      else if (Scene.TYPES[worst.tr.cls].obstacle && worst.danger === 1) action = `Облёт препятствия «${name}»: смещение ${worst.tr.x[0] > dW[0] ? 'влево' : 'вправо'} на 12 м`;
      else if (worst.tr.cls === 'person' || worst.tr.cls === 'cow') action = `Набор высоты до 60 м и снижение скорости (рядом ${name.toLowerCase()})`;
      else if (I > 70) action = `Зависание: ожидание проезда (${name.toLowerCase()})`;
      else action = `Снижение скорости, сопровождение объекта «${name}»`;
      stats.decisions++; stats.actions[action.split(':')[0].split('(')[0].trim()] = (stats.actions[action.split(':')[0].split('(')[0].trim()] || 0) + 1;
      await visit('adapt');
      const prevV = drone.v;
      drone.v = Math.max(1.5, drone.vBase * (1 - 0.6 * I / 100));
      if (action.startsWith('Набор')) drone.alt = 60; else if (I < 25) drone.alt = 40;
      if (action.startsWith('Облёт')) drone.lateral = worst.tr.x[0] > dW[0] ? -12 : 12;
      log.add(`Кадр ${frameNo}: ${name} (трек #${worst.tr.id}), сближение за 3 с ${fmt(worst.dmin, 1)} м, опасность ${fmt(worst.danger, 2)} → вмешательство ${fmt(I, 0)} → ${action}; v ${fmt(prevV, 1)} → ${fmt(drone.v, 1)} м/с`, I > 60 ? 'bad' : I > 25 ? 'warn' : 'ok', t);
      await visit('fb');
      if (lastDecision && lastDecision.trackId === worst.tr.id) {
        const better = worst.dmin >= lastDecision.dmin - 0.2;
        adaptK = adaptStep(adaptK, lastDecision.dmin, worst.dmin);
        log.add(`Обратная связь: сближение ${fmt(lastDecision.dmin, 1)} → ${fmt(worst.dmin, 1)} м, ${better ? 'риск не растёт' : 'риск растёт'}; коэффициент адаптации ${fmt(adaptK, 2)}`, better ? 'ok' : 'warn', t);
      }
      await visit('adapt2');
      lastDecision = { trackId: worst.tr.id, dmin: worst.dmin };
      if (hasAn) { stats.msgs++; log.add(`Сообщение: ${JSON.stringify(msg)}`, 'info', t); }
      drawFrame(det.dets, an, top, worst);
      pushSeries(I, an.frac);
    } finally { busy = false; updateMetrics(); }
  }
  function restoreSpeed() { drone.v = Math.min(drone.vBase, drone.v + 1.5); drone.lateral *= 0.5; if (drone.alt > 40) drone.alt -= 5; }
  function pushSeries(I, an) {
    series.lab.push(frameNo); series.I.push(+I.toFixed(1)); series.v.push(+drone.v.toFixed(2)); series.an.push(+((an || 0) * 100).toFixed(1));
    ch.data.labels = series.lab; ch.data.datasets[0].data = series.I; ch.data.datasets[1].data = series.v; ch.data.datasets[2].data = series.an; ch.update('none');
  }
  function drawFrame(dets, an, top, worst) {
    ctx.drawImage(off, 0, 0);
    ctx.fillStyle = 'rgba(214,40,40,.22)'; ctx.strokeStyle = 'rgba(214,40,40,.55)';
    an.blocks.forEach(b => { ctx.fillRect(b.x, b.y, 40, 40); ctx.strokeRect(b.x + 0.5, b.y + 0.5, 39, 39); });
    Scene.drawDetections(ctx, dets);
    // прогнозы CNN–LSTM–EKF
    tracks.forEach(tr => {
      if (!tr.pred || !tr.pred.length || !tr._z) return;
      const toP = p => [p[0] / GSD, SH - p[1] / GSD - top];
      ctx.strokeStyle = worst && worst.tr === tr ? '#ff2d55' : '#0ff'; ctx.lineWidth = 2; ctx.setLineDash([4, 3]);
      ctx.beginPath(); const s = toP([tr.x[0], tr.x[1]]); ctx.moveTo(s[0], s[1]); tr.pred.forEach(p => { const q = toP(p); ctx.lineTo(q[0], q[1]); }); ctx.stroke(); ctx.setLineDash([]);
      const e = toP(tr.pred[tr.pred.length - 1]); ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); ctx.arc(e[0], e[1], 3.5, 0, Math.PI * 2); ctx.fill();
    });
    UI.drawDrone(ctx, FW / 2, FH / 2, -Math.PI / 2, 9, 'rgba(255,255,255,.9)');
    ctx.fillStyle = 'rgba(8,14,18,.65)'; ctx.fillRect(0, 0, FW, 22);
    ctx.fillStyle = '#e8f1f3'; ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.fillText(`кадр ${frameNo}  v=${drone.v.toFixed(1)} м/с  H=${drone.alt} м  смещение ${drone.lateral.toFixed(0)} м  аномалия ${(an.frac ? an.frac * 100 : 0).toFixed(0)}%`, 8, 15);
  }
  function updateMetrics() {
    $('#metrics').innerHTML = metric('Кадров', stats.frames) + metric('Потеряно', stats.dropped) + metric('Детекций', stats.dets) +
      metric('Треков', tracks.length) + metric('Кадров с аномалией', stats.anomFrames) + metric('Сообщений', stats.msgs) + metric('Решений ИИ', stats.decisions);
  }
  async function finish() {
    finished = true; running = false; $('#run').textContent = 'Пуск';
    $$('.flow .nd.on').forEach(n => n.classList.remove('on'));
    log.add(`Полёт над полосой завершён: ${stats.frames} кадров, ${stats.decisions} решений, ${stats.msgs} сообщений`, 'ok');
    const meanI = series.I.reduce((a, b) => a + b, 0) / Math.max(1, series.I.length);
    const acts = Object.entries(stats.actions).map(([k, v]) => `${k.toLowerCase()} — ${v}`).join('; ');
    $('#analysis').innerHTML = `<h3>Анализ решения</h3><p>Обработано ${stats.frames} кадров, ${stats.dropped} потеряно и пропущено по ветке continue без остановки цикла. В ${stats.anomFrames} кадрах найдены участки с низким индексом ExG (фитостресс или голая почва), по ним отправлено ${stats.msgs} сообщений с координатами. Это входные данные для расчёта NDVI.
      Система приняла ${stats.decisions} решений: ${acts || 'нет'}. Среднее вмешательство ${fmt(meanI, 0)} из 100: дрон снижает скорость только рядом с опасными объектами, на остальной части маршрута он летит с крейсерской скоростью.
      ${nnInfo ? `CNN–LSTM прогнозирует смещение объекта с ошибкой ${fmt(nnInfo.nn, 3)} м против ${fmt(nnInfo.cv, 3)} м у модели постоянной скорости (на ${fmt((1 - nnInfo.nn / nnInfo.cv) * 100, 0)}% точнее). По точности она близка к сглаживанию трёх последних смещений (${fmt(nnInfo.avg, 3)} м): ошибка упирается в шум детекций 0,15 м. Преимущество сети проявляется в многошаговом прогнозе на 3 с, где она учитывает поворот объекта, а EKF дополнительно фильтрует шум.` : ''}
      Коэффициент адаптации растёт, если после действия объект продолжает сближаться, и возвращается к 1, когда риск снижается. Так реализован контур обратной связи «адаптивное управление».</p>`;
    store('stage7', { frames: stats.frames, decisions: stats.decisions, msgs: stats.msgs, meanI });
    busy = false;
  }

  /* ---------------- управление ---------------- */
  const ch = chart($('#ch'), { type: 'line', data: { labels: [], datasets: [
    { label: 'вмешательство (0–100)', data: [], borderColor: P.bad, pointRadius: 0, borderWidth: 1.6, yAxisID: 'y' },
    { label: 'скорость, м/с', data: [], borderColor: P.accent, pointRadius: 0, borderWidth: 1.6, yAxisID: 'y2' },
    { label: 'аномалия, %', data: [], borderColor: P.wheat, pointRadius: 0, borderWidth: 1.2, borderDash: [4, 3], yAxisID: 'y' }] },
    options: { animation: false, scales: { x: { title: { display: true, text: 'кадр' }, ticks: { maxTicksLimit: 10 } }, y: { min: 0, max: 100 }, y2: { position: 'right', min: 0, max: 8, grid: { display: false } } } } });
  let running = false;
  async function loop() { while (running && !finished) { await processFrame(); await sleep(tempo() * 0.2); } }
  $('#run').addEventListener('click', async () => {
    if (finished) reset();
    running = !running; $('#run').textContent = running ? 'Пауза' : 'Пуск';
    if (running) { await visit('start', 0.3); loop(); }
  });
  $('#step').addEventListener('click', () => { if (!running) processFrame(); });
  function reset() {
    running = false; $('#run').textContent = 'Пуск'; buildWorld(); log.clear();
    $$('.flow .nd').forEach(n => n.classList.remove('on', 'seen'));
    series = { lab: [], I: [], v: [], an: [] }; ch.data.labels = []; ch.data.datasets.forEach(d => d.data = []); ch.update('none');
    composeFrame(); drawFrame([], { blocks: [], frac: 0 }, Math.round(drone.y - FH / 2)); updateMetrics();
    log.add('Система готова. Запуск потока с камеры по кнопке «Пуск».', 'info');
  }
  $('#reset').addEventListener('click', reset);
  buildWorld(); reset();
  // интерфейс для страницы тестов
  window.Flow = {
    exgBlocks, route, buildMessage, adaptStep, newTrack, ekfStep, nnPredictBatch, FS, DANGER, ANOM_TRIGGER, SEQ,
    get exgThr() { return exgThr; }, get model() { return model; }, get nnInfo() { return nnInfo; }, get ready() { return !$('#run').disabled; }
  };
  setTimeout(async () => {
    const t0 = performance.now(); Scene.trainDetector(16, 640, 420);
    $('#nn-status').textContent = `Детектор обучен за ${fmt((performance.now() - t0) / 1000, 1)} с. Обучение CNN–LSTM…`;
    try { await trainNN(); } catch (e) { $('#nn-status').textContent = 'Ошибка обучения CNN–LSTM: ' + e.message; }
    if (nnInfo) $('#nn-status').textContent = `Готово: детектор и CNN–LSTM обучены (ошибка прогноза ${fmt(nnInfo.nn, 3)} м). Нажмите «Пуск».`;
    $('#run').disabled = false; $('#step').disabled = false;
    document.dispatchEvent(new CustomEvent('flow-ready'));
  }, 80);
})();

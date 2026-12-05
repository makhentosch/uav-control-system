(function () {
  'use strict';
  const { $, bindRange, metric, setupCanvas, chart, palette, fmt, drawDrone, store } = UI;
  const P = palette(), WORLD = SLAM.WORLD;
  const W = 480, H = 360, sx = W / WORLD.w;
  const cS = setupCanvas($('#map-slam'), W, H), cO = setupCanvas($('#map-odo'), W, H), c3 = setupCanvas($('#map3d'), 560, 380);
  const X = x => x * sx, Y = y => H - y * sx;
  // семантический слой: объекты, найденные на этапе 4
  const det = store('detections') || [];
  const OBJ_POS = [[66, 24], [28, 18], [96, 52], [50, 70], [8, 30], [110, 20]];
  const fallback = ['tractor', 'cow', 'person', 'car'];
  const objects = [...new Set(det.filter(d => !d.obstacle).map(d => d.cls).concat(fallback))].slice(0, 4).map((cls, i) => ({ cls, x: OBJ_POS[i][0], y: OBJ_POS[i][1] }));

  let sim, running = false, errChart, tick = 0;
  bindRange('noise', null, v => '×' + fmt(v, 1)); bindRange('laps', null, v => v);
  errChart = chart($('#err'), { type: 'line', data: { labels: [], datasets: [
    { label: 'одометрия', data: [], borderColor: P.bad, pointRadius: 0, borderWidth: 1.5 },
    { label: 'EKF-SLAM', data: [], borderColor: P.accent, pointRadius: 0, borderWidth: 1.8 }] },
    options: { animation: false, scales: { x: { title: { display: true, text: 'время, с' }, ticks: { maxTicksLimit: 8 } }, y: { min: 0, title: { display: true, text: 'ошибка положения, м' } } } } });

  function reset() {
    running = false; $('#run').textContent = 'Пуск';
    sim = SLAM.create({ odoNoise: +$('#noise').value, laps: +$('#laps').value, seed: 9 });
    errChart.data.labels = []; errChart.data.datasets.forEach(d => d.data = []); errChart.update('none');
    tick = 0; drawAll(); c3.fillStyle = P.surface; c3.fillRect(0, 0, 560, 380);
    c3.fillStyle = P.muted; c3.font = '13px "IBM Plex Sans", sans-serif'; c3.fillText('3D-вид появится после завершения облёта', 150, 190);
  }
  function traj(ctx, arr, color, w, dash) {
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.setLineDash(dash || []); ctx.beginPath();
    arr.forEach(([x, y], i) => i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))); ctx.stroke(); ctx.setLineDash([]);
  }
  function drawMap(ctx, grid, isSlam) {
    SLAM.drawGrid(ctx, sim, grid, W, H);
    const s = sim.st;
    traj(ctx, s.trueTraj, 'rgba(0,0,0,.7)', 1.2, [4, 3]);
    if (isSlam) {
      // лучи лидара
      ctx.strokeStyle = 'rgba(249,200,14,.45)'; ctx.lineWidth = 0.8;
      s.lastScan.forEach((r, k) => { if (k % 3) return; const a = sim.mu[2] + r.a; ctx.beginPath(); ctx.moveTo(X(sim.mu[0]), Y(sim.mu[1])); ctx.lineTo(X(sim.mu[0] + Math.cos(a) * r.r), Y(sim.mu[1] + Math.sin(a) * r.r)); ctx.stroke(); });
      traj(ctx, s.slamTraj, '#0e6a86', 2);
      // ориентиры с эллипсами 2σ
      sim.landmarks().forEach(l => {
        const a = l.pxx, b = l.pxy, c = l.pyy, tr = (a + c) / 2, dd = Math.sqrt(Math.max(0, ((a - c) / 2) ** 2 + b * b));
        const l1 = tr + dd, l2 = Math.max(1e-9, tr - dd), ang = 0.5 * Math.atan2(2 * b, a - c);
        ctx.strokeStyle = s.obs.includes(l.id) ? '#e4572e' : '#0e6a86'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.ellipse(X(l.x), Y(l.y), Math.max(2, 2 * Math.sqrt(l1) * sx), Math.max(2, 2 * Math.sqrt(l2) * sx), -ang, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#0e6a86'; ctx.fillRect(X(l.x) - 1.5, Y(l.y) - 1.5, 3, 3);
      });
      // объекты этапа 4
      objects.forEach(o => {
        ctx.save(); ctx.translate(X(o.x), Y(o.y)); ctx.scale(0.75, 0.75); Scene.drawObject(ctx, o.cls, 0, 0, 0.3, UI.mulberry32(3)); ctx.restore();
        ctx.fillStyle = '#e4572e'; ctx.font = '600 10px "IBM Plex Sans", sans-serif'; ctx.fillText(Scene.TYPES[o.cls].name, X(o.x) + 12, Y(o.y) - 6);
      });
      drawDrone(ctx, X(sim.mu[0]), Y(sim.mu[1]), -sim.mu[2], 7, '#0e6a86');
    } else {
      traj(ctx, s.odoTraj, '#d62828', 2);
      drawDrone(ctx, X(sim.odo.x), Y(sim.odo.y), -sim.odo.th, 7, '#d62828');
    }
    ctx.fillStyle = 'rgba(0,0,0,.65)'; ctx.font = '500 10px "JetBrains Mono", monospace'; ctx.fillText('120 × 90 м · клетка 0,5 м', 6, H - 6);
  }
  function drawAll() {
    drawMap(cS, sim.gridS, true); drawMap(cO, sim.gridO, false);
    const a = sim.ate(), lm = sim.landmarks();
    const lmErr = lm.length ? lm.reduce((s, l) => s + Math.hypot(l.x - l.truth.x, l.y - l.truth.y), 0) / lm.length : 0;
    $('#metrics').innerHTML = metric('Время', fmt(sim.st.t, 0), 'с') + metric('Круг', Math.min(sim.st.lap + 1, sim.opts.laps) + ' / ' + sim.opts.laps) +
      metric('СКО одометрии', fmt(a.odo, 2), 'м', 'bad') + metric('СКО EKF-SLAM', fmt(a.slam, 2), 'м', 'good') +
      metric('Ориентиров', lm.length + ' / ' + WORLD.marks.length) + metric('Ошибка ориентиров', fmt(lmErr, 2), 'м');
    return { a, lm, lmErr };
  }
  function pushErr() {
    const s = sim.st, n = s.trueTraj.length - 1; if (n < 0) return;
    const t = s.trueTraj[n], o = s.odoTraj[n], m = s.slamTraj[n];
    errChart.data.labels.push(s.t.toFixed(0));
    errChart.data.datasets[0].data.push(+Math.hypot(o[0] - t[0], o[1] - t[1]).toFixed(2));
    errChart.data.datasets[1].data.push(+Math.hypot(m[0] - t[0], m[1] - t[1]).toFixed(2));
  }
  function finish() {
    running = false; $('#run').textContent = 'Пуск';
    const r = drawAll(); errChart.update('none');
    SLAM.draw3D(c3, sim, 560, 380, P);
    const accS = sim.mapAccuracy(sim.gridS), accO = sim.mapAccuracy(sim.gridO);
    $('#metrics').innerHTML += metric('Точность карты SLAM', fmt(accS.acc * 100, 1), '%', 'good') + metric('Точность карты одом.', fmt(accO.acc * 100, 1), '%', 'bad') + metric('Исследовано', fmt(accS.known * 100, 0), '%');
    $('#analysis').innerHTML = `<h3>Анализ</h3><p>За ${fmt(sim.st.t, 0)} с полёта (${sim.opts.laps} круг.) одометрия накопила дрейф: СКО положения ${fmt(r.a.odo, 2)} м. Карта по ней «двоится», точность классификации клеток ${fmt(accO.acc * 100, 1)}%. EKF-SLAM удерживает ошибку на уровне ${fmt(r.a.slam, 2)} м (в ${fmt(r.a.odo / r.a.slam, 1)} раза меньше). Все ${r.lm.length} ориентиров нанесены на карту со средней ошибкой ${fmt(r.lmErr, 2)} м, точность карты ${fmt(accS.acc * 100, 1)}%.
      При повторном проходе мимо уже известных ориентиров (замыкание цикла) ковариация резко уменьшается, и эллипсы неопределённости сжимаются.
      На карту нанесены объекты этапа 4 (${objects.map(o => Scene.TYPES[o.cls].name.toLowerCase()).join(', ')}), а 3D-вид показывает высоты препятствий для планировщика этапа 2.</p>`;
    store('slam', { ateOdo: r.a.odo, ateSlam: r.a.slam, acc: accS.acc, lm: r.lm.length });
  }
  function frame() {
    if (!running) return;
    const spf = +$('#spf').value;
    for (let i = 0; i < spf && !sim.st.done; i++) { sim.step(); if (++tick % 10 === 0) pushErr(); }
    drawAll(); errChart.update('none');
    if (sim.st.done) { finish(); return; }
    requestAnimationFrame(frame);
  }
  $('#run').addEventListener('click', () => { if (sim.st.done) reset(); running = !running; $('#run').textContent = running ? 'Пауза' : 'Пуск'; if (running) requestAnimationFrame(frame); });
  $('#reset').addEventListener('click', reset);
  $('#fast').addEventListener('click', () => { running = false; while (!sim.st.done) { sim.step(); if (++tick % 10 === 0) pushErr(); } finish(); });
  ['noise', 'laps'].forEach(id => $('#' + id).addEventListener('change', reset));
  reset();
  // сразу показать готовый результат, чтобы страница не была пустой
  while (!sim.st.done) { sim.step(); if (++tick % 10 === 0) pushErr(); }
  finish();
})();

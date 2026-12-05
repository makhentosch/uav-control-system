(function () {
  'use strict';
  const { $, bindRange, segmented, metric, setupCanvas, chart, palette, MAP, fmt, store, drawDrone, makeLog } = UI;
  const P = palette();
  const W = 640, H = 460, ctx = setupCanvas($('#sim'), W, H);
  const base = document.createElement('canvas'); base.width = 2000; base.height = 1600;
  MAP.draw(base.getContext('2d'), 2000, 1600, { grid: true });
  const log = makeLog($('#log'));
  ['kp', 'ki', 'kd'].forEach(id => bindRange(id, null, v => fmt(v, 2)));
  bindRange('wind', null, v => v + ' м/с'); bindRange('vmax', null, v => v + ' м/с');

  function stage2Path() {
    const s = store('traj');
    if (s && s.path && s.path.length > 3) return { path: s.path, label: 'маршрут этапа 2 (' + ({ free: 'произвольный', circle: 'круговой', eight: 'восьмёрка', cover: 'покрытие поля' }[s.mode] || s.mode) + ')' };
    const grid = Planner.buildGrid(15), pts = [{ e: -300, n: 250 }, { e: 50, n: 330 }, { e: 380, n: 60 }, { e: 330, n: -280 }, { e: -20, n: -300 }];
    const seq = [MAP.home].concat(pts, [MAP.home]); const path = [];
    for (let i = 1; i < seq.length; i++) { const r = Planner.plan(grid, seq[i - 1], seq[i]); path.push(...(path.length ? r.path.slice(1) : r.path)); }
    return { path, label: 'маршрут по умолчанию (этап 2 ещё не открывался)' };
  }
  function routePath(kind) {
    if (kind === 'circle') { const c = Planner.circle({ e: 300, n: -250 }, 110, 160); return { path: c, label: 'круговая R = 110 м' }; }
    if (kind === 'eight') { const c = Planner.eight({ e: -330, n: 0 }, 140, 200); return { path: c, label: 'восьмёрка A = 140 м' }; }
    return stage2Path();
  }
  const params = () => ({ kp: +$('#kp').value, ki: +$('#ki').value, kd: +$('#kd').value, wind: +$('#wind').value, vmax: +$('#vmax').value, adaptive: $('#adaptive').checked });

  let route = 'stage2', R = routePath(route), sim = null, running = false, trail = [], view = null, lastLogged = 0;
  let chErr, chVel, chAlt;
  function mkChart(el, sets, ymin) {
    return chart(el, { type: 'line', data: { labels: [], datasets: sets.map(s => Object.assign({ data: [], pointRadius: 0, borderWidth: 1.5 }, s)) },
      options: { animation: false, scales: { x: { ticks: { maxTicksLimit: 6 }, title: { display: true, text: 'время, с' } }, y: { min: ymin } }, plugins: { legend: { display: sets.length > 1 } } } });
  }
  chErr = mkChart($('#ch-err'), [{ label: 'поперечная ошибка', borderColor: P.bad }], 0);
  chVel = mkChart($('#ch-vel'), [{ label: 'задание', borderColor: P.muted, borderDash: [4, 3] }, { label: 'факт', borderColor: P.accent }], 0);
  chAlt = mkChart($('#ch-alt'), [{ label: 'высота', borderColor: P.wheat }], 0);

  function computeView(path) {
    let e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity;
    path.forEach(p => { e0 = Math.min(e0, p.e); e1 = Math.max(e1, p.e); n0 = Math.min(n0, p.n); n1 = Math.max(n1, p.n); });
    e0 -= 60; e1 += 60; n0 -= 60; n1 += 60;
    const asp = W / H; let w = e1 - e0, h = n1 - n0;
    if (w / h > asp) { const d = w / asp - h; n0 -= d / 2; n1 += d / 2; h = n1 - n0; } else { const d = h * asp - w; e0 -= d / 2; e1 += d / 2; w = e1 - e0; }
    return { e0, n1, w, h, X: e => (e - e0) / w * W, Y: n => (n1 - n) / h * H, s: W / w };
  }
  function reset() {
    running = false; $('#run').textContent = 'Пуск';
    sim = FlightSim.create(R.path, params()); trail = []; view = computeView(R.path); lastLogged = 0;
    [chErr, chVel, chAlt].forEach(c => { if (!c) return; c.data.labels = []; c.data.datasets.forEach(d => d.data = []); c.update('none'); });
    log.clear(); log.add(`Загружен ${R.label}: ${(sim.P.total / 1000).toFixed(2)} км, ${R.path.length} точек`, 'info', '0.0 c');
    log.add(`PID: Kp=${sim.prm.kp}, Ki=${sim.prm.ki}, Kd=${sim.prm.kd}; ветер ${sim.prm.wind} м/с с северо-запада`, '', '0.0 c');
    draw(); updateMetrics();
  }
  function draw() {
    const v = view, s = sim.st;
    ctx.drawImage(base, (v.e0 + 500) * 2, (400 - v.n1) * 2, v.w * 2, v.h * 2, 0, 0, W, H);
    ctx.strokeStyle = 'rgba(14,106,134,.85)'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
    ctx.beginPath(); R.path.forEach((p, i) => i ? ctx.lineTo(v.X(p.e), v.Y(p.n)) : ctx.moveTo(v.X(p.e), v.Y(p.n))); ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeStyle = '#e4572e'; ctx.lineWidth = 2.2; ctx.beginPath(); trail.forEach((p, i) => i ? ctx.lineTo(v.X(p.e), v.Y(p.n)) : ctx.moveTo(v.X(p.e), v.Y(p.n))); ctx.stroke();
    if (s.obstacle) { ctx.fillStyle = 'rgba(214,40,40,.55)'; ctx.beginPath(); ctx.arc(v.X(s.obstacle.e), v.Y(s.obstacle.n), s.obstacle.r * v.s, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = 'rgba(214,40,40,.6)'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.arc(v.X(s.obstacle.e), v.Y(s.obstacle.n), (s.obstacle.r + 30) * v.s, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
    if (s.cur) { ctx.fillStyle = '#0e6a86'; ctx.beginPath(); ctx.arc(v.X(s.cur.ref.e), v.Y(s.cur.ref.n), 4, 0, Math.PI * 2); ctx.fill(); }
    drawDrone(ctx, v.X(s.e), v.Y(s.n), Math.atan2(-s.vn, s.ve), 8, '#111');
    // ветер
    const wl = 26, wa = Math.atan2(-sim.W.n, sim.W.e);
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(W - 112, 8, 104, 50);
    ctx.strokeStyle = '#111'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(W - 34 - Math.cos(wa) * wl / 2, 33 - Math.sin(wa) * wl / 2); ctx.lineTo(W - 34 + Math.cos(wa) * wl / 2, 33 + Math.sin(wa) * wl / 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(W - 34 + Math.cos(wa) * wl / 2, 33 + Math.sin(wa) * wl / 2, 3, 0, Math.PI * 2); ctx.fillStyle = '#111'; ctx.fill();
    ctx.font = '500 11px "JetBrains Mono", monospace'; ctx.fillText('ветер', W - 104, 26); ctx.fillText((s.cur ? s.cur.wind : sim.prm.wind).toFixed(1) + ' м/с', W - 104, 44);
    ctx.fillStyle = 'rgba(0,0,0,.65)'; ctx.fillText(`t = ${s.t.toFixed(1)} с   h = ${s.z.toFixed(1)} м`, 10, H - 10);
  }
  function updateMetrics() {
    const s = sim.st, v = Math.hypot(s.ve, s.vn);
    $('#metrics').innerHTML = metric('Время', fmt(s.t, 0), 'с') + metric('Пройдено', fmt(Math.min(100, s.sref / sim.P.total * 100), 0), '%') +
      metric('Скорость', fmt(v, 1), 'м/с') + metric('Поперечная ошибка', fmt(s.cur ? s.cur.ct : 0, 2), 'м') +
      metric('СКО ошибки', fmt(sim.rmse(), 2), 'м', sim.rmse() < 2 ? 'good' : sim.rmse() > 5 ? 'bad' : '') + metric('Макс. ошибка', fmt(s.maxErr, 1), 'м');
  }
  let lastT = 0, chartT = 0;
  function frame(now) {
    if (!running) return;
    const dtReal = Math.min(0.05, (now - lastT) / 1000 || 0.016); lastT = now;
    const steps = Math.round(dtReal * +$('#speedup').value / 0.02);
    for (let i = 0; i < steps && !sim.st.done; i++) {
      sim.step(0.02);
      if (i % 5 === 0) { trail.push({ e: sim.st.e, n: sim.st.n }); if (trail.length > 4000) trail.shift(); }
    }
    const s = sim.st;
    while (lastLogged < s.events.length) { const [t, cls, msg] = s.events[lastLogged++]; log.add(msg, cls, t.toFixed(1) + ' c'); }
    if (s.cur && s.cur.ref.kappa > 0.012 && s.cur.vref < sim.prm.vmax * 0.7 && !s._turn) { s._turn = true; log.add(`Вираж (R ≈ ${(1 / s.cur.ref.kappa).toFixed(0)} м): скорость снижена до ${s.cur.vref.toFixed(1)} м/с`, 'info', s.t.toFixed(1) + ' c'); }
    if (s.cur && s.cur.ref.kappa < 0.004) s._turn = false;
    if (s.t - chartT > 0.5 && s.cur) {
      chartT = s.t; const lab = s.t.toFixed(0);
      chErr.data.labels.push(lab); chErr.data.datasets[0].data.push(+s.cur.ct.toFixed(2));
      chVel.data.labels.push(lab); chVel.data.datasets[0].data.push(+s.cur.vref.toFixed(2)); chVel.data.datasets[1].data.push(+Math.hypot(s.ve, s.vn).toFixed(2));
      chAlt.data.labels.push(lab); chAlt.data.datasets[0].data.push(+s.z.toFixed(2));
      [chErr, chVel, chAlt].forEach(c => c.update('none'));
      updateMetrics();
    }
    draw();
    if (s.done) { running = false; $('#run').textContent = 'Пуск'; updateMetrics(); analyse(); return; }
    requestAnimationFrame(frame);
  }
  function analyse() {
    const s = sim.st, r = sim.rmse(), p = sim.prm;
    $('#analysis').innerHTML = `<h3>Анализ</h3><p>Маршрут длиной ${fmt(sim.P.total / 1000, 2)} км пройден за ${fmt(s.t, 0)} с при ветре ${p.wind} м/с. СКО поперечной ошибки ${fmt(r, 2)} м, максимум ${fmt(s.maxErr, 1)} м.
      ${p.ki === 0 ? 'Интегральная составляющая выключена, поэтому ветер вызывает постоянный снос с траектории.' : 'Интегральная составляющая компенсирует постоянный снос ветром.'}
      ${p.kd < 1 ? 'Малый Kd: заметны колебания вокруг траектории, особенно после поворотов.' : ''}
      ${p.adaptive ? 'Опорная скорость снижается на виражах (ограничение бокового ускорения 2,5 м/с²), поэтому на поворотах ошибка остаётся малой.' : 'Без коррекции скорости по кривизне дрон проскакивает повороты, и максимальная ошибка растёт.'}</p>`;
  }
  $('#run').addEventListener('click', () => {
    if (sim.st.done) reset();
    running = !running; $('#run').textContent = running ? 'Пауза' : 'Пуск';
    if (running) { lastT = performance.now(); requestAnimationFrame(frame); }
  });
  $('#reset').addEventListener('click', reset);
  ['kp', 'ki', 'kd', 'wind', 'vmax'].forEach(id => $('#' + id).addEventListener('change', () => { if (!running) reset(); else Object.assign(sim.prm, params()); }));
  $('#adaptive').addEventListener('change', reset);
  $('#obstacle').addEventListener('click', () => {
    const s = sim.st, ahead = FlightSim.at(sim.P, Math.min(sim.P.total, s.sref + 70));
    s.obstacle = { e: ahead.e + 4, n: ahead.n - 3, r: 12 };
    log.add(`Обнаружено препятствие (дрон-нарушитель) в ${Math.round(Math.hypot(ahead.e - s.e, ahead.n - s.n))} м по курсу`, 'warn', s.t.toFixed(1) + ' c');
    draw();
  });
  route = segmented($('#route'), v => { route = v; R = routePath(v); reset(); });
  R = routePath(route); reset();

  /* ---------- сравнение настроек ---------- */
  $('#bench').addEventListener('click', () => {
    const base = params(), rows = [
      { name: 'P (Kp = 1,2)', p: { kp: 1.2, ki: 0, kd: 0 } },
      { name: 'PD (1,2 / 0 / 2,2)', p: { kp: 1.2, ki: 0, kd: 2.2 } },
      { name: 'PID (1,2 / 0,12 / 2,2)', p: { kp: 1.2, ki: 0.12, kd: 2.2 } },
      { name: 'PID жёсткий (3 / 0,3 / 3,5)', p: { kp: 3, ki: 0.3, kd: 3.5 } },
      { name: 'PID без коррекции скорости', p: { kp: 1.2, ki: 0.12, kd: 2.2, adaptive: false } }
    ];
    let html = '<tr><th>Регулятор</th><th class="num">СКО, м</th><th class="num">Макс., м</th><th class="num">Время, с</th><th class="num">Усилие ∫|a|dt</th></tr>', best = null;
    const res = rows.map(r => { const s = FlightSim.runHeadless(R.path, Object.assign({}, base, { adaptive: true }, r.p)); return { name: r.name, rmse: s.rmse(), max: s.st.maxErr, t: s.st.t, eff: s.st.effort }; });
    res.forEach(r => { if (!best || r.rmse < best.rmse) best = r; });
    res.forEach(r => html += `<tr${r === best ? ' style="font-weight:600"' : ''}><td>${r.name}${r === best ? ' <span class="pill ok">лучший</span>' : ''}</td><td class="num">${fmt(r.rmse, 2)}</td><td class="num">${fmt(r.max, 1)}</td><td class="num">${fmt(r.t, 0)}</td><td class="num">${fmt(r.eff, 0)}</td></tr>`);
    $('#bench-table').innerHTML = html;
    store('pid-bench', res);
  });
})();

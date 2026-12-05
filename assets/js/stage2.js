(function () {
  'use strict';
  const { $, bindRange, segmented, metric, setupCanvas, canvasPoint, MAP, fmt, store, drawDrone } = UI;
  const W = 600, H = 480, cv = $('#map'), ctx = setupCanvas(cv, W, H);
  const PRESET = [{ e: -300, n: 250 }, { e: 50, n: 330 }, { e: 330, n: -280 }, { e: -20, n: -300 }, { e: 380, n: 60 }, { e: -60, n: 40 }];
  let mode = 'free', waypoints = PRESET.slice(), center = { circle: { e: 300, n: -250 }, eight: { e: -330, n: 0 }, cover: { e: 340, n: -280 } };
  let size = 110, margin = 15, vel = 10;
  const HINTS = {
    circle: 'Щёлкните по карте, чтобы задать центр облёта. Перелёт от точки взлёта и обратно строит A*.',
    eight: 'Щёлкните по карте, чтобы задать центр «восьмёрки». Фигура проверяется на пересечение с препятствиями.',
    free: 'Щёлкните по карте, чтобы добавить точку (до 8). Порядок облёта оптимизируется, перелёты строятся A* в обход препятствий.',
    cover: 'Щёлкните по карте, чтобы задать центр участка съёмки 280 × 200 м. Шаг галсов рассчитан по высоте 40 м, углу обзора 62,7° и перекрытию 30%.'
  };
  const power = v => 165 - 6 * v + 0.85 * v * v; // Вт, модель энергопотребления (см. этап 7, метод №1)

  function compute() {
    const grid = Planner.buildGrid(margin), home = MAP.home;
    let legs = [], pattern = null, stops = [], extra = {};
    const legsFor = seq => { const out = []; for (let i = 1; i < seq.length; i++) out.push(Planner.plan(grid, seq[i - 1], seq[i])); return out; };
    if (mode === 'circle' || mode === 'eight') {
      pattern = mode === 'circle' ? Planner.circle(center.circle, size) : Planner.eight(center.eight, size * 1.2);
      legs = legsFor([home, pattern[0]]).concat([{ path: pattern, pattern: true }], legsFor([pattern[pattern.length - 1], home]));
    } else if (mode === 'cover') {
      const c = center.cover, rect = { e0: c.e - 140, e1: c.e + 140, n0: c.n - 100, n1: c.n + 100 };
      const swath = 2 * 40 * Math.tan(31.35 * Math.PI / 180) * 0.7;
      pattern = Planner.coverage(rect, swath); extra = { rect, swath };
      legs = legsFor([home].concat(pattern, [home]));
    } else {
      const pts = waypoints.filter(p => !MAP.inside(p.e, p.n, margin));
      const cache = new Map();
      const dist = (a, b) => { const k = `${a.e},${a.n}|${b.e},${b.n}`; if (!cache.has(k)) { const r = Planner.search(grid, a, b, true); cache.set(k, r.path ? r.cost : 1e9); } return cache.get(k); };
      const ord = Planner.orderPoints(home, pts, dist);
      stops = ord.order.map(i => pts[i]); extra = { ord, skipped: waypoints.length - pts.length };
      legs = legsFor([home].concat(stops, [home]));
    }
    const ok = legs.every(l => l.path);
    const path = []; legs.forEach(l => { if (l.path) path.push(...(path.length ? l.path.slice(1) : l.path)); });
    // сравнение A* и Дейкстры на тех же перелётах
    let aExp = 0, dExp = 0, aT = 0, dT = 0;
    legs.filter(l => !l.pattern && l.raw).forEach(l => {
      const a = l.raw[0], b = l.raw[l.raw.length - 1];
      let t = performance.now(); const ra = Planner.search(grid, a, b, true); aT += performance.now() - t; aExp += ra.expanded;
      t = performance.now(); const rd = Planner.search(grid, a, b, false); dT += performance.now() - t; dExp += rd.expanded;
    });
    return { grid, legs, path, pattern, stops, ok, aExp, dExp, aT, dT, extra };
  }

  function draw(r) {
    const T = MAP.draw(ctx, W, H, { grid: true });
    const cs = Planner.CELL * T.sx;
    // занятые клетки с учётом запаса
    ctx.fillStyle = 'rgba(214,40,40,.10)';
    for (let j = 0; j < Planner.GH; j++) for (let i = 0; i < Planner.GW; i++) if (r.grid[j * Planner.GW + i]) { const p = Planner.toWorld(i, j); ctx.fillRect(T.X(p.e) - cs / 2, T.Y(p.n) - cs / 2, cs, cs); }
    // раскрытые A* узлы
    ctx.fillStyle = 'rgba(14,106,134,.16)';
    r.legs.forEach(l => (l.visited || []).forEach(c => { const p = Planner.toWorld(c % Planner.GW, (c / Planner.GW) | 0); ctx.fillRect(T.X(p.e) - cs / 2, T.Y(p.n) - cs / 2, cs, cs); }));
    if (r.extra.rect) { const q = r.extra.rect; ctx.strokeStyle = '#0e6a86'; ctx.setLineDash([5, 4]); ctx.strokeRect(T.X(q.e0), T.Y(q.n1), (q.e1 - q.e0) * T.sx, (q.n1 - q.n0) * T.sy); ctx.setLineDash([]); }
    // сырые пути A* (до сглаживания)
    ctx.strokeStyle = 'rgba(20,20,20,.35)'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    r.legs.forEach(l => { if (!l.raw) return; ctx.beginPath(); l.raw.forEach((p, i) => i ? ctx.lineTo(T.X(p.e), T.Y(p.n)) : ctx.moveTo(T.X(p.e), T.Y(p.n))); ctx.stroke(); });
    ctx.setLineDash([]);
    // итоговая траектория
    ctx.strokeStyle = '#0e6a86'; ctx.lineWidth = 2.6; ctx.lineJoin = 'round';
    ctx.beginPath(); r.path.forEach((p, i) => i ? ctx.lineTo(T.X(p.e), T.Y(p.n)) : ctx.moveTo(T.X(p.e), T.Y(p.n))); ctx.stroke();
    // стрелки направления
    for (let k = 10; k < r.path.length - 1; k += Math.max(12, Math.floor(r.path.length / 14))) {
      const a = r.path[k], b = r.path[k + 1]; ctx.save(); ctx.translate(T.X(a.e), T.Y(a.n)); ctx.rotate(Math.atan2(-(b.n - a.n), b.e - a.e));
      ctx.fillStyle = '#0e6a86'; ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-4, 4); ctx.lineTo(-4, -4); ctx.fill(); ctx.restore();
    }
    // конфликты
    if (r.pattern) { ctx.fillStyle = '#d62828'; r.pattern.forEach(p => { if (MAP.inside(p.e, p.n, Math.max(0, margin - 5))) { ctx.beginPath(); ctx.arc(T.X(p.e), T.Y(p.n), 3, 0, Math.PI * 2); ctx.fill(); } }); }
    // точки маршрута
    if (mode === 'free') {
      ctx.font = '700 11px "JetBrains Mono", monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      waypoints.forEach(p => { if (MAP.inside(p.e, p.n, margin)) { ctx.strokeStyle = '#d62828'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(T.X(p.e), T.Y(p.n), 8, 0, Math.PI * 2); ctx.stroke(); } });
      r.stops.forEach((p, k) => { ctx.fillStyle = '#e4572e'; ctx.beginPath(); ctx.arc(T.X(p.e), T.Y(p.n), 9, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillText(k + 1, T.X(p.e), T.Y(p.n) + 0.5); });
      ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
    }
    UI.drawDrone(ctx, T.X(MAP.home.e), T.Y(MAP.home.n) - 16, 0, 6, '#0e6a86');
    ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.font = '500 11px "JetBrains Mono", monospace'; ctx.fillText('сетка 100 м · клетка A* 10 м', 8, H - 8);
    return T;
  }

  let T = null;
  function run() {
    const r = compute(); T = draw(r);
    const L = Planner.length(r.path), t = L / vel, E = t * power(vel) / 3600, conf = r.pattern ? Planner.conflicts(r.pattern, margin) : 0;
    $('#metrics').innerHTML = metric('Длина маршрута', fmt(L / 1000, 2), 'км') + metric('Время полёта', fmt(t / 60, 1), 'мин') +
      metric('Энергия', fmt(E, 1), 'Вт·ч') + metric('Заряд АКБ 222 Вт·ч', fmt(E / 222 * 100, 0), '%', E / 222 > 0.8 ? 'bad' : 'good') +
      metric('Конфликты', r.ok ? conf : 'нет пути', '', conf || !r.ok ? 'bad' : 'good');
    $('#cmp').innerHTML = `<tr><th>Алгоритм поиска</th><th class="num">Раскрыто узлов</th><th class="num">Время, мс</th></tr>
      <tr><td>A* (октильная эвристика)</td><td class="num">${r.aExp}</td><td class="num">${fmt(r.aT, 1)}</td></tr>
      <tr><td>Дейкстра (h = 0)</td><td class="num">${r.dExp}</td><td class="num">${fmt(r.dT, 1)}</td></tr>`;
    let txt = `<h3>Анализ</h3><p>A* раскрыл ${r.aExp} узлов против ${r.dExp} у алгоритма Дейкстры (в ${fmt(r.dExp / Math.max(1, r.aExp), 1)} раза меньше) при одинаковой длине пути, потому что эвристика направляет поиск к цели.</p>`;
    if (mode === 'free' && r.extra.ord) {
      const o = r.extra.ord; txt += `<p>Оптимизация порядка (ближайший сосед + 2-opt) сократила замкнутый маршрут с ${fmt(o.before / 1000, 2)} км (порядок ввода) до ${fmt(o.after / 1000, 2)} км, экономия ${fmt((1 - o.after / o.before) * 100, 0)}%.${r.extra.skipped ? ` ${r.extra.skipped} точ. в зоне препятствий пропущено.` : ''}</p>`;
    }
    if (r.pattern && mode !== 'cover') txt += conf ? `<p class="bad">Фигура пересекает препятствие или запретную зону в ${conf} точках. Переместите центр или уменьшите размер.</p>` : '<p>Фигура не пересекает препятствия с учётом запаса безопасности.</p>';
    if (mode === 'cover') txt += `<p>Ширина галса ${fmt(r.extra.swath, 1)} м, участок 5,6 га покрывается ${r.pattern.length / 2} галсами. Эту траекторию использует съёмка NDVI.</p>`;
    $('#analysis').innerHTML = txt;
    store('traj', { mode, path: r.path.filter((_, i) => i % 2 === 0 || i === r.path.length - 1) });
  }

  cv.addEventListener('click', ev => {
    if (!T) return; const p = canvasPoint(cv, ev, W, H), w = T.toWorld(p.x, p.y);
    w.e = Math.round(w.e); w.n = Math.round(w.n);
    if (mode === 'free') { if (waypoints.length >= 8) waypoints.shift(); waypoints.push(w); }
    else center[mode] = w;
    run();
  });
  $('#clear').addEventListener('click', () => { waypoints = []; run(); });
  $('#preset').addEventListener('click', () => { waypoints = PRESET.slice(); run(); });
  function setMode(m) { mode = m; $('#hint').textContent = HINTS[m]; $('#clear').hidden = $('#preset').hidden = m !== 'free'; run(); }
  bindRange('size', v => { size = v; T && run(); }, v => v + ' м');
  bindRange('margin', v => { margin = v; T && run(); }, v => v + ' м');
  bindRange('vel', v => { vel = v; T && run(); }, v => v + ' м/с');
  setMode(segmented($('#mode'), setMode));
})();

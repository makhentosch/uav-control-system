(function () {
  'use strict';
  const { $, chart, palette, geo, SITE, MAP, fmt, store, mulberry32, gaussFactory } = UI;
  const P = palette();
  const f = (v, d) => Number(v).toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });

  function conv() {
    const lat = +$('#lat').value, lon = +$('#lon').value, h = +$('#h').value, lat0 = +$('#lat0').value, lon0 = +$('#lon0').value, h0 = +$('#h0').value;
    const E = geo.toECEF(lat, lon, h), E0 = geo.toECEF(lat0, lon0, h0), enu = geo.toENU(lat, lon, h, lat0, lon0, h0), U = geo.toUTM(lat, lon);
    const back = geo.fromENU(enu.e, enu.n, enu.u, lat0, lon0, h0);
    const errBack = geo.haversine(lat, lon, back.lat, back.lon);
    $('#conv').innerHTML = `<tr><th>Система</th><th>Координаты</th></tr>
      <tr><td>WGS-84 (φ, λ, h)</td><td class="num">${f(lat, 6)}°, ${f(lon, 6)}°, ${f(h, 1)} м</td></tr>
      <tr><td>ECEF X, Y, Z</td><td class="num">${f(E.x, 2)}<br>${f(E.y, 2)}<br>${f(E.z, 2)} м</td></tr>
      <tr><td>Радиус кривизны N</td><td class="num">${f(E.N, 2)} м</td></tr>
      <tr><td>ENU e, n, u</td><td class="num">${f(enu.e, 3)}; ${f(enu.n, 3)}; ${f(enu.u, 3)} м</td></tr>
      <tr><td>UTM зона ${U.zone}${U.hemi} (λ₀ = ${U.lon0}°)</td><td class="num">E ${f(U.E, 2)} м<br>N ${f(U.N, 2)} м</td></tr>
      <tr><td>Обратный пересчёт ENU → WGS-84</td><td class="num">${f(back.lat, 8)}°, ${f(back.lon, 8)}°, ${f(back.h, 3)} м<br><span class="pill ok">расхождение ${f(errBack * 1000, 3)} мм</span></td></tr>`;
    const hv = geo.haversine(lat0, lon0, lat, lon), vc = geo.vincenty(lat0, lon0, lat, lon), hz = Math.hypot(enu.e, enu.n), sl = Math.hypot(E.x - E0.x, E.y - E0.y, E.z - E0.z);
    const U0 = geo.toUTM(lat0, lon0), du = Math.hypot(U.E - U0.E, U.N - U0.N);
    const az = (Math.atan2(enu.e, enu.n) * 180 / Math.PI + 360) % 360;
    $('#dist').innerHTML = `<tr><th>Расстояние от опорной точки</th><th class="num">м</th><th class="num">Δ к Винсенти</th></tr>
      <tr><td>Винсенти (эллипсоид, эталон)</td><td class="num">${f(vc, 3)}</td><td class="num">—</td></tr>
      <tr><td>Гаверсинус (сфера R = 6371 км)</td><td class="num">${f(hv, 3)}</td><td class="num">${f(hv - vc, 3)}</td></tr>
      <tr><td>Горизонталь ENU √(e² + n²)</td><td class="num">${f(hz, 3)}</td><td class="num">${f(hz - vc, 3)}</td></tr>
      <tr><td>Плоскость UTM (с масштабом k)</td><td class="num">${f(du, 3)}</td><td class="num">${f(du - vc, 3)}</td></tr>
      <tr><td>Наклонная дальность ECEF</td><td class="num">${f(sl, 3)}</td><td class="num">—</td></tr>
      <tr><td>Азимут на точку</td><td class="num">${f(az, 2)}°</td><td class="num"></td></tr>`;
  }
  ['lat', 'lon', 'h', 'lat0', 'lon0', 'h0'].forEach(id => $('#' + id).addEventListener('input', conv));
  conv();

  /* ---------- траектория ---------- */
  let path = (store('traj') || {}).path;
  if (!path || path.length < 4) {
    const grid = Planner.buildGrid(15), seq = [MAP.home, { e: -300, n: 250 }, { e: 50, n: 330 }, { e: 380, n: 60 }, MAP.home]; path = [];
    for (let i = 1; i < seq.length; i++) { const r = Planner.plan(grid, seq[i - 1], seq[i]); path.push(...(path.length ? r.path.slice(1) : r.path)); }
  }
  const pick = Array.from({ length: 9 }, (_, k) => path[Math.round(k * (path.length - 1) / 8)]);
  let html = '<tr><th>№</th><th class="num">e, м</th><th class="num">n, м</th><th class="num">Широта</th><th class="num">Долгота</th><th class="num">h, м</th><th class="num">UTM E</th><th class="num">UTM N</th><th>MAVLink x, y (×10⁷)</th></tr>';
  pick.forEach((p, k) => {
    const g = geo.fromENU(p.e, p.n, 40, SITE.lat, SITE.lon, SITE.h), U = geo.toUTM(g.lat, g.lon);
    html += `<tr><td>${k + 1}</td><td class="num">${f(p.e, 1)}</td><td class="num">${f(p.n, 1)}</td><td class="num">${g.lat.toFixed(7)}</td><td class="num">${g.lon.toFixed(7)}</td><td class="num">${f(g.h, 2)}</td><td class="num">${f(U.E, 2)}</td><td class="num">${f(U.N, 2)}</td><td><code>${Math.round(g.lat * 1e7)}, ${Math.round(g.lon * 1e7)}</code></td></tr>`;
  });
  $('#track').innerHTML = html;

  /* ---------- повышение точности ---------- */
  let seed = 6, sc = null, bar = null;
  function simulate() {
    const r = mulberry32(seed), g = gaussFactory(r), N = 600, tau = 120, sig = 1.6;
    const a = Math.exp(-1 / tau), b = sig * Math.sqrt(1 - a * a);
    let ce = 0, cn = 0, de = 0, dn = 0; const raw = [], dg = [];
    for (let k = 0; k < N; k++) {
      ce = a * ce + b * g(); cn = a * cn + b * g();       // общая медленная ошибка
      de = 0.995 * de + 0.012 * g(); dn = 0.995 * dn + 0.012 * g(); // декорреляция на базе 2 км
      const re = ce + g() * 0.7, rn = cn + g() * 0.7;      // ровер
      const be = ce + de + g() * 0.25, bn = cn + dn + g() * 0.25; // база (известная точка)
      raw.push([re, rn]); dg.push([re - be, rn - bn]);
    }
    const ma = (arr, w) => arr.map((_, i) => { const s = Math.max(0, i - w + 1); let x = 0, y = 0; for (let j = s; j <= i; j++) { x += arr[j][0]; y += arr[j][1]; } return [x / (i - s + 1), y / (i - s + 1)]; });
    const kf = (arr, q, rr) => { let x = arr[0].slice(), p = [rr, rr]; return arr.map(z => { for (let c = 0; c < 2; c++) { p[c] += q; const k = p[c] / (p[c] + rr); x[c] += k * (z[c] - x[c]); p[c] *= 1 - k; } return x.slice(); }); };
    const stats = arr => { const d = arr.slice(30).map(p => Math.hypot(p[0], p[1])).sort((x, y) => x - y); return { rms: Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length), cep: d[Math.floor(d.length * 0.5)], r95: d[Math.floor(d.length * 0.95)] }; };
    const methods = [
      { name: 'Автономный GPS', data: raw },
      { name: 'Скользящее среднее 60 с', data: ma(raw, 60) },
      { name: 'Фильтр Калмана', data: kf(raw, 0.02, 0.6) },
      { name: 'DGPS (поправка базы)', data: dg },
      { name: 'DGPS + фильтр Калмана', data: kf(dg, 0.0005, 0.35) }
    ].map(m => Object.assign(m, stats(m.data)));
    let t = '<tr><th>Метод</th><th class="num">СКО, м</th><th class="num">CEP50, м</th><th class="num">R95, м</th></tr>';
    methods.forEach((m, i) => t += `<tr${i === 4 ? ' style="font-weight:600"' : ''}><td>${m.name}</td><td class="num">${fmt(m.rms, 2)}</td><td class="num">${fmt(m.cep, 2)}</td><td class="num">${fmt(m.r95, 2)}</td></tr>`);
    $('#acc').innerHTML = t;
    const sets = [
      { label: 'автономный GPS', data: raw.map(p => ({ x: p[0], y: p[1] })), backgroundColor: 'rgba(214,40,40,.35)', pointRadius: 2 },
      { label: 'DGPS + Калман', data: methods[4].data.map(p => ({ x: p[0], y: p[1] })), backgroundColor: P.accent, pointRadius: 2 }
    ];
    if (!sc) sc = chart($('#scatter'), { type: 'scatter', data: { datasets: sets }, options: { animation: false, scales: { x: { min: -7, max: 7, title: { display: true, text: 'ошибка на восток, м' } }, y: { min: -7, max: 7, title: { display: true, text: 'ошибка на север, м' } } } } });
    else { sc.data.datasets = sets; sc.update(); }
    const bd = { labels: methods.map(m => m.name), datasets: [{ label: 'R95, м', data: methods.map(m => m.r95), backgroundColor: methods.map((_, i) => i === 4 ? P.ok : i === 0 ? P.bad : P.accent) }] };
    if (!bar) bar = chart($('#r95'), { type: 'bar', data: bd, options: { indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: { title: { display: true, text: 'R95, м' } } } } });
    else { bar.data = bd; bar.update(); }
    const m0 = methods[0], m2 = methods[2], m4 = methods[4];
    $('#analysis').innerHTML = `<h3>Анализ</h3><p>Автономный приёмник: 95% точек в радиусе ${fmt(m0.r95, 2)} м. Фильтр Калмана сглаживает только быстрый шум (R95 = ${fmt(m2.r95, 2)} м). Медленную составляющую он убрать не может, потому что не отличает её от реального движения.
      Дифференциальная поправка базовой станции вычитает общую ошибку, а фильтр Калмана после неё даёт R95 = ${fmt(m4.r95, 2)} м, то есть точность выросла в ${fmt(m0.r95 / m4.r95, 1)} раза.
      Пересчёт ENU → WGS-84 → ENU обратим с погрешностью менее 1 мм. На расстоянии до 1 км горизонтальное расстояние в ENU отличается от геодезического по Винсенти на единицы сантиметров, а сферическая формула гаверсинуса ошибается уже на метр. Поэтому для управления дроном над полем используется локальная система ENU, а для глобальных расчётов — эллипсоид WGS-84.</p>`;
    store('dgps', { raw: m0.r95, best: m4.r95 });
  }
  $('#regen').addEventListener('click', () => { seed++; simulate(); });
  simulate();
})();

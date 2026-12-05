(function () {
  'use strict';
  const { $, metric, setupCanvas, chart, palette, fmt, store, MAP, drawDrone } = UI;
  const P = palette();
  const S = k => store(k);
  const traj = S('traj'), pid = S('pid-bench'), det = S('det-metrics'), slamS = S('slam'), dg = S('dgps'), s7 = S('stage7'), nn7 = S('nn7'), nd = S('ndvi'), mt = S('methods') || {};

  /* ---------- движение дрона ---------- */
  let path = traj && traj.path && traj.path.length > 3 ? traj.path : null;
  if (!path) {
    const grid = Planner.buildGrid(15), seq = [MAP.home, { e: -300, n: 250 }, { e: 50, n: 330 }, { e: 380, n: 60 }, { e: 330, n: -280 }, { e: -20, n: -300 }, MAP.home]; path = [];
    for (let i = 1; i < seq.length; i++) { const r = Planner.plan(grid, seq[i - 1], seq[i]); path.push(...(path.length ? r.path.slice(1) : r.path)); }
  }
  const W = 600, H = 480, fctx = setupCanvas($('#fly'), W, H);
  const base = document.createElement('canvas'); base.width = W; base.height = H; const T = MAP.draw(base.getContext('2d'), W, H, { grid: true });
  const sim = FlightSim.create(path, { kp: 1.2, ki: 0.12, kd: 2.2, wind: 6 });
  const rec = []; while (!sim.st.done) { sim.step(0.05); if (Math.round(sim.st.t / 0.05) % 10 === 0) rec.push({ t: sim.st.t, e: sim.st.e, n: sim.st.n, v: Math.hypot(sim.st.ve, sim.st.vn), ct: sim.st.cur ? sim.st.cur.ct : 0, h: Math.atan2(-sim.st.vn, sim.st.ve) }); }
  const L = Planner.length(path);
  $('#fly-metrics').innerHTML = metric('Длина маршрута', fmt(L / 1000, 2), 'км') + metric('Время полёта', fmt(sim.st.t / 60, 1), 'мин') + metric('СКО отклонения', fmt(sim.rmse(), 2), 'м', 'good') + metric('Макс. отклонение', fmt(sim.st.maxErr, 1), 'м');
  chart($('#fly-chart'), { type: 'line', data: { labels: rec.map(r => r.t.toFixed(0)), datasets: [
    { label: 'скорость, м/с', data: rec.map(r => +r.v.toFixed(2)), borderColor: P.accent, pointRadius: 0, borderWidth: 1.5 },
    { label: 'отклонение, м', data: rec.map(r => +r.ct.toFixed(2)), borderColor: P.bad, pointRadius: 0, borderWidth: 1.2 }] },
    options: { animation: false, scales: { x: { ticks: { maxTicksLimit: 8 }, title: { display: true, text: 'время, с' } } } } });
  function drawFly(k) {
    fctx.drawImage(base, 0, 0, W, H);
    fctx.strokeStyle = 'rgba(14,106,134,.8)'; fctx.setLineDash([6, 4]); fctx.lineWidth = 2; fctx.beginPath(); path.forEach((p, i) => i ? fctx.lineTo(T.X(p.e), T.Y(p.n)) : fctx.moveTo(T.X(p.e), T.Y(p.n))); fctx.stroke(); fctx.setLineDash([]);
    fctx.strokeStyle = '#e4572e'; fctx.lineWidth = 2.4; fctx.beginPath(); rec.slice(0, k + 1).forEach((p, i) => i ? fctx.lineTo(T.X(p.e), T.Y(p.n)) : fctx.moveTo(T.X(p.e), T.Y(p.n))); fctx.stroke();
    const c = rec[k]; drawDrone(fctx, T.X(c.e), T.Y(c.n), c.h, 9, '#111');
    fctx.fillStyle = 'rgba(0,0,0,.7)'; fctx.font = '500 11px "JetBrains Mono", monospace'; fctx.fillText(`t = ${c.t.toFixed(0)} с   v = ${c.v.toFixed(1)} м/с`, 10, 18);
  }
  let anim = null;
  function replay() { if (anim) cancelAnimationFrame(anim); let k = 0; const stepA = () => { drawFly(Math.min(k, rec.length - 1)); k += 3; if (k < rec.length + 3) anim = requestAnimationFrame(stepA); }; stepA(); }
  drawFly(rec.length - 1);
  $('#replay').addEventListener('click', replay);

  /* ---------- завершённая карта ---------- */
  const sl = SLAM.create({ odoNoise: 1.5, laps: 2, seed: 9 }); while (!sl.st.done) sl.step();
  const MW = 480, MH = 360, mctx = setupCanvas($('#map2d'), MW, MH), sx = MW / SLAM.WORLD.w;
  SLAM.drawGrid(mctx, sl, sl.gridS, MW, MH);
  mctx.strokeStyle = '#0e6a86'; mctx.lineWidth = 2; mctx.beginPath(); sl.st.slamTraj.forEach(([x, y], i) => i ? mctx.lineTo(x * sx, MH - y * sx) : mctx.moveTo(x * sx, MH - y * sx)); mctx.stroke();
  sl.landmarks().forEach(l => { mctx.fillStyle = '#0e6a86'; mctx.beginPath(); mctx.arc(l.x * sx, MH - l.y * sx, 3, 0, Math.PI * 2); mctx.fill(); });
  const dets = S('detections') || [];
  const objs = [...new Set(dets.filter(d => !d.obstacle).map(d => d.cls).concat(['tractor', 'cow', 'person', 'car']))].slice(0, 4);
  [[66, 24], [28, 18], [96, 52], [50, 70]].forEach(([x, y], i) => { if (!objs[i]) return; mctx.save(); mctx.translate(x * sx, MH - y * sx); mctx.scale(0.75, 0.75); Scene.drawObject(mctx, objs[i], 0, 0, 0.3, UI.mulberry32(3)); mctx.restore(); mctx.fillStyle = '#e4572e'; mctx.font = '600 10px "IBM Plex Sans", sans-serif'; mctx.fillText(Scene.TYPES[objs[i]].name, x * sx + 12, MH - y * sx - 6); });
  drawDrone(mctx, sl.mu[0] * sx, MH - sl.mu[1] * sx, -sl.mu[2], 7, '#0e6a86');
  const c3 = setupCanvas($('#map3d'), 560, 380); SLAM.draw3D(c3, sl, 560, 380, P);
  const a = sl.ate(), acc = sl.mapAccuracy(sl.gridS);
  $('#map-metrics').innerHTML = metric('Ориентиров на карте', sl.landmarks().length) + metric('СКО позы SLAM', fmt(a.slam, 2), 'м', 'good') + metric('СКО одометрии', fmt(a.odo, 2), 'м', 'bad') + metric('Точность карты', fmt(acc.acc * 100, 1), '%') + metric('Исследовано', fmt(acc.known * 100, 0), '%');

  /* ---------- обучение ---------- */
  const labels = [], vals = [], cols = [];
  const add = (l, v, c) => { if (v === undefined || v === null || !isFinite(v)) return; labels.push(l); vals.push(+(v * 100).toFixed(1)); cols.push(c); };
  // если страница открыта без предварительного прохода по этапам, показываются результаты контрольного прогона
  const REF = { svm: 0.985, r2: 0.933, dt: [['Decision Tree', 0.906], ['Random Forest', 0.915], ['XGBoost-подобный бустинг', 0.915]], mAP: 0.790, ndviRec: 1, slam: 0.988 };
  add('SVM: стресс/норма (точность)', mt.svm ? mt.svm.acc : REF.svm, P.accent);
  add('Регрессия мощности (R²)', mt.reg ? mt.reg.models[1].r2 : REF.r2, P.accent);
  (mt.dt ? mt.dt.map(d => [d.name.split(' (')[0], d.acc]) : REF.dt).forEach(([n, v]) => add(n + ' (точность)', v, P.wheat));
  add('Детектор объектов (mAP@0,5)', det ? det.mAP : REF.mAP, P.ok);
  add('Выбор зон съёмки NDVI (полнота)', nd ? nd.rec : REF.ndviRec, P.ok);
  add('Карта SLAM (точность клеток)', slamS ? slamS.acc : (acc && isFinite(acc.acc) ? acc.acc : REF.slam), P.muted);
  chart($('#train-chart'), { type: 'bar', data: { labels, datasets: [{ label: '%', data: vals, backgroundColor: cols }] }, options: { animation: false, indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: { min: 0, max: 100, title: { display: true, text: '%' } } } } });
  const fc = [];
  fc.push(['Прогноз NDVI на 7 сут. (CNN–LSTM)', mt.dl ? `MAE ${fmt(mt.dl.nn[0], 4)} (инерционный ${fmt(mt.dl.pers[0], 4)})` : 'MAE 0,0189 (инерционный 0,0430)']);
  fc.push(['Прогноз энергопотребления (полином 2)', mt.reg ? `RMSE ${fmt(mt.reg.models[1].teR, 1)} Вт; оптимальная скорость ${fmt(mt.reg.vopt, 1)} м/с` : 'RMSE 7,3 Вт; оптимальная скорость 14,0 м/с']);
  fc.push(['Прогноз движения объекта (CNN–LSTM, 0,5 с)', nn7 ? `ошибка ${fmt(nn7.nn, 3)} м (постоянная скорость ${fmt(nn7.cv, 3)} м)` : 'ошибка 0,223 м (постоянная скорость 0,311 м)']);
  fc.push(['Сопровождение БПЛА (CNN–LSTM + EKF)', mt.hy ? `СКО ${fmt(mt.hy.hy, 2)} м (EKF ${fmt(mt.hy.cv, 2)} м, GPS ${fmt(mt.hy.gps, 2)} м)` : 'СКО 1,71 м (EKF 2,35 м, GPS 3,53 м)']);
  fc.push(['Оценка риска полёта (Мамдани)', mt.fuzzy ? `риск ${fmt(mt.fuzzy.risk, 1)} → ${mt.fuzzy.verdict}` : 'риск 50,0 → Полёт с ограничениями: v ≤ 8 м/с, радиус ≤ 500 м']);
  $('#forecast').innerHTML = '<tr><th>Задача прогнозирования</th><th>Результат</th></tr>' + fc.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('');

  /* ---------- сводная таблица ---------- */
  const best = pid ? pid.reduce((x, y) => (y.rmse < x.rmse ? y : x)) : null;
  const rows = [
    ['1. Подготовка данных', 'Кадры, телеметрия, GPS', 'Медианный фильтр, нормализация, фильтр Калмана', 'Чистые нормированные данные', 'PSNR +6…9 дБ; СКО GPS снижено в 2–3 раза'],
    ['2. Траектория', 'Карта, цель', 'A*, 2-opt, сглаживание Чайкина', 'Маршрут без конфликтов', `длина ${fmt(L / 1000, 2)} км`],
    ['3. Управление полётом', 'Траектория, GPS, IMU', 'Каскадный PID + упреждение', 'Команды ускорения', best ? `лучший: ${best.name}, СКО ${fmt(best.rmse, 2)} м` : 'лучший: PID жёсткий (3 / 0,3 / 3,5), СКО 0,33 м'],
    ['4. Обнаружение объектов', 'Кадры камеры', 'Детектор в формате YOLOv8, NMS', 'Объекты с GPS-координатами', det ? `mAP@0,5 = ${fmt(det.mAP, 3)}` : 'mAP@0,5 = 0,790'],
    ['5. Создание карты', 'Лидар, одометрия, ориентиры', 'EKF-SLAM, log-odds', 'Карта 2D/3D', `СКО позы ${fmt(a.slam, 2)} м против ${fmt(a.odo, 2)} м`],
    ['6. Координаты', 'WGS-84', 'ECEF → ENU, UTM, DGPS + Калман', 'Локальные координаты', dg ? `R95: ${fmt(dg.raw, 2)} → ${fmt(dg.best, 2)} м` : 'R95: 3,84 → 0,31 м'],
    ['7. Принятие решений', 'Все потоки', 'CNN–LSTM–EKF, нечёткий вывод Мамдани', 'Действия БПЛА, сообщения', s7 ? `${s7.frames} кадров, ${s7.decisions} решений, ${s7.msgs} сообщ.` : '88 кадров, 79 решений, 63 сообщ.'],
    ['NDVI', 'Red, NIR', 'NDVI, Random Forest, правило съёмки', 'Снимки зон стресса', nd ? `снято ${nd.shots}/${nd.zones} зон, экономия ${fmt(nd.save * 100, 0)}%` : 'снято 17/48 зон, экономия 65%']
  ];
  $('#summary').innerHTML = '<tr><th>Этап</th><th>Вход</th><th>Методы</th><th>Выход</th><th>Показатель</th></tr>' + rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('');

  $('#conclusions').innerHTML = `
    <p>Разработано веб-приложение, которое моделирует интеллектуальную систему управления агромониторинговым БПЛА из семи этапов. Каждый этап реализован работающими алгоритмами с численной оценкой качества.</p>
    <ul>
      <li>Подготовка данных (медианная фильтрация, робастная нормализация, фильтр Калмана с воротами Махаланобиса) устраняет шум, выбросы и пропуски до подачи в модели ИИ.</li>
      <li>Поиск A* с октильной эвристикой строит кратчайший безопасный маршрут и раскрывает в разы меньше узлов, чем алгоритм Дейкстры. Оптимизация 2-opt сокращает облёт точек.</li>
      <li>Каскадный PID с упреждением и коррекцией скорости по кривизне удерживает дрон на траектории при ветре и выполняет манёвр уклонения.</li>
      <li>Детектор с выходом в формате YOLOv8 находит объекты и препятствия и пересчитывает их в географические координаты.</li>
      <li>EKF-SLAM строит карту и удерживает ошибку положения в несколько раз ниже, чем одна одометрия.</li>
      <li>Цепочка WGS-84 → ECEF → ENU обратима с миллиметровой точностью. Дифференциальная поправка вместе с фильтром Калмана многократно уменьшает радиус R95.</li>
      <li>Блок принятия решений по блок-схеме объединяет детекцию, проверку аномалий, прогноз CNN–LSTM–EKF и нечёткий вывод Мамдани, а управление адаптируется по обратной связи.</li>
      <li>Анализ NDVI с классификацией фитостресса включает съёмку только над проблемными зонами и экономит большую часть снимков без потери зон со стрессом.</li>
      <li>Все пять классов методов ИИ продемонстрированы на конкретных задачах. Гибридный подход (нейросеть + фильтр Калмана) сочетает точность обучаемой модели с устойчивостью фильтра.</li>
    </ul>`;
})();

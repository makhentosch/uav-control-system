/* program-tests.js — автоматические тесты программы по блок-схеме (рисунок 2) */
(function () {
  'use strict';
  const { $, metric, fmt, geo, SITE, mulberry32, gaussFactory } = UI;
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const NAMES = { get: 'кадр', q1: 'кадр не получен?', cont: 'continue', detect: 'detect', anom: 'аномалии', gps: 'GPS', q2: 'объекты или аномалии?', msg: 'сообщение', send: 'отправка', ctrl: 'управление объектом', ai: 'CNN–LSTM–EKF', dec: 'решение ИИ', adapt: 'адаптивное упр. БПЛА', fb: 'обратная связь', adapt2: 'адаптивное упр.' };
  const pathText = p => p.map(k => NAMES[k] || k).join(' → ');

  function tests() {
    const F = window.Flow, list = [];
    const add = (block, name, expected, fn) => list.push({ block, name, expected, fn });

    // ---- ветви алгоритма ----
    add('Кадр не получен?', 'Потерянный кадр уходит в continue', pathText(['get', 'q1', 'cont']), () => { const p = F.route(false, 0, 0); return { actual: pathText(p), pass: eq(p, ['get', 'q1', 'cont']) }; });
    add('Объекты или аномалии? — Нет', 'Чистый кадр (0 объектов, аномалия 5%) возвращает к получению кадра', 'путь заканчивается на «объекты или аномалии?»', () => { const p = F.route(true, 0, 0.05); return { actual: pathText(p), pass: p[p.length - 1] === 'q2' && !p.includes('msg') }; });
    add('Если нет объекта', 'Аномалия 30% без объектов → формирование и отправка сообщения', 'сообщение → отправка', () => { const p = F.route(true, 0, 0.3); return { actual: pathText(p.slice(-3)), pass: eq(p.slice(-2), ['msg', 'send']) }; });
    add('Если есть объект', 'Кадр с 2 объектами проходит всю правую ветвь до адаптивного управления', pathText(['ctrl', 'ai', 'dec', 'adapt', 'fb', 'adapt2']), () => { const p = F.route(true, 2, 0); return { actual: pathText(p.slice(-6)), pass: eq(p.slice(-6), ['ctrl', 'ai', 'dec', 'adapt', 'fb', 'adapt2']) }; });

    // ---- блоки ----
    add('Обнаружение объектов (detect)', 'Эталонный кадр (8 объектов): Precision и Recall', 'оба ≥ 0,70', () => {
      const sc = Scene.render(640, 420, 7777, { nObjects: 8 }), r = Scene.detect(sc.canvas, { conf: 0.45, iou: 0.5 }), ev = Scene.evaluate(r.dets, sc.objects, 0.5);
      return { actual: `P = ${fmt(ev.precision, 2)}, R = ${fmt(ev.recall, 2)} (${r.dets.length} рамок)`, pass: ev.precision >= 0.7 && ev.recall >= 0.7 };
    });
    add('Проверка аномалий текстуры', 'Здоровое поле: доля блоков с низким ExG', '< 10%', () => {
      const c = Scene.field(640, 400, 501, { stress: -0.2, soil: 0.02 }).canvas, a = F.exgBlocks(c.getContext('2d').getImageData(0, 0, 640, 400).data, 640, 400, F.exgThr, []);
      return { actual: fmt(a.frac * 100, 1) + '%', pass: a.frac < 0.1 };
    });
    add('Проверка аномалий текстуры', 'Поле с сильной засухой (большая часть посевов пожелтела): доля блоков с низким ExG', '> 30%', () => {
      const c = Scene.field(640, 400, 502, { stress: 1.2 }).canvas, a = F.exgBlocks(c.getContext('2d').getImageData(0, 0, 640, 400).data, 640, 400, F.exgThr, []);
      return { actual: fmt(a.frac * 100, 1) + '%', pass: a.frac > 0.3 };
    });
    add('get_gps_coords()', 'Смещение 123,4 м на восток и −56,7 м на север → WGS-84 → обратно в ENU', 'ошибка < 5 см', () => {
      const p = geo.offset(SITE.lat, SITE.lon, 123.4, -56.7), b = geo.toENU(p.lat, p.lon, SITE.h, SITE.lat, SITE.lon, SITE.h), err = Math.hypot(b.e - 123.4, b.n + 56.7);
      return { actual: fmt(err * 100, 2) + ' см', pass: err < 0.05 };
    });
    add('Формирование сообщения', 'Сообщение содержит кадр, координаты, объекты и долю аномалии', 'frame, lat, lon, objects, anomaly_pct', () => {
      const m = F.buildMessage(12, 51.6651234, 71.0054321, [{ cls: 'tractor' }, { cls: 'person' }], 0.234);
      return { actual: JSON.stringify(m), pass: m.frame === 12 && m.lat === 51.665123 && m.objects.length === 2 && m.anomaly_pct === 23.4 };
    });
    add('Принятие решения на основе ИИ', 'Мамдани: близко (3 м) и опасность высокая', 'вмешательство ≥ 75', () => { const v = ML.fuzzy.mamdani(F.FS, { dist: 3, danger: 1, anom: 0 }).value; return { actual: fmt(v, 1), pass: v >= 75 }; });
    add('Принятие решения на основе ИИ', 'Мамдани: далеко (50 м), опасность низкая, аномалии нет', 'вмешательство ≤ 25', () => { const v = ML.fuzzy.mamdani(F.FS, { dist: 50, danger: 0.1, anom: 0 }).value; return { actual: fmt(v, 1), pass: v <= 25 }; });
    add('Принятие решения на основе ИИ', 'Мамдани: чем ближе объект, тем сильнее вмешательство (опасность 0,9)', 'I(5 м) ≥ I(15 м) ≥ I(40 м)', () => {
      const I = d => ML.fuzzy.mamdani(F.FS, { dist: d, danger: 0.9, anom: 0 }).value, a = I(5), b = I(15), c = I(40);
      return { actual: `${fmt(a, 0)} ≥ ${fmt(b, 0)} ≥ ${fmt(c, 0)}`, pass: a >= b && b >= c };
    });
    add('Анализ CNN–LSTM–EKF', 'EKF сопровождает объект (1,5; 0,5 м/с) по детекциям с шумом 0,3 м, 30 шагов', 'ошибка положения < 0,6 м', () => {
      const g = gaussFactory(mulberry32(11)); let x = 10, y = 5; const tr = F.newTrack({ cls: 'tractor' }, x, y);
      for (let k = 0; k < 30; k++) { x += 0.75; y += 0.25; F.ekfStep(tr, [x + g() * 0.3, y + g() * 0.3], null); }
      const e = Math.hypot(tr.x[0] - x, tr.x[1] - y), v = Math.hypot(tr.x[2] - 1.5, tr.x[3] - 0.5);
      return { actual: `${fmt(e, 2)} м, ошибка скорости ${fmt(v, 2)} м/с`, pass: e < 0.6 && v < 0.5 };
    });
    add('Анализ CNN–LSTM–EKF', 'CNN–LSTM: прямолинейное движение 1 м/с продолжается прямо', 'прогноз смещения ≈ (0,5; 0) м, ошибка < 0,2 м', () => {
      if (!F.model) return { actual: 'TensorFlow.js недоступен', pass: null };
      const seq = Array.from({ length: F.SEQ }, () => [0.25, 0]); const p = F.nnPredictBatch([seq])[0], dx = p[0] * 2, dy = p[1] * 2;
      return { actual: `(${fmt(dx, 2)}; ${fmt(dy, 2)}) м`, pass: Math.hypot(dx - 0.5, dy) < 0.2 };
    });
    add('Анализ CNN–LSTM–EKF', 'CNN–LSTM точнее модели постоянной скорости на тестовых треках', 'ошибка сети < ошибки модели', () => {
      const n = F.nnInfo; if (!n) return { actual: 'сеть не обучена', pass: null };
      return { actual: `${fmt(n.nn, 3)} м против ${fmt(n.cv, 3)} м`, pass: n.nn < n.cv };
    });
    add('Обратная связь → адаптивное управление', 'Объект сближается (10 → 8 м): коэффициент растёт; при 1,6 не превышает 1,6', 'k: 1 → 1,2; 1,6 → 1,6', () => {
      const a = F.adaptStep(1, 10, 8), b = F.adaptStep(1.6, 10, 8); return { actual: `${fmt(a, 2)}; ${fmt(b, 2)}`, pass: Math.abs(a - 1.2) < 1e-9 && b === 1.6 };
    });
    add('Обратная связь → адаптивное управление', 'Объект удаляется (8 → 10 м): коэффициент снижается, но не ниже 1', 'k: 1,3 → 1,17; 1 → 1', () => {
      const a = F.adaptStep(1.3, 8, 10), b = F.adaptStep(1, 8, 10); return { actual: `${fmt(a, 2)}; ${fmt(b, 2)}`, pass: Math.abs(a - 1.17) < 1e-9 && b === 1 };
    });
    return list;
  }

  function run() {
    $('#run-tests').disabled = true; $('#test-status').textContent = 'Тесты выполняются…';
    setTimeout(() => {
      const t0 = performance.now(), rows = [];
      tests().forEach((t, i) => {
        let r; const s = performance.now();
        try { r = t.fn(); } catch (e) { r = { actual: 'ошибка: ' + e.message, pass: false }; }
        rows.push(Object.assign({ i: i + 1, ms: performance.now() - s }, t, r));
      });
      const passed = rows.filter(r => r.pass === true).length, failed = rows.filter(r => r.pass === false).length, skipped = rows.filter(r => r.pass === null).length;
      $('#test-metrics').innerHTML = metric('Пройдено', `${passed} из ${rows.length}`, '', failed ? 'bad' : 'good') + metric('Не пройдено', failed, '', failed ? 'bad' : '') + metric('Пропущено', skipped) + metric('Время', fmt(performance.now() - t0, 0), 'мс');
      let h = '<tr><th>№</th><th>Блок схемы</th><th>Проверка (входные данные)</th><th>Ожидается</th><th>Получено</th><th>Итог</th></tr>';
      rows.forEach(r => h += `<tr><td class="num">${r.i}</td><td>${r.block}</td><td>${r.name}</td><td>${r.expected}</td><td>${r.actual}</td><td>${r.pass === true ? '<span class="pill ok">пройден</span>' : r.pass === false ? '<span class="pill bad">ошибка</span>' : '<span class="pill warn">пропущен</span>'}</td></tr>`);
      $('#test-table').innerHTML = h;
      $('#test-status').textContent = failed ? `Есть ошибки: ${failed}` : `Все проверки пройдены (${passed} из ${rows.length}${skipped ? `, пропущено ${skipped}` : ''}).`;
      $('#run-tests').disabled = false;
      UI.store('tests', { passed, total: rows.length, failed });
    }, 30);
  }
  $('#run-tests').addEventListener('click', run);
  document.addEventListener('flow-ready', run);

  // показ исходного кода программы
  fetch('assets/js/program.js').then(r => (r.ok ? r.text() : Promise.reject(r.status))).then(t => { $('#js-code').textContent = t; })
    .catch(() => { $('#js-code').textContent = 'Код не удалось загрузить (страница открыта как локальный файл). Файл: assets/js/program.js'; });
})();

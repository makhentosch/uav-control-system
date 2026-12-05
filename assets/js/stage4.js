(function () {
  'use strict';
  const { $, bindRange, metric, setupCanvas, chart, palette, geo, SITE, fmt, mulberry32, store } = UI;
  const P = palette();
  const FW = 640, FH = 420, ctx = setupCanvas($('#frame'), FW, FH);
  let seed = 2001, scene = null, result = null, ready = false;
  const KEYS = Scene.TYPE_KEYS, T = Scene.TYPES;

  function pose(s) { const r = mulberry32(s); return { e: -200 + r() * 400, n: -250 + r() * 500, psi: r() * 360 }; }

  function pixToGeo(u, v, alt, ps) {
    const gsd = 2 * alt * Math.tan(42 * Math.PI / 180) / FW; // поле зрения 84°
    const dx = (u - FW / 2) * gsd, dy = (FH / 2 - v) * gsd, a = ps.psi * Math.PI / 180;
    const e = ps.e + dx * Math.cos(a) + dy * Math.sin(a), n = ps.n - dx * Math.sin(a) + dy * Math.cos(a);
    return Object.assign(geo.offset(SITE.lat, SITE.lon, e, n), { e, n, dist: Math.hypot(dx, dy), ahead: dy, lateral: dx });
  }

  function render() {
    if (!scene) return;
    ctx.drawImage(scene.canvas, 0, 0);
    if ($('#mask').checked && result) {
      const ov = document.createElement('canvas'); ov.width = FW; ov.height = FH;
      const oc = ov.getContext('2d'), id = oc.createImageData(FW, FH);
      for (let i = 0; i < FW * FH; i++) if (result.mask[i]) { id.data[i * 4] = 255; id.data[i * 4 + 1] = 0; id.data[i * 4 + 2] = 200; id.data[i * 4 + 3] = 150; }
      oc.putImageData(id, 0, 0); ctx.drawImage(ov, 0, 0);
    }
    if ($('#gt').checked) {
      ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.2;
      scene.objects.forEach(o => ctx.strokeRect(o.box.x, o.box.y, o.box.w, o.box.h)); ctx.restore();
    }
    if (result) Scene.drawDetections(ctx, result.dets);
    ctx.fillStyle = 'rgba(8,14,18,.6)'; ctx.fillRect(0, FH - 22, FW, 22);
    ctx.fillStyle = '#e8f1f3'; ctx.font = '500 11px "JetBrains Mono", monospace';
    const ps = pose(seed), c = geo.offset(SITE.lat, SITE.lon, ps.e, ps.n);
    ctx.fillText(`кадр #${seed}  центр ${c.lat.toFixed(6)}N ${c.lon.toFixed(6)}E  курс ${ps.psi.toFixed(0)}°  H=${$('#alt').value} м`, 8, FH - 7);
  }

  function run() {
    if (!ready) return;
    const conf = +$('#conf').value, iouT = +$('#nms').value, alt = +$('#alt').value;
    result = Scene.detect(scene.canvas, { conf, iou: iouT });
    const ev = Scene.evaluate(result.dets, scene.objects, 0.5);
    const mIoU = ev.matches.filter(m => m.ok).reduce((s, m, _, a) => s + m.iou / a.length, 0);
    render();
    $('#metrics').innerHTML = metric('Объектов (эталон)', scene.objects.length) + metric('Обнаружено', result.dets.length) +
      metric('Precision', fmt(ev.precision, 2), '', ev.precision >= 0.8 ? 'good' : 'bad') + metric('Recall', fmt(ev.recall, 2), '', ev.recall >= 0.8 ? 'good' : 'bad') +
      metric('Средний IoU', fmt(mIoU, 2)) + metric('Регионов → после NMS', `${result.raw} → ${result.dets.length}`) + metric('Время', fmt(result.ms, 0), 'мс');
    const ps = pose(seed);
    let html = '<tr><th>#</th><th>Класс</th><th class="num">Уверенность</th><th>Строка YOLO (cls xc yc w h)</th><th class="num">Широта</th><th class="num">Долгота</th><th>Препятствие</th><th>Статус</th></tr>';
    const found = [];
    result.dets.forEach((d, k) => {
      const b = d.box, u = b.x + b.w / 2, v = b.y + b.h / 2, g = pixToGeo(u, v, alt, ps), t = T[d.cls];
      const yolo = `${KEYS.indexOf(d.cls)} ${(u / FW).toFixed(4)} ${(v / FH).toFixed(4)} ${(b.w / FW).toFixed(4)} ${(b.h / FH).toFixed(4)}`;
      const ok = ev.matches[k].ok;
      const onCourse = t.obstacle && g.ahead > 0 && Math.abs(g.lateral) < 12;
      html += `<tr><td>${k + 1}</td><td><span style="color:${Scene.CLASS_COLORS[d.cls]}">■</span> ${t.name}</td><td class="num">${d.conf.toFixed(2)}</td><td><code>${yolo}</code></td>
        <td class="num">${g.lat.toFixed(6)}</td><td class="num">${g.lon.toFixed(6)}</td>
        <td>${t.obstacle ? `<span class="pill ${onCourse ? 'bad' : 'warn'}">${onCourse ? 'на курсе!' : 'да'}, ${t.height} м</span>` : '—'}</td>
        <td>${ok ? '<span class="pill ok">TP</span>' : '<span class="pill bad">FP</span>'}</td></tr>`;
      found.push({ cls: d.cls, name: t.name, conf: d.conf, lat: g.lat, lon: g.lon, e: g.e, n: g.n, obstacle: t.obstacle });
    });
    $('#dets').innerHTML = html;
    $('#frame-cap').textContent = `GSD ${fmt(2 * alt * Math.tan(42 * Math.PI / 180) / FW * 100, 1)} см/пикс., кадр покрывает ${fmt(2 * alt * Math.tan(42 * Math.PI / 180), 0)} × ${fmt(2 * alt * Math.tan(42 * Math.PI / 180) * FH / FW, 0)} м. Пунктир — эталонная разметка, сплошные рамки — детекции.`;
    store('detections', found);
  }

  function newFrame() { scene = Scene.render(FW, FH, seed, { nObjects: 7 + (seed % 4) }); run(); if (!ready) render(); }

  function testEval() {
    const all = [], gtCount = {}; KEYS.forEach(k => gtCount[k] = 0);
    const per = {}; KEYS.forEach(k => per[k] = { tp: 0, fp: 0, fn: 0 });
    for (let s = 5000; s < 5020; s++) {
      const sc = Scene.render(FW, FH, s, { nObjects: 9 });
      sc.objects.forEach(o => gtCount[o.type]++);
      const r = Scene.detect(sc.canvas, { conf: 0.05, iou: 0.5 });
      const used = new Set();
      r.dets.slice().sort((a, b) => b.conf - a.conf).forEach(d => {
        let best = -1, bi = 0;
        sc.objects.forEach((o, k) => { if (!used.has(k) && o.type === d.cls) { const v = Scene.iou(d.box, o.box); if (v > bi) { bi = v; best = k; } } });
        const tp = bi >= 0.5; if (tp) used.add(best);
        all.push({ conf: d.conf, tp, cls: d.cls });
      });
      // поклассовые метрики при рабочем пороге 0,45
      const r2 = Scene.detect(sc.canvas, { conf: 0.45, iou: 0.5 }), u2 = new Set();
      r2.dets.forEach(d => {
        let best = -1, bi = 0;
        sc.objects.forEach((o, k) => { if (!u2.has(k) && o.type === d.cls) { const v = Scene.iou(d.box, o.box); if (v > bi) { bi = v; best = k; } } });
        if (bi >= 0.5) { u2.add(best); per[d.cls].tp++; } else per[d.cls].fp++;
      });
      sc.objects.forEach((o, k) => { if (!u2.has(k)) per[o.type].fn++; });
    }
    const totalGT = Object.values(gtCount).reduce((a, b) => a + b, 0);
    const ap = (list, nGT) => {
      list.sort((a, b) => b.conf - a.conf); let tp = 0, fp = 0; const pts = [];
      list.forEach(d => { d.tp ? tp++ : fp++; pts.push({ r: tp / nGT, p: tp / (tp + fp) }); });
      for (let i = pts.length - 2; i >= 0; i--) pts[i].p = Math.max(pts[i].p, pts[i + 1].p);
      let area = 0, prevR = 0; pts.forEach(q => { area += (q.r - prevR) * q.p; prevR = q.r; });
      return { area, pts };
    };
    const overall = ap(all.slice(), totalGT);
    chart($('#pr'), { type: 'line', data: { datasets: [{ label: `все классы, AP@0,5 = ${fmt(overall.area, 3)}`, data: overall.pts.map(q => ({ x: q.r, y: q.p })), borderColor: P.accent, backgroundColor: 'transparent', pointRadius: 0, borderWidth: 2, stepped: true }] },
      options: { parsing: false, animation: false, scales: { x: { type: 'linear', min: 0, max: 1, title: { display: true, text: 'Recall' } }, y: { min: 0, max: 1.02, title: { display: true, text: 'Precision' } } } } });
    const imp = Scene.trained.model.importance;
    chart($('#imp'), { type: 'bar', data: { labels: Scene.FEATURE_NAMES, datasets: [{ label: 'важность', data: imp, backgroundColor: P.wheat }] }, options: { animation: false, indexAxis: 'y', plugins: { legend: { display: false } } } });
    let html = '<tr><th>Класс</th><th class="num">Объектов</th><th class="num">Precision</th><th class="num">Recall</th><th class="num">AP@0,5</th></tr>', mAP = 0, worst = null, bestC = null;
    KEYS.forEach(k => {
      const c = per[k], a = ap(all.filter(d => d.cls === k), gtCount[k] || 1).area; mAP += a / KEYS.length;
      const pr = c.tp / (c.tp + c.fp || 1), rc = c.tp / (c.tp + c.fn || 1);
      if (!worst || a < worst.a) worst = { k, a }; if (!bestC || a > bestC.a) bestC = { k, a };
      html += `<tr><td><span style="color:${Scene.CLASS_COLORS[k]}">■</span> ${T[k].name}</td><td class="num">${gtCount[k]}</td><td class="num">${fmt(pr, 2)}</td><td class="num">${fmt(rc, 2)}</td><td class="num">${fmt(a, 3)}</td></tr>`;
    });
    html += `<tr><td><b>mAP@0,5</b></td><td class="num">${totalGT}</td><td></td><td></td><td class="num"><b>${fmt(mAP, 3)}</b></td></tr>`;
    $('#per-class').innerHTML = html;
    store('det-metrics', { mAP, totalGT, best: T[bestC.k].name, worst: T[worst.k].name });
    const order = imp.map((v, i) => [v, Scene.FEATURE_NAMES[i]]).sort((a, b) => b[0] - a[0]).slice(0, 3).map(x => x[1]);
    $('#analysis').innerHTML = `<h3>Анализ</h3><p>На 20 тестовых кадрах (${totalGT} объектов) детектор достиг mAP@0,5 = ${fmt(mAP, 3)}. Лучше всего распознаётся класс «${T[bestC.k].name}» (AP ${fmt(bestC.a, 2)}), хуже всего — «${T[worst.k].name}» (AP ${fmt(worst.a, 2)}).
      ${({ tree: 'Причина: тень и неровный контур кроны увеличивают рамку региона, и IoU с эталоном падает ниже 0,5.', tractor: 'Причина: контрастные части трактора (кабина, колёса, кузов) иногда выделяются отдельными регионами, и рамка не покрывает объект целиком.', car: 'Причина: тёмные и серые автомобили по цвету близки к почве и сухим участкам поля.', cow: 'Причина: бурая окраска близка к цвету почвы и участков фитостресса.', person: 'Причина: человек занимает около 7 пикселей при GSD 11 см, признаков мало.', pole: 'Причина: опора мала и частично сливается со своей тенью.' })[worst.k]}
      У YOLOv8 те же трудности на VisDrone решаются увеличением разрешения входа (imgsz 960–1280), мозаичной аугментацией и дообучением на снимках поля.
      Наиболее информативные признаки: ${order.join(', ')}. Классы различаются прежде всего размером и цветом, что соответствует физике сцены.
      Повышение порога уверенности увеличивает Precision и снижает Recall. Для обхода препятствий важнее полнота, поэтому для классов «дерево» и «опора ЛЭП» на этапе 7 используется пониженный порог.</p>`;
  }

  bindRange('conf', run, v => fmt(v, 2)); bindRange('nms', run, v => fmt(v, 2)); bindRange('alt', run, v => v + ' м');
  $('#gt').addEventListener('change', render); $('#mask').addEventListener('change', render);
  $('#next').addEventListener('click', () => { seed++; newFrame(); });
  newFrame();
  setTimeout(() => {
    const t0 = performance.now(); const tr = Scene.trainDetector(16, 640, 420); const dt = performance.now() - t0;
    ready = true;
    $('#status').innerHTML = `Классификатор регионов обучен: Random Forest из 30 деревьев, ${tr.nSamples} регионов с ${tr.nScenes} размеченных кадров (${fmt(dt / 1000, 1)} с). Классы: ${KEYS.map(k => T[k].en).join(', ')} + фон.`;
    run(); setTimeout(testEval, 30);
  }, 60);
})();

(function () {
  'use strict';
  const { $, bindRange, metric, chart, palette, fmt, mulberry32, gaussFactory, makeNoise, clamp, lerp, ndviColor, makeLog, store, drawDrone, setupCanvas } = UI;
  const P = palette();
  const W = 320, H = 240, ZX = 8, ZY = 6, ZW = W / ZX, ZH = H / ZY;
  const CLS = ['Здоровые', 'Умеренный стресс', 'Сильный стресс', 'Почва'];
  const CLS_RGB = [[26, 152, 80], [254, 224, 139], [215, 48, 39], [140, 109, 79]];
  const ctxs = {};
  ['c-red', 'c-nir', 'c-ndvi', 'c-cls'].forEach(id => { const c = $('#' + id); c.width = W; c.height = H; c.style.aspectRatio = W + '/' + H; ctxs[id] = c.getContext('2d'); });
  const dctx = setupCanvas($('#c-dec'), W * 2, H * 2);
  const log = makeLog($('#log'));
  let seed = 3, F = null, model = null, pred = null, histC, rnC, spC, flying = false;

  /* ---------- синтетическая мультиспектральная съёмка ---------- */
  function generate() {
    const drought = +$('#drought').value;
    const n1 = makeNoise(seed), n2 = makeNoise(seed + 50), n3 = makeNoise(seed + 90), g = gaussFactory(mulberry32(seed + 7));
    const red = new Float32Array(W * H), nir = new Float32Array(W * H), ndvi = new Float32Array(W * H), label = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const dr = clamp((n1(x / 90, y / 90, 4) - (0.72 - 0.38 * drought)) * 4.5, 0, 1); // засуха — крупные пятна
      const ds = n2(x / 16, y / 16, 3); const disease = ds > 0.7 ? clamp((ds - 0.7) * 8, 0, 1) : 0; // болезнь — мелкие очаги
      const stress = Math.max(dr, disease * 0.85);
      const sn = n3(x / 55, y / 55, 3), soil = sn < 0.2 ? 1 : sn < 0.24 ? (0.24 - sn) / 0.04 : 0;
      const f = (0.86 + 0.14 * Math.cos(2 * Math.PI * x / 6)) * (1 - soil); // доля растительности в пикселе (рядки)
      const rv = lerp(0.04, 0.14, stress), nv = lerp(0.48, 0.26, stress), rs = 0.21, ns = 0.27;
      red[i] = Math.max(0.005, f * rv + (1 - f) * rs + g() * 0.007);
      nir[i] = Math.max(0.01, f * nv + (1 - f) * ns + g() * 0.014);
      ndvi[i] = (nir[i] - red[i]) / (nir[i] + red[i]);
      label[i] = soil > 0.5 ? 3 : stress < 0.3 ? 0 : stress < 0.65 ? 1 : 2;
    }
    // текстура: локальное СКО NDVI 5x5
    const tex = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let s = 0, s2 = 0, n = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const xx = clamp(x + dx, 0, W - 1), yy = clamp(y + dy, 0, H - 1), v = ndvi[yy * W + xx]; s += v; s2 += v * v; n++; }
      tex[y * W + x] = Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
    }
    F = { red, nir, ndvi, label, tex };
  }
  const feat = i => [F.ndvi[i], F.red[i], F.nir[i], F.tex[i], Math.min(20, F.nir[i] / F.red[i])];

  function train() {
    const r = mulberry32(seed + 1), idx = Array.from({ length: 3200 }, () => Math.floor(r() * W * H));
    const tr = idx.slice(0, 2000), te = idx.slice(2000);
    model = ML.randomForest(tr.map(feat), tr.map(i => F.label[i]), { nTrees: 25, maxDepth: 10, rng: mulberry32(5) });
    const yT = te.map(i => F.label[i]), yP = te.map(i => model.predict(feat(i)));
    // базовая линия: только порог NDVI
    const base = i => F.ndvi[i] < 0.2 ? 3 : F.ndvi[i] < 0.42 ? 2 : F.ndvi[i] < 0.68 ? 1 : 0;
    const yB = te.map(base);
    const C = ML.metrics.confusion(yT, yP, 4);
    pred = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) pred[i] = model.predict(feat(i));
    return { acc: ML.metrics.accuracy(yT, yP), accB: ML.metrics.accuracy(yT, yB), f1: ML.metrics.f1macro(C), C };
  }

  function drawBands() {
    const imR = ctxs['c-red'].createImageData(W, H), imN = ctxs['c-nir'].createImageData(W, H), imV = ctxs['c-ndvi'].createImageData(W, H), imC = ctxs['c-cls'].createImageData(W, H);
    for (let i = 0; i < W * H; i++) {
      const r = clamp(F.red[i] / 0.3 * 255, 0, 255), n = clamp(F.nir[i] / 0.55 * 255, 0, 255), c = ndviColor(F.ndvi[i], 0.1, 0.8), k = CLS_RGB[pred[i]];
      imR.data.set([r, r, r, 255], i * 4); imN.data.set([n, n, n, 255], i * 4); imV.data.set([c[0], c[1], c[2], 255], i * 4); imC.data.set([k[0], k[1], k[2], 255], i * 4);
    }
    ctxs['c-red'].putImageData(imR, 0, 0); ctxs['c-nir'].putImageData(imN, 0, 0); ctxs['c-ndvi'].putImageData(imV, 0, 0); ctxs['c-cls'].putImageData(imC, 0, 0);
  }

  /* ---------- решения по зонам ---------- */
  let zones = [];
  function decide() {
    const thr = +$('#thr').value, shareMin = +$('#share').value;
    zones = [];
    for (let zy = 0; zy < ZY; zy++) for (let zx = 0; zx < ZX; zx++) {
      let s = 0, n = 0, st = 0, veg = 0, stT = 0;
      for (let y = zy * ZH; y < (zy + 1) * ZH; y++) for (let x = zx * ZW; x < (zx + 1) * ZW; x++) {
        const i = y * W + x; s += F.ndvi[i]; n++;
        if (pred[i] !== 3) { veg++; if (pred[i] === 1 || pred[i] === 2) st++; }
        if (F.label[i] === 1 || F.label[i] === 2) stT++;
      }
      const mean = s / n, share = veg ? st / veg : 0, shareT = stT / n;
      zones.push({ zx, zy, mean, share, shoot: mean < thr && share >= shareMin, need: shareT >= shareMin });
    }
    // порядок облёта «змейкой»
    const order = [];
    for (let zy = 0; zy < ZY; zy++) for (let k = 0; k < ZX; k++) order.push(zy * ZX + (zy % 2 ? ZX - 1 - k : k));
    return order;
  }
  function drawDecisions(upto, order) {
    const s = 2; dctx.drawImage($('#c-ndvi'), 0, 0, W * s, H * s);
    dctx.lineWidth = 1; dctx.strokeStyle = 'rgba(0,0,0,.35)';
    zones.forEach(z => dctx.strokeRect(z.zx * ZW * s + 0.5, z.zy * ZH * s + 0.5, ZW * s, ZH * s));
    // траектория
    dctx.strokeStyle = 'rgba(255,255,255,.85)'; dctx.lineWidth = 2; dctx.setLineDash([5, 4]); dctx.beginPath();
    order.forEach((zi, k) => { const z = zones[zi], cx = (z.zx + 0.5) * ZW * s, cy = (z.zy + 0.5) * ZH * s; k ? dctx.lineTo(cx, cy) : dctx.moveTo(cx, cy); }); dctx.stroke(); dctx.setLineDash([]);
    const lim = upto === undefined ? order.length : upto;
    for (let k = 0; k < lim; k++) {
      const z = zones[order[k]], x0 = z.zx * ZW * s, y0 = z.zy * ZH * s;
      if (z.shoot) {
        dctx.strokeStyle = '#d62828'; dctx.lineWidth = 3; dctx.strokeRect(x0 + 2, y0 + 2, ZW * s - 4, ZH * s - 4);
        // значок камеры
        const cx = x0 + ZW * s / 2, cy = y0 + ZH * s / 2;
        dctx.fillStyle = 'rgba(17,17,17,.85)'; dctx.fillRect(cx - 11, cy - 7, 22, 15); dctx.fillRect(cx - 4, cy - 10, 8, 4);
        dctx.fillStyle = '#fff'; dctx.beginPath(); dctx.arc(cx, cy + 0.5, 4.5, 0, Math.PI * 2); dctx.fill();
      }
      dctx.fillStyle = 'rgba(0,0,0,.7)'; dctx.font = '600 10px "JetBrains Mono", monospace'; dctx.fillText(z.mean.toFixed(2), x0 + 4, y0 + 12);
    }
    if (upto !== undefined && upto < order.length) { const z = zones[order[upto]]; drawDrone(dctx, (z.zx + 0.5) * ZW * s, (z.zy + 0.5) * ZH * s, 0, 9, '#111'); }
  }
  function decisionStats() {
    const shots = zones.filter(z => z.shoot).length, need = zones.filter(z => z.need).length, hit = zones.filter(z => z.shoot && z.need).length;
    return { shots, need, hit, prec: shots ? hit / shots : 1, rec: need ? hit / need : 1, save: 1 - shots / zones.length };
  }
  function renderDecisions() {
    const order = decide(); drawDecisions(undefined, order);
    const d = decisionStats();
    $('#dec-metrics').innerHTML = metric('Снимков', `${d.shots} / ${zones.length}`) + metric('Экономия съёмки', fmt(d.save * 100, 0), '%', 'good') +
      metric('Точность выбора', fmt(d.prec, 2)) + metric('Полнота выбора', fmt(d.rec, 2), '', d.rec >= 0.8 ? 'good' : 'bad');
    const thr = +$('#thr').value, shareMin = +$('#share').value;
    $('#analysis').innerHTML = `<h3>Анализ</h3><p>При пороге NDVI ${fmt(thr, 2)} и минимальной доле стресса ${fmt(shareMin * 100, 0)}% съёмка включается в ${d.shots} зонах из ${zones.length}. Объём данных и время обработки сокращаются на ${fmt(d.save * 100, 0)}% по сравнению со сплошной съёмкой.
      Из ${d.need} зон, где по эталонной разметке действительно есть фитостресс, снято ${d.hit} (полнота ${fmt(d.rec, 2)}); доля оправданных снимков ${fmt(d.prec, 2)}.
      Повышение порога NDVI увеличивает полноту ценой лишних снимков, а требование доли стресса отсекает зоны, где NDVI снижен из-за почвы между рядками, а не из-за болезни.</p>`;
    store('ndvi', { shots: d.shots, zones: zones.length, save: d.save, rec: d.rec, prec: d.prec });
    return order;
  }
  $('#fly').addEventListener('click', () => {
    if (flying) return; flying = true; const order = decide(); let k = 0; log.clear();
    const stepFn = () => {
      if (k >= order.length) { flying = false; drawDecisions(undefined, order); $('#fly-state').textContent = 'Пролёт завершён'; const d = decisionStats(); log.add(`Итого: ${d.shots} снимков из ${zones.length} зон, экономия ${fmt(d.save * 100, 0)}%`, 'ok'); return; }
      const z = zones[order[k]];
      drawDecisions(k + 1, order);
      $('#fly-state').textContent = `Зона ${k + 1} из ${order.length}`;
      log.add(`Зона ${String.fromCharCode(65 + z.zx)}${z.zy + 1}: NDVI ${fmt(z.mean, 2)}, стресс ${fmt(z.share * 100, 0)}% → ${z.shoot ? 'СЪЁМКА' : 'нет, продолжить'}`, z.shoot ? 'bad' : '', k + 1);
      k++; setTimeout(stepFn, 110);
    };
    stepFn();
  });

  /* ---------- графики ---------- */
  function charts() {
    const bins = Array.from({ length: 36 }, (_, i) => -0.05 + i * 0.025);
    const hist = CLS.map(() => new Array(bins.length).fill(0));
    for (let i = 0; i < W * H; i += 2) { const b = clamp(Math.floor((F.ndvi[i] + 0.05) / 0.025), 0, bins.length - 1); hist[F.label[i]][b]++; }
    const hd = { labels: bins.map(b => b.toFixed(2)), datasets: CLS.map((c, k) => ({ label: c, data: hist[k], backgroundColor: `rgba(${CLS_RGB[k].join(',')},.8)`, borderWidth: 0 })) };
    if (!histC) histC = chart($('#hist'), { type: 'bar', data: hd, options: { scales: { x: { stacked: true, ticks: { maxTicksLimit: 8 }, title: { display: true, text: 'NDVI' } }, y: { stacked: true } } } });
    else { histC.data = hd; histC.update(); }
    const r = mulberry32(2), pts = CLS.map(() => []);
    for (let k = 0; k < 900; k++) { const i = Math.floor(r() * W * H); pts[F.label[i]].push({ x: +F.red[i].toFixed(4), y: +F.nir[i].toFixed(4) }); }
    const rd = { datasets: CLS.map((c, k) => ({ label: c, data: pts[k], backgroundColor: `rgba(${CLS_RGB[k].join(',')},.75)`, pointRadius: 2 })) };
    if (!rnC) rnC = chart($('#rednir'), { type: 'scatter', data: rd, options: { scales: { x: { title: { display: true, text: 'Red (отражение)' }, min: 0 }, y: { title: { display: true, text: 'NIR (отражение)' }, min: 0 } } } });
    else { rnC.data = rd; rnC.update(); }
    if (!spC) {
      const wl = Array.from({ length: 46 }, (_, i) => 450 + i * 10);
      const sig = (x, c, k) => 1 / (1 + Math.exp(-(x - c) / k));
      const healthy = wl.map(l => 0.05 + 0.07 * Math.exp(-(((l - 550) / 30) ** 2)) - 0.015 * Math.exp(-(((l - 670) / 20) ** 2)) + 0.43 * sig(l, 715, 12));
      const stressed = wl.map(l => 0.07 + 0.06 * Math.exp(-(((l - 560) / 35) ** 2)) + 0.05 * sig(l, 620, 30) + 0.18 * sig(l, 705, 14));
      const soil = wl.map(l => 0.1 + 0.2 * (l - 450) / 450);
      spC = chart($('#spectra'), { type: 'line', data: { labels: wl, datasets: [
        { label: 'здоровые', data: healthy, borderColor: `rgb(${CLS_RGB[0]})`, pointRadius: 0, borderWidth: 2 },
        { label: 'стресс', data: stressed, borderColor: `rgb(${CLS_RGB[2]})`, pointRadius: 0, borderWidth: 2 },
        { label: 'почва', data: soil, borderColor: `rgb(${CLS_RGB[3]})`, pointRadius: 0, borderWidth: 2, borderDash: [4, 3] }] },
        options: { scales: { x: { title: { display: true, text: 'длина волны, нм (Red 650, NIR 860)' }, ticks: { maxTicksLimit: 10 } }, y: { title: { display: true, text: 'отражение' }, min: 0 } } } });
    }
  }

  function full() {
    generate(); const q = train(); drawBands(); renderDecisions(); charts();
    const cnt = [0, 0, 0, 0]; pred.forEach(v => cnt[v]++);
    let mean = 0; F.ndvi.forEach(v => mean += v); mean /= W * H;
    $('#metrics').innerHTML = metric('Средний NDVI', fmt(mean, 3)) + metric('Здоровые', fmt(cnt[0] / (W * H) * 100, 0), '%') + metric('Стресс', fmt((cnt[1] + cnt[2]) / (W * H) * 100, 0), '%', 'bad') +
      metric('Точность RF', fmt(q.acc * 100, 1), '%', 'good') + metric('Только порог NDVI', fmt(q.accB * 100, 1), '%') + metric('F1 (макро)', fmt(q.f1, 3));
    let h = '<tr><th>Истина \\ прогноз</th>' + CLS.map(c => `<th class="num">${c}</th>`).join('') + '<th class="num">Recall</th></tr>';
    q.C.forEach((row, i) => { const tot = row.reduce((a, b) => a + b, 0); h += `<tr><td>${CLS[i]}</td>` + row.map((v, j) => `<td class="num"${i === j ? ' style="font-weight:700"' : ''}>${v}</td>`).join('') + `<td class="num">${fmt(row[i] / (tot || 1), 2)}</td></tr>`; });
    $('#conf').innerHTML = h;
  }
  bindRange('drought', null, v => fmt(v, 2)); bindRange('thr', renderDecisions, v => fmt(v, 2)); bindRange('share', renderDecisions, v => fmt(v * 100, 0) + '%');
  $('#drought').addEventListener('change', full);
  $('#new').addEventListener('click', () => { seed++; full(); });
  full();
})();

(function () {
  'use strict';
  const { $, bindRange, metric, chart, palette, fmt, mulberry32, gaussFactory, clamp, store } = UI;
  const P = palette();
  const results = {};

  /* =================== 1а. Регрессия =================== */
  const r1 = mulberry32(101), g1 = gaussFactory(r1);
  const reg = Array.from({ length: 90 }, () => { const v = 1 + r1() * 15; return { v, p: 165 - 6 * v + 0.85 * v * v + g1() * 6 }; });
  const sp1 = ML.trainTestSplit(reg.length, 0.7, mulberry32(7));
  const trX = sp1.train.map(i => reg[i].v), trY = sp1.train.map(i => reg[i].p), teX = sp1.test.map(i => reg[i].v), teY = sp1.test.map(i => reg[i].p);
  let regChart = null;
  function runReg() {
    const D = +$('#deg').value;
    const models = [{ name: 'Линейная', d: 1 }, { name: 'Полином 2', d: 2 }, { name: 'Полином 3', d: 3 }, { name: `Полином ${D}`, d: D }]
      .map(m => { const f = ML.polyRegression(trX, trY, m.d, 1e-9); return Object.assign(m, { f,
        trR: ML.metrics.rmse(trY, trX.map(f.predict)), teR: ML.metrics.rmse(teY, teX.map(f.predict)), r2: ML.metrics.r2(teY, teX.map(f.predict)) }); });
    const grid = Array.from({ length: 151 }, (_, i) => 1 + i * 0.1);
    const colors = [P.bad, P.ok, P.accent, P.wheat];
    const ds = [
      { type: 'scatter', label: 'обучение', data: sp1.train.map(i => ({ x: reg[i].v, y: reg[i].p })), backgroundColor: P.muted, pointRadius: 2.5 },
      { type: 'scatter', label: 'тест', data: sp1.test.map(i => ({ x: reg[i].v, y: reg[i].p })), backgroundColor: P.fg, pointRadius: 3, pointStyle: 'triangle' }
    ].concat(models.map((m, k) => ({ type: 'line', label: m.name, data: grid.map(x => ({ x, y: clamp(m.f.predict(x), 60, 320) })), borderColor: colors[k], pointRadius: 0, borderWidth: k === 3 ? 1.4 : 2, borderDash: k === 3 ? [4, 3] : [] })));
    if (!regChart) regChart = chart($('#reg-chart'), { type: 'scatter', data: { datasets: ds }, options: { animation: false, scales: { x: { type: 'linear', title: { display: true, text: 'скорость, м/с' } }, y: { title: { display: true, text: 'мощность, Вт' } } } } });
    else { regChart.data.datasets = ds; regChart.update(); }
    // оптимальная скорость по модели 2-й степени: минимум энергии на километр
    const q = models[1].f; let best = { v: 0, e: Infinity }, bestP = { v: 0, p: Infinity };
    grid.forEach(v => { const p = q.predict(v), e = p / v * 1000 / 3600; if (e < best.e) best = { v, e }; if (p < bestP.p) bestP = { v, p }; });
    let h = '<tr><th>Модель</th><th class="num">RMSE обуч., Вт</th><th class="num">RMSE тест, Вт</th><th class="num">R² тест</th></tr>';
    models.forEach(m => h += `<tr><td>${m.name}</td><td class="num">${fmt(m.trR, 2)}</td><td class="num">${fmt(m.teR, 2)}</td><td class="num">${fmt(m.r2, 3)}</td></tr>`);
    $('#reg-table').innerHTML = h + `<tr><td colspan="4">Минимум мощности при v = ${fmt(bestP.v, 1)} м/с; минимум энергии на 1 км при <b>v = ${fmt(best.v, 1)} м/с</b> (${fmt(best.e, 1)} Вт·ч/км).</td></tr>`;
    results.reg = { models, vopt: best.v, eopt: best.e };
    analysis1();
  }
  bindRange('deg', runReg);

  /* =================== 1б. SVM =================== */
  const r2 = mulberry32(202), g2 = gaussFactory(r2);
  const svmData = [];
  for (let i = 0; i < 220; i++) { const s = r2() < 0.45; svmData.push(s ? { x: [0.52 + g2() * 0.09, 28 + g2() * 1.8], y: 1 } : { x: [0.74 + g2() * 0.06, 24.5 + g2() * 1.4], y: -1 }); }
  const st2 = ML.standardize(svmData.map(d => d.x));
  const sp2 = ML.trainTestSplit(svmData.length, 0.7, mulberry32(8));
  let svmChart = null;
  function runSVM() {
    const lam = Math.pow(10, +$('#lam').value);
    const m = ML.svmTrain(sp2.train.map(i => st2.apply(svmData[i].x)), sp2.train.map(i => svmData[i].y), { lambda: lam, iters: 40000, rng: mulberry32(3) });
    const yT = sp2.test.map(i => svmData[i].y), yP = sp2.test.map(i => m.predict(st2.apply(svmData[i].x)));
    let tp = 0, fp = 0, fn = 0; yT.forEach((y, k) => { if (yP[k] === 1 && y === 1) tp++; if (yP[k] === 1 && y === -1) fp++; if (yP[k] === -1 && y === 1) fn++; });
    const acc = yT.filter((y, k) => y === yP[k]).length / yT.length;
    const sv = sp2.train.filter(i => svmData[i].y * m.score(st2.apply(svmData[i].x)) <= 1.0001).length;
    const line = off => { const pts = []; for (let n = 0.25; n <= 0.95; n += 0.01) { const z0 = (n - st2.mu[0]) / st2.sd[0]; const z1 = (off - m.b - m.w[0] * z0) / m.w[1]; pts.push({ x: n, y: st2.mu[1] + st2.sd[1] * z1 }); } return pts.filter(p => p.y > 18 && p.y < 34); };
    const ds = [
      { type: 'scatter', label: 'норма', data: svmData.filter(d => d.y < 0).map(d => ({ x: d.x[0], y: d.x[1] })), backgroundColor: P.ok, pointRadius: 2.5 },
      { type: 'scatter', label: 'стресс', data: svmData.filter(d => d.y > 0).map(d => ({ x: d.x[0], y: d.x[1] })), backgroundColor: P.bad, pointRadius: 2.5 },
      { type: 'line', label: 'граница w·x + b = 0', data: line(0), borderColor: P.fg, pointRadius: 0, borderWidth: 2 },
      { type: 'line', label: 'зазор ±1', data: line(1), borderColor: P.muted, borderDash: [4, 3], pointRadius: 0, borderWidth: 1 },
      { type: 'line', label: '', data: line(-1), borderColor: P.muted, borderDash: [4, 3], pointRadius: 0, borderWidth: 1 }
    ];
    if (!svmChart) svmChart = chart($('#svm-chart'), { type: 'scatter', data: { datasets: ds }, options: { animation: false, plugins: { legend: { labels: { filter: i => i.text } } }, scales: { x: { type: 'linear', title: { display: true, text: 'NDVI' } }, y: { title: { display: true, text: 'температура полога, °C' }, min: 18, max: 34 } } } });
    else { svmChart.data.datasets = ds; svmChart.update(); }
    $('#svm-metrics').innerHTML = metric('Точность (тест)', fmt(acc * 100, 1), '%', 'good') + metric('Precision', fmt(tp / (tp + fp || 1), 2)) + metric('Recall', fmt(tp / (tp + fn || 1), 2)) + metric('Опорных векторов', sv) + metric('Ширина зазора', fmt(2 * m.margin, 2), 'σ');
    results.svm = { acc, sv, lam };
    analysis1();
  }
  bindRange('lam', runSVM, v => '10^' + v);
  function analysis1() {
    if (!results.reg || !results.svm) return;
    const m = results.reg.models;
    $('#m1-analysis').innerHTML = `<h3>Анализ</h3><p><b>Регрессия.</b> Линейная модель не описывает U-образную зависимость (RMSE на тесте ${fmt(m[0].teR, 1)} Вт, R² = ${fmt(m[0].r2, 2)}). Полином 2-й степени соответствует физике (индуктивная мощность падает, сопротивление растёт как v²) и даёт RMSE ${fmt(m[1].teR, 1)} Вт при R² = ${fmt(m[1].r2, 3)}. Полином ${m[3].d}-й степени ${m[3].teR > m[1].teR * 1.05 ? `переобучается: ошибка на обучении ${fmt(m[3].trR, 1)} Вт ниже, а на тесте ${fmt(m[3].teR, 1)} Вт выше, чем у квадратичной модели` : 'при данной выборке не даёт заметного выигрыша и лишь усложняет модель'}.
      По квадратичной модели оптимальная крейсерская скорость ${fmt(results.reg.vopt, 1)} м/с: при ней минимальна энергия на километр. Это рекомендуемая скорость для длинных перелётов на этапе 2. При съёмке её ограничивает смаз кадра (этап 1, поток с камеры).</p>
      <p><b>SVM.</b> Линейная граница по NDVI и температуре полога разделяет зоны со стрессом и без него с точностью ${fmt(results.svm.acc * 100, 1)}% на тестовой выборке. Решение определяют только ${results.svm.sv} опорных векторов у границы. Большее λ расширяет зазор и делает модель устойчивее к выбросам ценой нескольких ошибок на обучении.</p>`;
  }

  /* =================== 2. CNN–LSTM: прогноз NDVI =================== */
  const DAYS = 150, WIN = 21, HOR = 7;
  function seasons() {
    const out = [];
    for (let f = 0; f < 6; f++) {
      const r = mulberry32(300 + f), g = gaussFactory(r), shift = (r() - 0.5) * 12, amp = 0.62 + r() * 0.16;
      let m = 0.6, acc = 0; const nd = [], T = [], R = [];
      for (let d = 0; d < DAYS; d++) {
        const t = 13 + 11 * Math.sin(Math.PI * (d + 10) / 170) + g() * 2.2;
        const rain = r() < 0.16 ? -Math.log(1 - r()) * 7 : 0;
        m = clamp(m * 0.94 + rain / 28 - Math.max(0, t - 20) * 0.004, 0, 1);
        const s = clamp((0.35 - m) / 0.35, 0, 1);
        const sig = x => 1 / (1 + Math.exp(-x));
        const pot = 0.15 + amp * (sig((d - 35 - shift) / 7) - sig((d - 118 - shift) / 9));
        acc = acc * 0.93 + 0.018 * s * (pot > 0.3 ? 1 : 0.2);
        nd.push(clamp(pot - acc + g() * 0.012, 0.05, 0.95)); T.push(t); R.push(rain);
      }
      out.push({ nd, T, R });
    }
    return out;
  }
  const S = seasons();
  const feats = s => s.nd.map((v, d) => [v, (s.T[d] - 20) / 10, s.R[d] / 10, d / DAYS]); // NDVI, температура, осадки, день сезона
  function windowsOf(s) { const f = feats(s), X = [], Y = [], idx = []; for (let t = WIN; t + HOR <= DAYS; t++) { X.push(f.slice(t - WIN, t)); Y.push(s.nd.slice(t, t + HOR).map(v => (v - s.nd[t - 1]) * 10)); idx.push(t); } return { X, Y, idx }; }
  let dlLoss = null, dlChart = null;
  async function runDL() {
    if (!NN.available()) { NN.unavailableMessage($('#m2-analysis')); return; }
    $('#dl-train').disabled = true;
    const X = [], Y = []; for (let f = 0; f < 5; f++) { const w = windowsOf(S[f]); X.push(...w.X); Y.push(...w.Y); }
    const test = windowsOf(S[5]); test.Yabs = test.idx.map(t => S[5].nd.slice(t, t + HOR));
    const model = NN.build({ seqLen: WIN, nFeat: 4, nOut: HOR, filters: 16, units: 24, lr: 0.006, seed: 11 });
    const lossData = { labels: [], datasets: [{ label: 'обучение', data: [], borderColor: P.accent, pointRadius: 0 }, { label: 'валидация', data: [], borderColor: P.wheat, pointRadius: 0 }] };
    if (!dlLoss) dlLoss = chart($('#dl-loss'), { type: 'line', data: lossData, options: { animation: false, scales: { x: { title: { display: true, text: 'эпоха' } }, y: { type: 'logarithmic', title: { display: true, text: 'MSE' } } } } });
    else { dlLoss.data = lossData; dlLoss.update(); }
    const t0 = performance.now(), EP = 24;
    await NN.train(model, X, Y, { epochs: EP, batchSize: 32, onEpoch: (ep, l) => { dlLoss.data.labels.push(ep + 1); dlLoss.data.datasets[0].data.push(l.loss); dlLoss.data.datasets[1].data.push(l.val_loss); dlLoss.update('none'); $('#dl-status').textContent = `Эпоха ${ep + 1}/${EP}, MSE ${l.loss.toExponential(2)}`; } });
    const sec = (performance.now() - t0) / 1000;
    const pr = NN.predict(model, test.X).map((row, i) => row.map(dv => test.X[i][WIN - 1][0] + dv / 10));
    const mae = (pred, h) => { let s = 0; test.Yabs.forEach((y, i) => s += h === undefined ? y.reduce((a, v, k) => a + Math.abs(v - pred[i][k]), 0) / HOR : Math.abs(y[h] - pred[i][h])); return s / test.Yabs.length; };
    const pers = test.X.map(w => new Array(HOR).fill(w[WIN - 1][0]));
    const trend = test.X.map(w => { const v = w.slice(-7).map(r => r[0]); const n = v.length, mx = (n - 1) / 2, my = v.reduce((a, b) => a + b, 0) / n; let sxy = 0, sxx = 0; v.forEach((y, i) => { sxy += (i - mx) * (y - my); sxx += (i - mx) ** 2; }); const b = sxy / sxx; return Array.from({ length: HOR }, (_, k) => my + b * (n - 1 - mx + k + 1)); });
    const res = { nn: [mae(pr), mae(pr, HOR - 1)], pers: [mae(pers), mae(pers, HOR - 1)], trend: [mae(trend), mae(trend, HOR - 1)], sec, params: model.countParams() };
    results.dl = res;
    $('#dl-table').innerHTML = `<tr><th>Метод</th><th class="num">MAE (1–7 сут.)</th><th class="num">MAE на 7-е сут.</th></tr>
      <tr><td>Инерционный (последнее значение)</td><td class="num">${fmt(res.pers[0], 4)}</td><td class="num">${fmt(res.pers[1], 4)}</td></tr>
      <tr><td>Линейный тренд за 7 сут.</td><td class="num">${fmt(res.trend[0], 4)}</td><td class="num">${fmt(res.trend[1], 4)}</td></tr>
      <tr><td><b>CNN–LSTM</b> (${res.params} параметров)</td><td class="num"><b>${fmt(res.nn[0], 4)}</b></td><td class="num"><b>${fmt(res.nn[1], 4)}</b></td></tr>`;
    const days = Array.from({ length: DAYS }, (_, d) => { const dt = new Date(2026, 4, 1 + d); return `${dt.getDate()}.${String(dt.getMonth() + 1).padStart(2, '0')}`; });
    const nnLine = new Array(DAYS).fill(null), pLine = new Array(DAYS).fill(null);
    test.idx.forEach((t, i) => { nnLine[t + HOR - 1] = +pr[i][HOR - 1].toFixed(4); pLine[t + HOR - 1] = +pers[i][HOR - 1].toFixed(4); });
    const ds = { labels: days, datasets: [
      { label: 'NDVI (факт)', data: S[5].nd, borderColor: P.fg, pointRadius: 0, borderWidth: 1.5 },
      { label: 'CNN–LSTM, прогноз на 7 сут.', data: nnLine, borderColor: P.accent, pointRadius: 0, borderWidth: 2 },
      { label: 'инерционный прогноз', data: pLine, borderColor: P.bad, pointRadius: 0, borderWidth: 1.2, borderDash: [4, 3] },
      { type: 'bar', label: 'осадки, мм', data: S[5].R, backgroundColor: 'rgba(14,106,134,.25)', yAxisID: 'y2' }] };
    if (!dlChart) dlChart = chart($('#dl-chart'), { type: 'line', data: ds, options: { animation: false, scales: { x: { ticks: { maxTicksLimit: 10 } }, y: { min: 0, max: 1, title: { display: true, text: 'NDVI' } }, y2: { position: 'right', min: 0, max: 60, grid: { display: false }, title: { display: true, text: 'мм' } } } } });
    else { dlChart.data = ds; dlChart.update(); }
    $('#dl-status').textContent = `Обучено за ${fmt(sec, 1)} с`;
    $('#m2-analysis').innerHTML = `<h3>Анализ</h3><p>CNN–LSTM прогнозирует NDVI на 7 суток со средней абсолютной ошибкой ${fmt(res.nn[0], 4)}. Это в ${fmt(res.pers[0] / res.nn[0], 1)} раза точнее инерционного прогноза и в ${fmt(res.trend[0] / res.nn[0], 1)} раза точнее линейного тренда.
      Простые методы ошибаются в точках перегиба сезона (выход в трубку, начало созревания) и после засушливых периодов. Сеть учитывает температуру и осадки и запоминает фазу развития, поэтому заранее предсказывает и спад, и восстановление NDVI.
      На 7-е сутки ошибка сети ${fmt(res.nn[1], 4)} против ${fmt(res.pers[1], 4)} у инерционного прогноза: с ростом горизонта преимущество сети увеличивается. Прогноз используется для планирования повторных облётов: облёт назначается, когда ожидается падение NDVI ниже порога.</p>`;
    $('#dl-train').disabled = false;
    model.dispose();
  }
  $('#dl-train').addEventListener('click', runDL);

  /* =================== 3. Деревья решений =================== */
  const CL = ['Вода', 'Почва', 'Посевы здоровые', 'Посевы стресс', 'Лесополоса', 'Застройка'];
  const SPEC = [[0.06, 0.05, 0.03, 0.02, 0.01], [0.10, 0.13, 0.17, 0.24, 0.30], [0.03, 0.07, 0.04, 0.40, 0.20], [0.05, 0.09, 0.09, 0.27, 0.25], [0.02, 0.05, 0.03, 0.30, 0.14], [0.14, 0.15, 0.16, 0.20, 0.22]];
  const FN = ['B2 синий', 'B3 зелёный', 'B4 красный', 'B8 NIR', 'B11 SWIR', 'NDVI', 'NDWI'];
  function rsData(seed) {
    const r = mulberry32(seed), g = gaussFactory(r), X = [], y = [];
    for (let c = 0; c < 6; c++) for (let k = 0; k < 300; k++) {
      const b = 1 + g() * 0.12; let s = SPEC[c].map(v => v * b + g() * 0.015);
      if (r() < 0.18) { const o = Math.floor(r() * 6), a = r() * 0.4; s = s.map((v, j) => v * (1 - a) + SPEC[o][j] * a); } // смешанные пиксели
      s = s.map(v => Math.max(0.001, v));
      X.push(s.concat([(s[3] - s[2]) / (s[3] + s[2]), (s[1] - s[3]) / (s[1] + s[3])])); y.push(c);
    }
    return { X, y };
  }
  let impChart = null, depthChart = null;
  function runDT() {
    const { X, y } = rsData(400), sp = ML.trainTestSplit(X.length, 0.7, mulberry32(9));
    const Xtr = sp.train.map(i => X[i]), ytr = sp.train.map(i => y[i]), Xte = sp.test.map(i => X[i]), yte = sp.test.map(i => y[i]);
    const fit = (name, f) => { const t0 = performance.now(); const m = f(); const ms = performance.now() - t0; const yp = Xte.map(m.predict); const C = ML.metrics.confusion(yte, yp, 6); return { name, m, ms, acc: ML.metrics.accuracy(yte, yp), f1: ML.metrics.f1macro(C), C, trAcc: ML.metrics.accuracy(ytr, Xtr.map(m.predict)) }; };
    const R = [
      fit('Decision Tree (глубина 6)', () => ML.decisionTree(Xtr, ytr, { maxDepth: 6, minLeaf: 3 })),
      fit('Random Forest (40 деревьев)', () => ML.randomForest(Xtr, ytr, { nTrees: 40, maxDepth: 12, rng: mulberry32(4) })),
      fit('XGBoost-подобный бустинг (30 раундов)', () => ML.gradientBoosting(Xtr, ytr, { rounds: 30, eta: 0.3, maxDepth: 3, lambda: 1, rng: mulberry32(5) }))
    ];
    const best = R.reduce((a, b) => (b.acc > a.acc ? b : a));
    let h = '<tr><th>Модель</th><th class="num">Точность обуч.</th><th class="num">Точность тест</th><th class="num">F1 макро</th><th class="num">Время, мс</th></tr>';
    R.forEach(r => h += `<tr${r === best ? ' style="font-weight:600"' : ''}><td>${r.name}</td><td class="num">${fmt(r.trAcc * 100, 1)}%</td><td class="num">${fmt(r.acc * 100, 1)}%</td><td class="num">${fmt(r.f1, 3)}</td><td class="num">${fmt(r.ms, 0)}</td></tr>`);
    $('#dt-table').innerHTML = h;
    const cols = [P.muted, P.accent, P.wheat];
    const idata = { labels: FN, datasets: R.map((r, k) => ({ label: r.name.split(' (')[0], data: r.m.importance, backgroundColor: cols[k] })) };
    if (!impChart) impChart = chart($('#dt-imp'), { type: 'bar', data: idata, options: { scales: { y: { title: { display: true, text: 'доля' } } } } });
    else { impChart.data = idata; impChart.update(); }
    const depths = Array.from({ length: 14 }, (_, i) => i + 1), tr = [], te = [];
    depths.forEach(d => { const m = ML.decisionTree(Xtr, ytr, { maxDepth: d, minLeaf: 1 }); tr.push(ML.metrics.accuracy(ytr, Xtr.map(m.predict)) * 100); te.push(ML.metrics.accuracy(yte, Xte.map(m.predict)) * 100); });
    const bestD = depths[te.indexOf(Math.max(...te))];
    const ddata = { labels: depths, datasets: [{ label: 'обучение', data: tr, borderColor: P.muted, pointRadius: 2 }, { label: 'тест', data: te, borderColor: P.accent, pointRadius: 3 }] };
    if (!depthChart) depthChart = chart($('#dt-depth'), { type: 'line', data: ddata, options: { scales: { x: { title: { display: true, text: 'максимальная глубина дерева' } }, y: { title: { display: true, text: 'точность, %' } } } } });
    else { depthChart.data = ddata; depthChart.update(); }
    let c = '<tr><th>Истина \\ прогноз</th>' + CL.map(n => `<th class="num">${n}</th>`).join('') + '</tr>';
    best.C.forEach((row, i) => c += `<tr><td>${CL[i]}</td>` + row.map((v, j) => `<td class="num"${i === j ? ' style="font-weight:700"' : v > 3 ? ' style="color:var(--bad)"' : ''}>${v}</td>`).join('') + '</tr>');
    $('#dt-conf').innerHTML = c;
    // наиболее частая путаница
    let mx = { v: 0 }; best.C.forEach((row, i) => row.forEach((v, j) => { if (i !== j && v > mx.v) mx = { v, i, j }; }));
    const top = best.m.importance.map((v, i) => [v, FN[i]]).sort((a, b) => b[0] - a[0]).slice(0, 3).map(x => x[1]);
    results.dt = R.map(r => ({ name: r.name, acc: r.acc, f1: r.f1 }));
    $('#m3-analysis').innerHTML = `<h3>Анализ</h3><p>Лучший результат показал «${best.name}»: ${fmt(best.acc * 100, 1)}% на тесте (F1 = ${fmt(best.f1, 3)}). Одиночное дерево точно на обучении (${fmt(R[0].trAcc * 100, 1)}%), но хуже обобщает (${fmt(R[0].acc * 100, 1)}%). Ансамбли снижают дисперсию: Random Forest — усреднением деревьев на бутстреп-выборках, бустинг — последовательным исправлением ошибок.
      Кривая глубины показывает подбор оптимального параметра: тестовая точность максимальна при глубине ${bestD}, дальше дерево начинает запоминать шум смешанных пикселей (переобучение).
      Чаще всего путаются классы «${CL[mx.i]}» и «${CL[mx.j]}» (${mx.v} ошибок): их спектры близки, а смешанные пиксели на границах полей содержат оба типа покрова. Самые информативные признаки: ${top.join(', ')}. Это согласуется с физикой: вегетационные индексы отделяют растительность, а SWIR отделяет почву и застройку.</p>`;
  }
  $('#dt-run').addEventListener('click', runDT);

  /* =================== 4. Нечёткая логика =================== */
  const F = ML.fuzzy;
  const FZ = {
    inputs: {
      wind: { label: 'Ветер, м/с', range: [0, 20], terms: { 'слабый': F.trapmf(0, 0, 4, 7), 'умеренный': F.trimf(5, 9, 13), 'сильный': F.trapmf(11, 15, 20, 20) } },
      bat: { label: 'Заряд, %', range: [0, 100], terms: { 'низкий': F.trapmf(0, 0, 20, 35), 'средний': F.trimf(25, 50, 75), 'высокий': F.trapmf(60, 80, 100, 100) } },
      vis: { label: 'Видимость, км', range: [0, 10], terms: { 'плохая': F.trapmf(0, 0, 1, 3), 'средняя': F.trimf(2, 4.5, 7), 'хорошая': F.trapmf(5.5, 8, 10, 10) } }
    },
    output: { range: [0, 100], terms: { 'низкий': F.trapmf(0, 0, 15, 35), 'средний': F.trimf(25, 50, 75), 'высокий': F.trapmf(65, 85, 100, 100) } },
    rules: [
      { if: { wind: 'сильный' }, then: 'высокий' },
      { if: { bat: 'низкий' }, then: 'высокий' },
      { if: { vis: 'плохая' }, then: 'высокий' },
      { if: { wind: 'умеренный', bat: 'средний' }, then: 'средний' },
      { if: { wind: 'умеренный', bat: 'высокий' }, then: 'средний', w: 0.7 },
      { if: { vis: 'средняя', wind: 'умеренный' }, then: 'средний' },
      { if: { wind: 'слабый', bat: 'средний' }, then: 'низкий', w: 0.8 },
      { if: { wind: 'слабый', bat: 'высокий', vis: 'хорошая' }, then: 'низкий' },
      { if: { wind: 'слабый', bat: 'высокий', vis: 'средняя' }, then: 'низкий', w: 0.7 }
    ]
  };
  const verdict = r => r < 35 ? ['Полёт разрешён', 'good'] : r < 65 ? ['Полёт с ограничениями: v ≤ 8 м/с, радиус ≤ 500 м', ''] : ['Полёт запрещён', 'bad'];
  let fzOut = null, fzMf = null;
  const hc = $('#heat'), HW = 100; hc.width = HW; hc.height = HW; hc.style.aspectRatio = '1 / 1'; const hctx = hc.getContext('2d');
  let heatVis = null, heatImg = null;
  function runFuzzy() {
    const v = { wind: +$('#fz-wind').value, bat: +$('#fz-bat').value, vis: +$('#fz-vis').value };
    const r = F.mamdani(FZ, v), [txt, cls] = verdict(r.value);
    $('#fz-metrics').innerHTML = metric('Риск (центроид)', fmt(r.value, 1), 'из 100', cls) + `<div class="metric ${cls}" style="grid-column: span 2"><div class="k">Решение</div><div class="v" style="font-size:.95rem">${txt}</div></div>`;
    const od = { labels: r.xs.map(x => x.toFixed(0)), datasets: [
      { label: 'агрегированный выход', data: r.agg, borderColor: P.accent, backgroundColor: 'rgba(14,106,134,.25)', fill: true, pointRadius: 0 },
      ...Object.entries(FZ.output.terms).map(([n, f], k) => ({ label: n, data: r.xs.map(f), borderColor: [P.ok, P.wheat, P.bad][k], borderDash: [3, 3], pointRadius: 0, borderWidth: 1 })),
      { label: 'центроид', data: r.xs.map(x => (Math.abs(x - r.value) < 0.26 ? 1 : null)), borderColor: P.fg, backgroundColor: P.fg, pointRadius: r.xs.map(x => (Math.abs(x - r.value) < 0.26 ? 4 : 0)), showLine: false }] };
    if (!fzOut) fzOut = chart($('#fz-out'), { type: 'line', data: od, options: { animation: false, scales: { x: { title: { display: true, text: 'риск' }, ticks: { maxTicksLimit: 11 } }, y: { min: 0, max: 1.05 } } } });
    else { fzOut.data = od; fzOut.update(); }
    const W = FZ.inputs.wind, xs = Array.from({ length: 81 }, (_, i) => i * 0.25);
    const md = { labels: xs.map(x => x.toFixed(1)), datasets: Object.entries(W.terms).map(([n, f], k) => ({ label: 'ветер ' + n, data: xs.map(f), borderColor: [P.ok, P.wheat, P.bad][k], pointRadius: 0, borderWidth: 2 }))
      .concat([{ label: 'текущий ветер', data: xs.map(x => (Math.abs(x - v.wind) < 0.13 ? 1 : null)), pointRadius: xs.map(x => (Math.abs(x - v.wind) < 0.13 ? 5 : 0)), backgroundColor: P.fg, borderColor: P.fg, showLine: false }]) };
    if (!fzMf) fzMf = chart($('#fz-mf'), { type: 'line', data: md, options: { animation: false, scales: { x: { title: { display: true, text: 'ветер, м/с' }, ticks: { maxTicksLimit: 11 } }, y: { min: 0, max: 1.05 } } } });
    else { fzMf.data = md; fzMf.update(); }
    let rt = '<tr><th>Правило</th><th class="num">Степень срабатывания</th></tr>';
    FZ.rules.forEach((ru, k) => { const cond = Object.entries(ru.if).map(([a, t]) => `${FZ.inputs[a].label.split(',')[0].toLowerCase()} ${t}`).join(' И '); rt += `<tr><td>${k + 1}. Если ${cond}, то риск ${ru.then}${ru.w ? ` (вес ${ru.w})` : ''}</td><td class="num"${r.fired[k] > 0 ? ' style="font-weight:700;color:var(--accent)"' : ''}>${fmt(r.fired[k], 2)}</td></tr>`; });
    $('#fz-rules').innerHTML = rt;
    // поверхность
    if (heatVis !== v.vis) {
      heatVis = v.vis; heatImg = hctx.createImageData(HW, HW);
      for (let j = 0; j < HW; j++) for (let i = 0; i < HW; i++) {
        const rv = F.mamdani(FZ, { wind: i / (HW - 1) * 20, bat: 100 - j / (HW - 1) * 100, vis: v.vis }, 61).value / 100;
        const c = UI.ndviColor(1 - rv, 0, 1); heatImg.data.set([c[0], c[1], c[2], 255], (j * HW + i) * 4);
      }
    }
    hctx.putImageData(heatImg, 0, 0);
    const cx = v.wind / 20 * (HW - 1), cy = (100 - v.bat) / 100 * (HW - 1);
    hctx.strokeStyle = '#000'; hctx.lineWidth = 1.2; hctx.beginPath(); hctx.moveTo(cx - 4, cy - 4); hctx.lineTo(cx + 4, cy + 4); hctx.moveTo(cx + 4, cy - 4); hctx.lineTo(cx - 4, cy + 4); hctx.stroke();
    const topRule = r.fired.indexOf(Math.max(...r.fired));
    results.fuzzy = { risk: r.value, verdict: txt };
    $('#m4-analysis').innerHTML = `<h3>Анализ</h3><p>При ветре ${fmt(v.wind, 1)} м/с, заряде ${v.bat}% и видимости ${fmt(v.vis, 1)} км система выдаёт риск ${fmt(r.value, 1)} → «${txt}». Сильнее всего сработало правило ${topRule + 1} (степень ${fmt(r.fired[topRule], 2)}).
      В отличие от жёстких порогов («ветер &gt; 10 м/с — запрет») нечёткая система даёт плавную поверхность решения: при ветре 9,5 и 10,5 м/с риск меняется постепенно, и любое сочетание факторов учитывается одновременно. Поверхность показывает, что при высоком заряде допустим более сильный ветер, а при заряде ниже 30% полёт запрещается при любом ветре. Так формализуется опыт пилота. Правила легко проверить и скорректировать, в отличие от «чёрного ящика» нейросети.</p>`;
  }
  bindRange('fz-wind', runFuzzy, v => fmt(v, 1) + ' м/с'); bindRange('fz-bat', runFuzzy, v => v + '%'); bindRange('fz-vis', runFuzzy, v => fmt(v, 1) + ' км');

  /* =================== 5. Гибрид CNN–LSTM + EKF =================== */
  const SQ = 8, GPS_S = 2.5, D5 = 0.5, T5 = 120; // GPS 2 Гц, 60 с полёта
  function traj(r, g) {
    let x = 0, y = 0, hd = r() * 6.28, v = 6 + r() * 6, w = 0, left = 0; const p = [], man = [], s = [];
    for (let t = 0; t < T5; t++) {
      if (left <= 0) { left = Math.round((5 + r() * 10) / D5); w = r() < 0.45 ? 0 : (r() < 0.5 ? -1 : 1) * (0.08 + r() * 0.12); }
      left--; hd += w * D5; v = clamp(v + g() * 0.3 * Math.sqrt(D5), 5, 13); x += v * D5 * Math.cos(hd); y += v * D5 * Math.sin(hd);
      p.push([x, y]); man.push(w !== 0);
      // датчики с систематическими ошибками: девиация компаса до 8°, дрейф гироскопа, масштаб ПВД +8%
      s.push([hd + 0.12 * Math.sin(hd) + 0.07 * Math.cos(2 * hd) + g() * 0.052, w + 0.01 + g() * 0.02, v * 1.08 + 0.3 + g() * 0.4]);
    }
    return { p, s, z: p.map(q => [q[0] + g() * GPS_S, q[1] + g() * GPS_S]), man };
  }
  function ekfCV(z) { // EKF с моделью постоянной скорости
    const M = ML.M, d = D5, q = 4, F = [[1, 0, d, 0], [0, 1, 0, d], [0, 0, 1, 0], [0, 0, 0, 1]];
    const Q = [[d ** 4 / 4, 0, d ** 3 / 2, 0], [0, d ** 4 / 4, 0, d ** 3 / 2], [d ** 3 / 2, 0, d * d, 0], [0, d ** 3 / 2, 0, d * d]].map(rw => rw.map(v => v * q));
    const Hm = [[1, 0, 0, 0], [0, 1, 0, 0]], R = [[GPS_S ** 2, 0], [0, GPS_S ** 2]];
    let x = [[z[0][0]], [z[0][1]], [0], [0]], Pk = [[9, 0, 0, 0], [0, 9, 0, 0], [0, 0, 100, 0], [0, 0, 0, 100]]; const out = [];
    z.forEach((m, t) => {
      if (t) { x = M.mul(F, x); Pk = M.add(M.mul(M.mul(F, Pk), M.T(F)), Q); }
      const y = [[m[0] - x[0][0]], [m[1] - x[1][0]]], S = M.add(M.mul(M.mul(Hm, Pk), M.T(Hm)), R), K = M.mul(M.mul(Pk, M.T(Hm)), M.inv(S));
      x = M.add(x, M.mul(K, y)); Pk = M.mul(M.sub(M.eye(4), M.mul(K, Hm)), Pk); out.push([x[0][0], x[1][0]]);
    });
    return out;
  }
  const SC = 6; // масштаб нормировки смещений
  function nnInput(tr, t) { // окно бортовых датчиков за 4 с (8 шагов): курс, угловая скорость, воздушная скорость
    const w = []; for (let k = t - SQ + 1; k <= t; k++) { const [h, yr, sp] = tr.s[k]; w.push([Math.cos(h), Math.sin(h), yr * 3, sp / 10]); }
    return w;
  }
  const naiveDisp = (tr, t) => [tr.s[t][2] * D5 * Math.cos(tr.s[t][0]) / SC, tr.s[t][2] * D5 * Math.sin(tr.s[t][0]) / SC]; // счисление без ИИ
  let hyChart = null, hyBar = null;
  async function runHybrid() {
    if (!NN.available()) { NN.unavailableMessage($('#m5-analysis')); return; }
    $('#hy-train').disabled = true;
    const r = mulberry32(500), g = gaussFactory(r), X = [], Y = [];
    for (let n = 0; n < 45; n++) { const tr = traj(r, g); for (let t = SQ; t < T5 - 1; t++) { X.push(nnInput(tr, t)); Y.push([(tr.p[t + 1][0] - tr.p[t][0]) / SC, (tr.p[t + 1][1] - tr.p[t][1]) / SC]); } }
    const model = NN.build({ seqLen: SQ, nFeat: 4, nOut: 2, filters: 16, units: 24, lr: 0.006, seed: 21 });
    const t0 = performance.now(), EP = 12;
    await NN.train(model, X, Y, { epochs: EP, batchSize: 128, onEpoch: (ep, l) => { $('#hy-status').textContent = `Эпоха ${ep + 1}/${EP}, MSE ${l.loss.toExponential(2)}`; } });
    const sec = (performance.now() - t0) / 1000;
    // неопределённость прогноза сети и счисления без ИИ (валидация) — задаёт дисперсию псевдоизмерения
    const vNN = [], vDR = [], rv = mulberry32(777), gv = gaussFactory(rv);
    for (let n = 0; n < 15; n++) {
      const tr = traj(rv, gv), ins = []; for (let t = SQ; t < T5 - 1; t++) ins.push(nnInput(tr, t));
      NN.predict(model, ins).forEach((d, i) => { const t = SQ + i, dx = tr.p[t + 1][0] - tr.p[t][0], dy = tr.p[t + 1][1] - tr.p[t][1], nv = naiveDisp(tr, t);
        vNN.push((d[0] * SC - dx) ** 2, (d[1] * SC - dy) ** 2); vDR.push((nv[0] * SC - dx) ** 2, (nv[1] * SC - dy) ** 2); });
    }
    const mean = a => a.reduce((x, y) => x + y, 0) / a.length, qNN = mean(vNN), qDR = mean(vDR);
    // EKF (постоянная скорость) + псевдоизмерение скорости от датчиков
    const M = ML.M, dd = D5, Fm = [[1, 0, dd, 0], [0, 1, 0, dd], [0, 0, 1, 0], [0, 0, 0, 1]];
    const Qm = [[dd ** 4 / 4, 0, dd ** 3 / 2, 0], [0, dd ** 4 / 4, 0, dd ** 3 / 2], [dd ** 3 / 2, 0, dd * dd, 0], [0, dd ** 3 / 2, 0, dd * dd]].map(rw => rw.map(v => v * 4));
    const Hp = [[1, 0, 0, 0], [0, 1, 0, 0]], Hv = [[0, 0, 1, 0], [0, 0, 0, 1]], Rp = [[GPS_S ** 2, 0], [0, GPS_S ** 2]];
    const upd = (Xs, Pk, H, R, z) => { const hx = M.mul(H, Xs), y = [[z[0] - hx[0][0]], [z[1] - hx[1][0]]], S = M.add(M.mul(M.mul(H, Pk), M.T(H)), R), K = M.mul(M.mul(Pk, M.T(H)), M.inv(S)); return [M.add(Xs, M.mul(K, y)), M.mul(M.sub(M.eye(4), M.mul(K, H)), Pk)]; };
    function fuse(tr, cv, disps, q) {
      const sv = 1.2 * Math.sqrt(q) / dd, Rv = [[sv * sv, 0], [0, sv * sv]], out = cv.slice(0, SQ + 1).map(p => p.slice());
      let Xs = [[cv[SQ][0]], [cv[SQ][1]], [(cv[SQ][0] - cv[SQ - 1][0]) / dd], [(cv[SQ][1] - cv[SQ - 1][1]) / dd]], Pk = [[4, 0, 0, 0], [0, 4, 0, 0], [0, 0, 4, 0], [0, 0, 0, 4]];
      for (let t = SQ + 1; t < T5; t++) {
        Xs = M.mul(Fm, Xs); Pk = M.add(M.mul(M.mul(Fm, Pk), M.T(Fm)), Qm);
        [Xs, Pk] = upd(Xs, Pk, Hp, Rp, tr.z[t]);
        if (t - SQ < disps.length) { const d = disps[t - SQ]; [Xs, Pk] = upd(Xs, Pk, Hv, Rv, [d[0] * SC / dd, d[1] * SC / dd]); }
        out.push([Xs[0][0], Xs[1][0]]);
      }
      return out;
    }
    // тест
    const rt = mulberry32(900), gt = gaussFactory(rt), acc = { gps: [], cv: [], nn: [], dr: [], hy: [], cvM: [], hyM: [], drM: [] };
    let sample = null;
    for (let n = 0; n < 40; n++) {
      const tr = traj(rt, gt), cv = ekfCV(tr.z);
      const ins = []; for (let t = SQ; t < T5 - 1; t++) ins.push(nnInput(tr, t));
      const pr = NN.predict(model, ins), naive = ins.map((_, i) => naiveDisp(tr, SQ + i));
      const hy = fuse(tr, cv, pr, qNN), dr = fuse(tr, cv, naive, qDR);
      // счисление пути только по CNN–LSTM, без GPS (накопление дрейфа)
      const nnOnly = [cv[SQ].slice()]; for (let t = SQ + 1; t < T5; t++) { const d = pr[Math.min(t - SQ - 1, pr.length - 1)], q = nnOnly[nnOnly.length - 1]; nnOnly.push([q[0] + d[0] * SC, q[1] + d[1] * SC]); }
      for (let t = SQ + 1; t < T5; t++) {
        const e = (a) => (a[0] - tr.p[t][0]) ** 2 + (a[1] - tr.p[t][1]) ** 2;
        acc.gps.push(e(tr.z[t])); acc.cv.push(e(cv[t])); acc.nn.push(e(nnOnly[t - SQ])); acc.hy.push(e(hy[t])); acc.dr.push(e(dr[t]));
        if (tr.man[t]) { acc.cvM.push(e(cv[t])); acc.hyM.push(e(hy[t])); acc.drM.push(e(dr[t])); }
      }
      if (n === 3) sample = { tr, cv, hy };
    }
    const rm = a => Math.sqrt(a.reduce((s, v) => s + v, 0) / a.length);
    const R5 = { gps: rm(acc.gps), cv: rm(acc.cv), nn: rm(acc.nn), dr: rm(acc.dr), hy: rm(acc.hy), cvM: rm(acc.cvM), hyM: rm(acc.hyM), drM: rm(acc.drM), sec, qNN: Math.sqrt(qNN), qDR: Math.sqrt(qDR) };
    results.hy = R5;
    $('#hy-table').innerHTML = `<tr><th>Метод</th><th class="num">СКО, м</th><th class="num">СКО на манёврах, м</th></tr>
      <tr><td>GPS без обработки</td><td class="num">${fmt(R5.gps, 2)}</td><td class="num">—</td></tr>
      <tr><td>EKF (постоянная скорость)</td><td class="num">${fmt(R5.cv, 2)}</td><td class="num">${fmt(R5.cvM, 2)}</td></tr>
      <tr><td>CNN–LSTM без GPS (счисление пути)</td><td class="num">${fmt(R5.nn, 2)}</td><td class="num">—</td></tr>
      <tr><td>EKF + счисление по датчикам без ИИ</td><td class="num">${fmt(R5.dr, 2)}</td><td class="num">${fmt(R5.drM, 2)}</td></tr>
      <tr><td><b>CNN–LSTM + EKF</b></td><td class="num"><b>${fmt(R5.hy, 2)}</b></td><td class="num"><b>${fmt(R5.hyM, 2)}</b></td></tr>`;
    const bd = { labels: ['GPS', 'EKF', 'CNN–LSTM без GPS', 'EKF + датчики', 'CNN–LSTM + EKF'], datasets: [{ label: 'СКО, м', data: [R5.gps, R5.cv, R5.nn, R5.dr, R5.hy], backgroundColor: [P.bad, P.muted, P.wheat, P.muted, P.ok] }] };
    if (!hyBar) hyBar = chart($('#hy-bar'), { type: 'bar', data: bd, options: { plugins: { legend: { display: false } }, scales: { y: { title: { display: true, text: 'м' } } } } });
    else { hyBar.data = bd; hyBar.update(); }
    const s = sample, pt = a => a.map(q => ({ x: +q[0].toFixed(2), y: +q[1].toFixed(2) }));
    const cd = { datasets: [
      { label: 'истинная траектория', data: pt(s.tr.p), borderColor: P.fg, showLine: true, pointRadius: 0, borderWidth: 2 },
      { label: 'GPS', data: pt(s.tr.z), backgroundColor: 'rgba(214,40,40,.5)', pointRadius: 2.5, showLine: false },
      { label: 'EKF', data: pt(s.cv), borderColor: P.muted, showLine: true, pointRadius: 0, borderWidth: 1.5, borderDash: [4, 3] },
      { label: 'CNN–LSTM + EKF', data: pt(s.hy), borderColor: P.accent, showLine: true, pointRadius: 0, borderWidth: 2 }] };
    if (!hyChart) hyChart = chart($('#hy-chart'), { type: 'scatter', data: cd, options: { animation: false, scales: { x: { title: { display: true, text: 'восток, м' } }, y: { title: { display: true, text: 'север, м' } } } } });
    else { hyChart.data = cd; hyChart.update(); }
    $('#hy-status').textContent = `Обучено за ${fmt(sec, 1)} с на ${X.length} окнах`;
    const gain = (1 - R5.hy / R5.cv) * 100, gainM = (1 - R5.hyM / R5.cvM) * 100;
    $('#m5-analysis').innerHTML = `<h3>Анализ</h3><p>GPS без обработки даёт СКО ${fmt(R5.gps, 2)} м. Классический EKF снижает её до ${fmt(R5.cv, 2)} м, но на манёврах модель постоянной скорости запаздывает (${fmt(R5.cvM, 2)} м). Гибрид CNN–LSTM + EKF даёт ${fmt(R5.hy, 2)} м: ${gain >= 0 ? `на ${fmt(gain, 0)}% лучше EKF` : `на ${fmt(-gain, 0)}% хуже EKF`}, а на манёврах ${gainM >= 0 ? `выигрыш ${fmt(gainM, 0)}%` : `проигрыш ${fmt(-gainM, 0)}%`}.
      Сеть получает только бортовые датчики (магнитный курс, угловую скорость гироскопа, воздушную скорость) и прогнозирует смещение за следующие 0,5 с (СКО ${fmt(R5.qNN, 2)} м против ${fmt(R5.qDR, 2)} м у простого счисления «скорость × курс»). Датчики имеют систематические погрешности: девиацию магнитного компаса до 8°, зависящую от курса, и масштабную ошибку приёмника воздушного давления 8%. Простое счисление их не учитывает, а сеть выучивает по данным, предугадывает продолжение виража по угловой скорости и сглаживает шум.
      Без GPS (${fmt(R5.nn, 2)} м) прогнозы сети накапливают дрейф, а без сети EKF хуже отслеживает манёвры (${fmt(R5.drM, 2)} м при простом счислении). Гибрид использует сильные стороны обоих: фильтр Калмана даёт устойчивость и оценку неопределённости, нейросеть — точную нелинейную модель движения.</p>`;
    $('#hy-train').disabled = false;
    model.dispose();
    store('methods', results);
  }
  $('#hy-train').addEventListener('click', runHybrid);

  /* запуск */
  runReg(); runSVM(); runDT(); runFuzzy();
  (async () => {
    if (!NN.available()) { NN.unavailableMessage($('#m2-analysis')); NN.unavailableMessage($('#m5-analysis')); return; }
    await runDL(); await runHybrid();
  })();
})();

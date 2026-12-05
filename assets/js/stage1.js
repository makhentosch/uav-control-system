(function () {
  'use strict';
  const { $, bindRange, segmented, metric, setupCanvas, chart, palette, mulberry32, gaussFactory, fmt, clamp } = UI;
  const P = palette();

  /* ================= 1. фильтрация шума ================= */
  const W = 320, H = 240;
  const cvs = ['c-orig', 'c-noisy', 'c-filt'].map(id => { const c = $('#' + id); c.width = W; c.height = H; c.style.aspectRatio = W + '/' + H; return c.getContext('2d'); });
  let frameSeed = 11, clean = null, noisy = null;
  const FILTERS = { mean3: 'Усредн. 3×3', gauss5: 'Гаусс 5×5', median3: 'Медиан. 3×3', median5: 'Медиан. 5×5', combo: 'Медиан.+Гаусс' };

  function makeFrame() {
    const sc = Scene.render(W, H, frameSeed, { nObjects: 4 });
    clean = sc.canvas.getContext('2d').getImageData(0, 0, W, H);
  }
  function addNoise(src, sigma, spPct, seed) {
    const r = mulberry32(seed), g = gaussFactory(r), out = new ImageData(new Uint8ClampedArray(src.data), W, H), d = out.data;
    for (let i = 0; i < W * H; i++) {
      if (r() < spPct / 100) { const v = r() < 0.5 ? 0 : 255; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; continue; }
      for (let c = 0; c < 3; c++) d[i * 4 + c] = d[i * 4 + c] + g() * sigma;
    }
    return out;
  }
  function convolve(src, k, size) {
    const out = new ImageData(W, H), s = src.data, d = out.data, r = size >> 1;
    let ksum = 0; k.forEach(v => ksum += v);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let a0 = 0, a1 = 0, a2 = 0;
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
        const xx = clamp(x + i, 0, W - 1), yy = clamp(y + j, 0, H - 1), p = (yy * W + xx) * 4, kv = k[(j + r) * size + i + r];
        a0 += s[p] * kv; a1 += s[p + 1] * kv; a2 += s[p + 2] * kv;
      }
      const q = (y * W + x) * 4; d[q] = a0 / ksum; d[q + 1] = a1 / ksum; d[q + 2] = a2 / ksum; d[q + 3] = 255;
    }
    return out;
  }
  function median(src, size) {
    const out = new ImageData(W, H), s = src.data, d = out.data, r = size >> 1, buf = new Array(size * size);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const q = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        let n = 0;
        for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) buf[n++] = s[(clamp(y + j, 0, H - 1) * W + clamp(x + i, 0, W - 1)) * 4 + c];
        buf.sort((a, b) => a - b); d[q + c] = buf[n >> 1];
      }
      d[q + 3] = 255;
    }
    return out;
  }
  const G5 = [1, 4, 6, 4, 1, 4, 16, 24, 16, 4, 6, 24, 36, 24, 6, 4, 16, 24, 16, 4, 1, 4, 6, 4, 1];
  function applyFilter(src, f) {
    if (f === 'mean3') return convolve(src, new Array(9).fill(1), 3);
    if (f === 'gauss5') return convolve(src, G5, 5);
    if (f === 'median3') return median(src, 3);
    if (f === 'median5') return median(src, 5);
    return convolve(median(src, 3), G5, 5);
  }
  function psnr(a, b) {
    let s = 0; for (let i = 0; i < a.data.length; i += 4) for (let c = 0; c < 3; c++) s += (a.data[i + c] - b.data[i + c]) ** 2;
    const mse = s / (W * H * 3); return { mse, psnr: 10 * Math.log10(255 * 255 / (mse || 1e-9)) };
  }
  let psnrChart = null;
  function runDenoise() {
    const sigma = +$('#sigma').value, sp = +$('#sp').value, f = $('#filter').value;
    noisy = addNoise(clean, sigma, sp, frameSeed + 3);
    const t0 = performance.now(); const filt = applyFilter(noisy, f); const ms = performance.now() - t0;
    cvs[0].putImageData(clean, 0, 0); cvs[1].putImageData(noisy, 0, 0); cvs[2].putImageData(filt, 0, 0);
    const pn = psnr(clean, noisy), pf = psnr(clean, filt);
    $('#den-metrics').innerHTML = metric('PSNR с шумом', fmt(pn.psnr, 1), 'дБ') + metric('PSNR после фильтра', fmt(pf.psnr, 1), 'дБ', pf.psnr > pn.psnr ? 'good' : 'bad') +
      metric('Выигрыш', (pf.psnr - pn.psnr >= 0 ? '+' : '') + fmt(pf.psnr - pn.psnr, 1), 'дБ') + metric('MSE после', fmt(pf.mse, 0)) + metric('Время', fmt(ms, 0), 'мс');
    const all = Object.keys(FILTERS).map(k => ({ k, v: psnr(clean, applyFilter(noisy, k)).psnr }));
    const best = all.reduce((a, b) => (b.v > a.v ? b : a));
    const data = { labels: ['С шумом'].concat(all.map(a => FILTERS[a.k])), datasets: [{ label: 'PSNR, дБ', data: [pn.psnr].concat(all.map(a => a.v)), backgroundColor: [P.bad].concat(all.map(a => a.k === best.k ? P.ok : P.accent)) }] };
    if (!psnrChart) psnrChart = chart($('#psnr-chart'), { type: 'bar', data, options: { plugins: { legend: { display: false } }, scales: { y: { title: { display: true, text: 'дБ' } } } } });
    else { psnrChart.data = data; psnrChart.update(); }
    const impulse = sp > 1;
    $('#den-analysis').innerHTML = `<h3>Анализ</h3>
      <p>Лучший результат при σ = ${sigma} и ${sp}% импульсного шума: <b>${FILTERS[best.k]}</b> (${fmt(best.v, 1)} дБ против ${fmt(pn.psnr, 1)} дБ у зашумлённого кадра).</p>
      <p>${impulse ? 'Импульсные выбросы плохо подавляются линейными фильтрами: усреднение «размазывает» белые и чёрные точки по соседям. Медианный фильтр заменяет пиксель медианой окна и полностью удаляет одиночные выбросы.' : 'Без импульсного шума линейные фильтры (особенно гауссов) работают не хуже медианного и быстрее.'}
      Окно 5×5 сильнее подавляет шум, но размывает границы объектов, что ухудшает детекцию на этапе 4. Поэтому в бортовом конвейере используется медианный фильтр 3×3, а гауссово сглаживание добавляется только при сильном шуме сенсора (σ &gt; 25).</p>`;
  }
  makeFrame();
  bindRange('sigma', runDenoise); bindRange('sp', runDenoise, v => v + '%');
  $('#filter').addEventListener('change', runDenoise);
  $('#new-frame').addEventListener('click', () => { frameSeed++; makeFrame(); runDenoise(); });
  runDenoise();

  /* ================= 2. нормализация ================= */
  const rn = mulberry32(8), gn = gaussFactory(rn), N = 120;
  const FEATS = [
    { name: 'Высота, м', gen: i => 40 + 5 * Math.sin(i / 9) + gn() * 1.5 },
    { name: 'Скорость, м/с', gen: i => 8 + 2 * Math.sin(i / 15) + gn() * 0.6 },
    { name: 'Температура, °C', gen: i => 22 + i * 0.02 + gn() * 0.8 },
    { name: 'Напряжение АКБ, В', gen: i => 25.2 - i * 0.025 + gn() * 0.08 },
    { name: 'NDVI', gen: i => 0.55 + 0.15 * Math.sin(i / 20) + gn() * 0.04 }
  ];
  const raw = FEATS.map(f => Array.from({ length: N }, (_, i) => f.gen(i)));
  raw[0][37] = 95; raw[1][80] = 31; // выбросы датчиков
  const stats = a => { const s = a.slice().sort((x, y) => x - y), m = a.reduce((x, y) => x + y, 0) / a.length; return { min: s[0], max: s[s.length - 1], mean: m, std: Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length), med: s[s.length >> 1], iqr: s[Math.floor(s.length * 0.75)] - s[Math.floor(s.length * 0.25)] }; };
  const COLORS = [P.accent, P.wheat, P.bad, P.ok, P.muted];
  function normalize(mode) {
    return raw.map(a => {
      const s = stats(a);
      if (mode === 'minmax') return a.map(v => (v - s.min) / (s.max - s.min));
      if (mode === 'z') return a.map(v => (v - s.mean) / s.std);
      if (mode === 'robust') return a.map(v => (v - s.med) / s.iqr);
      return a.slice();
    });
  }
  const FORMULAS = {
    raw: 'Исходные значения: масштабы признаков отличаются в сотни раз (высота ≈ 40, NDVI ≈ 0,5).',
    minmax: 'x′ = (x − min) / (max − min). Все признаки в [0, 1], но выбросы (высота 95 м, скорость 31 м/с) сжимают остальные значения у нуля.',
    z: 'x′ = (x − μ) / σ. Среднее 0, СКО 1; выбросы влияют на μ и σ слабее, чем на min и max.',
    robust: 'x′ = (x − медиана) / IQR. Медиана и межквартильный размах почти не зависят от выбросов. Этот способ выбран для телеметрии.'
  };
  let normChart = null;
  function renderNorm(mode) {
    const data = normalize(mode);
    const ds = data.map((a, k) => ({ label: FEATS[k].name, data: a, borderColor: COLORS[k], pointRadius: 0, borderWidth: 1.4 }));
    if (!normChart) normChart = chart($('#norm-chart'), { type: 'line', data: { labels: data[0].map((_, i) => i), datasets: ds }, options: { scales: { x: { title: { display: true, text: 'отсчёт (10 Гц)' }, ticks: { maxTicksLimit: 8 } } } } });
    else { normChart.data.datasets = ds; normChart.update(); }
    let html = '<tr><th>Признак</th><th class="num">min</th><th class="num">max</th><th class="num">μ</th><th class="num">σ</th></tr>';
    data.forEach((a, k) => { const s = stats(a); html += `<tr><td>${FEATS[k].name}</td><td class="num">${fmt(s.min)}</td><td class="num">${fmt(s.max)}</td><td class="num">${fmt(s.mean)}</td><td class="num">${fmt(s.std)}</td></tr>`; });
    $('#norm-table').innerHTML = html;
    $('#norm-formula').textContent = FORMULAS[mode];
  }
  renderNorm(segmented($('#norm-mode'), renderNorm));

  /* ================= 3. коррекция GPS ================= */
  const GW = 560, GH = 360, gctx = setupCanvas($('#gps-cv'), GW, GH);
  let gpsSeed = 4, errChart = null;
  const M = ML.M;
  function runGPS() {
    const sig = +$('#gsig').value, outPct = +$('#gout').value, dropPct = +$('#gdrop').value;
    const r = mulberry32(gpsSeed), g = gaussFactory(r), dt = 0.2, T = 120;
    const truth = [], meas = [];
    let be = 0, bn = 0;
    for (let k = 0; k <= T / dt; k++) {
      const t = k * dt, e = -300 + 5 * t, n = 70 * Math.sin(t / 11) + 25 * Math.sin(t / 4.3);
      truth.push({ t, e, n });
      be = 0.95 * be + g() * sig * 0.3; bn = 0.95 * bn + g() * sig * 0.3;
      let m = { t, e: e + be + g() * sig, n: n + bn + g() * sig, kind: 'ok' };
      if (k > 10 && r() < dropPct / 100) m = null;
      else if (k > 10 && r() < outPct / 100) { m.e += (r() < .5 ? -1 : 1) * (15 + r() * 30); m.n += (r() < .5 ? -1 : 1) * (15 + r() * 30); m.kind = 'outlier'; }
      meas.push(m);
    }
    // 1) отбраковка по допустимой скорости (не более 20 м/с относительно последней принятой точки)
    let last = null; const gated = meas.map(m => {
      if (!m) return null;
      // допустимый скачок = путь при 20 м/с + запас на шум (4σ)
      if (last && Math.hypot(m.e - last.e, m.n - last.n) > 20 * (m.t - last.t) + 4 * sig * Math.SQRT2) return Object.assign({}, m, { rejected: true });
      last = m; return m;
    });
    // 2) линейная интерполяция пропусков
    const accepted = gated.map(m => (m && !m.rejected ? m : null));
    const interp = accepted.map((m, i) => {
      if (m) return m;
      let a = i - 1; while (a >= 0 && !accepted[a]) a--;
      let b = i + 1; while (b < accepted.length && !accepted[b]) b++;
      if (a < 0 || b >= accepted.length) return accepted[a] || accepted[b];
      const k = (i - a) / (b - a); return { t: truth[i].t, e: accepted[a].e + (accepted[b].e - accepted[a].e) * k, n: accepted[a].n + (accepted[b].n - accepted[a].n) * k };
    });
    // 3) фильтр Калмана, модель постоянной скорости: x = [e, n, ve, vn]
    const F = [[1, 0, dt, 0], [0, 1, 0, dt], [0, 0, 1, 0], [0, 0, 0, 1]], Hm = [[1, 0, 0, 0], [0, 1, 0, 0]];
    const q = 1.2, Q = [[dt ** 4 / 4, 0, dt ** 3 / 2, 0], [0, dt ** 4 / 4, 0, dt ** 3 / 2], [dt ** 3 / 2, 0, dt * dt, 0], [0, dt ** 3 / 2, 0, dt * dt]].map(r => r.map(v => v * q * q));
    const R = [[sig * sig, 0], [0, sig * sig]];
    const first = accepted.find(Boolean);
    let x = [[first.e], [first.n], [5], [0]], Pk = [[25, 0, 0, 0], [0, 25, 0, 0], [0, 0, 10, 0], [0, 0, 0, 10]], miss = 0;
    const kf = accepted.map(m => {
      x = M.mul(F, x); Pk = M.add(M.mul(M.mul(F, Pk), M.T(F)), Q);
      if (m) {
        const y = [[m.e - x[0][0]], [m.n - x[1][0]]];
        const S = M.add(M.mul(M.mul(Hm, Pk), M.T(Hm)), R);
        const d2 = M.mul(M.mul(M.T(y), M.inv(S)), y)[0][0];
        miss = d2 < 16 ? 0 : miss + 1;
        if (d2 < 16 || miss >= 5) { // ворота Махаланобиса; 5 отказов подряд — фильтр сбился, принимаем измерение
          miss = 0;
          const K = M.mul(M.mul(Pk, M.T(Hm)), M.inv(S));
          x = M.add(x, M.mul(K, y)); Pk = M.mul(M.sub(M.eye(4), M.mul(K, Hm)), Pk);
        }
      }
      return { e: x[0][0], n: x[1][0] };
    });
    const err = (arr) => arr.map((p, i) => (p ? Math.hypot(p.e - truth[i].e, p.n - truth[i].n) : null));
    const rms = a => { const v = a.filter(x => x !== null); return Math.sqrt(v.reduce((s, x) => s + x * x, 0) / v.length); };
    const eRaw = err(meas), eInt = err(interp), eKf = err(kf);
    // рисунок
    const es = truth.map(p => p.e), ns = truth.map(p => p.n);
    const e0 = Math.min(...es) - 30, e1 = Math.max(...es) + 30, n0 = Math.min(...ns) - 60, n1 = Math.max(...ns) + 60;
    const X = e => (e - e0) / (e1 - e0) * GW, Y = n => GH - (n - n0) / (n1 - n0) * GH;
    gctx.fillStyle = '#eef2ee'; gctx.fillRect(0, 0, GW, GH);
    gctx.strokeStyle = 'rgba(0,0,0,.08)'; for (let e = Math.ceil(e0 / 50) * 50; e < e1; e += 50) { gctx.beginPath(); gctx.moveTo(X(e), 0); gctx.lineTo(X(e), GH); gctx.stroke(); }
    meas.forEach(m => { if (!m) return; gctx.fillStyle = 'rgba(228,87,46,.55)'; gctx.fillRect(X(m.e) - 1.5, Y(m.n) - 1.5, 3, 3); });
    gated.forEach(m => { if (m && m.rejected) { gctx.strokeStyle = '#9b5de5'; gctx.lineWidth = 1.5; gctx.beginPath(); gctx.arc(X(m.e), Y(m.n), 4, 0, Math.PI * 2); gctx.stroke(); } });
    const line = (arr, c, w) => { gctx.strokeStyle = c; gctx.lineWidth = w; gctx.beginPath(); arr.forEach((p, i) => i ? gctx.lineTo(X(p.e), Y(p.n)) : gctx.moveTo(X(p.e), Y(p.n))); gctx.stroke(); };
    line(truth, '#111', 1.4); line(kf, '#0e9ad1', 2);
    gctx.fillStyle = 'rgba(0,0,0,.6)'; gctx.font = '500 11px "JetBrains Mono", monospace'; gctx.fillText('сетка 50 м', 8, GH - 8);
    const nRej = gated.filter(m => m && m.rejected).length, nOut = meas.filter(m => m && m.kind === 'outlier').length, nDrop = meas.filter(m => !m).length;
    $('#gps-metrics').innerHTML = metric('СКО сырых', fmt(rms(eRaw), 2), 'м', 'bad') + metric('После отбраковки и интерп.', fmt(rms(eInt), 2), 'м') + metric('После Калмана', fmt(rms(eKf), 2), 'м', 'good') +
      metric('Выбросов найдено', `${nRej} / ${nOut}`) + metric('Пропусков восстановлено', nDrop);
    const labels = truth.map(p => p.t.toFixed(0));
    const dsets = [
      { label: 'Сырые', data: eRaw, borderColor: P.bad, pointRadius: 0, borderWidth: 1, spanGaps: false },
      { label: 'Калман', data: eKf, borderColor: P.accent, pointRadius: 0, borderWidth: 1.6 }
    ];
    if (!errChart) errChart = chart($('#gps-err'), { type: 'line', data: { labels, datasets: dsets }, options: { animation: false, scales: { x: { ticks: { maxTicksLimit: 7 }, title: { display: true, text: 'время, с' } }, y: { title: { display: true, text: 'ошибка, м' }, max: Math.max(10, sig * 5) } } } });
    else { errChart.data.datasets = dsets; errChart.options.scales.y.max = Math.max(10, sig * 5); errChart.update(); }
    $('#gps-analysis').innerHTML = `<h3>Анализ</h3><p>Отбраковка по скорости нашла ${nRej} из ${nOut} выбросов. Остальные выбросы малы по амплитуде и отсекаются воротами Махаланобиса в фильтре Калмана (порог χ² = 16). Фильтр снизил СКО координат с ${fmt(rms(eRaw), 2)} м до ${fmt(rms(eKf), 2)} м, то есть в ${fmt(rms(eRaw) / rms(eKf), 1)} раза, и восстановил ${nDrop} пропущенных отсчётов прогнозом по модели движения. Остаточная ошибка объясняется коррелированной составляющей погрешности GPS (многолучёвость, атмосфера). Её снимает дифференциальная поправка на этапе 6.</p>`;
  }
  bindRange('gsig', runGPS, v => fmt(v, 1) + ' м'); bindRange('gout', runGPS, v => v + '%'); bindRange('gdrop', runGPS, v => v + '%');
  $('#gps-new').addEventListener('click', () => { gpsSeed++; runGPS(); });
  runGPS();
})();

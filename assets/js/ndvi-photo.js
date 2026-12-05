/* ndvi-photo.js — расчёт вегетационного индекса по картинке (фото из рисунка 3, своё фото, пара Red + NIR) и решение о съёмке */
(function () {
  'use strict';
  const { $, $$, bindRange, metric, chart, palette, fmt, ndviColor, clamp } = UI;
  const P = palette();
  const SAMPLES = { field: { src: 'assets/img/fig3_field.png', name: 'Фото поля «Сбор данных» (рисунок 3)' }, stress: { src: 'assets/img/fig3_stress.png', name: 'Фото «Подозрение на стресс» (рисунок 3)' } };
  const MODES = {
    rgb: { name: 'GRVI = (G − R)/(G + R)', lo: -0.1, hi: 0.05, thr: -0.04 },
    ngb: { name: 'NDVI = (NIR − Red)/(NIR + Red), NIR в канале R', lo: 0.1, hi: 0.8, thr: 0.4 },
    pair: { name: 'NDVI = (NIR − Red)/(NIR + Red) по паре снимков', lo: 0.1, hi: 0.8, thr: 0.4 }
  };
  const ZX = 4, ZY = 4, DW = 360;
  let mode = 'rgb', img = null, imgName = '', redImg = null, nirImg = null, histC = null;

  function loadImg(src) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
  function pixels(image, w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(image, 0, 0, w, h); return x.getImageData(0, 0, w, h).data; }
  function sizeOf(image) { const k = Math.min(1, 480 / image.width); return { w: Math.max(1, Math.round(image.width * k)), h: Math.max(1, Math.round(image.height * k)) }; }

  // индекс по каждому пикселю
  function computeIndex(m, image, red, nir) {
    if (m === 'pair') {
      const { w, h } = sizeOf(nir), dr = pixels(red, w, h), dn = pixels(nir, w, h), v = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) { const r = (dr[i * 4] + dr[i * 4 + 1] + dr[i * 4 + 2]) / 3, n = (dn[i * 4] + dn[i * 4 + 1] + dn[i * 4 + 2]) / 3; v[i] = (n - r) / (n + r || 1); }
      return { w, h, v };
    }
    const { w, h } = sizeOf(image), d = pixels(image, w, h), v = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const R = d[i * 4], G = d[i * 4 + 1], B = d[i * 4 + 2];
      v[i] = m === 'ngb' ? (R - B) / (R + B || 1) : (G - R) / (G + R || 1); // NGB: R = NIR, B ≈ красный край
    }
    return { w, h, v };
  }
  // решение по зонам: «индекс < порога и есть признаки стресса» → съёмка
  function decide(ix, thr) {
    const zw = ix.w / ZX, zh = ix.h / ZY, zones = [], stressCut = thr - (mode === 'rgb' ? 0.02 : 0.1);
    for (let zy = 0; zy < ZY; zy++) for (let zx = 0; zx < ZX; zx++) {
      let s = 0, n = 0, st = 0;
      for (let y = Math.floor(zy * zh); y < Math.floor((zy + 1) * zh); y++) for (let x = Math.floor(zx * zw); x < Math.floor((zx + 1) * zw); x++) { const v = ix.v[y * ix.w + x]; s += v; n++; if (v < stressCut) st++; }
      const mean = s / Math.max(1, n), share = st / Math.max(1, n);
      zones.push({ zx, zy, mean, share, shoot: mean < thr && share >= 0.15 });
    }
    let sum = 0, low = 0; ix.v.forEach(v => { sum += v; if (v < stressCut) low++; });
    return { zones, mean: sum / ix.v.length, stressShare: low / ix.v.length, shots: zones.filter(z => z.shoot).length };
  }

  function drawSource(image) {
    const c = $('#p-src'), k = DW / image.width; c.width = DW; c.height = Math.round(image.height * k); c.style.aspectRatio = c.width + '/' + c.height;
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(image, 0, 0, c.width, c.height);
  }
  function drawIndex(ix, res, lo, hi) {
    const off = document.createElement('canvas'); off.width = ix.w; off.height = ix.h; const ox = off.getContext('2d'), im = ox.createImageData(ix.w, ix.h);
    for (let i = 0; i < ix.v.length; i++) { const c = ndviColor(ix.v[i], lo, hi); im.data.set([c[0], c[1], c[2], 255], i * 4); }
    ox.putImageData(im, 0, 0);
    const c = $('#p-idx'), k = DW / ix.w; c.width = DW; c.height = Math.round(ix.h * k); c.style.aspectRatio = c.width + '/' + c.height;
    const x = c.getContext('2d'); x.imageSmoothingEnabled = ix.w < 160 ? false : true; x.drawImage(off, 0, 0, c.width, c.height);
    const zw = c.width / ZX, zh = c.height / ZY;
    res.zones.forEach(z => {
      const x0 = z.zx * zw, y0 = z.zy * zh;
      x.strokeStyle = 'rgba(0,0,0,.35)'; x.lineWidth = 1; x.strokeRect(x0 + 0.5, y0 + 0.5, zw, zh);
      if (z.shoot) {
        x.strokeStyle = '#d62828'; x.lineWidth = 3; x.strokeRect(x0 + 2, y0 + 2, zw - 4, zh - 4);
        const cx = x0 + zw / 2, cy = y0 + zh / 2; x.fillStyle = 'rgba(17,17,17,.85)'; x.fillRect(cx - 11, cy - 7, 22, 15); x.fillRect(cx - 4, cy - 10, 8, 4);
        x.fillStyle = '#fff'; x.beginPath(); x.arc(cx, cy + 0.5, 4.5, 0, Math.PI * 2); x.fill();
      }
      x.fillStyle = 'rgba(0,0,0,.75)'; x.font = '600 10px "JetBrains Mono", monospace'; x.fillText(z.mean.toFixed(3), x0 + 4, y0 + 12);
    });
  }
  function drawHist(ix, lo, hi) {
    const n = 30, bins = new Array(n).fill(0), step = (hi - lo) / n;
    ix.v.forEach(v => { bins[clamp(Math.floor((v - lo) / step), 0, n - 1)]++; });
    const labels = bins.map((_, i) => (lo + (i + 0.5) * step).toFixed(3)), colors = labels.map(l => { const c = ndviColor(+l, lo, hi); return `rgb(${c.map(Math.round).join(',')})`; });
    const data = { labels, datasets: [{ label: 'пикселей', data: bins, backgroundColor: colors, borderWidth: 0 }] };
    if (!histC) histC = chart($('#p-hist'), { type: 'bar', data, options: { animation: false, plugins: { legend: { display: false } }, scales: { x: { ticks: { maxTicksLimit: 7 }, title: { display: true, text: 'значение индекса' } } } } });
    else { histC.data = data; histC.update(); }
  }

  function run() {
    const M = MODES[mode], thr = +$('#p-thr').value;
    if (mode === 'pair' && !(redImg && nirImg)) { $('#p-metrics').innerHTML = '<p class="muted small">Загрузите два снимка одного кадра: канал Red и канал NIR (мультиспектральная камера сохраняет их отдельными файлами).</p>'; return; }
    const base = mode === 'pair' ? nirImg : img; if (!base) return;
    drawSource(mode === 'pair' ? redImg : img);
    const ix = computeIndex(mode, img, redImg, nirImg), res = decide(ix, thr);
    drawIndex(ix, res, M.lo, M.hi); drawHist(ix, M.lo, M.hi);
    $('#p-scale-lo').textContent = fmt(M.lo, 2); $('#p-scale-mid').textContent = fmt((M.lo + M.hi) / 2, 3); $('#p-scale-hi').textContent = fmt(M.hi, 2);
    $('#p-cap').textContent = `${M.name}. Сетка 4 × 4 зоны, в углу — среднее значение зоны. Красная рамка и камера — зона, где включается съёмка.`;
    $('#p-src-cap').textContent = mode === 'pair' ? 'Снимок в канале Red' : imgName;
    $('#p-metrics').innerHTML = metric('Среднее значение индекса', fmt(res.mean, 3)) + metric('Пикселей с признаками стресса', fmt(res.stressShare * 100, 0), '%', res.stressShare > 0.15 ? 'bad' : 'good') +
      metric('Зон для съёмки', `${res.shots} / ${ZX * ZY}`, '', res.shots ? 'bad' : 'good') + metric('Размер расчёта', `${ix.w}×${ix.h}`);
    $('#p-decision').innerHTML = res.shots
      ? `<span class="pill bad">Решение: СЪЁМКА</span> В ${res.shots} ${res.shots % 10 === 1 && res.shots % 100 !== 11 ? 'зоне' : 'зонах'} из ${ZX * ZY} индекс ниже порога ${fmt(thr, 3)} и есть признаки стресса (более 15% пикселей ниже ${fmt(thr - (mode === 'rgb' ? 0.02 : 0.1), 3)}). Дрон включает детальную съёмку этих зон.`
      : `<span class="pill ok">Решение: НЕТ, продолжить полёт</span> Ни в одной зоне индекс не опускается ниже порога ${fmt(thr, 3)} одновременно с признаками стресса.`;
  }

  async function compareSamples() {
    const rows = [];
    for (const k of Object.keys(SAMPLES)) {
      const im = await loadImg(SAMPLES[k].src), ix = computeIndex('rgb', im), r = decide(ix, MODES.rgb.thr);
      rows.push(`<tr><td>${SAMPLES[k].name}</td><td class="num">${fmt(r.mean, 3)}</td><td class="num">${fmt(r.stressShare * 100, 0)}%</td><td class="num">${r.shots} / ${ZX * ZY}</td><td>${r.shots ? '<span class="pill bad">съёмка</span>' : '<span class="pill ok">нет</span>'}</td></tr>`);
      rows[k] = r;
    }
    $('#p-compare').innerHTML = '<tr><th>Снимок из рисунка 3</th><th class="num">Средний GRVI</th><th class="num">Признаки стресса</th><th class="num">Зон для съёмки</th><th>Решение</th></tr>' + rows.join('');
    const f = rows.field, s = rows.stress;
    $('#p-analysis').innerHTML = `<h3>Анализ</h3><p>На обоих фото из рисунка 3 — пшеница в фазе созревания, поэтому зелёного в кадре мало и индекс GRVI отрицательный. На фото «подозрение на стресс» он ниже (${fmt(s.mean, 3)} против ${fmt(f.mean, 3)}), а пикселей с признаками стресса больше (${fmt(s.stressShare * 100, 0)}% против ${fmt(f.stressShare * 100, 0)}%). Поэтому правило «индекс < порога и есть признаки стресса» включает съёмку в ${s.shots} зонах из ${ZX * ZY} на втором фото и в ${f.shots} — на первом.
      Обычная RGB-камера не видит ближний ИК, поэтому настоящий NDVI по такому фото не рассчитать. Вместо него используется видимый индекс GRVI: он тоже основан на поглощении красного света хлорофиллом, но слабее различает стресс. Для настоящего NDVI на этой же странице можно загрузить пару снимков мультиспектральной камеры (Red и NIR) или снимок камеры с NIR-фильтром (схема NGB).</p>`;
  }

  async function setSample(k) {
    img = await loadImg(SAMPLES[k].src); imgName = SAMPLES[k].name; run();
  }
  function setMode(m) {
    mode = m; const M = MODES[m], t = $('#p-thr');
    t.min = m === 'rgb' ? -0.1 : 0; t.max = m === 'rgb' ? 0.05 : 0.8; t.step = m === 'rgb' ? 0.005 : 0.01; t.value = M.thr; $('#p-thr-out').textContent = fmt(M.thr, 3);
    $('#pair-inputs').hidden = m !== 'pair'; $('#p-file-wrap').hidden = m === 'pair';
    run();
  }
  const readFile = f => new Promise(res => { const r = new FileReader(); r.onload = () => loadImg(r.result).then(res); r.readAsDataURL(f); });
  $('#p-file').addEventListener('change', async e => { const f = e.target.files[0]; if (!f) return; img = await readFile(f); imgName = 'Свой снимок: ' + f.name; $$('#p-sample button').forEach(b => b.setAttribute('aria-pressed', 'false')); run(); });
  $('#p-red').addEventListener('change', async e => { const f = e.target.files[0]; if (f) { redImg = await readFile(f); run(); } });
  $('#p-nir').addEventListener('change', async e => { const f = e.target.files[0]; if (f) { nirImg = await readFile(f); run(); } });
  bindRange('p-thr', () => run(), v => fmt(v, 3));
  UI.segmented($('#p-sample'), k => setSample(k));
  $('#p-mode').addEventListener('change', e => setMode(e.target.value));
  setSample('field').then(() => setMode('rgb'));
  compareSamples();
})();

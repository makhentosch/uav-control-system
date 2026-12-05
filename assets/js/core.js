/* core.js — общая навигация, тема, случайные числа, шум, холсты, графики, геодезия */
(function () {
  'use strict';

  const PAGES = [
    { id: 'stage1',  file: 'index.html',   short: '1', stage: 1, title: 'Этап 1. Сбор и подготовка данных' },
    { id: 'stage2',  file: 'stage2.html',  short: '2', stage: 2, title: 'Этап 2. Генерация траектории' },
    { id: 'stage3',  file: 'stage3.html',  short: '3', stage: 3, title: 'Этап 3. Управление полётом' },
    { id: 'stage4',  file: 'stage4.html',  short: '4', stage: 4, title: 'Этап 4. Обнаружение объектов' },
    { id: 'stage5',  file: 'stage5.html',  short: '5', stage: 5, title: 'Этап 5. Создание карты (SLAM)' },
    { id: 'stage6',  file: 'stage6.html',  short: '6', stage: 6, title: 'Этап 6. Изменение координат' },
    { id: 'stage7',  file: 'stage7.html',  short: '7', stage: 7, title: 'Этап 7. Принятие решений: методы ИИ' },
    { id: 'program', file: 'program.html', short: 'Программа (рис. 2)', title: 'Программа по блок-схеме: код, результат, тест' },
    { id: 'ndvi',    file: 'ndvi.html',    short: 'NDVI (рис. 3)',      title: 'Анализ NDVI и момент съёмки' }
  ];

  // Район работ: опытное поле в районе пос. Шортанды (Акмолинская обл.). Координаты условные для модели.
  const SITE = { name: 'Опытное поле, пос. Шортанды, Акмолинская обл.', lat: 51.6650, lon: 71.0050, h: 398, utmZone: 42 };

  /* ---------------- theme ---------------- */
  function storedTheme() { try { return localStorage.getItem('iisu-theme'); } catch (e) { return null; } }
  function applyTheme(t) {
    if (t === 'dark' || t === 'light') document.documentElement.setAttribute('data-theme', t);
    else document.documentElement.removeAttribute('data-theme');
  }
  applyTheme(storedTheme());
  function isDark() {
    const t = document.documentElement.getAttribute('data-theme');
    if (t) return t === 'dark';
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  /* ---------------- header & pager ---------------- */
  const ICON_DRONE = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="5" cy="5" r="2.5"/><circle cx="19" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M7 7l3 3m4 0l3-3M7 17l3-3m4 0l3 3"/><rect x="9.5" y="9.5" width="5" height="5" rx="1.2" fill="currentColor"/></svg>';
  const ICON_THEME = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>';

  function renderChrome() {
    const pageId = window.PAGE_ID || 'index';
    const idx = PAGES.findIndex(p => p.id === pageId);
    const header = document.getElementById('site-header');
    if (header) {
      header.className = 'site-header';
      const steps = PAGES.map((p, i) => {
        const cls = [p.stage ? 'stage' : '', i === idx ? 'current' : '', i < idx ? 'done' : ''].join(' ').trim();
        const label = p.stage ? p.short : p.short;
        return `<a class="${cls}" href="${p.file}" title="${p.title}"${i === idx ? ' aria-current="page"' : ''}>${label}</a>`;
      }).join('');
      header.innerHTML = `<div class="wrap">
        <a class="brand" href="index.html"><span class="brand-mark">${ICON_DRONE}</span>
          <span class="brand-text">ИИСУ БПЛА<small>интеллектуальная система управления</small></span></a>
        <nav class="stepper" aria-label="Этапы">${steps}</nav>
        <button class="theme-btn" type="button" id="theme-btn" aria-label="Переключить тему" title="Светлая / тёмная тема">${ICON_THEME}</button>
      </div>`;
      const cur = header.querySelector('.stepper a.current');
      if (cur && cur.scrollIntoView) { try { cur.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) {} }
      document.getElementById('theme-btn').addEventListener('click', () => {
        const next = isDark() ? 'light' : 'dark';
        applyTheme(next);
        try { localStorage.setItem('iisu-theme', next); } catch (e) {}
        document.dispatchEvent(new CustomEvent('themechange'));
      });
    }
    const pager = document.getElementById('pager');
    if (pager && idx >= 0) {
      pager.className = 'wrap pager';
      const prev = PAGES[idx - 1], next = PAGES[idx + 1];
      let html = '';
      if (prev) html += `<a class="prev" href="${prev.file}"><small>← Назад</small>${prev.title}</a>`;
      if (next) html += `<a class="next" href="${next.file}"><small>${next.stage ? 'Перейти к этапу ' + next.stage : 'Далее'} →</small>${next.title}</a>`;
      else html += `<a class="next" href="index.html"><small>В начало →</small>Этап 1. Сбор и подготовка данных</a>`;
      pager.innerHTML = html;
    }
    const footer = document.getElementById('site-footer');
    if (footer) {
      footer.className = 'site-footer';
      footer.innerHTML = `<div class="wrap">Веб-приложение по дисциплине «Проектирование интеллектуальных систем управления». Выполнил: Махамбет Искандер Сакенұлы, группа 06-057-25-23. Район моделирования: ${SITE.name} (${SITE.lat.toFixed(4)}° с.ш., ${SITE.lon.toFixed(4)}° в.д.). Все расчёты выполняются в браузере.</div>`;
    }
  }

  /* ---------------- random ---------------- */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gaussFactory(rng) {
    let spare = null;
    return function () {
      if (spare !== null) { const s = spare; spare = null; return s; }
      let u = 0, v = 0;
      while (u === 0) u = rng();
      v = rng();
      const r = Math.sqrt(-2 * Math.log(u));
      spare = r * Math.sin(2 * Math.PI * v);
      return r * Math.cos(2 * Math.PI * v);
    };
  }

  /* ---------------- value noise (fbm) ---------------- */
  function makeNoise(seed) {
    const rng = mulberry32(seed);
    const N = 256, perm = new Uint8Array(512), vals = new Float32Array(N);
    for (let i = 0; i < N; i++) { perm[i] = i; vals[i] = rng(); }
    for (let i = N - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
    for (let i = 0; i < N; i++) perm[i + N] = perm[i];
    const sm = t => t * t * (3 - 2 * t);
    function v(ix, iy) { return vals[perm[(ix & 255) + perm[iy & 255]]]; }
    function n2(x, y) {
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = sm(x - x0), fy = sm(y - y0);
      const a = v(x0, y0), b = v(x0 + 1, y0), c = v(x0, y0 + 1), d = v(x0 + 1, y0 + 1);
      return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
    }
    return function fbm(x, y, oct) {
      oct = oct || 4; let s = 0, amp = 0.5, f = 1, norm = 0;
      for (let o = 0; o < oct; o++) { s += amp * n2(x * f, y * f); norm += amp; amp *= 0.5; f *= 2; }
      return s / norm;
    };
  }

  /* ---------------- canvas ---------------- */
  function setupCanvas(cv, w, h) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    cv.style.aspectRatio = w + ' / ' + h;
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lw = w; ctx.lh = h;
    return ctx;
  }
  function canvasPoint(cv, ev, w, h) {
    const r = cv.getBoundingClientRect();
    return { x: (ev.clientX - r.left) * w / r.width, y: (ev.clientY - r.top) * h / r.height };
  }
  function drawDrone(ctx, x, y, heading, size, color) {
    size = size || 10;
    ctx.save(); ctx.translate(x, y); ctx.rotate(heading || 0);
    ctx.strokeStyle = color || '#111'; ctx.fillStyle = color || '#111'; ctx.lineWidth = 1.6;
    const s = size;
    ctx.beginPath(); ctx.moveTo(-s, -s); ctx.lineTo(s, s); ctx.moveTo(s, -s); ctx.lineTo(-s, s); ctx.stroke();
    for (const [px, py] of [[-s, -s], [s, -s], [-s, s], [s, s]]) { ctx.beginPath(); ctx.arc(px, py, s * 0.45, 0, Math.PI * 2); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(s * 0.9, 0); ctx.lineTo(-s * 0.35, s * 0.45); ctx.lineTo(-s * 0.35, -s * 0.45); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  /* ---------------- css tokens & charts ---------------- */
  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function palette() {
    return {
      fg: cssVar('--fg'), muted: cssVar('--muted'), line: cssVar('--line'), accent: cssVar('--accent'),
      wheat: cssVar('--wheat'), ok: cssVar('--ok'), warn: cssVar('--warn'), bad: cssVar('--bad'), surface: cssVar('--surface'), bg: cssVar('--bg')
    };
  }
  const charts = [];
  function chart(canvas, config) {
    if (typeof Chart === 'undefined') {
      const p = document.createElement('p'); p.className = 'muted small';
      p.textContent = 'Библиотека графиков не загрузилась (нужен интернет для Chart.js).';
      canvas.replaceWith(p); return null;
    }
    const P = palette();
    Chart.defaults.color = P.muted;
    Chart.defaults.borderColor = P.line;
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.font.size = 11;
    config.options = config.options || {};
    config.options.responsive = true;
    config.options.maintainAspectRatio = false;
    if (config.options.animation === undefined) config.options.animation = { duration: 250 };
    config.options.plugins = config.options.plugins || {};
    config.options.plugins.legend = Object.assign({ labels: { boxWidth: 12, boxHeight: 12 } }, config.options.plugins.legend || {});
    const c = new Chart(canvas, config);
    charts.push(c);
    return c;
  }
  document.addEventListener('themechange', () => {
    const P = palette();
    if (typeof Chart === 'undefined') return;
    Chart.defaults.color = P.muted; Chart.defaults.borderColor = P.line;
    charts.forEach(c => {
      Object.values(c.options.scales || {}).forEach(s => { if (s.grid) s.grid.color = P.line; if (s.ticks) s.ticks.color = P.muted; if (s.title) s.title.color = P.muted; });
      c.update('none');
    });
  });

  /* ---------------- helpers ---------------- */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  function fmt(v, d) { if (!isFinite(v)) return '—'; return Number(v).toFixed(d === undefined ? 2 : d).replace('.', ','); }
  function bindRange(id, onChange, format) {
    const inp = document.getElementById(id);
    const out = document.getElementById(id + '-out');
    const f = format || (v => v);
    const upd = () => { if (out) out.textContent = f(+inp.value); if (onChange) onChange(+inp.value); };
    inp.addEventListener('input', upd);
    if (out) out.textContent = f(+inp.value);
    return inp;
  }
  function segmented(container, onChange) {
    const btns = $$('button', container);
    btns.forEach(b => b.addEventListener('click', () => {
      btns.forEach(x => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
      onChange(b.dataset.value);
    }));
    const cur = btns.find(b => b.getAttribute('aria-pressed') === 'true') || btns[0];
    return cur ? cur.dataset.value : null;
  }
  function metric(label, value, unit, cls) {
    return `<div class="metric ${cls || ''}"><div class="k">${label}</div><div class="v">${value}${unit ? ' <small>' + unit + '</small>' : ''}</div></div>`;
  }
  function makeLog(el, max) {
    max = max || 300;
    return {
      add(msg, cls, t) {
        const row = document.createElement('div');
        row.innerHTML = (t !== undefined ? `<span class="t">[${t}]</span> ` : '') + `<span class="${cls || ''}">${msg}</span>`;
        el.appendChild(row);
        while (el.children.length > max) el.removeChild(el.firstChild);
        el.scrollTop = el.scrollHeight;
      },
      clear() { el.innerHTML = ''; }
    };
  }
  function store(key, val) {
    try {
      if (val === undefined) { const s = localStorage.getItem('iisu-' + key); return s ? JSON.parse(s) : null; }
      localStorage.setItem('iisu-' + key, JSON.stringify(val));
    } catch (e) { return null; }
  }

  /* ---------------- colormaps ---------------- */
  // NDVI: красный (почва/стресс) -> жёлтый -> зелёный (здоровая растительность)
  function ndviColor(v, lo, hi) {
    lo = lo === undefined ? 0.1 : lo; hi = hi === undefined ? 0.8 : hi;
    const t = clamp((v - lo) / (hi - lo), 0, 1);
    const stops = [[0, [165, 0, 38]], [0.25, [244, 109, 67]], [0.5, [254, 224, 139]], [0.75, [102, 189, 99]], [1, [0, 104, 55]]];
    for (let i = 1; i < stops.length; i++) {
      if (t <= stops[i][0]) {
        const a = stops[i - 1], b = stops[i], k = (t - a[0]) / (b[0] - a[0]);
        return [lerp(a[1][0], b[1][0], k), lerp(a[1][1], b[1][1], k), lerp(a[1][2], b[1][2], k)];
      }
    }
    return stops[stops.length - 1][1];
  }

  /* ---------------- geodesy (WGS-84) ---------------- */
  const WGS = { a: 6378137.0, f: 1 / 298.257223563 };
  WGS.b = WGS.a * (1 - WGS.f); WGS.e2 = WGS.f * (2 - WGS.f); WGS.ep2 = WGS.e2 / (1 - WGS.e2);
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const geo = {
    WGS, D2R, R2D,
    toECEF(lat, lon, h) {
      const p = lat * D2R, l = lon * D2R, s = Math.sin(p);
      const N = WGS.a / Math.sqrt(1 - WGS.e2 * s * s);
      return { x: (N + h) * Math.cos(p) * Math.cos(l), y: (N + h) * Math.cos(p) * Math.sin(l), z: (N * (1 - WGS.e2) + h) * s, N };
    },
    fromECEF(x, y, z) { // Боуринг + уточнение
      const lon = Math.atan2(y, x), p = Math.hypot(x, y);
      let th = Math.atan2(z * WGS.a, p * WGS.b);
      let lat = Math.atan2(z + WGS.ep2 * WGS.b * Math.pow(Math.sin(th), 3), p - WGS.e2 * WGS.a * Math.pow(Math.cos(th), 3));
      let N, h = 0;
      for (let i = 0; i < 3; i++) {
        N = WGS.a / Math.sqrt(1 - WGS.e2 * Math.sin(lat) ** 2);
        h = p / Math.cos(lat) - N;
        lat = Math.atan2(z, p * (1 - WGS.e2 * N / (N + h)));
      }
      return { lat: lat * R2D, lon: lon * R2D, h };
    },
    ecefToENU(x, y, z, lat0, lon0, h0) {
      const o = geo.toECEF(lat0, lon0, h0), p = lat0 * D2R, l = lon0 * D2R;
      const dx = x - o.x, dy = y - o.y, dz = z - o.z;
      const sp = Math.sin(p), cp = Math.cos(p), sl = Math.sin(l), cl = Math.cos(l);
      return { e: -sl * dx + cl * dy, n: -sp * cl * dx - sp * sl * dy + cp * dz, u: cp * cl * dx + cp * sl * dy + sp * dz };
    },
    enuToECEF(e, n, u, lat0, lon0, h0) {
      const o = geo.toECEF(lat0, lon0, h0), p = lat0 * D2R, l = lon0 * D2R;
      const sp = Math.sin(p), cp = Math.cos(p), sl = Math.sin(l), cl = Math.cos(l);
      return { x: o.x - sl * e - sp * cl * n + cp * cl * u, y: o.y + cl * e - sp * sl * n + cp * sl * u, z: o.z + cp * n + sp * u };
    },
    toENU(lat, lon, h, lat0, lon0, h0) { const c = geo.toECEF(lat, lon, h); return geo.ecefToENU(c.x, c.y, c.z, lat0, lon0, h0); },
    fromENU(e, n, u, lat0, lon0, h0) { const c = geo.enuToECEF(e, n, u, lat0, lon0, h0); return geo.fromECEF(c.x, c.y, c.z); },
    toUTM(lat, lon, zoneOverride) { // поперечная проекция Меркатора (ряды Крюгера, точность ~мм)
      const zone = zoneOverride || Math.floor((lon + 180) / 6) + 1;
      const lon0 = (zone - 1) * 6 - 180 + 3, k0 = 0.9996;
      const p = lat * D2R, dl = (lon - lon0) * D2R;
      const e2 = WGS.e2, ep2 = WGS.ep2, a = WGS.a;
      const N = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2), T = Math.tan(p) ** 2, C = ep2 * Math.cos(p) ** 2, A = Math.cos(p) * dl;
      const e4 = e2 * e2, e6 = e4 * e2;
      const M = a * ((1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * p - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * p)
        + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * p) - (35 * e6 / 3072) * Math.sin(6 * p));
      const E = k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120) + 500000;
      let Nn = k0 * (M + N * Math.tan(p) * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720));
      if (lat < 0) Nn += 10000000;
      return { E, N: Nn, zone, hemi: lat >= 0 ? 'N' : 'S', lon0 };
    },
    haversine(lat1, lon1, lat2, lon2) {
      const R = 6371008.8, dp = (lat2 - lat1) * D2R, dl = (lon2 - lon1) * D2R;
      const s = Math.sin(dp / 2) ** 2 + Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin(dl / 2) ** 2;
      return 2 * R * Math.asin(Math.sqrt(s));
    },
    vincenty(lat1, lon1, lat2, lon2) {
      const a = WGS.a, b = WGS.b, f = WGS.f, L = (lon2 - lon1) * D2R;
      const U1 = Math.atan((1 - f) * Math.tan(lat1 * D2R)), U2 = Math.atan((1 - f) * Math.tan(lat2 * D2R));
      const sU1 = Math.sin(U1), cU1 = Math.cos(U1), sU2 = Math.sin(U2), cU2 = Math.cos(U2);
      let lam = L, lamP, it = 0, sS, cS, sig, sA, c2A, c2Sm;
      do {
        const sl = Math.sin(lam), cl = Math.cos(lam);
        sS = Math.sqrt((cU2 * sl) ** 2 + (cU1 * sU2 - sU1 * cU2 * cl) ** 2);
        if (sS === 0) return 0;
        cS = sU1 * sU2 + cU1 * cU2 * cl; sig = Math.atan2(sS, cS);
        sA = cU1 * cU2 * sl / sS; c2A = 1 - sA * sA;
        c2Sm = c2A ? cS - 2 * sU1 * sU2 / c2A : 0;
        const C = f / 16 * c2A * (4 + f * (4 - 3 * c2A));
        lamP = lam; lam = L + (1 - C) * f * sA * (sig + C * sS * (c2Sm + C * cS * (-1 + 2 * c2Sm * c2Sm)));
      } while (Math.abs(lam - lamP) > 1e-12 && ++it < 200);
      const u2 = c2A * (a * a - b * b) / (b * b);
      const A = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
      const B = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
      const dS = B * sS * (c2Sm + B / 4 * (cS * (-1 + 2 * c2Sm * c2Sm) - B / 6 * c2Sm * (-3 + 4 * sS * sS) * (-3 + 4 * c2Sm * c2Sm)));
      return b * A * (sig - dS);
    },
    // быстрый переход «метры от опорной точки» -> широта/долгота (локальная касательная плоскость)
    offset(lat0, lon0, e, n) {
      const p = lat0 * D2R, s = Math.sin(p);
      const M = WGS.a * (1 - WGS.e2) / Math.pow(1 - WGS.e2 * s * s, 1.5);
      const N = WGS.a / Math.sqrt(1 - WGS.e2 * s * s);
      return { lat: lat0 + n / M * R2D, lon: lon0 + e / (N * Math.cos(p)) * R2D };
    }
  };

  /* ---------------- карта района (локальные метры: e — восток, n — север, начало в центре поля) ---------------- */
  const MAP = {
    w: 1000, h: 800,
    home: { e: -455, n: -355, name: 'Точка взлёта' },
    target: { e: 430, n: 330, name: 'Цель' },
    obstacles: [
      { kind: 'rect', name: 'Лесополоса', e0: -160, e1: -125, n0: -400, n1: 170, color: '#2f6b34', height: 12 },
      { kind: 'rect', name: 'Ангар', e0: 90, e1: 175, n0: -150, n1: -70, color: '#7b8794', height: 9 },
      { kind: 'circle', name: 'Запретная зона', e: 250, n: 180, r: 105, color: 'rgba(200,40,40,.35)', nofly: true },
      ...[0, 1, 2, 3, 4, 5].map(i => ({ kind: 'circle', name: 'Опора ЛЭП', e: -420 + i * 160, n: 300 - i * 26, r: 9, color: '#7b8794', height: 22, pole: true }))
    ],
    inside(e, n, margin) { // true, если точка в препятствии (с запасом margin)
      margin = margin || 0;
      if (Math.abs(e) > MAP.w / 2 - 2 || Math.abs(n) > MAP.h / 2 - 2) return true;
      for (const o of MAP.obstacles) {
        if (o.kind === 'rect') { if (e >= o.e0 - margin && e <= o.e1 + margin && n >= o.n0 - margin && n <= o.n1 + margin) return true; }
        else if (Math.hypot(e - o.e, n - o.n) <= o.r + margin) return true;
      }
      return false;
    },
    draw(ctx, W, H, opts) {
      opts = opts || {};
      const sx = W / MAP.w, sy = H / MAP.h, X = e => (e + MAP.w / 2) * sx, Y = n => (MAP.h / 2 - n) * sy;
      ctx.fillStyle = '#c9b458'; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(90,80,20,.18)'; ctx.lineWidth = 1;
      for (let e = -MAP.w / 2; e <= MAP.w / 2; e += 20) { ctx.beginPath(); ctx.moveTo(X(e), 0); ctx.lineTo(X(e), H); ctx.stroke(); }
      if (opts.grid) {
        ctx.strokeStyle = 'rgba(0,0,0,.12)';
        for (let n = -MAP.h / 2; n <= MAP.h / 2; n += 100) { ctx.beginPath(); ctx.moveTo(0, Y(n)); ctx.lineTo(W, Y(n)); ctx.stroke(); }
        for (let e = -MAP.w / 2; e <= MAP.w / 2; e += 100) { ctx.beginPath(); ctx.moveTo(X(e), 0); ctx.lineTo(X(e), H); ctx.stroke(); }
      }
      const poles = MAP.obstacles.filter(o => o.pole);
      ctx.strokeStyle = '#4b555c'; ctx.lineWidth = 1.2; ctx.setLineDash([4, 3]); ctx.beginPath();
      poles.forEach((p, i) => i ? ctx.lineTo(X(p.e), Y(p.n)) : ctx.moveTo(X(p.e), Y(p.n))); ctx.stroke(); ctx.setLineDash([]);
      MAP.obstacles.forEach(o => {
        ctx.fillStyle = o.color;
        if (o.kind === 'rect') ctx.fillRect(X(o.e0), Y(o.n1), (o.e1 - o.e0) * sx, (o.n1 - o.n0) * sy);
        else { ctx.beginPath(); ctx.arc(X(o.e), Y(o.n), Math.max(o.r * sx, 3), 0, Math.PI * 2); ctx.fill(); if (o.nofly) { ctx.strokeStyle = 'rgba(200,40,40,.9)'; ctx.setLineDash([6, 4]); ctx.stroke(); ctx.setLineDash([]); } }
      });
      if (opts.labels !== false) {
        ctx.font = '600 11px "IBM Plex Sans", sans-serif'; ctx.fillStyle = '#1b1b1b';
        ctx.fillText('Лесополоса', X(-158), Y(180) - 4); ctx.fillText('Ангар', X(92), Y(-72) + 14);
        ctx.fillText('Запретная зона', X(195), Y(180)); ctx.fillText('ЛЭП', X(-420) + 8, Y(300) - 8);
      }
      const mark = (p, c, t) => { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(X(p.e), Y(p.n), 6, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); if (t) { ctx.fillStyle = '#111'; ctx.font = '600 11px "IBM Plex Sans", sans-serif'; ctx.fillText(t, X(p.e) + 9, Y(p.n) + 4); } };
      if (opts.marks !== false) { mark(MAP.home, '#0e6a86', 'Старт'); mark(MAP.target, '#e4572e', 'Цель'); }
      return { X, Y, sx, sy, toWorld: (px, py) => ({ e: px / sx - MAP.w / 2, n: MAP.h / 2 - py / sy }) };
    }
  };

  window.UI = {
    PAGES, SITE, MAP, $, $$, clamp, lerp, fmt, bindRange, segmented, metric, makeLog, store,
    mulberry32, gaussFactory, makeNoise, setupCanvas, canvasPoint, drawDrone, cssVar, palette, chart, isDark, ndviColor, geo
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderChrome);
  else renderChrome();
})();

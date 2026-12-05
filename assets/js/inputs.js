(function () {
  'use strict';
  const { $, bindRange, metric, setupCanvas, chart, palette, geo, SITE, MAP, mulberry32, gaussFactory, fmt, drawDrone } = UI;

  /* ---------- разбиение датасета ---------- */
  const P = palette();
  chart($('#split-chart'), {
    type: 'bar',
    data: {
      labels: ['VisDrone', 'Sentinel-2 (патчи)', 'Собств. поле'],
      datasets: [
        { label: 'Обучение 70%', data: [7146, 2800, 840], backgroundColor: P.accent },
        { label: 'Валидация 15%', data: [1532, 600, 180], backgroundColor: P.wheat },
        { label: 'Тест 15%', data: [1531, 600, 180], backgroundColor: P.muted }
      ]
    },
    options: { indexAxis: 'y', scales: { x: { stacked: true, title: { display: true, text: 'изображений' } }, y: { stacked: true } } }
  });

  /* ---------- видеопоток ---------- */
  const CW = 640, CH = 360;
  const cam = $('#cam'), cctx = setupCanvas(cam, CW, CH);
  const tex = Scene.render(CW, 1600, 21, { nObjects: 22, stress: 0.35 }).canvas;
  let running = true, offset = 0, frame = 0, last = performance.now(), fpsAcc = 0, fpsN = 0, fps = 30, t0 = performance.now();
  let speed = 8, alt = 40;
  bindRange('cam-speed', v => speed = v, v => v + ' м/с');
  bindRange('cam-alt', v => alt = v, v => v + ' м');
  $('#cam-toggle').addEventListener('click', () => { running = !running; $('#cam-toggle').textContent = running ? 'Пауза' : 'Пуск'; if (running) { last = performance.now(); requestAnimationFrame(loop); } });
  const rng = mulberry32(5);
  function gsd() { return 2 * alt * Math.tan(42 * Math.PI / 180) / 1920; } // м/пиксель для 1920 px
  function drawFrame() {
    const ground = 2 * alt * Math.tan(42 * Math.PI / 180); // ширина кадра на земле, м
    const zoom = UI.clamp(40 / alt, 0.35, 2);
    const srcW = CW / zoom, srcH = CH / zoom;
    const y = 1600 - srcH - (offset % (1600 - srcH));
    cctx.drawImage(tex, (CW - srcW) / 2, y, srcW, srcH, 0, 0, CW, CH);
    // шум сенсора
    cctx.fillStyle = 'rgba(255,255,255,0.03)';
    for (let i = 0; i < 120; i++) cctx.fillRect(rng() * CW, rng() * CH, 1, 1);
    // оверлей телеметрии
    cctx.fillStyle = 'rgba(8,14,18,.62)'; cctx.fillRect(0, 0, CW, 26); cctx.fillRect(0, CH - 24, CW, 24);
    cctx.font = '500 12px "JetBrains Mono", monospace'; cctx.fillStyle = '#e8f1f3';
    const tsec = (performance.now() - t0) / 1000;
    const pos = geo.offset(SITE.lat, SITE.lon, -200, -300 + tsec * speed % 600);
    cctx.fillText(`REC ● кадр ${String(frame).padStart(5, '0')}   t=${tsec.toFixed(1)} c   ${fps.toFixed(0)} fps`, 10, 17);
    cctx.fillText(`GPS ${pos.lat.toFixed(6)}N ${pos.lon.toFixed(6)}E  ALT ${alt} м  V ${speed} м/с  GSD ${(gsd() * 100).toFixed(1)} см`, 10, CH - 8);
    cctx.strokeStyle = 'rgba(255,255,255,.55)'; cctx.lineWidth = 1;
    cctx.beginPath(); cctx.moveTo(CW / 2 - 14, CH / 2); cctx.lineTo(CW / 2 + 14, CH / 2); cctx.moveTo(CW / 2, CH / 2 - 14); cctx.lineTo(CW / 2, CH / 2 + 14); cctx.stroke();
    return ground;
  }
  function loop(now) {
    if (!running) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    fpsAcc += dt; fpsN++; if (fpsAcc > 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }
    const pxPerM = CW / (2 * alt * Math.tan(42 * Math.PI / 180)); // пикселей кадра на метр земли
    offset += speed * dt * pxPerM / UI.clamp(40 / alt, 0.35, 2);
    frame++;
    const ground = drawFrame();
    if (frame % 10 === 0) {
      const blurLimit = gsd() / speed * 1000; // мс
      $('#cam-metrics').innerHTML =
        metric('Кадр', frame) + metric('Частота', fps.toFixed(0), 'кадр/с') +
        metric('Покрытие кадра', fmt(ground, 0), 'м') + metric('Выдержка не длиннее', fmt(blurLimit, 1), 'мс');
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  /* ---------- карта ---------- */
  const MW = 600, MH = 480, mctx = setupCanvas($('#map-cv'), MW, MH);
  MAP.draw(mctx, MW, MH, { grid: true });
  mctx.fillStyle = 'rgba(0,0,0,.55)'; mctx.font = '500 11px "JetBrains Mono", monospace';
  mctx.fillText('сетка 100 м · север вверху', 8, MH - 8);
  const ll = (e, n) => { const p = geo.offset(SITE.lat, SITE.lon, e, n); return [+p.lon.toFixed(6), +p.lat.toFixed(6)]; };
  const fieldPoly = [[-500, -400], [500, -400], [500, 400], [-500, 400], [-500, -400]].map(([e, n]) => ll(e, n));
  const gj = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { role: 'field', name: 'Опытное поле', area_ha: 80 }, geometry: { type: 'Polygon', coordinates: [fieldPoly] } },
      { type: 'Feature', properties: { role: 'home', alt_m: SITE.h }, geometry: { type: 'Point', coordinates: ll(MAP.home.e, MAP.home.n) } },
      { type: 'Feature', properties: { role: 'target', task: 'обследование участка' }, geometry: { type: 'Point', coordinates: ll(MAP.target.e, MAP.target.n) } },
      { type: 'Feature', properties: { role: 'nofly', radius_m: 105 }, geometry: { type: 'Point', coordinates: ll(250, 180) } },
      { type: 'Feature', properties: { role: 'obstacle', name: 'Ангар', height_m: 9 }, geometry: { type: 'Polygon', coordinates: [[[90, -150], [175, -150], [175, -70], [90, -70], [90, -150]].map(([e, n]) => ll(e, n))] } }
    ]
  };
  $('#geojson').textContent = JSON.stringify(gj, null, 1).replace(/\[\n\s+([\d.-]+),\n\s+([\d.-]+)\n\s+\]/g, '[$1, $2]');

  /* ---------- NMEA ---------- */
  function checksum(body) { let c = 0; for (let i = 0; i < body.length; i++) c ^= body.charCodeAt(i); return c.toString(16).toUpperCase().padStart(2, '0'); }
  function dm(v, isLat) { const a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60; return (isLat ? String(d).padStart(2, '0') : String(d).padStart(3, '0')) + m.toFixed(4).padStart(7, '0'); }
  function genNMEA(seed) {
    const r = mulberry32(seed), g = gaussFactory(r), lines = [];
    for (let k = 0; k < 3; k++) {
      const p = geo.offset(SITE.lat, SITE.lon, -200 + k * 8 + g() * 2, -100 + k * 3 + g() * 2);
      const hh = 6, mm = 30, ss = 12 + k;
      const time = `${String(hh).padStart(2, '0')}${mm}${String(ss).padStart(2, '0')}.00`;
      const sats = 9 + Math.floor(r() * 5), hdop = (0.7 + r() * 0.9).toFixed(1), altv = (SITE.h + 40 + g()).toFixed(1);
      const gga = `GPGGA,${time},${dm(p.lat, true)},N,${dm(p.lon, false)},E,1,${String(sats).padStart(2, '0')},${hdop},${altv},M,-26.1,M,,`;
      lines.push('$' + gga + '*' + checksum(gga));
      if (k === 2) {
        const rmc = `GPRMC,${time},A,${dm(p.lat, true)},N,${dm(p.lon, false)},E,15.6,68.3,241126,,,A`;
        lines.push('$' + rmc + '*' + checksum(rmc));
      }
    }
    lines.push('$GPGGA,063015.00,5139.9000,N,07100.3000,E,1,08,1.1,438.0,M,-26.1,M,,*00');
    return lines.join('\n');
  }
  function parseCoord(v, hemi, isLat) {
    if (!v) return NaN; const dlen = isLat ? 2 : 3;
    const d = +v.slice(0, dlen), m = +v.slice(dlen); let x = d + m / 60; if (hemi === 'S' || hemi === 'W') x = -x; return x;
  }
  function parse() {
    const rows = $('#nmea').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    let html = '<tr><th>Тип</th><th>Время UTC</th><th>Широта</th><th>Долгота</th><th>Доп. данные</th><th>CRC</th></tr>';
    rows.forEach(line => {
      const m = line.match(/^\$([^*]+)\*([0-9A-Fa-f]{2})$/);
      if (!m) { html += `<tr><td colspan="6"><span class="pill bad">ошибка формата</span> ${line.slice(0, 40)}</td></tr>`; return; }
      const ok = checksum(m[1]) === m[2].toUpperCase(), f = m[1].split(','), type = f[0].slice(2);
      const crc = ok ? '<span class="pill ok">OK</span>' : `<span class="pill bad">ошибка (${checksum(m[1])})</span>`;
      const t = f[1] ? `${f[1].slice(0, 2)}:${f[1].slice(2, 4)}:${f[1].slice(4, 6)}` : '—';
      if (type === 'GGA') {
        html += `<tr><td>GGA</td><td class="num">${t}</td><td class="num">${parseCoord(f[2], f[3], true).toFixed(6)}°</td><td class="num">${parseCoord(f[4], f[5], false).toFixed(6)}°</td><td>спутников ${+f[7]}, HDOP ${f[8]}, h ${f[9]} м</td><td>${crc}</td></tr>`;
      } else if (type === 'RMC') {
        html += `<tr><td>RMC</td><td class="num">${t}</td><td class="num">${parseCoord(f[3], f[4], true).toFixed(6)}°</td><td class="num">${parseCoord(f[5], f[6], false).toFixed(6)}°</td><td>v ${(+f[7] * 0.5144).toFixed(1)} м/с, курс ${f[8]}°, статус ${f[2] === 'A' ? 'активен' : 'нет фикса'}</td><td>${crc}</td></tr>`;
      } else html += `<tr><td>${type}</td><td colspan="4">тип не поддерживается</td><td>${crc}</td></tr>`;
    });
    $('#nmea-out').innerHTML = html;
  }
  let seed = 3;
  $('#nmea').value = genNMEA(seed);
  $('#nmea-parse').addEventListener('click', parse);
  $('#nmea-gen').addEventListener('click', () => { $('#nmea').value = genNMEA(++seed); parse(); });
  parse();

  /* ---------- погрешность GPS ---------- */
  const r2 = mulberry32(77), g2 = gaussFactory(r2);
  const ts = [], errE = [], errN = [], hd = [];
  let be = 0, bn = 0, h = 0.9;
  for (let t = 0; t <= 60; t += 0.5) {
    h = UI.clamp(h + g2() * 0.05, 0.6, 2.2);
    be = 0.97 * be + g2() * 0.35 * h; bn = 0.97 * bn + g2() * 0.35 * h; // коррелированная ошибка (многолучёвость, атмосфера)
    ts.push(t.toFixed(1)); errE.push(+(be + g2() * 0.4).toFixed(2)); errN.push(+(bn + g2() * 0.4).toFixed(2)); hd.push(+h.toFixed(2));
  }
  chart($('#gps-chart'), {
    type: 'line',
    data: { labels: ts, datasets: [
      { label: 'Ошибка, восток (м)', data: errE, borderColor: P.accent, pointRadius: 0, borderWidth: 1.5 },
      { label: 'Ошибка, север (м)', data: errN, borderColor: P.wheat, pointRadius: 0, borderWidth: 1.5 },
      { label: 'HDOP', data: hd, borderColor: P.muted, borderDash: [4, 3], pointRadius: 0, borderWidth: 1.2, yAxisID: 'y2' }
    ] },
    options: { scales: { x: { title: { display: true, text: 'время, с' }, ticks: { maxTicksLimit: 7 } }, y: { title: { display: true, text: 'м' } }, y2: { position: 'right', grid: { display: false }, title: { display: true, text: 'HDOP' } } } }
  });
})();

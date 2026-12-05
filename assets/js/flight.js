/* flight.js — модель полёта мультикоптера и каскад PID-регуляторов (горизонталь + высота) */
(function () {
  'use strict';
  const { mulberry32, gaussFactory, clamp } = UI;

  function resample(src, step) { // равномерная передискретизация траектории с шагом step м
    const out = [src[0]]; let carry = 0;
    for (let i = 1; i < src.length; i++) {
      const a = src[i - 1], b = src[i], L = Math.hypot(b.e - a.e, b.n - a.n);
      let d = step - carry;
      while (d <= L) { out.push({ e: a.e + (b.e - a.e) * d / L, n: a.n + (b.n - a.n) * d / L }); d += step; }
      carry = L - (d - step);
    }
    const last = src[src.length - 1], pl = out[out.length - 1];
    if (Math.hypot(last.e - pl.e, last.n - pl.n) > 0.1) out.push({ e: last.e, n: last.n });
    return out;
  }
  function prepare(path, vmax, adaptive, alat) {
    alat = alat || 2.5;
    path = resample(path, 2);
    const s = [0]; for (let i = 1; i < path.length; i++) s.push(s[i - 1] + Math.hypot(path[i].e - path[i - 1].e, path[i].n - path[i - 1].n));
    const kappa = path.map((p, i) => {
      if (i === 0 || i === path.length - 1) return 0;
      const a = path[Math.max(0, i - 3)], b = p, c = path[Math.min(path.length - 1, i + 3)];
      const ab = Math.hypot(b.e - a.e, b.n - a.n), bc = Math.hypot(c.e - b.e, c.n - b.n), ac = Math.hypot(c.e - a.e, c.n - a.n);
      const cross = Math.abs((b.e - a.e) * (c.n - a.n) - (b.n - a.n) * (c.e - a.e));
      return ab * bc * ac > 1e-6 ? 2 * cross / (ab * bc * ac) : 0; // кривизна окружности через 3 точки
    });
    let v = kappa.map(k => adaptive ? Math.min(vmax, Math.sqrt(alat / Math.max(k, 1e-6))) : vmax);
    v[0] = 1; v[v.length - 1] = 0.5;
    const aLong = 1.5; // ограничение продольного ускорения: проход вперёд и назад
    for (let i = 1; i < v.length; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * aLong * (s[i] - s[i - 1])));
    for (let i = v.length - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * aLong * (s[i + 1] - s[i])));
    return { path, s, kappa, v, total: s[s.length - 1] };
  }
  function at(P, sq) {
    let lo = 0, hi = P.s.length - 1; sq = clamp(sq, 0, P.total);
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P.s[m] <= sq) lo = m; else hi = m; }
    const k = (sq - P.s[lo]) / ((P.s[hi] - P.s[lo]) || 1), a = P.path[lo], b = P.path[hi];
    const L = Math.hypot(b.e - a.e, b.n - a.n) || 1;
    return { e: a.e + (b.e - a.e) * k, n: a.n + (b.n - a.n) * k, te: (b.e - a.e) / L, tn: (b.n - a.n) / L, v: P.v[lo] + (P.v[hi] - P.v[lo]) * k, kappa: P.kappa[lo], idx: lo };
  }

  function create(path, prm) {
    prm = Object.assign({ kp: 1.2, ki: 0.12, kd: 2.2, wind: 6, windDir: 300, vmax: 12, adaptive: true, amax: 6.5, delay: 0.1, seed: 3, alt: 40 }, prm);
    const P = prepare(path, prm.vmax, prm.adaptive);
    path = P.path;
    const rng = mulberry32(prm.seed), g = gaussFactory(rng), kw = 0.3;
    const wd = prm.windDir * Math.PI / 180; // направление, откуда дует ветер (метеорологическое)
    const W = { e: -prm.wind * Math.sin(wd), n: -prm.wind * Math.cos(wd) };
    const st = {
      t: 0, e: path[0].e, n: path[0].n, z: 0, ve: 0, vn: 0, vz: 0, sref: 0, ie: 0, in: 0, iz: 0,
      gust: { e: 0, n: 0, z: 0 }, queue: [], done: false, obstacle: null, events: [],
      err: [], maxErr: 0, sumErr2: 0, nErr: 0, effort: 0, avoiding: false, slowed: false, lastIdx: 0
    };
    function nearestPathDist() { // расстояние до траектории (поперечная ошибка) в окне вокруг опорной точки
      let best = Infinity, bi = st.lastIdx;
      for (let i = 0; i < path.length - 1; i++) {
        if (P.s[i + 1] < st.sref - 90 || P.s[i] > st.sref + 40) continue;
        const a = path[i], b = path[i + 1], dx = b.e - a.e, dn = b.n - a.n, L2 = dx * dx + dn * dn || 1;
        const k = clamp(((st.e - a.e) * dx + (st.n - a.n) * dn) / L2, 0, 1), d = Math.hypot(st.e - a.e - dx * k, st.n - a.n - dn * k);
        if (d < best) { best = d; bi = i; }
      }
      st.lastIdx = bi; return best;
    }
    function step(dt) {
      if (st.done) return;
      const ref = at(P, st.sref);
      const ex = ref.e - st.e, en = ref.n - st.n, dist = Math.hypot(ex, en);
      // коррекция скорости: при большом отставании опорная точка замедляется
      const lagK = clamp(1 - (dist - 8) / 25, 0.15, 1);
      if (lagK < 0.6 && !st.slowed) { st.slowed = true; st.events.push([st.t, 'warn', `Отставание ${dist.toFixed(1)} м: опорная скорость снижена`]); }
      if (lagK >= 0.95) st.slowed = false;
      const vref = ref.v * lagK;
      st.sref = Math.min(P.total, st.sref + vref * dt);
      // PID по осям e, n
      st.ie = clamp(st.ie + ex * dt, -25, 25); st.in = clamp(st.in + en * dt, -25, 25);
      // упреждение по центростремительному ускорению опорной траектории: a_ff = v²·dT/ds
      const ref2 = at(P, st.sref + 2), ffe = vref * vref * (ref2.te - ref.te) / 2, ffn = vref * vref * (ref2.tn - ref.tn) / 2;
      let ae = prm.kp * ex + prm.ki * st.ie + prm.kd * (ref.te * vref - st.ve) + ffe;
      let an = prm.kp * en + prm.ki * st.in + prm.kd * (ref.tn * vref - st.vn) + ffn;
      // манёвр уклонения: отталкивающее поле + обход по касательной
      if (st.obstacle) {
        const o = st.obstacle, dx = st.e - o.e, dn = st.n - o.n, d = Math.hypot(dx, dn), d0 = o.r + 30;
        if (d < d0) {
          const k = 60 * (1 / Math.max(d - o.r, 1) - 1 / (d0 - o.r));
          ae += k * dx / d + 0.6 * k * (-dn / d); an += k * dn / d + 0.6 * k * (dx / d);
          if (!st.avoiding) { st.avoiding = true; st.events.push([st.t, 'bad', `Препятствие в ${(d - o.r).toFixed(0)} м: манёвр уклонения`]); }
        } else if (st.avoiding && d > d0 + 10) { st.avoiding = false; st.events.push([st.t, 'ok', 'Препятствие пройдено, возврат на траекторию']); }
      }
      const an2 = Math.hypot(ae, an); if (an2 > prm.amax) { ae *= prm.amax / an2; an *= prm.amax / an2; }
      // высота
      const zref = Math.min(prm.alt, st.t * 3), ez = zref - st.z;
      st.iz = clamp(st.iz + ez * dt, -15, 15);
      let az = clamp(prm.kp * 1.2 * ez + prm.ki * st.iz + prm.kd * (-st.vz), -3, 3);
      // задержка канала управления
      st.queue.push([ae, an, az]);
      const delayN = Math.round(prm.delay / dt);
      const [ue, un, uz] = st.queue.length > delayN ? st.queue.shift() : [0, 0, 0];
      // порывы ветра (процесс Орнштейна–Уленбека)
      const sg = 0.22 * prm.wind + 0.1, tau = 3;
      st.gust.e += -st.gust.e / tau * dt + sg * Math.sqrt(2 * dt / tau) * g();
      st.gust.n += -st.gust.n / tau * dt + sg * Math.sqrt(2 * dt / tau) * g();
      st.gust.z += -st.gust.z / tau * dt + 0.25 * sg * Math.sqrt(2 * dt / tau) * g();
      const we = W.e + st.gust.e, wn = W.n + st.gust.n;
      st.ve += (ue + kw * (we - st.ve)) * dt; st.vn += (un + kw * (wn - st.vn)) * dt;
      st.vz += (uz + 0.6 * st.gust.z - 0.4 * st.vz) * dt;
      st.e += st.ve * dt; st.n += st.vn * dt; st.z = Math.max(0, st.z + st.vz * dt);
      st.t += dt; st.effort += Math.hypot(ue, un) * dt;
      const ct = nearestPathDist();
      if (st.t > 2) { st.sumErr2 += ct * ct; st.nErr++; st.maxErr = Math.max(st.maxErr, ct); }
      st.cur = { ref, vref, ct, dist, wind: Math.hypot(we, wn) };
      if (st.sref >= P.total - 0.01 && Math.hypot(st.e - path[path.length - 1].e, st.n - path[path.length - 1].n) < 3) { st.done = true; st.events.push([st.t, 'ok', `Маршрут пройден за ${st.t.toFixed(0)} с`]); }
      if (st.t > P.total / 1.5 + 600) { st.done = true; st.events.push([st.t, 'bad', 'Превышено время полёта']); }
    }
    return { st, P, prm, step, W, rmse: () => Math.sqrt(st.sumErr2 / Math.max(1, st.nErr)) };
  }
  function runHeadless(path, prm, dt) {
    dt = dt || 0.05; const s = create(path, prm); let guard = 0;
    while (!s.st.done && guard++ < 200000) s.step(dt);
    return s;
  }
  window.FlightSim = { create, runHeadless, prepare, at };
})();

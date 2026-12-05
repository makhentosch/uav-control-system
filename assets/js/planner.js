/* planner.js — планирование траекторий: сетка занятости, A*, Дейкстра, сглаживание, фигуры, 2-opt, покрытие */
(function () {
  'use strict';
  const MAP = UI.MAP, CELL = 10;
  const GW = MAP.w / CELL, GH = MAP.h / CELL;

  function buildGrid(margin) {
    const g = new Uint8Array(GW * GH);
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      const e = -MAP.w / 2 + (i + 0.5) * CELL, n = -MAP.h / 2 + (j + 0.5) * CELL;
      g[j * GW + i] = MAP.inside(e, n, margin) ? 1 : 0;
    }
    return g;
  }
  const toCell = p => ({ i: UI.clamp(Math.floor((p.e + MAP.w / 2) / CELL), 0, GW - 1), j: UI.clamp(Math.floor((p.n + MAP.h / 2) / CELL), 0, GH - 1) });
  const toWorld = (i, j) => ({ e: -MAP.w / 2 + (i + 0.5) * CELL, n: -MAP.h / 2 + (j + 0.5) * CELL });

  // двоичная куча
  function Heap() { const a = []; return {
    size: () => a.length,
    push(k, v) { a.push([k, v]); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } },
    pop() { const top = a[0], last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top[1]; }
  }; }

  function nearestFree(grid, c) {
    if (!grid[c.j * GW + c.i]) return c;
    for (let r = 1; r < 20; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      const i = c.i + di, j = c.j + dj; if (i >= 0 && j >= 0 && i < GW && j < GH && !grid[j * GW + i]) return { i, j };
    }
    return c;
  }

  /* A* (useHeuristic=true) или Дейкстра (false) */
  function search(grid, a, b, useHeuristic) {
    const s = nearestFree(grid, toCell(a)), t = nearestFree(grid, toCell(b));
    const N = GW * GH, g = new Float64Array(N).fill(Infinity), came = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    const si = s.j * GW + s.i, ti = t.j * GW + t.i, SQ2 = Math.SQRT2;
    const h = idx => { if (!useHeuristic) return 0; const dx = Math.abs(idx % GW - t.i), dy = Math.abs(((idx / GW) | 0) - t.j); return Math.max(dx, dy) + (SQ2 - 1) * Math.min(dx, dy); };
    const open = Heap(); g[si] = 0; open.push(h(si), si);
    let expanded = 0; const visited = [];
    while (open.size()) {
      const cur = open.pop(); if (closed[cur]) continue; closed[cur] = 1; expanded++; visited.push(cur);
      if (cur === ti) break;
      const ci = cur % GW, cj = (cur / GW) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = ci + di, nj = cj + dj; if (ni < 0 || nj < 0 || ni >= GW || nj >= GH) continue;
        const nidx = nj * GW + ni; if (grid[nidx] || closed[nidx]) continue;
        if (di && dj && (grid[cj * GW + ni] || grid[nj * GW + ci])) continue; // без срезания углов
        const ng = g[cur] + (di && dj ? SQ2 : 1);
        if (ng < g[nidx]) { g[nidx] = ng; came[nidx] = cur; open.push(ng + h(nidx), nidx); }
      }
    }
    if (g[ti] === Infinity) return { path: null, expanded, visited };
    const cells = []; for (let c = ti; c !== -1; c = came[c]) cells.push(c); cells.reverse();
    const path = cells.map(c => toWorld(c % GW, (c / GW) | 0));
    path[0] = { e: a.e, n: a.n }; path[path.length - 1] = { e: b.e, n: b.n };
    return { path, expanded, visited, cost: g[ti] * CELL };
  }

  function lineFree(grid, p, q) {
    const d = Math.hypot(q.e - p.e, q.n - p.n), steps = Math.max(2, Math.ceil(d / (CELL / 3)));
    for (let k = 0; k <= steps; k++) { const c = toCell({ e: p.e + (q.e - p.e) * k / steps, n: p.n + (q.n - p.n) * k / steps }); if (grid[c.j * GW + c.i]) return false; }
    return true;
  }
  function prune(grid, path) { // удаление лишних узлов по прямой видимости
    if (!path || path.length < 3) return path;
    const out = [path[0]]; let i = 0;
    while (i < path.length - 1) { let j = path.length - 1; while (j > i + 1 && !lineFree(grid, path[i], path[j])) j--; out.push(path[j]); i = j; }
    return out;
  }
  function chaikin(path, it) { // скругление углов
    let p = path; for (let k = 0; k < (it || 2); k++) {
      const q = [p[0]]; for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1]; q.push({ e: .75 * a.e + .25 * b.e, n: .75 * a.n + .25 * b.n }, { e: .25 * a.e + .75 * b.e, n: .25 * a.n + .75 * b.n }); }
      q.push(p[p.length - 1]); p = q;
    } return p;
  }
  function plan(grid, a, b) {
    const r = search(grid, a, b, true);
    if (!r.path) return r;
    r.raw = r.path; r.pruned = prune(grid, r.path); r.path = chaikin(r.pruned, 2);
    return r;
  }
  function length(path) { let s = 0; for (let i = 1; i < path.length; i++) s += Math.hypot(path[i].e - path[i - 1].e, path[i].n - path[i - 1].n); return s; }

  /* фигуры */
  function circle(c, R, n) { n = n || 120; return Array.from({ length: n + 1 }, (_, k) => { const t = k / n * 2 * Math.PI; return { e: c.e + R * Math.cos(t), n: c.n + R * Math.sin(t) }; }); }
  function eight(c, A, n) { n = n || 160; return Array.from({ length: n + 1 }, (_, k) => { const t = k / n * 2 * Math.PI; return { e: c.e + A * Math.sin(t), n: c.n + A * Math.sin(t) * Math.cos(t) }; }); }
  function coverage(rect, swath) {
    const pts = []; let dir = 1;
    for (let e = rect.e0 + swath / 2; e <= rect.e1 - swath / 2 + 1e-6; e += swath) {
      if (dir > 0) pts.push({ e, n: rect.n0 }, { e, n: rect.n1 }); else pts.push({ e, n: rect.n1 }, { e, n: rect.n0 });
      dir = -dir;
    }
    return pts;
  }
  /* порядок облёта точек: ближайший сосед + улучшение 2-opt по матрице длин A* */
  function orderPoints(start, pts, dist) {
    const n = pts.length; if (n < 2) return { order: pts.map((_, i) => i), before: 0, after: 0 };
    const D = (a, b) => dist(a < 0 ? start : pts[a], b < 0 ? start : pts[b]);
    const tourLen = o => { let s = D(-1, o[0]); for (let i = 1; i < o.length; i++) s += D(o[i - 1], o[i]); return s + D(o[o.length - 1], -1); };
    const given = pts.map((_, i) => i), before = tourLen(given);
    const left = new Set(given), order = []; let cur = -1;
    while (left.size) { let best = null, bd = Infinity; left.forEach(i => { const d = D(cur, i); if (d < bd) { bd = d; best = i; } }); order.push(best); left.delete(best); cur = best; }
    let improved = true, it = 0;
    while (improved && it++ < 50) {
      improved = false;
      for (let i = 0; i < n - 1; i++) for (let k = i + 1; k < n; k++) {
        const cand = order.slice(0, i).concat(order.slice(i, k + 1).reverse(), order.slice(k + 1));
        if (tourLen(cand) < tourLen(order) - 1e-6) { order.splice(0, n, ...cand); improved = true; }
      }
    }
    return { order, before, after: tourLen(order) };
  }
  function conflicts(path, margin) { return path.filter(p => MAP.inside(p.e, p.n, Math.max(0, margin - 5))).length; }

  window.Planner = { CELL, GW, GH, buildGrid, search, plan, prune, chaikin, length, circle, eight, coverage, orderPoints, conflicts, toWorld, lineFree };
})();

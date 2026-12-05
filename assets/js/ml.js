/* ml.js — реализации алгоритмов ИИ без внешних библиотек:
   линейная/полиномиальная регрессия, линейный SVM (Pegasos), CART, Random Forest,
   градиентный бустинг (XGBoost-подобный), нечёткий вывод Мамдани, фильтр Калмана и EKF */
(function () {
  'use strict';

  /* ---------------- матрицы ---------------- */
  const M = {
    zeros(r, c) { return Array.from({ length: r }, () => new Array(c).fill(0)); },
    eye(n) { const I = M.zeros(n, n); for (let i = 0; i < n; i++) I[i][i] = 1; return I; },
    T(A) { return A[0].map((_, j) => A.map(r => r[j])); },
    mul(A, B) {
      const r = A.length, c = B[0].length, k = B.length, C = M.zeros(r, c);
      for (let i = 0; i < r; i++) { const Ai = A[i], Ci = C[i]; for (let t = 0; t < k; t++) { const a = Ai[t]; if (a === 0) continue; const Bt = B[t]; for (let j = 0; j < c; j++) Ci[j] += a * Bt[j]; } }
      return C;
    },
    add(A, B) { return A.map((r, i) => r.map((v, j) => v + B[i][j])); },
    sub(A, B) { return A.map((r, i) => r.map((v, j) => v - B[i][j])); },
    scale(A, s) { return A.map(r => r.map(v => v * s)); },
    inv(A) { // Гаусс–Жордан
      const n = A.length, X = A.map((r, i) => r.concat(M.eye(n)[i]));
      for (let c = 0; c < n; c++) {
        let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(X[r][c]) > Math.abs(X[p][c])) p = r;
        [X[c], X[p]] = [X[p], X[c]];
        const d = X[c][c] || 1e-12;
        for (let j = 0; j < 2 * n; j++) X[c][j] /= d;
        for (let r = 0; r < n; r++) if (r !== c) { const f = X[r][c]; if (f) for (let j = 0; j < 2 * n; j++) X[r][j] -= f * X[c][j]; }
      }
      return X.map(r => r.slice(n));
    },
    col(v) { return v.map(x => [x]); },
    flat(A) { return A.map(r => r[0]); }
  };

  /* ---------------- метрики ---------------- */
  const metrics = {
    rmse(y, p) { let s = 0; for (let i = 0; i < y.length; i++) s += (y[i] - p[i]) ** 2; return Math.sqrt(s / y.length); },
    mae(y, p) { let s = 0; for (let i = 0; i < y.length; i++) s += Math.abs(y[i] - p[i]); return s / y.length; },
    r2(y, p) { const m = y.reduce((a, b) => a + b, 0) / y.length; let ss = 0, st = 0; for (let i = 0; i < y.length; i++) { ss += (y[i] - p[i]) ** 2; st += (y[i] - m) ** 2; } return 1 - ss / st; },
    accuracy(y, p) { let c = 0; for (let i = 0; i < y.length; i++) if (y[i] === p[i]) c++; return c / y.length; },
    confusion(y, p, k) { const C = M.zeros(k, k); for (let i = 0; i < y.length; i++) C[y[i]][p[i]]++; return C; },
    f1macro(C) {
      const k = C.length; let s = 0;
      for (let i = 0; i < k; i++) {
        const tp = C[i][i]; let fp = 0, fn = 0;
        for (let j = 0; j < k; j++) { if (j !== i) { fp += C[j][i]; fn += C[i][j]; } }
        const pr = tp / (tp + fp || 1), rc = tp / (tp + fn || 1);
        s += pr + rc ? 2 * pr * rc / (pr + rc) : 0;
      }
      return s / k;
    }
  };

  /* ---------------- регрессия ---------------- */
  function polyFeatures(x, deg) { const r = [1]; for (let d = 1; d <= deg; d++) r.push(Math.pow(x, d)); return r; }
  function linearRegression(X, y, lambda) { // нормальные уравнения (X^T X + λI) w = X^T y
    lambda = lambda || 0;
    const Xt = M.T(X), A = M.mul(Xt, X);
    for (let i = 1; i < A.length; i++) A[i][i] += lambda;
    const w = M.flat(M.mul(M.inv(A), M.mul(Xt, M.col(y))));
    return { w, predict: row => row.reduce((s, v, i) => s + v * w[i], 0) };
  }
  function polyRegression(xs, ys, deg, lambda) {
    // масштабируем x для численной устойчивости
    const mn = Math.min(...xs), mx = Math.max(...xs), sc = v => (v - mn) / (mx - mn || 1);
    const model = linearRegression(xs.map(x => polyFeatures(sc(x), deg)), ys, lambda || 1e-8);
    return { w: model.w, predict: x => model.predict(polyFeatures(sc(x), deg)) };
  }

  /* ---------------- линейный SVM (Pegasos, hinge loss) ---------------- */
  function svmTrain(X, y, opts) {
    opts = opts || {};
    const lambda = opts.lambda || 0.01, iters = opts.iters || 20000, rng = opts.rng || Math.random;
    const d = X[0].length; let w = new Array(d).fill(0), b = 0;
    for (let t = 1; t <= iters; t++) {
      const i = Math.floor(rng() * X.length), eta = 1 / (lambda * t);
      const m = y[i] * (X[i].reduce((s, v, j) => s + v * w[j], 0) + b);
      for (let j = 0; j < d; j++) w[j] *= (1 - eta * lambda);
      if (m < 1) { for (let j = 0; j < d; j++) w[j] += eta * y[i] * X[i][j]; b += eta * y[i] * 0.1; }
    }
    const score = x => x.reduce((s, v, j) => s + v * w[j], 0) + b;
    return { w, b, score, predict: x => (score(x) >= 0 ? 1 : -1), margin: 1 / Math.hypot(...w) };
  }

  /* ---------------- деревья решений (CART) ---------------- */
  function gini(counts, n) { let s = 1; for (const c of counts) s -= (c / n) ** 2; return s; }
  function buildTree(X, y, opts, depth, idx, imp) {
    const k = opts.nClasses, n = idx.length;
    const counts = new Array(k).fill(0); idx.forEach(i => counts[y[i]]++);
    const major = counts.indexOf(Math.max(...counts));
    const node = { leaf: true, cls: major, probs: counts.map(c => c / n), n };
    if (depth >= opts.maxDepth || n < 2 * opts.minLeaf || counts[major] === n) return node;
    const d = X[0].length;
    let feats = [...Array(d).keys()];
    if (opts.mtry && opts.mtry < d) { // случайное подмножество признаков (Random Forest)
      for (let i = d - 1; i > 0; i--) { const j = Math.floor(opts.rng() * (i + 1)); [feats[i], feats[j]] = [feats[j], feats[i]]; }
      feats = feats.slice(0, opts.mtry);
    }
    const parentG = gini(counts, n);
    let best = null;
    for (const f of feats) {
      const sorted = idx.slice().sort((a, b) => X[a][f] - X[b][f]);
      const left = new Array(k).fill(0), right = counts.slice();
      for (let i = 0; i < n - 1; i++) {
        const c = y[sorted[i]]; left[c]++; right[c]--;
        const v1 = X[sorted[i]][f], v2 = X[sorted[i + 1]][f];
        if (v1 === v2 || i + 1 < opts.minLeaf || n - i - 1 < opts.minLeaf) continue;
        const g = ((i + 1) * gini(left, i + 1) + (n - i - 1) * gini(right, n - i - 1)) / n;
        if (!best || g < best.g) best = { g, f, thr: (v1 + v2) / 2 };
      }
    }
    if (!best || parentG - best.g < 1e-9) return node;
    imp[best.f] += n * (parentG - best.g);
    const L = idx.filter(i => X[i][best.f] <= best.thr), R = idx.filter(i => X[i][best.f] > best.thr);
    return { leaf: false, f: best.f, thr: best.thr, n, left: buildTree(X, y, opts, depth + 1, L, imp), right: buildTree(X, y, opts, depth + 1, R, imp) };
  }
  function treePredictNode(node, x) { while (!node.leaf) node = x[node.f] <= node.thr ? node.left : node.right; return node; }
  function decisionTree(X, y, opts) {
    opts = Object.assign({ maxDepth: 6, minLeaf: 3, nClasses: Math.max(...y) + 1, rng: Math.random }, opts || {});
    const imp = new Array(X[0].length).fill(0);
    const root = buildTree(X, y, opts, 0, [...Array(X.length).keys()], imp);
    const tot = imp.reduce((a, b) => a + b, 0) || 1;
    let nodes = 0, leaves = 0; (function walk(n) { nodes++; if (n.leaf) leaves++; else { walk(n.left); walk(n.right); } })(root);
    return { root, importance: imp.map(v => v / tot), nodes, leaves, proba: x => treePredictNode(root, x).probs, predict: x => treePredictNode(root, x).cls };
  }
  function randomForest(X, y, opts) {
    opts = Object.assign({ nTrees: 40, maxDepth: 10, minLeaf: 2, rng: Math.random }, opts || {});
    const k = Math.max(...y) + 1, d = X[0].length, trees = [], imp = new Array(d).fill(0);
    for (let t = 0; t < opts.nTrees; t++) {
      const bi = Array.from({ length: X.length }, () => Math.floor(opts.rng() * X.length));
      const tr = decisionTree(bi.map(i => X[i]), bi.map(i => y[i]), { maxDepth: opts.maxDepth, minLeaf: opts.minLeaf, nClasses: k, mtry: Math.max(1, Math.round(Math.sqrt(d))), rng: opts.rng });
      tr.importance.forEach((v, i) => imp[i] += v / opts.nTrees);
      trees.push(tr);
    }
    const proba = x => { const p = new Array(k).fill(0); trees.forEach(t => t.proba(x).forEach((v, i) => p[i] += v / trees.length)); return p; };
    return { trees, importance: imp, proba, predict: x => { const p = proba(x); return p.indexOf(Math.max(...p)); } };
  }

  /* регрессионное дерево для бустинга (критерий — уменьшение суммы квадратов) */
  function regTree(X, g, h, idx, depth, opts) {
    let G = 0, H = 0; idx.forEach(i => { G += g[i]; H += h[i]; });
    const leafVal = -G / (H + opts.lambda);
    if (depth >= opts.maxDepth || idx.length < 2 * opts.minLeaf) return { leaf: true, v: leafVal };
    const score = (G, H) => G * G / (H + opts.lambda);
    const base = score(G, H); let best = null;
    for (let f = 0; f < X[0].length; f++) {
      const s = idx.slice().sort((a, b) => X[a][f] - X[b][f]); let GL = 0, HL = 0;
      for (let i = 0; i < s.length - 1; i++) {
        GL += g[s[i]]; HL += h[s[i]];
        if (X[s[i]][f] === X[s[i + 1]][f] || i + 1 < opts.minLeaf || s.length - i - 1 < opts.minLeaf) continue;
        const gain = score(GL, HL) + score(G - GL, H - HL) - base; // выигрыш как в XGBoost
        if (!best || gain > best.gain) best = { gain, f, thr: (X[s[i]][f] + X[s[i + 1]][f]) / 2 };
      }
    }
    if (!best || best.gain <= opts.gamma) return { leaf: true, v: leafVal };
    opts.imp[best.f] += best.gain;
    return { leaf: false, f: best.f, thr: best.thr,
      left: regTree(X, g, h, idx.filter(i => X[i][best.f] <= best.thr), depth + 1, opts),
      right: regTree(X, g, h, idx.filter(i => X[i][best.f] > best.thr), depth + 1, opts) };
  }
  function regPredict(n, x) { while (!n.leaf) n = x[n.f] <= n.thr ? n.left : n.right; return n.v; }
  function gradientBoosting(X, y, opts) { // мультикласс softmax, градиенты 1-го и 2-го порядка
    opts = Object.assign({ rounds: 30, eta: 0.3, maxDepth: 3, minLeaf: 3, lambda: 1, gamma: 0, subsample: 0.8, rng: Math.random }, opts || {});
    const k = Math.max(...y) + 1, n = X.length, F = Array.from({ length: n }, () => new Array(k).fill(0));
    const rounds = [], imp = new Array(X[0].length).fill(0), loss = [];
    const softmax = z => { const m = Math.max(...z); const e = z.map(v => Math.exp(v - m)); const s = e.reduce((a, b) => a + b, 0); return e.map(v => v / s); };
    for (let r = 0; r < opts.rounds; r++) {
      const P = F.map(softmax), trees = [];
      const idx = [...Array(n).keys()].filter(() => opts.rng() < opts.subsample);
      for (let c = 0; c < k; c++) {
        const g = P.map((p, i) => p[c] - (y[i] === c ? 1 : 0)), h = P.map(p => Math.max(p[c] * (1 - p[c]), 1e-6));
        const t = regTree(X, g, h, idx, 0, Object.assign({}, opts, { imp }));
        trees.push(t);
        for (let i = 0; i < n; i++) F[i][c] += opts.eta * regPredict(t, X[i]);
      }
      rounds.push(trees);
      let L = 0; F.forEach((f, i) => { L -= Math.log(Math.max(softmax(f)[y[i]], 1e-12)); }); loss.push(L / n);
    }
    const tot = imp.reduce((a, b) => a + b, 0) || 1;
    const proba = x => { const z = new Array(k).fill(0); rounds.forEach(tr => tr.forEach((t, c) => z[c] += opts.eta * regPredict(t, x))); return softmax(z); };
    return { importance: imp.map(v => v / tot), loss, proba, predict: x => { const p = proba(x); return p.indexOf(Math.max(...p)); } };
  }

  /* ---------------- нечёткая логика (Мамдани) ---------------- */
  const fuzzy = {
    trimf: (a, b, c) => x => (x <= a || x >= c) ? (x === b ? 1 : 0) : (x <= b ? (x - a) / (b - a || 1e-9) : (c - x) / (c - b || 1e-9)),
    trapmf: (a, b, c, d) => x => (x < a || x > d) ? 0 : (x >= b && x <= c) ? 1 : (x < b ? (x - a) / (b - a || 1e-9) : (d - x) / (d - c || 1e-9)),
    // system: {inputs:{name:{range:[a,b], terms:{t:fn}}}, output:{name, range, terms}, rules:[{if:{var:term}, then:term, w}]}
    mamdani(system, values, res) {
      res = res || 201;
      const out = system.output, [lo, hi] = out.range, step = (hi - lo) / (res - 1);
      const agg = new Array(res).fill(0), fired = [];
      for (const r of system.rules) {
        let a = 1;
        for (const v in r.if) a = Math.min(a, system.inputs[v].terms[r.if[v]](values[v])); // И = min
        a *= (r.w || 1);
        fired.push(a);
        if (a <= 0) continue;
        const mf = out.terms[r.then];
        for (let i = 0; i < res; i++) agg[i] = Math.max(agg[i], Math.min(a, mf(lo + i * step))); // импликация min, агрегация max
      }
      let num = 0, den = 0;
      for (let i = 0; i < res; i++) { num += (lo + i * step) * agg[i]; den += agg[i]; }
      return { value: den ? num / den : (lo + hi) / 2, agg, fired, xs: agg.map((_, i) => lo + i * step) }; // центроид
    }
  };

  /* ---------------- фильтры Калмана ---------------- */
  function kalman1D(q, r) { // модель «постоянная величина»
    let x = null, p = 1;
    return z => { if (x === null) { x = z; p = r; return x; } p += q; const k = p / (p + r); x += k * (z - x); p *= (1 - k); return x; };
  }
  // EKF общего вида: f(x,u), F(x,u) — якобиан, h(x), H(x)
  function EKF(x0, P0, Q, R) {
    let x = x0.slice(), P = P0.map(r => r.slice());
    return {
      get x() { return x; }, get P() { return P; },
      predict(f, F, u) { const Fk = F(x, u); x = f(x, u); P = M.add(M.mul(M.mul(Fk, P), M.T(Fk)), Q); },
      update(z, h, H, Rk) {
        const Hk = H(x), zp = h(x), y = z.map((v, i) => v - zp[i]);
        const S = M.add(M.mul(M.mul(Hk, P), M.T(Hk)), Rk || R), K = M.mul(M.mul(P, M.T(Hk)), M.inv(S));
        x = x.map((v, i) => v + K[i].reduce((s, kij, j) => s + kij * y[j], 0));
        P = M.mul(M.sub(M.eye(x.length), M.mul(K, Hk)), P);
        return y;
      }
    };
  }

  /* ---------------- вспомогательное ---------------- */
  function trainTestSplit(n, frac, rng) {
    const idx = [...Array(n).keys()];
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    const k = Math.round(n * frac); return { train: idx.slice(0, k), test: idx.slice(k) };
  }
  function standardize(X) {
    const d = X[0].length, mu = new Array(d).fill(0), sd = new Array(d).fill(0);
    X.forEach(r => r.forEach((v, j) => mu[j] += v / X.length));
    X.forEach(r => r.forEach((v, j) => sd[j] += (v - mu[j]) ** 2 / X.length));
    for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]) || 1;
    return { mu, sd, apply: r => r.map((v, j) => (v - mu[j]) / sd[j]) };
  }

  window.ML = { M, metrics, polyFeatures, linearRegression, polyRegression, svmTrain, decisionTree, randomForest, gradientBoosting, fuzzy, kalman1D, EKF, trainTestSplit, standardize };
})();

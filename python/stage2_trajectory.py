"""Этап 2. Генерация траекторий: круговая, «восьмёрка», произвольная (A* + 2-opt), покрытие поля."""
import heapq
import math
import numpy as np

CELL = 10.0                        # м
FIELD_W, FIELD_H = 1000.0, 800.0   # опытное поле, пос. Шортанды
OBSTACLES = [                      # (тип, параметры) в локальных метрах (e, n), начало — центр поля
    ("rect", (-160, -125, -400, 170)),     # лесополоса
    ("rect", (90, 175, -150, -70)),        # ангар
    ("circle", (250, 180, 105)),           # запретная зона
] + [("circle", (-420 + i * 160, 300 - i * 26, 9)) for i in range(6)]  # опоры ЛЭП


def occupied(e, n, margin):
    if abs(e) > FIELD_W / 2 - 2 or abs(n) > FIELD_H / 2 - 2:
        return True
    for kind, p in OBSTACLES:
        if kind == "rect" and p[0] - margin <= e <= p[1] + margin and p[2] - margin <= n <= p[3] + margin:
            return True
        if kind == "circle" and math.hypot(e - p[0], n - p[1]) <= p[2] + margin:
            return True
    return False


def build_grid(margin=15.0):
    gw, gh = int(FIELD_W / CELL), int(FIELD_H / CELL)
    return np.array([[occupied(-FIELD_W / 2 + (i + .5) * CELL, -FIELD_H / 2 + (j + .5) * CELL, margin)
                      for i in range(gw)] for j in range(gh)], dtype=bool)


def astar(grid, start, goal):
    """A* с октильной эвристикой, 8-связность, без срезания углов."""
    gh, gw = grid.shape
    h = lambda c: max(abs(c[0] - goal[0]), abs(c[1] - goal[1])) + (math.sqrt(2) - 1) * min(abs(c[0] - goal[0]), abs(c[1] - goal[1]))
    g, came, open_ = {start: 0.0}, {}, [(h(start), start)]
    closed = set()
    while open_:
        _, cur = heapq.heappop(open_)
        if cur in closed:
            continue
        closed.add(cur)
        if cur == goal:
            path = [cur]
            while cur in came:
                cur = came[cur]
                path.append(cur)
            return path[::-1], len(closed)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                nx, ny = cur[0] + dx, cur[1] + dy
                if (dx or dy) and 0 <= nx < gw and 0 <= ny < gh and not grid[ny, nx]:
                    if dx and dy and (grid[cur[1], nx] or grid[ny, cur[0]]):
                        continue
                    ng = g[cur] + math.hypot(dx, dy)
                    if ng < g.get((nx, ny), math.inf):
                        g[(nx, ny)], came[(nx, ny)] = ng, cur
                        heapq.heappush(open_, (ng + h((nx, ny)), (nx, ny)))
    return None, len(closed)


def to_cell(p):
    return int((p[0] + FIELD_W / 2) // CELL), int((p[1] + FIELD_H / 2) // CELL)


def to_world(c):
    return -FIELD_W / 2 + (c[0] + .5) * CELL, -FIELD_H / 2 + (c[1] + .5) * CELL


def circle(center, r, n=120):
    t = np.linspace(0, 2 * np.pi, n + 1)
    return np.c_[center[0] + r * np.cos(t), center[1] + r * np.sin(t)]


def figure_eight(center, a, n=160):
    t = np.linspace(0, 2 * np.pi, n + 1)                 # лемниската Жероно
    return np.c_[center[0] + a * np.sin(t), center[1] + a * np.sin(t) * np.cos(t)]


def coverage(rect, altitude=40, fov_deg=62.7, overlap=0.3):
    swath = 2 * altitude * math.tan(math.radians(fov_deg / 2)) * (1 - overlap)
    pts, flip = [], False
    for e in np.arange(rect[0] + swath / 2, rect[1] - swath / 2 + 1e-6, swath):
        pts += [(e, rect[3]), (e, rect[2])] if flip else [(e, rect[2]), (e, rect[3])]
        flip = not flip
    return np.array(pts), swath


def two_opt(order, dist):
    def length(o):
        return sum(dist[o[i]][o[i + 1]] for i in range(len(o) - 1))
    best, improved = order[:], True
    while improved:
        improved = False
        for i in range(1, len(best) - 2):
            for k in range(i + 1, len(best) - 1):
                cand = best[:i] + best[i:k + 1][::-1] + best[k + 1:]
                if length(cand) < length(best) - 1e-9:
                    best, improved = cand, True
    return best


if __name__ == "__main__":
    grid = build_grid(15)
    home, pts = (-455, -355), [(-300, 250), (50, 330), (330, -280), (-20, -300), (380, 60), (-60, 40)]
    nodes = [home] + pts
    dist = [[0.0] * len(nodes) for _ in nodes]
    for i, a in enumerate(nodes):
        for j, b in enumerate(nodes):
            if i < j:
                p, _ = astar(grid, to_cell(a), to_cell(b))
                dist[i][j] = dist[j][i] = (len(p) - 1) * CELL if p else 1e9
    order = two_opt([0] + list(range(1, len(nodes))) + [0], dist)
    print("Порядок облёта:", order)
    print("Длина маршрута: %.2f км" % (sum(dist[order[i]][order[i + 1]] for i in range(len(order) - 1)) / 1000))
    cov, w = coverage((200, 480, -380, -180))
    print("Покрытие: %d галсов, шаг %.1f м" % (len(cov) // 2, w))

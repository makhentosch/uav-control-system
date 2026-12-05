"""Этап 5. EKF-SLAM по ориентирам (дальность, пеленг) + карта занятости log-odds."""
import numpy as np


def wrap(a):
    return (a + np.pi) % (2 * np.pi) - np.pi


class EKFSLAM:
    def __init__(self, pose, sigma_r=0.15, sigma_b=np.radians(1.5)):
        self.mu = np.array(pose, dtype=float)
        self.P = np.diag([0.01, 0.01, 0.001])
        self.R = np.diag([sigma_r ** 2, sigma_b ** 2])
        self.index = {}                                # id ориентира -> позиция в векторе состояния

    def predict(self, v, w, dt, q_v=0.2, q_w=0.004):
        th = self.mu[2]
        self.mu[:3] += [v * dt * np.cos(th), v * dt * np.sin(th), w * dt]
        self.mu[2] = wrap(self.mu[2])
        G = np.eye(len(self.mu))
        G[0, 2], G[1, 2] = -v * dt * np.sin(th), v * dt * np.cos(th)
        Q = np.zeros_like(self.P)
        Q[:3, :3] = np.diag([(q_v * dt) ** 2, (q_v * dt) ** 2, (q_w * dt) ** 2])
        self.P = G @ self.P @ G.T + Q

    def update(self, lm_id, r, b):
        if lm_id not in self.index:                     # новый ориентир: расширение состояния
            ang = self.mu[2] + b
            self.index[lm_id] = len(self.mu)
            self.mu = np.r_[self.mu, self.mu[0] + r * np.cos(ang), self.mu[1] + r * np.sin(ang)]
            n = len(self.mu)
            Gx = np.array([[1, 0, -r * np.sin(ang)], [0, 1, r * np.cos(ang)]])
            Gz = np.array([[np.cos(ang), -r * np.sin(ang)], [np.sin(ang), r * np.cos(ang)]])
            P = np.zeros((n, n))
            P[:n - 2, :n - 2] = self.P
            P[n - 2:, :n - 2] = Gx @ self.P[:3, :]
            P[:n - 2, n - 2:] = P[n - 2:, :n - 2].T
            P[n - 2:, n - 2:] = Gx @ self.P[:3, :3] @ Gx.T + Gz @ self.R @ Gz.T
            self.P = P
            return
        j = self.index[lm_id]
        d = self.mu[j:j + 2] - self.mu[:2]
        q = d @ d
        sq = np.sqrt(q)
        z_hat = np.array([sq, wrap(np.arctan2(d[1], d[0]) - self.mu[2])])
        H = np.zeros((2, len(self.mu)))
        H[:, :3] = np.array([[-d[0] / sq, -d[1] / sq, 0], [d[1] / q, -d[0] / q, -1]])
        H[:, j:j + 2] = np.array([[d[0] / sq, d[1] / sq], [-d[1] / q, d[0] / q]])
        S = H @ self.P @ H.T + self.R
        innov = np.array([r - z_hat[0], wrap(b - z_hat[1])])
        if innov @ np.linalg.solve(S, innov) > 25:      # ворота
            return
        K = self.P @ H.T @ np.linalg.inv(S)
        self.mu += K @ innov
        self.mu[2] = wrap(self.mu[2])
        self.P = (np.eye(len(self.mu)) - K @ H) @ self.P
        self.P = (self.P + self.P.T) / 2


class OccupancyGrid:
    def __init__(self, w_m=120, h_m=90, res=0.5, l_occ=0.85, l_free=-0.4):
        self.res, self.l_occ, self.l_free = res, l_occ, l_free
        self.L = np.zeros((int(h_m / res), int(w_m / res)))

    def integrate(self, pose, ranges, angles, max_r=20.0):
        x, y, th = pose
        for r, a in zip(ranges, angles):
            ex, ey = x + r * np.cos(th + a), y + r * np.sin(th + a)
            n = int(np.ceil(r / (self.res * 0.7)))
            for k in range(n):
                cx, cy = int((x + (ex - x) * k / n) / self.res), int((y + (ey - y) * k / n) / self.res)
                if 0 <= cy < self.L.shape[0] and 0 <= cx < self.L.shape[1]:
                    self.L[cy, cx] = max(-5, self.L[cy, cx] + self.l_free)
            if r < max_r:
                cx, cy = int(ex / self.res), int(ey / self.res)
                if 0 <= cy < self.L.shape[0] and 0 <= cx < self.L.shape[1]:
                    self.L[cy, cx] = min(5, self.L[cy, cx] + self.l_occ - self.l_free)

    def probability(self):
        return 1 - 1 / (1 + np.exp(self.L))


if __name__ == "__main__":
    rng = np.random.default_rng(9)
    landmarks = np.array([[14, 22], [36, 36], [60, 47], [70, 80], [106, 46], [102, 78], [48, 16], [75, 60]])
    truth, slam = np.array([10.0, 46.0, 0.0]), EKFSLAM([10.0, 46.0, 0.0])
    err = []
    for k in range(1500):
        w = 0.25 * np.sin(k / 60)
        truth[:2] += 2.5 * 0.1 * np.array([np.cos(truth[2]), np.sin(truth[2])])
        truth[2] = wrap(truth[2] + w * 0.1)
        slam.predict(2.5 * 1.02 + rng.normal(0, 0.1), w + 0.003 + rng.normal(0, 0.03), 0.1)
        for i, m in enumerate(landmarks):
            d = m - truth[:2]
            if np.hypot(*d) < 24:
                slam.update(i, np.hypot(*d) + rng.normal(0, 0.15), wrap(np.arctan2(d[1], d[0]) - truth[2] + rng.normal(0, np.radians(1.5))))
        err.append(np.hypot(*(slam.mu[:2] - truth[:2])))
    print("СКО позы EKF-SLAM: %.2f м, ориентиров на карте: %d" % (np.sqrt(np.mean(np.square(err))), len(slam.index)))

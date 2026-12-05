"""Этап 1. Подготовка данных: фильтрация кадров (OpenCV), нормализация телеметрии, коррекция GPS."""
import cv2
import numpy as np
from filterpy.kalman import KalmanFilter


def preprocess_frame(frame: np.ndarray, blur_threshold: float = 60.0):
    """Возвращает очищенный кадр или None, если кадр смазан."""
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    if cv2.Laplacian(gray, cv2.CV_64F).var() < blur_threshold:      # контроль резкости
        return None
    clean = cv2.medianBlur(frame, 3)                                 # импульсный шум
    lab = cv2.cvtColor(clean, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    l = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(l)  # выравнивание яркости
    return cv2.cvtColor(cv2.merge((l, a, b)), cv2.COLOR_LAB2BGR)


def psnr(ref: np.ndarray, img: np.ndarray) -> float:
    mse = np.mean((ref.astype(np.float64) - img.astype(np.float64)) ** 2)
    return 10 * np.log10(255 ** 2 / max(mse, 1e-12))


def robust_normalize(x: np.ndarray) -> np.ndarray:
    """(x - медиана) / IQR по каждому столбцу — устойчиво к выбросам датчиков."""
    med = np.median(x, axis=0)
    q1, q3 = np.percentile(x, [25, 75], axis=0)
    return (x - med) / np.where(q3 - q1 == 0, 1, q3 - q1)


def correct_gps(t: np.ndarray, en: np.ndarray, sigma: float = 2.5, vmax: float = 20.0):
    """Отбраковка по скорости + фильтр Калмана (постоянная скорость) с воротами Махаланобиса.
    en — массив N x 2 (восток, север) в метрах, NaN — пропуск."""
    kf = KalmanFilter(dim_x=4, dim_z=2)
    dt = float(np.median(np.diff(t)))
    kf.F = np.array([[1, 0, dt, 0], [0, 1, 0, dt], [0, 0, 1, 0], [0, 0, 0, 1]])
    kf.H = np.array([[1, 0, 0, 0], [0, 1, 0, 0]])
    kf.R *= sigma ** 2
    G = np.array([[dt ** 2 / 2, 0], [0, dt ** 2 / 2], [dt, 0], [0, dt]])
    kf.Q = G @ G.T * 1.2 ** 2
    first = np.where(~np.isnan(en[:, 0]))[0][0]
    kf.x = np.array([en[first, 0], en[first, 1], 0, 0])
    kf.P *= 25
    out, last = [], None
    for k in range(len(t)):
        kf.predict()
        z = en[k]
        if not np.isnan(z[0]):
            if last is not None and np.hypot(*(z - en[last])) / (t[k] - t[last]) > vmax:
                z = None                                    # выброс по скорости
            else:
                last = k
        else:
            z = None
        if z is not None:
            y = z - kf.H @ kf.x
            S = kf.H @ kf.P @ kf.H.T + kf.R
            if y @ np.linalg.solve(S, y) < 16:              # χ²-ворота
                kf.update(z)
        out.append(kf.x[:2].copy())
    return np.array(out)


if __name__ == "__main__":
    rng = np.random.default_rng(4)
    t = np.arange(0, 120, 0.2)
    truth = np.c_[-300 + 5 * t, 70 * np.sin(t / 11)]
    meas = truth + rng.normal(0, 2.5, truth.shape)
    meas[rng.random(len(t)) < 0.04] += 30          # выбросы
    meas[rng.random(len(t)) < 0.08] = np.nan       # пропуски
    est = correct_gps(t, meas)
    ok = ~np.isnan(meas[:, 0])
    print("СКО сырых:", np.sqrt(np.mean(np.sum((meas[ok] - truth[ok]) ** 2, 1))).round(2), "м")
    print("СКО после Калмана:", np.sqrt(np.mean(np.sum((est - truth) ** 2, 1))).round(2), "м")

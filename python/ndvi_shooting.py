"""NDVI и интеллектуальное управление моментом съёмки (рисунок 3).
Red/NIR -> NDVI -> классификация фитостресса (Random Forest) -> решение «снимать / нет» по зонам."""
import numpy as np
from sklearn.ensemble import RandomForestClassifier
from scipy.ndimage import uniform_filter

CLASSES = ["здоровые", "умеренный стресс", "сильный стресс", "почва"]


def ndvi(nir: np.ndarray, red: np.ndarray) -> np.ndarray:
    return (nir - red) / np.clip(nir + red, 1e-6, None)


def features(nir, red):
    v = ndvi(nir, red)
    mean = uniform_filter(v, 5)
    std = np.sqrt(np.clip(uniform_filter(v * v, 5) - mean ** 2, 0, None))   # текстура NDVI
    return np.stack([v, red, nir, std, np.clip(nir / np.clip(red, 1e-3, None), 0, 20)], -1)


def train_classifier(nir, red, labels, n_samples=3000, seed=1):
    f = features(nir, red).reshape(-1, 5)
    idx = np.random.default_rng(seed).choice(len(f), n_samples, replace=False)
    clf = RandomForestClassifier(n_estimators=100, max_depth=12, n_jobs=-1, random_state=seed)
    clf.fit(f[idx], labels.reshape(-1)[idx])
    return clf


def shooting_decisions(nir, red, clf, zones=(6, 8), ndvi_thr=0.7, stress_share=0.2):
    """Возвращает массив решений по зонам: True — включить детальную съёмку."""
    v = ndvi(nir, red)
    cls = clf.predict(features(nir, red).reshape(-1, 5)).reshape(v.shape)
    zh, zw = v.shape[0] // zones[0], v.shape[1] // zones[1]
    decision = np.zeros(zones, dtype=bool)
    for i in range(zones[0]):
        for j in range(zones[1]):
            z_v = v[i * zh:(i + 1) * zh, j * zw:(j + 1) * zw]
            z_c = cls[i * zh:(i + 1) * zh, j * zw:(j + 1) * zw]
            veg = z_c != 3
            share = np.isin(z_c[veg], [1, 2]).mean() if veg.any() else 0.0
            decision[i, j] = z_v.mean() < ndvi_thr and share >= stress_share   # NDVI < порог и есть признаки стресса
    return decision


if __name__ == "__main__":
    rng = np.random.default_rng(3)
    h, w = 240, 320
    yy, xx = np.mgrid[0:h, 0:w]
    stress = np.clip(np.exp(-((xx - 60) ** 2 + (yy - 160) ** 2) / 3000) * 1.3, 0, 1)   # очаг засухи
    soil = ((xx - 250) ** 2 + (yy - 200) ** 2) < 400
    red = np.where(soil, 0.21, 0.04 + 0.10 * stress) + rng.normal(0, 0.007, (h, w))
    nir = np.where(soil, 0.27, 0.48 - 0.22 * stress) + rng.normal(0, 0.014, (h, w))
    labels = np.where(soil, 3, np.where(stress < 0.3, 0, np.where(stress < 0.65, 1, 2)))
    clf = train_classifier(nir, red, labels)
    dec = shooting_decisions(nir, red, clf)
    print("Средний NDVI: %.3f" % ndvi(nir, red).mean())
    print("Съёмка в %d из %d зон (экономия %.0f%%)" % (dec.sum(), dec.size, 100 * (1 - dec.mean())))
    print(dec.astype(int))

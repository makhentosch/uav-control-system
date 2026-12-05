"""Методы ИИ №1 и №3: регрессия, SVM, Decision Tree, Random Forest, XGBoost (scikit-learn / xgboost)."""
import numpy as np
from sklearn.linear_model import LinearRegression
from sklearn.preprocessing import PolynomialFeatures, StandardScaler
from sklearn.pipeline import make_pipeline
from sklearn.svm import LinearSVC
from sklearn.tree import DecisionTreeClassifier
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import train_test_split
from sklearn.metrics import mean_squared_error, r2_score, accuracy_score, f1_score, confusion_matrix
from xgboost import XGBClassifier

rng = np.random.default_rng(101)

# --- 1а. Регрессия: мощность БПЛА от скорости ---
v = rng.uniform(1, 16, 90)
p = 165 - 6 * v + 0.85 * v ** 2 + rng.normal(0, 6, v.size)
v_tr, v_te, p_tr, p_te = train_test_split(v[:, None], p, test_size=0.3, random_state=7)
for deg in (1, 2, 3, 8):
    m = make_pipeline(PolynomialFeatures(deg), LinearRegression()).fit(v_tr, p_tr)
    print(f"полином {deg}: RMSE тест {mean_squared_error(p_te, m.predict(v_te)) ** .5:6.2f} Вт, R² {r2_score(p_te, m.predict(v_te)):.3f}")
quad = make_pipeline(PolynomialFeatures(2), LinearRegression()).fit(v_tr, p_tr)
grid = np.linspace(1, 16, 301)[:, None]
energy_per_km = quad.predict(grid) / grid[:, 0] * 1000 / 3600
print("оптимальная скорость по энергии на км: %.1f м/с" % grid[np.argmin(energy_per_km), 0])

# --- 1б. SVM: стресс / норма по NDVI и температуре полога ---
n = 220
stress = rng.random(n) < 0.45
X = np.where(stress[:, None], np.c_[rng.normal(.52, .09, n), rng.normal(28, 1.8, n)], np.c_[rng.normal(.74, .06, n), rng.normal(24.5, 1.4, n)])
X_tr, X_te, y_tr, y_te = train_test_split(X, stress.astype(int), test_size=0.3, random_state=8)
svm = make_pipeline(StandardScaler(), LinearSVC(C=1.0)).fit(X_tr, y_tr)
print("SVM точность: %.3f" % accuracy_score(y_te, svm.predict(X_te)))

# --- 3. Деревья решений на спектрах Sentinel-2 ---
SPEC = np.array([[.06, .05, .03, .02, .01], [.10, .13, .17, .24, .30], [.03, .07, .04, .40, .20],
                 [.05, .09, .09, .27, .25], [.02, .05, .03, .30, .14], [.14, .15, .16, .20, .22]])
NAMES = ["вода", "почва", "посевы здоровые", "посевы стресс", "лесополоса", "застройка"]
Xs, ys = [], []
for c in range(6):
    for _ in range(300):
        s = SPEC[c] * (1 + rng.normal(0, .12)) + rng.normal(0, .015, 5)
        if rng.random() < .18:                              # смешанные пиксели
            a = rng.random() * .4
            s = s * (1 - a) + SPEC[rng.integers(6)] * a
        s = np.clip(s, 1e-3, None)
        Xs.append(np.r_[s, (s[3] - s[2]) / (s[3] + s[2]), (s[1] - s[3]) / (s[1] + s[3])])
        ys.append(c)
Xs, ys = np.array(Xs), np.array(ys)
X_tr, X_te, y_tr, y_te = train_test_split(Xs, ys, test_size=0.3, random_state=9, stratify=ys)
models = {
    "Decision Tree": DecisionTreeClassifier(max_depth=6, random_state=0),
    "Random Forest": RandomForestClassifier(n_estimators=200, random_state=0),
    "XGBoost": XGBClassifier(n_estimators=150, max_depth=3, learning_rate=0.3, reg_lambda=1.0),
}
for name, m in models.items():
    m.fit(X_tr, y_tr)
    yp = m.predict(X_te)
    print(f"{name:>14}: точность {accuracy_score(y_te, yp):.3f}, F1 {f1_score(y_te, yp, average='macro'):.3f}")
print(confusion_matrix(y_te, models["Random Forest"].predict(X_te)))
for d in range(1, 15):                                        # подбор оптимальной глубины
    acc = accuracy_score(y_te, DecisionTreeClassifier(max_depth=d, random_state=0).fit(X_tr, y_tr).predict(X_te))
    print(f"глубина {d:>2}: {acc:.3f}")

"""Методы ИИ №2 и №5: CNN–LSTM (Keras) для прогноза NDVI и гибрид CNN–LSTM + EKF (filterpy)."""
import numpy as np
import tensorflow as tf
from filterpy.kalman import KalmanFilter

WIN, HOR = 21, 7


def cnn_lstm(seq_len, n_feat, n_out, filters=16, units=24):
    model = tf.keras.Sequential([
        tf.keras.layers.Input((seq_len, n_feat)),
        tf.keras.layers.Conv1D(filters, 3, padding="same", activation="relu"),
        tf.keras.layers.Conv1D(filters, 3, padding="same", activation="relu"),
        tf.keras.layers.LSTM(units),
        tf.keras.layers.Dense(16, activation="relu"),
        tf.keras.layers.Dense(n_out),
    ])
    model.compile(optimizer=tf.keras.optimizers.Adam(5e-3), loss="mse")
    return model


def season(seed, days=150):
    """Суточный NDVI пшеницы: двойная логистика сезона + влияние засухи (модель влагозапаса)."""
    r = np.random.default_rng(seed)
    shift, amp, m, acc = (r.random() - .5) * 12, .62 + r.random() * .16, .6, 0.0
    nd, T, R = [], [], []
    for d in range(days):
        t = 13 + 11 * np.sin(np.pi * (d + 10) / 170) + r.normal(0, 2.2)
        rain = -np.log(1 - r.random()) * 7 if r.random() < .16 else 0
        m = np.clip(m * .94 + rain / 28 - max(0, t - 20) * .004, 0, 1)
        s = np.clip((.35 - m) / .35, 0, 1)
        pot = .15 + amp * (1 / (1 + np.exp(-(d - 35 - shift) / 7)) - 1 / (1 + np.exp(-(d - 118 - shift) / 9)))
        acc = acc * .93 + .018 * s * (1 if pot > .3 else .2)
        nd.append(np.clip(pot - acc + r.normal(0, .012), .05, .95)); T.append(t); R.append(rain)
    return np.array(nd), np.array(T), np.array(R)


def windows(nd, T, R):
    f = np.c_[nd, (T - 20) / 10, R / 10]
    X = np.stack([f[t - WIN:t] for t in range(WIN, len(nd) - HOR + 1)])
    Y = np.stack([nd[t:t + HOR] for t in range(WIN, len(nd) - HOR + 1)])
    return X, Y


def ndvi_forecast_demo():
    data = [windows(*season(300 + k)) for k in range(6)]
    X = np.concatenate([d[0] for d in data[:5]]); Y = np.concatenate([d[1] for d in data[:5]])
    model = cnn_lstm(WIN, 3, HOR)
    model.fit(X, Y, epochs=40, batch_size=32, validation_split=.15, verbose=0)
    Xt, Yt = data[5]
    mae_nn = np.abs(model.predict(Xt, verbose=0) - Yt).mean()
    mae_persist = np.abs(Xt[:, -1:, 0] - Yt).mean()
    print(f"CNN–LSTM MAE {mae_nn:.4f}, инерционный прогноз MAE {mae_persist:.4f}")


def hybrid_ekf(gps, nn_vel, nn_sigma, dt=0.5, gps_sigma=2.5, q=4.0):
    """EKF с моделью постоянной скорости; скорость от CNN–LSTM (по бортовым датчикам) — псевдоизмерение."""
    kf = KalmanFilter(dim_x=4, dim_z=2)
    kf.F = np.array([[1, 0, dt, 0], [0, 1, 0, dt], [0, 0, 1, 0], [0, 0, 0, 1]])
    G = np.array([[dt ** 2 / 2, 0], [0, dt ** 2 / 2], [dt, 0], [0, dt]])
    kf.Q = G @ G.T * q
    kf.x = np.r_[gps[0], 0, 0]
    kf.P *= 10
    H_pos = np.array([[1, 0, 0, 0], [0, 1, 0, 0]])
    H_vel = np.array([[0, 0, 1, 0], [0, 0, 0, 1]])
    out = []
    for k, z in enumerate(gps):
        kf.predict()
        kf.update(z, R=np.eye(2) * gps_sigma ** 2, H=H_pos)
        if k < len(nn_vel):
            kf.update(nn_vel[k], R=np.eye(2) * nn_sigma ** 2, H=H_vel)
        out.append(kf.x[:2].copy())
    return np.array(out)


if __name__ == "__main__":
    ndvi_forecast_demo()

"""Этап 7. Принятие решений по блок-схеме (рисунок 2).
Запуск потока -> кадр -> detect -> аномалии текстуры -> GPS -> сообщение / управление объектом ->
CNN–LSTM–EKF -> решение ИИ (Мамдани) -> адаптивное управление БПЛА -> обратная связь."""
import json
import time
import cv2
import numpy as np
import skfuzzy as fuzz
from skfuzzy import control as ctrl

STREAM_URL = "rtsp://192.168.144.25:8554/main"
DANGER = {"person": 0.9, "cow": 0.75, "tractor": 0.55, "car": 0.6, "tree": 0.3, "power_pole": 0.3}


def check_texture_anomalies(frame, block=40, exg_thr=0.19):
    """Индекс избыточной зелени ExG = (2G − R − B)/(R + G + B); низкий ExG — стресс или голая почва."""
    f = frame.astype(np.float32)
    b, g, r = f[..., 0], f[..., 1], f[..., 2]
    exg = (2 * g - r - b) / (r + g + b + 1)
    h, w = exg.shape
    blocks = [(x, y) for y in range(0, h - block + 1, block) for x in range(0, w - block + 1, block)
              if exg[y:y + block, x:x + block].mean() < exg_thr]
    return blocks, len(blocks) / ((h // block) * (w // block))


def get_gps_coords(vehicle=None):
    """В реальной системе — MAVLink GLOBAL_POSITION_INT; здесь — заглушка."""
    if vehicle is not None:
        msg = vehicle.recv_match(type="GLOBAL_POSITION_INT", blocking=True)
        return msg.lat / 1e7, msg.lon / 1e7, msg.relative_alt / 1000
    return 51.6650, 71.0050, 40.0


def build_fuzzy():
    dist = ctrl.Antecedent(np.arange(0, 60.1, 0.5), "dist")
    danger = ctrl.Antecedent(np.arange(0, 1.01, 0.01), "danger")
    anom = ctrl.Antecedent(np.arange(0, 100.1, 1), "anom")
    out = ctrl.Consequent(np.arange(0, 100.1, 1), "intervention")    # дефаззификация — центроид
    dist["near"], dist["mid"], dist["far"] = fuzz.trapmf(dist.universe, [0, 0, 5, 10]), fuzz.trimf(dist.universe, [6, 14, 24]), fuzz.trapmf(dist.universe, [18, 28, 60, 60])
    danger["low"], danger["mid"], danger["high"] = fuzz.trapmf(danger.universe, [0, 0, .25, .45]), fuzz.trimf(danger.universe, [.3, .55, .8]), fuzz.trapmf(danger.universe, [.65, .85, 1, 1])
    anom["none"], anom["mod"], anom["strong"] = fuzz.trapmf(anom.universe, [0, 0, 5, 12]), fuzz.trimf(anom.universe, [6, 18, 32]), fuzz.trapmf(anom.universe, [24, 40, 100, 100])
    out["none"], out["corr"] = fuzz.trapmf(out.universe, [0, 0, 8, 22]), fuzz.trimf(out.universe, [12, 35, 55])
    out["man"], out["stop"] = fuzz.trimf(out.universe, [45, 65, 85]), fuzz.trapmf(out.universe, [75, 90, 100, 100])
    rules = [ctrl.Rule(dist["near"] & danger["high"], out["stop"]), ctrl.Rule(dist["near"] & danger["mid"], out["man"]),
             ctrl.Rule(dist["near"] & danger["low"], out["corr"]), ctrl.Rule(dist["mid"] & danger["high"], out["man"]),
             ctrl.Rule(dist["mid"] & (danger["mid"] | danger["low"]), out["corr"]), ctrl.Rule(anom["strong"], out["man"]),
             ctrl.Rule(anom["mod"], out["corr"]), ctrl.Rule(dist["far"] & anom["none"], out["none"])]
    return ctrl.ControlSystemSimulation(ctrl.ControlSystem(rules))


def main(detect, tracker, cnn_lstm_ekf, uav, send_message):
    fuzzy = build_fuzzy()
    cap = cv2.VideoCapture(STREAM_URL)                       # Запуск потока с камеры
    adapt_k, last = 1.0, None
    while True:
        ok, frame = cap.read()                               # Получение кадра с камеры
        if not ok:                                           # Если кадр не получен?
            continue
        objects = detect(frame)                              # Обнаружение объектов (detect)
        blocks, anomaly = check_texture_anomalies(frame)     # Проверка аномалий текстуры
        lat, lon, alt = get_gps_coords()                     # Получение координат GPS
        if not objects and anomaly < 0.12:                   # Обнаружены объекты или аномалии? — Нет
            continue
        msg = {"t": time.time(), "lat": lat, "lon": lon,     # Формирование сообщения
               "objects": [o["class"] for o in objects], "anomaly_pct": round(anomaly * 100, 1)}
        if not objects:                                      # если нет объекта
            send_message(json.dumps(msg))                    # Отправка сообщения
            continue
        tracks = tracker.update(objects)                     # Управление объектом
        worst = None
        for tr in tracks:                                    # Анализ CNN–LSTM–EKF
            future = cnn_lstm_ekf.predict(tr, horizon_s=3.0)
            d_min = min(np.hypot(*(p - uav.predicted_position(k))) for k, p in enumerate(future))
            fuzzy.input["dist"], fuzzy.input["danger"], fuzzy.input["anom"] = min(d_min, 60), DANGER.get(tr.cls, 0.5), anomaly * 100
            fuzzy.compute()                                  # Принятие решений на основе ИИ
            if worst is None or fuzzy.output["intervention"] > worst[0]:
                worst = (fuzzy.output["intervention"], tr, d_min)
        level = min(100.0, worst[0] * adapt_k)
        uav.apply(speed=uav.v_base * (1 - 0.6 * level / 100), avoid=worst[1] if level > 60 else None)  # Адаптивное управление БПЛА
        if last is not None and last[0] == worst[1].id:      # Обратная связь
            adapt_k = max(1.0, adapt_k * 0.9) if worst[2] >= last[1] else min(1.6, adapt_k * 1.2)
        last = (worst[1].id, worst[2])                       # Адаптивное управление (коэффициент на следующий кадр)
        if anomaly >= 0.12:
            send_message(json.dumps(msg))


if __name__ == "__main__":
    sim = build_fuzzy()
    for d, k, a in [(4, 0.9, 0), (15, 0.55, 10), (40, 0.3, 35)]:
        sim.input["dist"], sim.input["danger"], sim.input["anom"] = d, k, a
        sim.compute()
        print(f"dist={d:>3} м, danger={k}, anomaly={a}% -> вмешательство {sim.output['intervention']:.1f}")

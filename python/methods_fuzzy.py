"""Метод ИИ №4: нечёткая система Мамдани для оценки риска полёта (scikit-fuzzy)."""
import numpy as np
import skfuzzy as fuzz
from skfuzzy import control as ctrl

wind = ctrl.Antecedent(np.arange(0, 20.01, 0.1), "wind")
bat = ctrl.Antecedent(np.arange(0, 100.1, 1), "battery")
vis = ctrl.Antecedent(np.arange(0, 10.01, 0.1), "visibility")
risk = ctrl.Consequent(np.arange(0, 100.1, 1), "risk", defuzzify_method="centroid")

wind["слабый"] = fuzz.trapmf(wind.universe, [0, 0, 4, 7])
wind["умеренный"] = fuzz.trimf(wind.universe, [5, 9, 13])
wind["сильный"] = fuzz.trapmf(wind.universe, [11, 15, 20, 20])
bat["низкий"] = fuzz.trapmf(bat.universe, [0, 0, 20, 35])
bat["средний"] = fuzz.trimf(bat.universe, [25, 50, 75])
bat["высокий"] = fuzz.trapmf(bat.universe, [60, 80, 100, 100])
vis["плохая"] = fuzz.trapmf(vis.universe, [0, 0, 1, 3])
vis["средняя"] = fuzz.trimf(vis.universe, [2, 4.5, 7])
vis["хорошая"] = fuzz.trapmf(vis.universe, [5.5, 8, 10, 10])
risk["низкий"] = fuzz.trapmf(risk.universe, [0, 0, 15, 35])
risk["средний"] = fuzz.trimf(risk.universe, [25, 50, 75])
risk["высокий"] = fuzz.trapmf(risk.universe, [65, 85, 100, 100])

rules = [
    ctrl.Rule(wind["сильный"] | bat["низкий"] | vis["плохая"], risk["высокий"]),
    ctrl.Rule(wind["умеренный"] & bat["средний"], risk["средний"]),
    ctrl.Rule(wind["умеренный"] & bat["высокий"], risk["средний"]),
    ctrl.Rule(vis["средняя"] & wind["умеренный"], risk["средний"]),
    ctrl.Rule(wind["слабый"] & bat["средний"], risk["низкий"]),
    ctrl.Rule(wind["слабый"] & bat["высокий"] & (vis["хорошая"] | vis["средняя"]), risk["низкий"]),
]
system = ctrl.ControlSystemSimulation(ctrl.ControlSystem(rules))


def decide(w, b, v):
    system.input["wind"], system.input["battery"], system.input["visibility"] = w, b, v
    system.compute()
    r = system.output["risk"]
    verdict = "разрешён" if r < 35 else "с ограничениями" if r < 65 else "запрещён"
    return r, verdict


if __name__ == "__main__":
    for w, b, v in [(3, 90, 9), (9, 45, 6), (14, 80, 8), (5, 25, 9)]:
        r, verdict = decide(w, b, v)
        print(f"ветер {w:>4} м/с, заряд {b:>3}%, видимость {v:>2} км -> риск {r:5.1f}, полёт {verdict}")

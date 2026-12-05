# Эталонный код на Python

Скрипты повторяют алгоритмы веб-приложения на стандартных библиотеках. Их можно запускать на бортовом компьютере или наземной станции.

| Файл | Этап / метод | Библиотеки |
|---|---|---|
| `stage1_preprocess.py` | Этап 1: фильтрация кадров, нормализация, коррекция GPS | OpenCV, FilterPy |
| `stage2_trajectory.py` | Этап 2: A*, 2-opt, круг, «восьмёрка», покрытие поля | NumPy |
| `stage3_control.py` | Этап 3: PID и обучение PPO | Gymnasium, Stable-Baselines3 |
| `stage4_yolov8.py` | Этап 4: YOLOv8, пиксели → GPS | Ultralytics, OpenCV |
| `stage5_slam.py` | Этап 5: EKF-SLAM, карта занятости | NumPy |
| `stage6_coords.py` | Этап 6: WGS-84 → ECEF → ENU, UTM, DGPS | NumPy, pyproj |
| `stage7_decision.py` | Этап 7: алгоритм по блок-схеме, нечёткий вывод | OpenCV, scikit-fuzzy |
| `ndvi_shooting.py` | NDVI, классификация фитостресса, момент съёмки | scikit-learn, SciPy |
| `methods_ml.py` | Методы №1 и №3: регрессия, SVM, DT, RF, XGBoost | scikit-learn, XGBoost |
| `methods_cnn_lstm_ekf.py` | Методы №2 и №5: CNN–LSTM, гибрид с EKF | TensorFlow, FilterPy |
| `methods_fuzzy.py` | Метод №4: система Мамдани | scikit-fuzzy |

Установка: `pip install -r requirements.txt`.

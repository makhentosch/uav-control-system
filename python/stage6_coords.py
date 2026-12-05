"""Этап 6. Преобразование координат WGS-84 -> ECEF -> ENU, UTM (проверка через pyproj), DGPS."""
import numpy as np

A, F = 6378137.0, 1 / 298.257223563
E2 = F * (2 - F)


def geodetic_to_ecef(lat, lon, h):
    p, l = np.radians(lat), np.radians(lon)
    n = A / np.sqrt(1 - E2 * np.sin(p) ** 2)
    return np.array([(n + h) * np.cos(p) * np.cos(l), (n + h) * np.cos(p) * np.sin(l), (n * (1 - E2) + h) * np.sin(p)])


def ecef_to_enu(xyz, lat0, lon0, h0):
    p, l = np.radians(lat0), np.radians(lon0)
    R = np.array([[-np.sin(l), np.cos(l), 0],
                  [-np.sin(p) * np.cos(l), -np.sin(p) * np.sin(l), np.cos(p)],
                  [np.cos(p) * np.cos(l), np.cos(p) * np.sin(l), np.sin(p)]])
    return R @ (xyz - geodetic_to_ecef(lat0, lon0, h0))


def dgps_correct(rover, base_measured, base_true):
    """Дифференциальная поправка: ошибка базы, измеренная в известной точке, вычитается из ровера."""
    return rover - (base_measured - base_true)


if __name__ == "__main__":
    lat0, lon0, h0 = 51.6650, 71.0050, 398.0          # центр опытного поля
    lat, lon, h = 51.6682, 71.0113, 438.0             # точка БПЛА
    xyz = geodetic_to_ecef(lat, lon, h)
    print("ECEF:", xyz.round(3))
    print("ENU :", ecef_to_enu(xyz, lat0, lon0, h0).round(3))
    try:
        from pyproj import Transformer
        utm = Transformer.from_crs("EPSG:4326", "EPSG:32642", always_xy=True)   # UTM 42N
        print("UTM 42N: E=%.2f N=%.2f" % utm.transform(lon, lat))
        enu = Transformer.from_crs("EPSG:4979", "EPSG:4978", always_xy=True)
        print("ECEF (pyproj):", np.round(enu.transform(lon, lat, h), 3))
    except ImportError:
        print("pyproj не установлен")

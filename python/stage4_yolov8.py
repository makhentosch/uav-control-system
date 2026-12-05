"""Этап 4. Обнаружение объектов YOLOv8 и пересчёт пикселей в GPS-координаты."""
import math
import cv2
from ultralytics import YOLO

WGS_A, WGS_E2 = 6378137.0, 6.69437999014e-3
OBSTACLE_CLASSES = {"tree", "power_pole"}


def pixel_to_gps(u, v, img_w, img_h, lat0, lon0, alt_m, heading_deg, hfov_deg=84.0):
    """Надирная камера: смещение центра рамки от центра кадра -> восток/север -> широта/долгота."""
    gsd = 2 * alt_m * math.tan(math.radians(hfov_deg / 2)) / img_w        # м/пиксель
    dx, dy = (u - img_w / 2) * gsd, (img_h / 2 - v) * gsd
    psi = math.radians(heading_deg)
    east = dx * math.cos(psi) + dy * math.sin(psi)
    north = -dx * math.sin(psi) + dy * math.cos(psi)
    s = math.sin(math.radians(lat0))
    m_radius = WGS_A * (1 - WGS_E2) / (1 - WGS_E2 * s * s) ** 1.5           # меридиональный радиус
    n_radius = WGS_A / math.sqrt(1 - WGS_E2 * s * s)                         # радиус первого вертикала
    return lat0 + math.degrees(north / m_radius), lon0 + math.degrees(east / (n_radius * math.cos(math.radians(lat0))))


def train():
    """Дообучение YOLOv8n на VisDrone + снимках поля (field.yaml описывает пути и классы)."""
    model = YOLO("yolov8n.pt")
    model.train(data="field.yaml", imgsz=960, epochs=100, batch=16, mosaic=1.0, degrees=10, fliplr=0.5)
    return model


def detect(model, frame, lat, lon, alt, heading, conf=0.45, iou=0.5):
    res = model.predict(frame, conf=conf, iou=iou, verbose=False)[0]      # NMS внутри predict
    h, w = frame.shape[:2]
    out = []
    for box in res.boxes:
        x1, y1, x2, y2 = box.xyxy[0].tolist()
        cls = res.names[int(box.cls)]
        glat, glon = pixel_to_gps((x1 + x2) / 2, (y1 + y2) / 2, w, h, lat, lon, alt, heading)
        out.append({"class": cls, "conf": float(box.conf), "bbox": [x1, y1, x2, y2],
                    "lat": glat, "lon": glon, "obstacle": cls in OBSTACLE_CLASSES})
    return out


if __name__ == "__main__":
    model = YOLO("yolov8n.pt")
    frame = cv2.imread("frame_0001.jpg")
    if frame is None:
        raise SystemExit("Положите кадр frame_0001.jpg рядом со скриптом")
    for d in detect(model, frame, lat=51.6650, lon=71.0050, alt=40, heading=30):
        print(f"{d['class']:>12} {d['conf']:.2f}  {d['lat']:.6f}, {d['lon']:.6f}  {'ПРЕПЯТСТВИЕ' if d['obstacle'] else ''}")

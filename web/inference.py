
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image


# Пути и параметры модели
BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = BASE_DIR / "models" / "facedetector_v2_fp32.onnx"

IMAGE_SIZE = 320
GRID_SIZE = 20

CONFIDENCE_THRESHOLD = 0.99
NMS_THRESHOLD = 0.1


class FaceDetector:
    def __init__(self):
        if not MODEL_PATH.exists():
            raise FileNotFoundError(
                f"Модель не найдена: {MODEL_PATH}"
            )

        self.session = ort.InferenceSession(
            str(MODEL_PATH),
            providers=["CPUExecutionProvider"]
        )

        self.input_name = self.session.get_inputs()[0].name
        self.output_name = self.session.get_outputs()[0].name

        print("ONNX-модель успешно загружена")
        print("Вход модели:", self.session.get_inputs()[0].shape)
        print("Выход модели:", self.session.get_outputs()[0].shape)

    @staticmethod
    def sigmoid(x):
        x = np.clip(x, -50, 50)
        return 1.0 / (1.0 + np.exp(-x))

    @staticmethod
    def calculate_iou(box1, box2):
        x1 = max(box1[0], box2[0])
        y1 = max(box1[1], box2[1])
        x2 = min(box1[2], box2[2])
        y2 = min(box1[3], box2[3])

        intersection = max(0, x2 - x1) * max(0, y2 - y1)

        area1 = max(0, box1[2] - box1[0]) * max(
            0, box1[3] - box1[1]
        )
        area2 = max(0, box2[2] - box2[0]) * max(
            0, box2[3] - box2[1]
        )

        union = area1 + area2 - intersection

        if union <= 0:
            return 0.0

        return intersection / union

    def apply_nms(self, boxes, scores):
        if len(boxes) == 0:
            return []

        order = np.argsort(scores)[::-1]
        selected = []

        while len(order) > 0:
            current = order[0]
            selected.append(current)

            remaining = []

            for index in order[1:]:
                iou = self.calculate_iou(
                    boxes[current],
                    boxes[index]
                )

                if iou <= NMS_THRESHOLD:
                    remaining.append(index)

            order = np.array(remaining, dtype=np.int64)

        return selected

    def preprocess(self, image):
        original_width, original_height = image.size

        resized = image.resize(
            (IMAGE_SIZE, IMAGE_SIZE),
            Image.Resampling.BILINEAR
        )

        image_array = np.asarray(
            resized,
            dtype=np.float32
        ) / 255.0

        image_array = np.transpose(
            image_array,
            (2, 0, 1)
        )

        image_array = np.expand_dims(
            image_array,
            axis=0
        )

        return (
            image_array.astype(np.float32),
            original_width,
            original_height
        )

    def decode_predictions(
        self,
        predictions,
        original_width,
        original_height
    ):
        predictions = np.asarray(predictions)

        # Ожидаемый формат: [1, 20, 20, 5]
        if predictions.ndim == 4:
            predictions = predictions[0]

        if predictions.shape != (GRID_SIZE, GRID_SIZE, 5):
            raise ValueError(
                f"Неожиданный формат выхода модели: "
                f"{predictions.shape}"
            )

        predictions = self.sigmoid(predictions)

        boxes = []
        scores = []

        for grid_y in range(GRID_SIZE):
            for grid_x in range(GRID_SIZE):

                objectness = float(
                    predictions[grid_y, grid_x, 0]
                )

                if objectness < CONFIDENCE_THRESHOLD:
                    continue

                local_x = float(
                    predictions[grid_y, grid_x, 1]
                )
                local_y = float(
                    predictions[grid_y, grid_x, 2]
                )
                width = float(
                    predictions[grid_y, grid_x, 3]
                )
                height = float(
                    predictions[grid_y, grid_x, 4]
                )

                center_x = (
                    grid_x + local_x
                ) / GRID_SIZE

                center_y = (
                    grid_y + local_y
                ) / GRID_SIZE

                x1 = max(0.0, center_x - width / 2)
                y1 = max(0.0, center_y - height / 2)
                x2 = min(1.0, center_x + width / 2)
                y2 = min(1.0, center_y + height / 2)

                if x2 <= x1 or y2 <= y1:
                    continue

                # Переводим координаты в размеры исходного изображения
                box = [
                    x1 * original_width,
                    y1 * original_height,
                    x2 * original_width,
                    y2 * original_height
                ]

                boxes.append(box)
                scores.append(objectness)

        selected_indices = self.apply_nms(
            boxes,
            scores
        )

        results = []

        for index in selected_indices:
            box = boxes[index]

            results.append({
                "x1": round(float(box[0]), 2),
                "y1": round(float(box[1]), 2),
                "x2": round(float(box[2]), 2),
                "y2": round(float(box[3]), 2),
                "confidence": round(float(scores[index]), 4)
            })

        return results

    def detect(self, image):
        start_time = time.perf_counter()

        image = image.convert("RGB")

        input_tensor, width, height = self.preprocess(image)

        outputs = self.session.run(
            [self.output_name],
            {self.input_name: input_tensor}
        )

        predictions = outputs[0]

        boxes = self.decode_predictions(
            predictions,
            width,
            height
        )

        inference_time = (
            time.perf_counter() - start_time
        ) * 1000

        return {
            "boxes": boxes,
            "faces_count": len(boxes),
            "inference_time": round(inference_time, 2),
            "image_width": width,
            "image_height": height
        }


# Создаём один экземпляр модели при запуске приложения
detector = FaceDetector()

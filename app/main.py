from __future__ import annotations

import json
import random
import re
import shutil
import uuid
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
UNLABELED = ROOT / "dataset" / "unlabeled"
LABELED_IMAGES = ROOT / "dataset" / "labeled" / "images"
LABELED_LABELS = ROOT / "dataset" / "labeled" / "labels"
DRAFTS = ROOT / "annotation" / "drafts"

ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png"}
SAFE_NAME = re.compile(r"^[A-Za-z0-9._ -]+$")

for folder in (UNLABELED, LABELED_IMAGES, LABELED_LABELS, DRAFTS):
    folder.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="Face Annotation App")
app.mount("/static", StaticFiles(directory=ROOT / "app" / "static"), name="static")


class Box(BaseModel):
    x_min: float = Field(ge=0)
    y_min: float = Field(ge=0)
    x_max: float = Field(gt=0)
    y_max: float = Field(gt=0)


class DraftRequest(BaseModel):
    image: str
    boxes: list[Box]


class SaveRequest(BaseModel):
    image: str
    boxes: list[Box]


def safe_image_path(name: str) -> Path:
    if not SAFE_NAME.fullmatch(name):
        raise HTTPException(status_code=400, detail="Недопустимое имя файла")
    path = UNLABELED / name
    if path.suffix.lower() not in ALLOWED_EXTENSIONS or not path.is_file():
        raise HTTPException(status_code=404, detail="Фотография не найдена")
    return path


def get_image_size(path: Path) -> tuple[int, int]:
    try:
        with Image.open(path) as image:
            return image.size
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Не удалось открыть изображение") from exc


def list_unlabeled() -> list[str]:
    return sorted(
        p.name for p in UNLABELED.iterdir()
        if p.is_file() and p.suffix.lower() in ALLOWED_EXTENSIONS
    )


def draft_path(name: str) -> Path:
    # Use a filesystem-safe stable identifier without accepting a path from the client.
    return DRAFTS / f"{Path(name).name}.json"


def validate_boxes(boxes: list[Box], width: int, height: int) -> list[dict[str, float]]:
    clean = []
    for box in boxes:
        x1 = max(0.0, min(float(box.x_min), float(width)))
        y1 = max(0.0, min(float(box.y_min), float(height)))
        x2 = max(0.0, min(float(box.x_max), float(width)))
        y2 = max(0.0, min(float(box.y_max), float(height)))
        if x2 - x1 < 2 or y2 - y1 < 2:
            continue
        clean.append({"x_min": x1, "y_min": y1, "x_max": x2, "y_max": y2})
    return clean


def read_draft(name: str, width: int, height: int) -> list[dict[str, float]]:
    path = draft_path(name)
    if not path.exists():
        return []
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        return validate_boxes([Box(**item) for item in payload.get("boxes", [])], width, height)
    except Exception:
        # A damaged draft must not prevent the user from annotating the image.
        return []


def write_yolo_label(image_name: str, boxes: list[dict[str, float]], width: int, height: int) -> str:
    lines = []
    for box in boxes:
        x1, y1, x2, y2 = box["x_min"], box["y_min"], box["x_max"], box["y_max"]
        xc = ((x1 + x2) / 2) / width
        yc = ((y1 + y2) / 2) / height
        bw = (x2 - x1) / width
        bh = (y2 - y1) / height
        lines.append(f"0 {xc:.10f} {yc:.10f} {bw:.10f} {bh:.10f}")
    return "\n".join(lines) + ("\n" if lines else "")


@app.get("/")
def index():
    return FileResponse(ROOT / "app" / "templates" / "index.html")


@app.get("/api/stats")
def stats() -> dict[str, int]:
    return {
        "unlabeled": len(list_unlabeled()),
        "labeled": sum(
            1 for p in LABELED_IMAGES.iterdir()
            if p.is_file() and p.suffix.lower() in ALLOWED_EXTENSIONS
        ),
    }


@app.get("/api/next")
def next_image(exclude: str | None = None) -> dict[str, Any]:
    names = list_unlabeled()
    if exclude:
        names = [name for name in names if name != exclude]
    if not names:
        raise HTTPException(status_code=404, detail="Неразмеченных фотографий больше нет")
    name = random.choice(names)
    path = safe_image_path(name)
    width, height = get_image_size(path)
    boxes = read_draft(name, width, height)
    return {
        "name": name,
        "url": f"/api/image/{name}",
        "width": width,
        "height": height,
        "boxes": boxes,
    }


@app.get("/api/image/{name}")
def image_file(name: str):
    path = safe_image_path(name)
    return FileResponse(path)


@app.get("/api/open/{name}")
def open_image(name: str) -> dict[str, Any]:
    path = safe_image_path(name)
    width, height = get_image_size(path)
    return {
        "name": name,
        "url": f"/api/image/{name}",
        "width": width,
        "height": height,
        "boxes": read_draft(name, width, height),
    }


@app.put("/api/draft")
def save_draft(request: DraftRequest) -> dict[str, str]:
    path = safe_image_path(request.image)
    width, height = get_image_size(path)
    boxes = validate_boxes(request.boxes, width, height)
    target = draft_path(request.image)
    temp = target.with_suffix(".tmp")
    temp.write_text(json.dumps({"image": request.image, "boxes": boxes}, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(target)
    return {"status": "draft_saved"}


@app.post("/api/save")
def save_annotation(request: SaveRequest) -> dict[str, Any]:
    source = safe_image_path(request.image)
    width, height = get_image_size(source)
    boxes = validate_boxes(request.boxes, width, height)

    destination_image = LABELED_IMAGES / source.name
    if destination_image.exists():
        raise HTTPException(status_code=409, detail="Файл с таким именем уже есть в labeled/images")

    label_target = LABELED_LABELS / f"{source.stem}.txt"
    if label_target.exists():
        raise HTTPException(status_code=409, detail="Файл разметки с таким именем уже существует")

    label_text = write_yolo_label(source.name, boxes, width, height)
    temp_label = label_target.with_suffix(".tmp")
    temp_label.write_text(label_text, encoding="utf-8")

    try:
        shutil.move(str(source), str(destination_image))
        temp_label.replace(label_target)
        draft_path(request.image).unlink(missing_ok=True)
    except Exception:
        # Best-effort rollback if saving the pair fails.
        if destination_image.exists() and not source.exists():
            shutil.move(str(destination_image), str(source))
        temp_label.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail="Не удалось сохранить разметку")

    return {"status": "saved", "image": request.image, "boxes": len(boxes)}


@app.get("/api/draft/{name}")
def get_draft(name: str):
    path = safe_image_path(name)
    width, height = get_image_size(path)
    return {"boxes": read_draft(name, width, height)}

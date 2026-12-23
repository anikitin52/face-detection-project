
from pathlib import Path
from io import BytesIO

from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.requests import Request
from PIL import Image, UnidentifiedImageError, ImageOps

from web.inference import detector


BASE_DIR = Path(__file__).resolve().parent

app = FastAPI(
    title="Face Detection",
    description="Детектирование лиц с помощью собственной ONNX-модели"
)

app.mount(
    "/static",
    StaticFiles(directory=BASE_DIR / "static"),
    name="static"
)

templates = Jinja2Templates(
    directory=BASE_DIR / "templates"
)


@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    return templates.TemplateResponse(
        "index.html",
        {"request": request}
    )


@app.post("/detect")
async def detect_faces(file: UploadFile = File(...)):
    allowed_extensions = {".jpg", ".jpeg", ".png"}

    extension = Path(file.filename or "").suffix.lower()

    if extension not in allowed_extensions:
        raise HTTPException(
            status_code=400,
            detail="Поддерживаются только JPG, JPEG и PNG"
        )

    contents = await file.read()

    if not contents:
        raise HTTPException(
            status_code=400,
            detail="Файл пустой"
        )

    try:
        image = Image.open(BytesIO(contents))
        image = ImageOps.exif_transpose(image).convert("RGB")
        image.load()

    except (UnidentifiedImageError, OSError):
        raise HTTPException(
            status_code=400,
            detail="Не удалось прочитать изображение"
        )

    if image.width > 10000 or image.height > 10000:
        raise HTTPException(
            status_code=400,
            detail="Изображение слишком большое"
        )

    try:
        result = detector.detect(image)

    except Exception as error:
        print("Ошибка детектирования:", error)

        raise HTTPException(
            status_code=500,
            detail="Ошибка при обработке изображения"
        )

    return result

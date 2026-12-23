
const fileInput = document.getElementById("fileInput");
const uploadArea = document.getElementById("uploadArea");
const uploadContent = document.getElementById("uploadContent");

const previewContainer = document.getElementById("previewContainer");
const previewImage = document.getElementById("previewImage");

const selectButton = document.getElementById("selectButton");
const removeButton = document.getElementById("removeButton");
const detectButton = document.getElementById("detectButton");
const clearButton = document.getElementById("clearButton");

const fileInfo = document.getElementById("fileInfo");
const fileName = document.getElementById("fileName");
const fileSize = document.getElementById("fileSize");

const buttonText = document.getElementById("buttonText");
const buttonLoader = document.getElementById("buttonLoader");

const resultPlaceholder = document.getElementById("resultPlaceholder");
const resultContent = document.getElementById("resultContent");
const visualizationPanel = document.getElementById("visualizationPanel");

const facesCount = document.getElementById("facesCount");
const inferenceTime = document.getElementById("inferenceTime");
const imageDimensions = document.getElementById("imageDimensions");

const detectionsBadge = document.getElementById("detectionsBadge");
const detectionsList = document.getElementById("detectionsList");

const resultCanvas = document.getElementById("resultCanvas");

let selectedFile = null;
let previewUrl = null;
let isProcessing = false;


function formatFileSize(bytes) {
    if (bytes < 1024) {
        return `${bytes} Б`;
    }

    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} КБ`;
    }

    return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}


function resetResults() {
    resultPlaceholder.hidden = false;
    resultContent.hidden = true;
    visualizationPanel.hidden = true;

    facesCount.textContent = "0";
    inferenceTime.textContent = "0 мс";
    imageDimensions.textContent = "—";

    detectionsBadge.textContent = "0";
    detectionsList.innerHTML = "";

    const context = resultCanvas.getContext("2d");
    context.clearRect(0, 0, resultCanvas.width, resultCanvas.height);
}


function setFile(file) {
    if (!file) {
        return;
    }

    const allowedTypes = [
        "image/jpeg",
        "image/png"
    ];

    if (!allowedTypes.includes(file.type)) {
        alert("Выберите изображение в формате JPG или PNG.");
        return;
    }

    if (file.size === 0) {
        alert("Выбран пустой файл.");
        return;
    }

    if (file.size > 20 * 1024 * 1024) {
        alert("Максимальный размер изображения — 20 МБ.");
        return;
    }

    selectedFile = file;

    if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
    }

    previewUrl = URL.createObjectURL(file);

    previewImage.src = previewUrl;

    uploadContent.hidden = true;
    previewContainer.hidden = false;

    fileInfo.hidden = false;
    fileName.textContent = file.name;
    fileSize.textContent = formatFileSize(file.size);

    detectButton.disabled = false;
    clearButton.disabled = false;

    resetResults();
}


function clearFile() {
    selectedFile = null;

    if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        previewUrl = null;
    }

    previewImage.removeAttribute("src");

    fileInput.value = "";

    uploadContent.hidden = false;
    previewContainer.hidden = true;
    fileInfo.hidden = true;

    detectButton.disabled = true;
    clearButton.disabled = true;

    resetResults();
}


function setLoading(loading) {
    isProcessing = loading;

    detectButton.disabled = loading || !selectedFile;
    clearButton.disabled = loading || !selectedFile;

    buttonLoader.hidden = !loading;
    buttonText.textContent = loading
        ? "Обработка изображения..."
        : "Обнаружить лица";
}


function drawResults(image, boxes) {
    const context = resultCanvas.getContext("2d");

    const width = image.naturalWidth;
    const height = image.naturalHeight;

    resultCanvas.width = width;
    resultCanvas.height = height;

    context.drawImage(
        image,
        0,
        0,
        width,
        height
    );

    const lineWidth = Math.max(
        2,
        Math.min(width, height) * 0.004
    );

    context.lineWidth = lineWidth;
    context.strokeStyle = "#20d68a";
    context.font = `bold ${Math.max(13, width * 0.018)}px Arial`;

    boxes.forEach((box, index) => {
        const x = box.x1;
        const y = box.y1;
        const boxWidth = box.x2 - box.x1;
        const boxHeight = box.y2 - box.y1;

        context.strokeRect(
            x,
            y,
            boxWidth,
            boxHeight
        );

        const label = `Face ${index + 1} · ${(
            box.confidence * 100
        ).toFixed(1)}%`;

        const fontSize = Math.max(13, width * 0.018);
        context.font = `bold ${fontSize}px Arial`;

        const labelWidth = context.measureText(label).width + 14;
        const labelHeight = fontSize + 10;

        const labelY = Math.max(0, y - labelHeight);

        context.fillStyle = "#20d68a";
        context.fillRect(
            x,
            labelY,
            labelWidth,
            labelHeight
        );

        context.fillStyle = "#10251d";
        context.fillText(
            label,
            x + 7,
            labelY + fontSize + 1
        );
    });

    visualizationPanel.hidden = false;
}


function showStatistics(result) {
    resultPlaceholder.hidden = true;
    resultContent.hidden = false;

    facesCount.textContent = result.faces_count;
    inferenceTime.textContent = `${result.inference_time} мс`;

    imageDimensions.textContent =
        `${result.image_width} × ${result.image_height}`;

    detectionsBadge.textContent = result.faces_count;

    detectionsList.innerHTML = "";

    if (result.boxes.length === 0) {
        const message = document.createElement("div");
        message.className = "detection-item";
        message.textContent = "Лица не обнаружены";
        detectionsList.appendChild(message);
        return;
    }

    result.boxes.forEach((box, index) => {
        const item = document.createElement("div");
        item.className = "detection-item";

        const name = document.createElement("span");
        name.className = "detection-name";
        name.textContent = `Лицо ${index + 1}`;

        const confidence = document.createElement("span");
        confidence.className = "detection-confidence";
        confidence.textContent =
            `${(box.confidence * 100).toFixed(1)}%`;

        item.appendChild(name);
        item.appendChild(confidence);

        detectionsList.appendChild(item);
    });
}


async function detectFaces() {
    if (!selectedFile || isProcessing) {
        return;
    }

    const formData = new FormData();
    formData.append("file", selectedFile);

    setLoading(true);

    try {
        const response = await fetch("/detect", {
            method: "POST",
            body: formData
        });

        const result = await response.json();

        if (!response.ok) {
            throw new Error(
                result.detail || "Ошибка обработки изображения"
            );
        }

        showStatistics(result);

        await new Promise((resolve, reject) => {
            if (previewImage.complete && previewImage.naturalWidth > 0) {
                resolve();
                return;
            }

            previewImage.onload = resolve;
            previewImage.onerror = reject;
        });

        drawResults(previewImage, result.boxes);

    } catch (error) {
        alert(error.message || "Не удалось выполнить детектирование");
    } finally {
        setLoading(false);
    }
}


// Выбор файла
selectButton.addEventListener("click", () => {
    fileInput.click();
});

uploadArea.addEventListener("click", (event) => {
    if (
        event.target.closest(".remove-button") ||
        event.target.closest(".preview-container")
    ) {
        return;
    }

    if (!selectedFile) {
        fileInput.click();
    }
});

fileInput.addEventListener("change", (event) => {
    const file = event.target.files[0];

    if (file) {
        setFile(file);
    }
});


// Удаление и очистка
removeButton.addEventListener("click", (event) => {
    event.stopPropagation();
    clearFile();
});

clearButton.addEventListener("click", clearFile);


// Запуск модели
detectButton.addEventListener("click", detectFaces);


// Перетаскивание изображения
uploadArea.addEventListener("dragover", (event) => {
    event.preventDefault();
    uploadArea.classList.add("dragover");
});

uploadArea.addEventListener("dragleave", (event) => {
    if (!uploadArea.contains(event.relatedTarget)) {
        uploadArea.classList.remove("dragover");
    }
});

uploadArea.addEventListener("drop", (event) => {
    event.preventDefault();
    uploadArea.classList.remove("dragover");

    const file = event.dataTransfer.files[0];

    if (file) {
        setFile(file);
    }
});

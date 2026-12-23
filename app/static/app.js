const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");
const emptyState = document.getElementById("emptyState");
const filenameEl = document.getElementById("filename");
const remainingEl = document.getElementById("remaining");
const completedEl = document.getElementById("completed");
const draftStatus = document.getElementById("draftStatus");
const messageEl = document.getElementById("message");
const previousBtn = document.getElementById("previousBtn");
const nextBtn = document.getElementById("nextBtn");
const undoBtn = document.getElementById("undoBtn");
const deleteBtn = document.getElementById("deleteBtn");
const noFacesBtn = document.getElementById("noFacesBtn");
const saveBtn = document.getElementById("saveBtn");

let current = null;
let image = new Image();
let boxes = [];
let selected = -1;
let action = null;
let undoStack = [];
let history = [];
let draftTimer = null;
let draftDirty = false;

function showMessage(text, error=false) {
  messageEl.textContent = text;
  messageEl.classList.toggle("error", error);
}
function snapshot() {
  undoStack.push(JSON.stringify(boxes));
  if (undoStack.length > 40) undoStack.shift();
  undoBtn.disabled = false;
}
function updateButtons() {
  deleteBtn.disabled = selected < 0 || selected >= boxes.length;
  undoBtn.disabled = undoStack.length === 0;
}
function cloneBoxes() { return boxes.map(b => ({...b})); }

async function refreshStats() {
  const r = await fetch("/api/stats");
  const s = await r.json();
  remainingEl.textContent = s.unlabeled;
  completedEl.textContent = s.labeled;
}
function fitCanvas() {
  if (!current) return;
  const wrap = canvas.parentElement;
  const scale = Math.min((wrap.clientWidth - 24) / current.width, (wrap.clientHeight - 24) / current.height, 1);
  canvas.style.width = `${Math.max(1, current.width * scale)}px`;
  canvas.style.height = `${Math.max(1, current.height * scale)}px`;
  draw();
}
function draw() {
  if (!current || !image.complete) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  boxes.forEach((b, i) => {
    const x = b.x_min, y = b.y_min, w = b.x_max - b.x_min, h = b.y_max - b.y_min;
    ctx.lineWidth = Math.max(2, current.width / 700);
    ctx.strokeStyle = i === selected ? "#ffb020" : "#20d47b";
    ctx.strokeRect(x, y, w, h);
    if (i === selected) {
      const size = Math.max(8, current.width / 90);
      ctx.fillStyle = "#ffb020";
      ctx.fillRect(b.x_max - size/2, b.y_max - size/2, size, size);
    }
  });
  if (action?.type === "draw") {
    const b = action.box;
    ctx.setLineDash([7,5]);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = Math.max(2, current.width / 700);
    ctx.strokeRect(b.x_min, b.y_min, b.x_max-b.x_min, b.y_max-b.y_min);
    ctx.setLineDash([]);
  }
}
function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(current.width, (event.clientX - rect.left) * current.width / rect.width)),
    y: Math.max(0, Math.min(current.height, (event.clientY - rect.top) * current.height / rect.height))
  };
}
function hitTest(p) {
  const handleRadius = Math.max(12, current.width / 70);
  for (let i = boxes.length - 1; i >= 0; i--) {
    const b = boxes[i];
    if (Math.abs(p.x-b.x_max) <= handleRadius && Math.abs(p.y-b.y_max) <= handleRadius) return {index:i, type:"resize"};
    if (p.x >= b.x_min && p.x <= b.x_max && p.y >= b.y_min && p.y <= b.y_max) return {index:i, type:"move"};
  }
  return null;
}
canvas.addEventListener("pointerdown", event => {
  if (!current) return;
  canvas.setPointerCapture(event.pointerId);
  const p = pointerPosition(event);
  const hit = hitTest(p);
  if (hit) {
    snapshot();
    selected = hit.index;
    const b = boxes[selected];
    action = {type:hit.type, start:p, original:{...b}};
  } else {
    selected = -1;
    snapshot();
    action = {type:"draw", start:p, box:{x_min:p.x,y_min:p.y,x_max:p.x,y_max:p.y}};
  }
  updateButtons(); draw();
});
canvas.addEventListener("pointermove", event => {
  if (!action || !current) return;
  const p = pointerPosition(event);
  if (action.type === "draw") {
    action.box = {x_min:Math.min(action.start.x,p.x), y_min:Math.min(action.start.y,p.y), x_max:Math.max(action.start.x,p.x), y_max:Math.max(action.start.y,p.y)};
  } else if (action.type === "move") {
    const dx = p.x-action.start.x, dy = p.y-action.start.y, o = action.original;
    const w=o.x_max-o.x_min, h=o.y_max-o.y_min;
    const x=Math.max(0,Math.min(current.width-w,o.x_min+dx));
    const y=Math.max(0,Math.min(current.height-h,o.y_min+dy));
    boxes[selected]={x_min:x,y_min:y,x_max:x+w,y_max:y+h};
  } else if (action.type === "resize") {
    const o=action.original;
    boxes[selected]={x_min:o.x_min,y_min:o.y_min,x_max:Math.max(o.x_min+2,p.x),y_max:Math.max(o.y_min+2,p.y)};
  }
  draw();
});
function finishAction() {
  if (!action) return;
  if (action.type === "draw") {
    const b=action.box;
    if (b.x_max-b.x_min >= 3 && b.y_max-b.y_min >= 3) {
      boxes.push(b); selected=boxes.length-1;
    } else {
      undoStack.pop();
    }
  }
  action=null;
  markDirty(); updateButtons(); draw();
}
canvas.addEventListener("pointerup", finishAction);
canvas.addEventListener("pointercancel", finishAction);

function markDirty() {
  draftDirty=true;
  draftStatus.textContent="Сохранение черновика…";
  clearTimeout(draftTimer);
  draftTimer=setTimeout(saveDraft, 450);
}
async function saveDraft() {
  if (!current || !draftDirty) return;
  try {
    const response=await fetch("/api/draft",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({image:current.name,boxes})});
    if (!response.ok) throw new Error("Не удалось сохранить черновик");
    draftDirty=false;
    draftStatus.textContent="Черновик сохранён";
  } catch(e) {
    draftStatus.textContent="Ошибка сохранения черновика";
    showMessage(e.message,true);
  }
}
async function loadImage(data, addHistory=true) {
  if (current && draftDirty) await saveDraft();
  current=data;
  boxes=(data.boxes || []).map(b=>({...b}));
  selected=-1; undoStack=[]; action=null;
  filenameEl.textContent=`${data.name} (${data.width} × ${data.height})`;
  image=new Image();
  image.onload=()=>{
    canvas.width=data.width; canvas.height=data.height;
    canvas.hidden=false; emptyState.hidden=true;
    fitCanvas(); updateButtons();
  };
  image.onerror=()=>showMessage("Не удалось загрузить изображение",true);
  image.src=data.url;
  draftDirty=false;
  draftStatus.textContent="Черновик загружен";
  if (addHistory) history.push(data.name);
  previousBtn.disabled=history.length < 2;
  showMessage("");
}
async function getJson(url) {
  const r=await fetch(url);
  const data=await r.json();
  if (!r.ok) throw new Error(data.detail || "Ошибка запроса");
  return data;
}
async function loadRandom() {
  try {
    const exclude=current?.name ? `?exclude=${encodeURIComponent(current.name)}` : "";
    const data=await getJson(`/api/next${exclude}`);
    await loadImage(data,true);
    await refreshStats();
  } catch(e) {
    canvas.hidden=true; emptyState.hidden=false;
    emptyState.textContent=e.message;
    filenameEl.textContent="Нет доступных фотографий";
    showMessage(e.message,true);
    await refreshStats();
  }
}
async function goPrevious() {
  if (history.length < 2) return;
  const currentName=history.pop();
  const previousName=history[history.length-1];
  try {
    const data=await getJson(`/api/open/${encodeURIComponent(previousName)}`);
    await loadImage(data,false);
    previousBtn.disabled=history.length < 2;
  } catch(e) {
    history.push(currentName);
    showMessage("Предыдущая фотография уже недоступна: "+e.message,true);
  }
}
async function saveCurrent() {
  if (!current) return;
  saveBtn.disabled=true;
  try {
    if (draftDirty) await saveDraft();
    const r=await fetch("/api/save",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({image:current.name,boxes})});
    const data=await r.json();
    if (!r.ok) throw new Error(data.detail || "Не удалось сохранить");
    showMessage(`Сохранено: ${data.image}. Лиц: ${data.boxes}`);
    history=[];
    current=null;
    await loadRandom();
  } catch(e) {
    showMessage(e.message,true);
  } finally {
    saveBtn.disabled=false;
  }
}
function undo() {
  if (!undoStack.length) return;
  boxes=JSON.parse(undoStack.pop());
  selected=-1; action=null;
  markDirty(); updateButtons(); draw();
}
function deleteSelected() {
  if (selected < 0) return;
  snapshot();
  boxes.splice(selected,1); selected=-1;
  markDirty(); updateButtons(); draw();
}
undoBtn.addEventListener("click",undo);
deleteBtn.addEventListener("click",deleteSelected);
noFacesBtn.addEventListener("click",()=>{snapshot();boxes=[];selected=-1;markDirty();updateButtons();draw();showMessage("Все рамки удалены. Нажмите «Сохранить и продолжить», чтобы сохранить фото без лиц.");});
saveBtn.addEventListener("click",saveCurrent);
nextBtn.addEventListener("click",loadRandom);
previousBtn.addEventListener("click",goPrevious);
document.addEventListener("keydown",event=>{
  if (event.key==="Delete" || event.key==="Backspace") {
    if (document.activeElement===document.body) deleteSelected();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==="z") {
    event.preventDefault(); undo();
  }
});
window.addEventListener("resize",fitCanvas);
loadRandom();

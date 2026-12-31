"use strict";

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const state = {
  projectId: null,
  image: null,
  drawing: null,
  blankPage: false,
  tool: "pen",
  pen: "pen",
  color: "#222222",
  width: 5,
  referenceVisible: true,
  referenceOpacity: 0.28,
  referenceBlur: 1,
  imageScale: 1,
  imageOffsetX: 0,
  imageOffsetY: 0,
  zoom: 1,
  fitZoom: 1,
  panX: 0,
  panY: 0,
  undo: [],
  redo: [],
  drawingStroke: false,
  activePointers: new Map(),
  gesture: null,
  spacePressed: false,
  strokeUndoActive: false,
  dirty: false,
  touchDrawing: true,
  pressure: true,
  lastPoint: null,
  smoothedPressure: 0.5,
  stylusActive: false,
  stylusReleaseAt: 0,
  palmRejection: true,
  stabilization: 0.62,
  shapeStart: null,
  shapeDraft: null,
  shapeShift: false,
};

const COLORS = ["#222222", "#777777", "#e34f48", "#f29a38", "#f0cf3f", "#53ad77", "#2c8bc7", "#7261b6", "#bb67a5", "#8f5d3d"];
const MAX_UNDO = 30;
const DB_NAME = "geurim-ddara";
const DB_VERSION = 1;
const STORE_NAME = "projects";

const els = {
  home: $("#home-screen"),
  editor: $("#editor-screen"),
  imageInput: $("#image-input"),
  projectInput: $("#project-input"),
  referenceCanvas: $("#reference-canvas"),
  drawingCanvas: $("#drawing-canvas"),
  stage: $("#canvas-stage"),
  canvasArea: $(".canvas-area"),
  referencePanel: $("#reference-panel"),
  projectName: $("#project-name"),
  saveState: $("#save-state"),
  projectList: $("#project-list"),
  emptyProjects: $("#empty-projects"),
  projectCount: $("#project-count"),
  toast: $("#toast"),
};

const referenceContext = els.referenceCanvas.getContext("2d");
const drawingContext = els.drawingCanvas.getContext("2d", { willReadFrequently: true });

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore(mode, operation) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const request = operation(transaction.objectStore(STORE_NAME));
    let result;
    request.onsuccess = () => { result = request.result; };
    transaction.oncomplete = () => {
      database.close();
      resolve(result);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error);
    };
    request.onerror = () => reject(request.error);
  });
}

async function listProjects() {
  const projects = await withStore("readonly", (store) => store.getAll());
  return projects.sort((a, b) => b.updatedAt - a.updatedAt);
}

async function getProject(id) {
  return withStore("readonly", (store) => store.get(id));
}

function notify(message) {
  els.toast.textContent = message;
  els.toast.classList.add("visible");
  clearTimeout(notify.timeout);
  notify.timeout = setTimeout(() => els.toast.classList.remove("visible"), 2200);
}

function setDirty() {
  state.dirty = true;
  els.saveState.textContent = "변경 사항 있음";
}

function loadLocalSettings() {
  try {
    const settings = JSON.parse(localStorage.getItem("geurim-ddara-settings") || "{}");
    state.touchDrawing = settings.touchDrawing !== false;
    state.pressure = settings.pressure !== false;
    state.palmRejection = settings.palmRejection !== false;
    state.stabilization = Number(settings.stabilization ?? 0.62);
    state.referenceOpacity = Number(settings.defaultOpacity ?? 28) / 100;
  } catch (error) {
    console.warn("설정을 읽지 못했습니다.", error);
  }
  $("#touch-drawing-input").checked = state.touchDrawing;
  $("#pressure-input").checked = state.pressure;
  $("#palm-rejection-input").checked = state.palmRejection;
  $("#stabilization-input").value = String(state.stabilization);
  $("#default-opacity-input").value = Math.round(state.referenceOpacity * 100);
  $("#default-opacity-output").value = `${Math.round(state.referenceOpacity * 100)}%`;
}

function persistLocalSettings() {
  localStorage.setItem("geurim-ddara-settings", JSON.stringify({
    touchDrawing: state.touchDrawing,
    pressure: state.pressure,
    palmRejection: state.palmRejection,
    stabilization: state.stabilization,
    defaultOpacity: Math.round(state.referenceOpacity * 100),
  }));
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function dataUrlToImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("이미지를 읽을 수 없습니다."));
    image.src = dataUrl;
  });
}

async function openImageFile(file) {
  if (!file || !file.type.startsWith("image/")) {
    notify("PNG, JPG 또는 WebP 이미지를 선택해 주세요.");
    return;
  }
  const dataUrl = await blobToDataUrl(file);
  const image = await dataUrlToImage(dataUrl);
  startNewProject(image);
  els.projectName.value = file.name.replace(/\.[^.]+$/, "") || "새 그따따그";
  setDirty();
}

function startNewProject(image) {
  const width = Math.min(image.naturalWidth || image.width, 2200);
  const scale = width / (image.naturalWidth || image.width);
  const height = Math.round((image.naturalHeight || image.height) * scale);
  state.projectId = null;
  state.image = image;
  state.blankPage = false;
  state.drawing = "";
  state.referenceVisible = true;
  state.referenceOpacity = Number($("#default-opacity-input").value) / 100;
  state.referenceBlur = 1;
  state.imageScale = 1;
  state.imageOffsetX = 0;
  state.imageOffsetY = 0;
  state.undo = [];
  state.redo = [];
  state.dirty = false;
  prepareCanvases(width, height);
  drawReference();
  fitCanvas();
  els.home.hidden = true;
  els.editor.hidden = false;
  updateReferenceControls();
  updateHistoryButtons();
  requestAnimationFrame(fitCanvas);
}

function startBlankProject(width, height) {
  state.projectId = null;
  state.image = createBlankImage(width, height);
  state.blankPage = true;
  state.referenceVisible = false;
  state.referenceOpacity = Number($("#default-opacity-input").value) / 100;
  state.referenceBlur = 0;
  state.imageScale = 1;
  state.imageOffsetX = 0;
  state.imageOffsetY = 0;
  state.undo = [];
  state.redo = [];
  state.dirty = false;
  prepareCanvases(width, height);
  drawReference();
  els.projectName.value = "새 빈 그림";
  els.saveState.textContent = "저장되지 않음";
  updateReferenceControls();
  updateHistoryButtons();
  els.home.hidden = true;
  els.editor.hidden = false;
  requestAnimationFrame(fitCanvas);
}

function createBlankImage(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  return canvas;
}

function prepareCanvases(width, height) {
  [els.referenceCanvas, els.drawingCanvas].forEach((canvas) => {
    canvas.width = width;
    canvas.height = height;
  });
  els.stage.style.width = `${width}px`;
  els.stage.style.height = `${height}px`;
}

function drawReference() {
  if (!state.image) return;
  const width = els.referenceCanvas.width;
  const height = els.referenceCanvas.height;
  const imageWidth = width * state.imageScale;
  const imageHeight = height * state.imageScale;
  referenceContext.clearRect(0, 0, width, height);
  referenceContext.fillStyle = "#ffffff";
  referenceContext.fillRect(0, 0, width, height);
  referenceContext.save();
  referenceContext.globalAlpha = state.referenceVisible ? state.referenceOpacity : 0;
  referenceContext.filter = `blur(${state.referenceBlur}px)`;
  referenceContext.drawImage(
    state.image,
    (width - imageWidth) / 2 + state.imageOffsetX,
    (height - imageHeight) / 2 + state.imageOffsetY,
    imageWidth,
    imageHeight,
  );
  referenceContext.restore();
}

function fitCanvas() {
  const width = els.referenceCanvas.width;
  const height = els.referenceCanvas.height;
  if (!width || !height || els.editor.hidden) return;
  const availableWidth = els.canvasArea.clientWidth - 42;
  const availableHeight = els.canvasArea.clientHeight - 42;
  state.fitZoom = Math.min(availableWidth / width, availableHeight / height, 1);
  state.zoom = state.fitZoom;
  state.panX = 0;
  state.panY = 0;
  applyZoom();
  updateNavigationHint();
}

function applyZoom() {
  const zoom = Math.max(0.1, state.zoom);
  const maxPanX = Math.max(0, (els.referenceCanvas.width * zoom - els.canvasArea.clientWidth) / 2 + 180);
  const maxPanY = Math.max(0, (els.referenceCanvas.height * zoom - els.canvasArea.clientHeight) / 2 + 180);
  state.panX = Math.max(-maxPanX, Math.min(maxPanX, state.panX));
  state.panY = Math.max(-maxPanY, Math.min(maxPanY, state.panY));
  els.stage.style.width = `${Math.round(els.referenceCanvas.width * zoom)}px`;
  els.stage.style.height = `${Math.round(els.referenceCanvas.height * zoom)}px`;
  els.stage.style.transform = `translate(-50%, -50%) translate(${state.panX}px, ${state.panY}px)`;
  $("#zoom-label").textContent = `${Math.round(zoom * 100)}%`;
  updateNavigationHint();
}

function updateNavigationHint() {
  const hint = $(".gesture-hint");
  if (!hint) return;
  hint.classList.toggle("zoomed", state.zoom > state.fitZoom + 0.02);
  hint.classList.toggle("show-detail", state.spacePressed);
}

function canvasPoint(event) {
  const rect = els.drawingCanvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * els.drawingCanvas.width / rect.width,
    y: (event.clientY - rect.top) * els.drawingCanvas.height / rect.height,
    pressure: event.pressure || 0.5,
  };
}

function snapshot() {
  const data = els.drawingCanvas.toDataURL("image/png");
  state.undo.push(data);
  if (state.undo.length > MAX_UNDO) state.undo.shift();
  state.redo = [];
  updateHistoryButtons();
}

function restoreSnapshot(dataUrl) {
  drawingContext.clearRect(0, 0, els.drawingCanvas.width, els.drawingCanvas.height);
  if (!dataUrl) return;
  const image = new Image();
  image.onload = () => drawingContext.drawImage(image, 0, 0);
  image.src = dataUrl;
}

function updateHistoryButtons() {
  $("#undo-button").disabled = state.undo.length === 0;
  $("#redo-button").disabled = state.redo.length === 0;
}

function pressureWidth(point) {
  const baseWidth = state.width / Math.max(state.zoom, 0.5);
  if (state.tool !== "pen" || !state.pressure || point.pressure === 0.5) return baseWidth;
  return baseWidth * (0.5 + point.pressure);
}

function beginStroke(event) {
  const pointer = { x: event.clientX, y: event.clientY, type: event.pointerType };
  const stylusGuardActive = state.stylusActive || performance.now() - state.stylusReleaseAt < 700;
  if (event.pointerType === "touch" && state.palmRejection && stylusGuardActive) {
    event.preventDefault();
    return;
  }
  if (event.pointerType === "pen") {
    state.stylusActive = true;
  }
  state.activePointers.set(event.pointerId, pointer);
  els.drawingCanvas.setPointerCapture(event.pointerId);
  if (state.activePointers.size > 1) {
    beginCanvasGesture();
    return;
  }
  if (event.button !== undefined && event.button !== 0) return;
  if (state.spacePressed && event.pointerType === "mouse") {
    state.gesture = {
      distance: 0,
      centerX: event.clientX,
      centerY: event.clientY,
      zoom: state.zoom,
      panX: state.panX,
      panY: state.panY,
      singlePointer: true,
    };
    els.canvasArea.classList.add("is-navigating");
    event.preventDefault();
    return;
  }
  if (event.pointerType === "touch" && !state.touchDrawing) return;
  event.preventDefault();
  snapshot();
  state.strokeUndoActive = true;
  if (state.tool === "fill") {
    const point = canvasPoint(event);
    floodFill(Math.round(point.x), Math.round(point.y), state.color);
    state.strokeUndoActive = false;
    state.activePointers.delete(event.pointerId);
    setDirty();
    return;
  }
  if (["line", "rectangle", "ellipse"].includes(state.tool)) {
    state.shapeStart = canvasPoint(event);
    state.shapeShift = event.shiftKey;
    state.shapeDraft = drawingContext.getImageData(0, 0, els.drawingCanvas.width, els.drawingCanvas.height);
    state.drawingStroke = true;
    return;
  }
  state.drawingStroke = true;
  state.lastPoint = canvasPoint(event);
  state.smoothedPressure = state.lastPoint.pressure;
  drawStrokePoint(state.lastPoint, null, event);
}

function continueStroke(event) {
  if (!state.activePointers.has(event.pointerId)) return;
  if (state.activePointers.has(event.pointerId)) {
    state.activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY, type: event.pointerType });
  }
  if (state.gesture && state.activePointers.size > 1) {
    event.preventDefault();
    updateCanvasGesture();
    return;
  }
  if (state.gesture?.singlePointer) {
    event.preventDefault();
    updateSinglePointerPan(event);
    return;
  }
  if (!state.drawingStroke) return;
  event.preventDefault();
  if (state.shapeStart) {
    state.shapeShift = event.shiftKey;
    drawShapePreview(canvasPoint(event));
    return;
  }
  const coalescedEvents = typeof event.getCoalescedEvents === "function"
    ? event.getCoalescedEvents()
    : [event];
  coalescedEvents.forEach((sourceEvent) => {
    const point = canvasPoint(sourceEvent);
    point.pressure = state.smoothedPressure + (point.pressure - state.smoothedPressure) * 0.35;
    state.smoothedPressure = point.pressure;
    const positionWeight = 0.82 - state.stabilization * 0.55;
    const smoothedPoint = state.lastPoint
      ? {
          x: state.lastPoint.x + (point.x - state.lastPoint.x) * positionWeight,
          y: state.lastPoint.y + (point.y - state.lastPoint.y) * positionWeight,
          pressure: point.pressure,
        }
      : point;
    drawStrokePoint(smoothedPoint, state.lastPoint);
    state.lastPoint = smoothedPoint;
  });
}

function endStroke(event) {
  if (event.pointerType === "pen") {
    state.stylusActive = false;
    state.stylusReleaseAt = performance.now();
  }
  state.activePointers.delete(event.pointerId);
  if (els.drawingCanvas.hasPointerCapture(event.pointerId)) {
    els.drawingCanvas.releasePointerCapture(event.pointerId);
  }
  if (state.gesture) {
    if (state.gesture.singlePointer || state.activePointers.size < 2) {
      state.gesture = null;
      els.canvasArea.classList.remove("is-navigating");
    }
    return;
  }
  if (!state.drawingStroke) return;
  if (state.shapeStart) {
    state.shapeShift = event.shiftKey;
    drawShapePreview(canvasPoint(event));
    state.shapeStart = null;
    state.shapeDraft = null;
    state.shapeShift = false;
  }
  state.drawingStroke = false;
  state.strokeUndoActive = false;
  state.lastPoint = null;
  setDirty();
}

function getGesturePointers() {
  const pointers = [...state.activePointers.values()];
  if (pointers.length < 2) return null;
  const first = pointers[0];
  const second = pointers[1];
  return {
    distance: Math.hypot(second.x - first.x, second.y - first.y),
    centerX: (first.x + second.x) / 2,
    centerY: (first.y + second.y) / 2,
  };
}

function beginCanvasGesture() {
  const points = getGesturePointers();
  if (!points) return;
  if (state.drawingStroke && state.strokeUndoActive) {
    state.drawingStroke = false;
    state.lastPoint = null;
    state.strokeUndoActive = false;
    restoreSnapshot(state.undo.pop());
    updateHistoryButtons();
  }
  state.gesture = {
    distance: points.distance,
    centerX: points.centerX,
    centerY: points.centerY,
    zoom: state.zoom,
    panX: state.panX,
    panY: state.panY,
    singlePointer: false,
  };
  els.canvasArea.classList.add("is-navigating");
}

function updateSinglePointerPan(event) {
  state.panX = state.gesture.panX + event.clientX - state.gesture.centerX;
  state.panY = state.gesture.panY + event.clientY - state.gesture.centerY;
  applyZoom();
}

function updateCanvasGesture() {
  if (!state.gesture) return;
  const points = getGesturePointers();
  if (!points) return;
  const zoomScale = points.distance / Math.max(state.gesture.distance, 1);
  state.zoom = Math.max(0.1, Math.min(3, state.gesture.zoom * zoomScale));
  state.panX = state.gesture.panX + points.centerX - state.gesture.centerX;
  state.panY = state.gesture.panY + points.centerY - state.gesture.centerY;
  applyZoom();
}

function drawStrokePoint(point, previousPoint) {
  drawSingleStroke(point, previousPoint);
}

function drawSingleStroke(point, previousPoint) {
  if (state.tool === "eraser") {
    drawSmoothStroke(point, previousPoint, {
      width: Math.max(pressureWidth(point) * 2.2, 14 / Math.max(state.zoom, 0.5)),
      alpha: 1,
      operation: "destination-out",
      cap: "round",
    });
    return;
  }

  const width = pressureWidth(point);
  if (state.pen === "pencil") {
    drawPencilStroke(point, previousPoint, width);
  } else if (state.pen === "crayon") {
    drawCrayonStroke(point, previousPoint, width);
  } else if (state.pen === "highlighter") {
    drawSmoothStroke(point, previousPoint, {
      width: width * 3,
      alpha: 0.28,
      cap: "butt",
    });
  } else if (state.pen === "brush") {
    drawBrushStroke(point, previousPoint, width);
  } else {
    drawSmoothStroke(point, previousPoint, {
      width,
      alpha: 1,
      cap: "round",
    });
  }
}

function drawSmoothStroke(point, previousPoint, options) {
  drawingContext.save();
  drawingContext.globalCompositeOperation = options.operation || "source-over";
  drawingContext.globalAlpha = options.alpha;
  drawingContext.strokeStyle = state.color;
  drawingContext.fillStyle = state.color;
  drawingContext.lineCap = options.cap;
  drawingContext.lineJoin = options.cap === "butt" ? "miter" : "round";
  drawingContext.lineWidth = options.width;

  if (previousPoint) {
    drawingContext.beginPath();
    drawingContext.moveTo(previousPoint.x, previousPoint.y);
    drawingContext.lineTo(point.x, point.y);
    drawingContext.stroke();
  } else {
    drawingContext.beginPath();
    drawingContext.arc(point.x, point.y, options.width / 2, 0, Math.PI * 2);
    drawingContext.fill();
  }
  drawingContext.restore();
}

function drawPencilStroke(point, previousPoint, width) {
  drawSmoothStroke(point, previousPoint, {
    width: Math.max(1, width * 0.72),
    alpha: 0.42,
    cap: "round",
  });

  if (previousPoint) {
    const distance = Math.hypot(point.x - previousPoint.x, point.y - previousPoint.y);
    const stamps = Math.max(1, Math.ceil(distance / Math.max(1.5, width * 0.22)));
    drawingContext.save();
    drawingContext.fillStyle = state.color;
    drawingContext.globalAlpha = 0.2;
    for (let index = 0; index < stamps; index += 1) {
      const ratio = index / stamps;
      const seed = point.x + point.y + index * 5.7;
      const offset = (textureNoise(seed) - 0.5) * width * 0.45;
      const grain = Math.max(0.7, width * (0.08 + textureNoise(seed + 2) * 0.08));
      const x = previousPoint.x + (point.x - previousPoint.x) * ratio + offset;
      const y = previousPoint.y + (point.y - previousPoint.y) * ratio - offset * 0.25;
      drawingContext.fillRect(x, y, grain, grain);
    }
    drawingContext.restore();
  }
}

function textureNoise(value) {
  const result = Math.sin(value * 12.9898) * 43758.5453;
  return result - Math.floor(result);
}

function drawCrayonStroke(point, previousPoint, width) {
  drawSmoothStroke(point, previousPoint, { width: width * 1.55, alpha: 0.3, cap: "round" });
  const distance = previousPoint
    ? Math.hypot(point.x - previousPoint.x, point.y - previousPoint.y)
    : width;
  const stamps = Math.max(3, Math.ceil(distance / Math.max(width * 0.35, 2)));
  const from = previousPoint || point;
  drawingContext.save();
  drawingContext.fillStyle = state.color;
  drawingContext.globalAlpha = 0.34;
  for (let index = 0; index < stamps; index += 1) {
    const ratio = stamps === 1 ? 1 : index / stamps;
    const x = from.x + (point.x - from.x) * ratio;
    const y = from.y + (point.y - from.y) * ratio;
    const seed = x + y + index * 7.31;
    for (let grain = 0; grain < 7; grain += 1) {
      const angle = textureNoise(seed + grain) * Math.PI * 2;
      const radius = textureNoise(seed + grain * 3.7) * width;
      const grainSize = Math.max(0.8, width * 0.12 * textureNoise(seed + grain * 1.9));
      drawingContext.fillRect(
        x + Math.cos(angle) * radius - grainSize / 2,
        y + Math.sin(angle) * radius - grainSize / 2,
        grainSize * 1.5,
        grainSize,
      );
    }
  }
  drawingContext.restore();
}

function drawBrushStroke(point, previousPoint, width) {
  const pressure = point.pressure && point.pressure !== 0.5 ? point.pressure : 0.5;
  const brushWidth = width * (1.35 + pressure * 0.75);
  drawSmoothStroke(point, previousPoint, { width: brushWidth, alpha: 0.72, cap: "round" });
  if (!previousPoint) return;
  drawingContext.save();
  drawingContext.strokeStyle = state.color;
  drawingContext.globalAlpha = 0.28;
  drawingContext.lineWidth = Math.max(0.8, brushWidth * 0.13);
  drawingContext.lineCap = "round";
  for (const offset of [-0.34, 0.18, 0.4]) {
    drawingContext.beginPath();
    drawingContext.moveTo(previousPoint.x, previousPoint.y + offset * brushWidth);
    drawingContext.lineTo(point.x, point.y + offset * brushWidth);
    drawingContext.stroke();
  }
  drawingContext.restore();
}

function drawShapePreview(endPoint) {
  drawingContext.putImageData(state.shapeDraft, 0, 0);
  const start = state.shapeStart;
  const constrainedEnd = constrainShapePoint(start, endPoint, state.shapeShift);
  drawingContext.save();
  drawingContext.strokeStyle = state.color;
  drawingContext.fillStyle = state.color;
  drawingContext.lineWidth = state.width / Math.max(state.zoom, 0.5);
  drawingContext.lineCap = "round";
  drawingContext.lineJoin = "round";
  drawingContext.beginPath();
  if (state.tool === "line") {
    drawingContext.moveTo(start.x, start.y);
    drawingContext.lineTo(constrainedEnd.x, constrainedEnd.y);
  } else if (state.tool === "rectangle") {
    drawingContext.rect(start.x, start.y, constrainedEnd.x - start.x, constrainedEnd.y - start.y);
  } else {
    drawingContext.ellipse(
      (start.x + constrainedEnd.x) / 2,
      (start.y + constrainedEnd.y) / 2,
      Math.abs(constrainedEnd.x - start.x) / 2,
      Math.abs(constrainedEnd.y - start.y) / 2,
      0,
      0,
      Math.PI * 2,
    );
  }
  drawingContext.stroke();
  drawingContext.restore();
}

function constrainShapePoint(start, end, enabled) {
  if (!enabled) return end;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (state.tool === "line") {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const distance = Math.hypot(dx, dy);
    return {
      x: start.x + Math.cos(angle) * distance,
      y: start.y + Math.sin(angle) * distance,
      pressure: end.pressure,
    };
  }
  const size = Math.max(Math.abs(dx), Math.abs(dy));
  return {
    x: start.x + Math.sign(dx || 1) * size,
    y: start.y + Math.sign(dy || 1) * size,
    pressure: end.pressure,
  };
}

function hexToRgba(hex) {
  const value = hex.replace("#", "");
  const number = Number.parseInt(value.length === 3
    ? [...value].map((character) => character + character).join("")
    : value, 16);
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255, 255];
}

function floodFill(startX, startY, color) {
  const width = els.drawingCanvas.width;
  const height = els.drawingCanvas.height;
  if (startX < 0 || startY < 0 || startX >= width || startY >= height) return;
  const imageData = drawingContext.getImageData(0, 0, width, height);
  const pixels = imageData.data;
  const startIndex = (startY * width + startX) * 4;
  const target = [...pixels.slice(startIndex, startIndex + 4)];
  const replacement = hexToRgba(color);
  if (target.every((value, index) => value === replacement[index])) return;
  const matchesTarget = (index) => target.every((value, offset) =>
    Math.abs(pixels[index + offset] - value) <= 12);
  const stack = [[startX, startY]];

  while (stack.length) {
    const [x, seedY] = stack.pop();
    let y = seedY;
    let index = (y * width + x) * 4;
    while (y >= 0 && matchesTarget(index)) {
      y -= 1;
      index -= width * 4;
    }
    y += 1;
    index += width * 4;
    let spanLeft = false;
    let spanRight = false;
    for (; y < height && matchesTarget(index); y += 1, index += width * 4) {
      pixels[index] = replacement[0];
      pixels[index + 1] = replacement[1];
      pixels[index + 2] = replacement[2];
      pixels[index + 3] = replacement[3];
      if (x > 0) {
        if (matchesTarget(index - 4) && !spanLeft) {
          stack.push([x - 1, y]);
          spanLeft = true;
        } else if (!matchesTarget(index - 4)) {
          spanLeft = false;
        }
      }
      if (x < width - 1) {
        if (matchesTarget(index + 4) && !spanRight) {
          stack.push([x + 1, y]);
          spanRight = true;
        } else if (!matchesTarget(index + 4)) {
          spanRight = false;
        }
      }
    }
  }
  drawingContext.putImageData(imageData, 0, 0);
}

function undo() {
  if (!state.undo.length) return;
  state.redo.push(els.drawingCanvas.toDataURL("image/png"));
  restoreSnapshot(state.undo.pop());
  updateHistoryButtons();
  setDirty();
}

function redo() {
  if (!state.redo.length) return;
  state.undo.push(els.drawingCanvas.toDataURL("image/png"));
  restoreSnapshot(state.redo.pop());
  updateHistoryButtons();
  setDirty();
}

function clearDrawing() {
  snapshot();
  drawingContext.clearRect(0, 0, els.drawingCanvas.width, els.drawingCanvas.height);
  setDirty();
  notify("그린 선을 모두 지웠어요.");
}

function chooseTool(tool) {
  state.tool = tool;
  updateCanvasCursor();
  $$(".tool-button[data-tool]").forEach((button) => {
    button.classList.toggle("active", button.dataset.tool === tool);
  });
}

function openToolOptions(tool = state.tool) {
  $(".pen-group").hidden = tool !== "pen";
  $(".color-group").hidden = tool === "eraser";
  $(".width-group").hidden = tool === "fill";
  els.editor.classList.add("options-open");
}

function closeToolOptions() {
  els.editor.classList.remove("options-open");
}

function choosePen(pen) {
  state.pen = pen;
  chooseTool("pen");
  $$(".pen-choice").forEach((button) => {
    button.classList.toggle("active", button.dataset.pen === pen);
    button.setAttribute("aria-pressed", String(button.dataset.pen === pen));
  });
  updateCanvasCursor();
  updateWidth();
}

function updateCanvasCursor() {
  const cursor = state.spacePressed ? "navigate"
    : state.tool === "eraser" ? "eraser"
    : state.tool === "fill" ? "fill"
    : ["line", "rectangle", "ellipse"].includes(state.tool) ? "crosshair"
    : state.pen;
  els.drawingCanvas.className = `cursor-${cursor}`;
  if (cursor === "fill") {
    const color = state.color;
    const cursorSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="38" height="38" viewBox="0 0 38 38"><path d="m9 21 12-12 9 9-12 12z" fill="${color}" fill-opacity=".72" stroke="#172622" stroke-width="2"/><path d="m16 7 15 15M28 10l5-5" fill="none" stroke="#172622" stroke-width="2.5" stroke-linecap="round"/><path d="M31 28c0 5-3 7-6 7 0-3 2-6 6-7Z" fill="${color}" stroke="#172622" stroke-width="1.5"/></svg>`;
    els.drawingCanvas.style.cursor = `url("data:image/svg+xml,${encodeURIComponent(cursorSvg)}") 17 29, crosshair`;
  } else {
    els.drawingCanvas.style.removeProperty("cursor");
  }
}

function chooseColor(color) {
  state.color = color;
  $$(".color-swatch").forEach((button) => {
    button.classList.toggle("active", button.dataset.color === color);
  });
  $("#custom-color-input").value = color;
  $("#width-preview").style.background = color;
  if (state.tool === "fill") updateCanvasCursor();
}

function updateReferenceControls() {
  const opacity = Math.round(state.referenceOpacity * 100);
  $("#opacity-input").value = opacity;
  $("#opacity-output").value = `${opacity}%`;
  $("#blur-input").value = state.referenceBlur;
  $("#blur-output").value = `${state.referenceBlur}px`;
  $("#image-scale-input").value = Math.round(state.imageScale * 100);
  $("#image-scale-output").value = `${Math.round(state.imageScale * 100)}%`;
  $("#reference-toggle").classList.toggle("active", state.referenceVisible);
  $("#reference-toggle").setAttribute("aria-label", state.referenceVisible ? "원본 숨기기" : "원본 보이기");
}

function updateWidth() {
  state.width = Number($("#width-input").value);
  $("#width-output").value = state.width;
  const previewSize = Math.min(Math.max(state.width, 4), 20);
  $("#width-preview").style.width = `${previewSize}px`;
  $("#width-preview").style.height = `${previewSize}px`;
  $("#width-preview").className = `width-preview preview-${state.pen}`;
}

async function saveProject() {
  if (!state.image) return;
  const id = state.projectId || crypto.randomUUID();
  const project = createProjectData(id);
  const blob = new Blob([JSON.stringify(project)], { type: "application/json" });

  try {
    await saveProjectFile(blob);
  } catch (error) {
    if (error.name === "AbortError") {
      notify("저장이 취소됐어요.");
      return;
    }
    throw error;
  }

  await withStore("readwrite", (store) => store.put(project));
  state.projectId = id;
  state.dirty = false;
  els.saveState.textContent = "파일과 이 기기에 저장됨";
  notify("선택한 위치에 저장했어요.");
  await renderProjects();
}

function createProjectData(id = null) {
  return {
    id,
    format: "geurim-ddara-project",
    blankPage: state.blankPage,
    version: 1,
    name: els.projectName.value.trim() || "새 그따따그",
    updatedAt: Date.now(),
    width: els.referenceCanvas.width,
    height: els.referenceCanvas.height,
    sourceImage: serializeReferenceImage(),
    drawing: els.drawingCanvas.toDataURL("image/png"),
    referenceOpacity: state.referenceOpacity,
    referenceBlur: state.referenceBlur,
    imageScale: state.imageScale,
    imageOffsetX: state.imageOffsetX,
    imageOffsetY: state.imageOffsetY,
  };
}

async function saveProjectFile(blob) {
  const filename = safeFilename("geurimdraw");
  if ("showSaveFilePicker" in window) {
    const handle = await window.showSaveFilePicker({
      suggestedName: filename,
      types: [{
        description: "그따따그 프로젝트",
        accept: { "application/json": [".geurimdraw"] },
      }],
      excludeAcceptAllOption: true,
    });
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
    return;
  }

  downloadBlob(blob, filename);
}

function serializeReferenceImage() {
  if (!state.image) return "";
  if (state.blankPage) return "";
  const canvas = document.createElement("canvas");
  canvas.width = els.referenceCanvas.width;
  canvas.height = els.referenceCanvas.height;
  canvas.getContext("2d").drawImage(state.image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

async function loadProject(project) {
  if (!project || (!project.sourceImage && !project.blankPage)) throw new Error("프로젝트 형식이 올바르지 않습니다.");
  const sourceImage = project.blankPage
    ? createBlankImage(project.width, project.height)
    : await dataUrlToImage(project.sourceImage);
  const drawingImage = project.drawing ? await dataUrlToImage(project.drawing) : null;
  state.projectId = project.id || null;
  state.image = sourceImage;
  state.blankPage = Boolean(project.blankPage);
  state.referenceVisible = !state.blankPage;
  state.referenceOpacity = project.referenceOpacity ?? 0.28;
  state.referenceBlur = project.referenceBlur ?? 1;
  state.imageScale = project.imageScale ?? 1;
  state.imageOffsetX = project.imageOffsetX ?? 0;
  state.imageOffsetY = project.imageOffsetY ?? 0;
  state.undo = [];
  state.redo = [];
  state.dirty = false;
  prepareCanvases(project.width || sourceImage.width, project.height || sourceImage.height);
  drawReference();
  if (drawingImage) drawingContext.drawImage(drawingImage, 0, 0);
  els.projectName.value = project.name || "그따따그";
  els.saveState.textContent = project.id ? "이 기기에 저장됨" : "불러온 프로젝트";
  updateReferenceControls();
  updateHistoryButtons();
  els.home.hidden = true;
  els.editor.hidden = false;
  requestAnimationFrame(fitCanvas);
}

async function renderProjects() {
  const projects = await listProjects();
  els.projectList.replaceChildren();
  els.projectCount.textContent = `${projects.length}개`;
  els.emptyProjects.hidden = projects.length > 0;

  projects.forEach((project) => {
    const card = document.createElement("article");
    card.className = "project-card";
    const openButton = document.createElement("button");
    openButton.type = "button";
    openButton.className = "project-card-button";
    const preview = document.createElement("img");
    preview.src = project.drawing || project.sourceImage;
    preview.alt = "";
    const copy = document.createElement("span");
    copy.className = "project-card-copy";
    const name = document.createElement("strong");
    name.textContent = project.name;
    const date = document.createElement("small");
    date.textContent = new Date(project.updatedAt).toLocaleDateString("ko-KR");
    copy.append(name, date);
    openButton.append(preview, copy);
    openButton.addEventListener("click", () => loadProject(project).catch(showError));

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "project-card-delete";
    deleteButton.textContent = "삭제";
    deleteButton.addEventListener("click", async () => {
      if (!window.confirm(`"${project.name}" 그림을 삭제할까요?`)) return;
      await withStore("readwrite", (store) => store.delete(project.id));
      if (state.projectId === project.id) {
        state.projectId = null;
        setDirty();
      }
      await renderProjects();
      notify("그림을 삭제했어요.");
    });
    card.append(openButton, deleteButton);
    els.projectList.append(card);
  });
}

function createExportCanvas(type, background = "transparent") {
  const canvas = document.createElement("canvas");
  const width = els.drawingCanvas.width;
  const height = els.drawingCanvas.height;
  const context = canvas.getContext("2d");
  if (type === "compare") {
    canvas.width = width * 2 + 32;
    canvas.height = height + 60;
    context.fillStyle = "#f8f5ed";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#24302d";
    context.font = "bold 24px sans-serif";
    context.fillText("따라 그린 원본", 16, 36);
    context.fillText("완성한 그림", width + 48, 36);
    drawFullReference(context, 16, 52, width, height);
    context.fillStyle = "#ffffff";
    context.fillRect(width + 48, 52, width, height);
    context.drawImage(els.drawingCanvas, width + 48, 52, width, height);
    return canvas;
  }
  canvas.width = width;
  canvas.height = height;
  if (background === "white") {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
  }
  if (type === "combined") drawFullReference(context, 0, 0, width, height);
  context.drawImage(els.drawingCanvas, 0, 0);
  return canvas;
}

function drawFullReference(context, x, y, width, height) {
  const imageWidth = width * state.imageScale;
  const imageHeight = height * state.imageScale;
  context.fillStyle = "#ffffff";
  context.fillRect(x, y, width, height);
  context.drawImage(
    state.image,
    x + (width - imageWidth) / 2 + state.imageOffsetX * width / els.referenceCanvas.width,
    y + (height - imageHeight) / 2 + state.imageOffsetY * height / els.referenceCanvas.height,
    imageWidth,
    imageHeight,
  );
}

function downloadBlob(blob, filename) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function canvasToBlob(canvas) {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

function safeFilename(extension) {
  const base = (els.projectName.value.trim() || "그따따그")
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_");
  return `${base}.${extension}`;
}

async function exportPng(type) {
  const background = "white";
  const blob = await canvasToBlob(createExportCanvas(type, background));
  const saved = await saveExportFile(blob, "png");
  if (!saved) return;
  notify("PNG 그림을 저장했어요.");
}

async function exportProject() {
  const project = createProjectData();
  const saved = await saveExportFile(
    new Blob([JSON.stringify(project)], { type: "application/json" }),
    "geurimdraw",
  );
  if (!saved) return;
  notify("프로젝트를 저장했어요.");
}

async function saveExportFile(blob, extension) {
  try {
    const filename = safeFilename(extension);
    if ("showSaveFilePicker" in window) {
      const type = extension === "png"
        ? {
            description: "PNG 이미지",
            accept: { "image/png": [".png"] },
          }
        : {
            description: "그따따그 프로젝트",
            accept: { "application/json": [".geurimdraw"] },
          };
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [type],
        excludeAcceptAllOption: true,
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
    } else {
      downloadBlob(blob, filename);
    }
    return true;
  } catch (error) {
    if (error.name === "AbortError") return false;
    throw error;
  }
}

async function importProject(file) {
  if (!file) return;
  const project = JSON.parse(await file.text());
  if (project.format && project.format !== "geurim-ddara-project") {
    throw new Error("그따따그 프로젝트 파일이 아닙니다.");
  }
  await loadProject(project);
  setDirty();
  notify("프로젝트를 불러왔어요.");
}

async function showHome() {
  if (state.dirty && !window.confirm("저장하지 않은 변경 사항이 있어요. 저장 화면으로 돌아갈까요?")) return;
  els.editor.hidden = true;
  els.home.hidden = false;
  els.referencePanel.hidden = true;
  state.image = null;
  await renderProjects();
}

function showError(error) {
  console.error(error);
  notify(error.message || "작업을 완료하지 못했어요.");
}

function initializePalette() {
  const palette = $("#color-palette");
  COLORS.forEach((color, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `color-swatch${index === 0 ? " active" : ""}`;
    button.dataset.color = color;
    button.style.background = color;
    button.setAttribute("aria-label", `색상 ${index + 1}`);
    button.addEventListener("click", () => chooseColor(color));
    palette.append(button);
  });
}

function bindEvents() {
  $("#choose-image-button").addEventListener("click", () => els.imageInput.click());
  $$(".sample-card").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        const response = await fetch(`samples/${encodeURIComponent(button.dataset.file)}`);
        if (!response.ok) throw new Error("샘플 그림을 불러오지 못했어요.");
        const blob = await response.blob();
        const image = await dataUrlToImage(await blobToDataUrl(blob));
        startNewProject(image);
        els.projectName.value = button.dataset.name;
        setDirty();
        notify(`${button.dataset.name} 샘플을 열었어요.`);
      } catch (error) {
        showError(error);
      }
    });
  });
  $("#blank-page-button").addEventListener("click", () => $("#blank-page-dialog").showModal());
  $$(".paper-options [data-paper-width]").forEach((button) => {
    button.addEventListener("click", () => {
      $("#blank-page-dialog").close();
      startBlankProject(Number(button.dataset.paperWidth), Number(button.dataset.paperHeight));
    });
  });
  $("#import-project-button").addEventListener("click", () => els.projectInput.click());
  els.imageInput.addEventListener("change", () => openImageFile(els.imageInput.files[0]).catch(showError));
  els.projectInput.addEventListener("change", () => importProject(els.projectInput.files[0]).catch(showError));
  $("#settings-button").addEventListener("click", () => $("#settings-dialog").showModal());
  $("#home-button").addEventListener("click", () => showHome().catch(showError));
  $("#undo-button").addEventListener("click", undo);
  $("#redo-button").addEventListener("click", redo);
  $("#export-button").addEventListener("click", () => $("#export-dialog").showModal());
  $$(".tool-button[data-tool]").forEach((button) => {
    button.addEventListener("click", () => {
      chooseTool(button.dataset.tool);
      openToolOptions(button.dataset.tool);
    });
  });
  $$(".pen-choice").forEach((button) => button.addEventListener("click", () => choosePen(button.dataset.pen)));
  $("#custom-color-input").addEventListener("input", (event) => chooseColor(event.target.value));
  $("#width-input").addEventListener("input", updateWidth);
  els.drawingCanvas.addEventListener("pointerdown", beginStroke);
  els.drawingCanvas.addEventListener("pointermove", continueStroke);
  els.drawingCanvas.addEventListener("pointerup", endStroke);
  els.drawingCanvas.addEventListener("pointercancel", endStroke);
  $("#clear-button").addEventListener("click", () => $("#clear-dialog").showModal());
  $("#confirm-clear-button").addEventListener("click", clearDrawing);
  $("#reference-toggle").addEventListener("click", () => {
    state.referenceVisible = !state.referenceVisible;
    drawReference();
    updateReferenceControls();
    setDirty();
  });
  $("#reference-settings-button").addEventListener("click", () => {
    els.referencePanel.hidden = !els.referencePanel.hidden;
  });
  $("#close-reference-panel").addEventListener("click", () => { els.referencePanel.hidden = true; });
  $("#opacity-input").addEventListener("input", (event) => {
    state.referenceOpacity = Number(event.target.value) / 100;
    $("#opacity-output").value = `${event.target.value}%`;
    drawReference();
    setDirty();
  });
  $("#blur-input").addEventListener("input", (event) => {
    state.referenceBlur = Number(event.target.value);
    $("#blur-output").value = `${event.target.value}px`;
    drawReference();
    setDirty();
  });
  $("#image-scale-input").addEventListener("input", (event) => {
    state.imageScale = Number(event.target.value) / 100;
    $("#image-scale-output").value = `${event.target.value}%`;
    drawReference();
    setDirty();
  });
  $$(".position-buttons [data-move-x]").forEach((button) => {
    button.addEventListener("click", () => {
      const step = Math.max(10, Math.round(Math.min(els.referenceCanvas.width, els.referenceCanvas.height) / 50));
      state.imageOffsetX += Number(button.dataset.moveX) * step;
      state.imageOffsetY += Number(button.dataset.moveY) * step;
      drawReference();
      setDirty();
    });
  });
  $("#center-image-button").addEventListener("click", () => {
    state.imageScale = 1;
    state.imageOffsetX = 0;
    state.imageOffsetY = 0;
    updateReferenceControls();
    drawReference();
    setDirty();
  });
  $("#zoom-in-button").addEventListener("click", () => {
    state.zoom = Math.min(state.zoom + 0.1, 2);
    applyZoom();
  });
  $("#zoom-out-button").addEventListener("click", () => {
    state.zoom = Math.max(state.zoom - 0.1, 0.1);
    applyZoom();
  });
  $("#fit-button").addEventListener("click", fitCanvas);
  $(".canvas-area").addEventListener("pointerdown", (event) => {
    if (!event.target.closest("#zoom-tools") && els.editor.classList.contains("options-open")) {
      closeToolOptions();
    }
  });
  $("#fullscreen-button").addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch (error) {
      showError(new Error("이 브라우저에서는 전체 화면을 사용할 수 없어요."));
    }
  });
  document.addEventListener("fullscreenchange", () => {
    const button = $("#fullscreen-button");
    button.setAttribute("aria-label", document.fullscreenElement ? "전체 화면 종료" : "전체 화면");
    button.textContent = document.fullscreenElement ? "⛶" : "⛶";
    requestAnimationFrame(fitCanvas);
  });
  els.canvasArea.addEventListener("wheel", (event) => {
    if (!state.image) return;
    event.preventDefault();
    const multiplier = event.deltaY > 0 ? 0.9 : 1.1;
    state.zoom = Math.max(0.1, Math.min(3, state.zoom * multiplier));
    applyZoom();
  }, { passive: false });
  $("#touch-drawing-input").addEventListener("change", (event) => {
    state.touchDrawing = event.target.checked;
    persistLocalSettings();
  });
  $("#pressure-input").addEventListener("change", (event) => {
    state.pressure = event.target.checked;
    persistLocalSettings();
  });
  $("#palm-rejection-input").addEventListener("change", (event) => {
    state.palmRejection = event.target.checked;
    persistLocalSettings();
  });
  $("#stabilization-input").addEventListener("change", (event) => {
    state.stabilization = Number(event.target.value);
    persistLocalSettings();
    notify(`선 안정화: ${event.target.options[event.target.selectedIndex].text}`);
  });
  $("#default-opacity-input").addEventListener("input", (event) => {
    $("#default-opacity-output").value = `${event.target.value}%`;
    state.referenceOpacity = Number(event.target.value) / 100;
    persistLocalSettings();
  });
  $$("#export-dialog [data-export]").forEach((button) => {
    button.addEventListener("click", async () => {
      $("#export-dialog").close();
      try {
        if (button.dataset.export === "project") await exportProject();
        else await exportPng(button.dataset.export);
      } catch (error) {
        showError(error);
      }
    });
  });
  els.projectName.addEventListener("input", setDirty);
  window.addEventListener("resize", fitCanvas);
  els.editor.addEventListener("contextmenu", (event) => event.preventDefault());
  els.drawingCanvas.addEventListener("dragstart", (event) => event.preventDefault());
  els.referenceCanvas.addEventListener("dragstart", (event) => event.preventDefault());
  window.addEventListener("beforeunload", (event) => {
    if (!state.dirty || els.editor.hidden) return;
    event.preventDefault();
    event.returnValue = "";
  });
  window.addEventListener("keydown", (event) => {
    if (event.code === "Space" && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName) && !els.editor.hidden) {
      event.preventDefault();
      state.spacePressed = true;
      updateCanvasCursor();
      updateNavigationHint();
      return;
    }
    if (els.editor.hidden || ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      event.shiftKey ? redo() : undo();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      saveProject().catch(showError);
    }
  });
  window.addEventListener("keyup", (event) => {
    if (event.code !== "Space") return;
    state.spacePressed = false;
    updateCanvasCursor();
    updateNavigationHint();
  });
  window.addEventListener("blur", () => {
    state.spacePressed = false;
    updateCanvasCursor();
    updateNavigationHint();
  });
}

async function initialize() {
  loadLocalSettings();
  initializePalette();
  updateWidth();
  choosePen("pen");
  bindEvents();
  await renderProjects();
  updateHistoryButtons();
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("service-worker.js").catch(console.warn));
  }
}

initialize().catch(showError);

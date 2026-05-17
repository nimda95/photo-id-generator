"use strict";

const MODEL_URL = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/";
const DPI = 300;
const MM_PER_INCH = 25.4;
const EYE_FROM_TOP_RATIO = 0.45;
const HEAD_TO_PHOTO_DEFAULT = 0.75;

const els = {
  fileInput: document.getElementById("fileInput"),
  idSize: document.getElementById("idSize"),
  customSizeLabel: document.querySelector(".custom-size"),
  customW: document.getElementById("customW"),
  customH: document.getElementById("customH"),
  paperSize: document.getElementById("paperSize"),
  layout: document.getElementById("layout"),
  headTarget: document.getElementById("headTarget"),
  cutMarks: document.getElementById("cutMarks"),
  stepCrop: document.getElementById("step-crop"),
  stepOutput: document.getElementById("step-output"),
  status: document.getElementById("status"),
  cropCanvas: document.getElementById("cropCanvas"),
  zoom: document.getElementById("zoom"),
  offX: document.getElementById("offX"),
  offY: document.getElementById("offY"),
  rot: document.getElementById("rot"),
  autoBtn: document.getElementById("autoBtn"),
  resetBtn: document.getElementById("resetBtn"),
  buildBtn: document.getElementById("buildBtn"),
  downloadBtn: document.getElementById("downloadBtn"),
  printBtn: document.getElementById("printBtn"),
  sheetCanvas: document.getElementById("sheetCanvas"),
  sheetInfo: document.getElementById("sheetInfo"),
  printArea: document.getElementById("printArea"),
};

const state = {
  modelsLoaded: false,
  modelsLoading: null,
  image: null,
  detection: null,
  baseCrop: null,
  manual: { zoom: 1, offX: 0, offY: 0, rot: 0 },
  sheetDataUrl: null,
};

function mmToPx(mm, dpi = DPI) {
  return Math.round((mm / MM_PER_INCH) * dpi);
}

function getIdSize() {
  const v = els.idSize.value;
  if (v === "custom") {
    return {
      w: clamp(parseFloat(els.customW.value) || 35, 10, 100),
      h: clamp(parseFloat(els.customH.value) || 45, 10, 100),
    };
  }
  const [w, h] = v.split("x").map(Number);
  return { w, h };
}

function getPaperSize() {
  if (els.paperSize.value === "A4") return { w: 210, h: 297, name: "A4" };
  return { w: 100, h: 150, name: "10x15cm" };
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function setStatus(msg, cls = "") {
  els.status.textContent = msg;
  els.status.className = "status " + cls;
}

async function loadModels() {
  if (state.modelsLoaded) return;
  if (state.modelsLoading) return state.modelsLoading;
  setStatus("Loading face detection model…");
  state.modelsLoading = (async () => {
    await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
    await faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL);
    state.modelsLoaded = true;
  })();
  return state.modelsLoading;
}

els.idSize.addEventListener("change", () => {
  els.customSizeLabel.hidden = els.idSize.value !== "custom";
  if (state.image) drawCropPreview();
});
[els.customW, els.customH, els.headTarget].forEach((el) =>
  el.addEventListener("input", () => { if (state.image) drawCropPreview(); })
);

els.fileInput.addEventListener("change", async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  els.stepCrop.hidden = false;
  els.stepOutput.hidden = false;
  setStatus("Loading image…");
  const img = await loadImage(file);
  state.image = img;
  resetManual();
  await detectAndPlace();
});

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function resetManual() {
  state.manual = { zoom: 1, offX: 0, offY: 0, rot: 0 };
  els.zoom.value = 1;
  els.offX.value = 0;
  els.offY.value = 0;
  els.rot.value = 0;
}

async function detectAndPlace() {
  try {
    await loadModels();
  } catch (err) {
    setStatus("Could not load face model. You can still crop manually.", "error");
    state.detection = null;
    fallbackCrop();
    drawCropPreview();
    return;
  }
  setStatus("Detecting face…");
  const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.4 });
  const result = await faceapi
    .detectSingleFace(state.image, options)
    .withFaceLandmarks();
  if (!result) {
    setStatus("No face detected — adjust the crop manually.", "error");
    state.detection = null;
    fallbackCrop();
  } else {
    state.detection = result;
    setStatus("Face detected. Fine-tune below if needed.", "ok");
    computeBaseCropFromDetection();
  }
  drawCropPreview();
}

function pointsCenter(points) {
  let sx = 0, sy = 0;
  for (const p of points) { sx += p.x; sy += p.y; }
  return { x: sx / points.length, y: sy / points.length };
}

function computeBaseCropFromDetection() {
  const lm = state.detection.landmarks;
  const leftEye = pointsCenter(lm.getLeftEye());
  const rightEye = pointsCenter(lm.getRightEye());
  const jaw = lm.getJawOutline();
  const chin = jaw[8];
  const eyeY = (leftEye.y + rightEye.y) / 2;
  const eyeX = (leftEye.x + rightEye.x) / 2;
  const eyesToChin = chin.y - eyeY;
  const headHeight = eyesToChin / 0.45;
  state.baseCrop = {
    eyeX, eyeY,
    headHeight,
    rollDeg: Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x) * 180 / Math.PI,
  };
}

function fallbackCrop() {
  const w = state.image.naturalWidth;
  const h = state.image.naturalHeight;
  state.baseCrop = {
    eyeX: w / 2,
    eyeY: h * 0.40,
    headHeight: h * 0.55,
    rollDeg: 0,
  };
}

function getCropRect() {
  if (!state.baseCrop) return null;
  const id = getIdSize();
  const headTarget = parseFloat(els.headTarget.value) || HEAD_TO_PHOTO_DEFAULT;
  const aspect = id.w / id.h;
  const baseHeadH = state.baseCrop.headHeight;
  const cropH = (baseHeadH / headTarget) / state.manual.zoom;
  const cropW = cropH * aspect;
  const cx = state.baseCrop.eyeX + state.manual.offX * cropW;
  const cyEye = state.baseCrop.eyeY + state.manual.offY * cropH;
  const cropTop = cyEye - cropH * EYE_FROM_TOP_RATIO;
  const cropLeft = cx - cropW / 2;
  return { x: cropLeft, y: cropTop, w: cropW, h: cropH, eyeY: cyEye, eyeX: cx };
}

function totalRotationDeg() {
  return (state.baseCrop ? state.baseCrop.rollDeg : 0) + state.manual.rot;
}

function drawCropPreview() {
  if (!state.image) return;
  const canvas = els.cropCanvas;
  const ctx = canvas.getContext("2d");
  const maxBoxW = Math.min(canvas.parentElement.clientWidth || 640, 720);
  const maxBoxH = 560;
  const imgAspect = state.image.naturalWidth / state.image.naturalHeight;
  let cssW = maxBoxW;
  let cssH = Math.round(cssW / imgAspect);
  if (cssH > maxBoxH) {
    cssH = maxBoxH;
    cssW = Math.round(cssH * imgAspect);
  }
  canvas.style.width = cssW + "px";
  canvas.style.height = cssH + "px";
  const dpr = window.devicePixelRatio || 1;
  canvas.width = cssW * dpr;
  canvas.height = cssH * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const imgW = state.image.naturalWidth;
  const imgH = state.image.naturalHeight;
  const totalRot = totalRotationDeg();
  const scale = cssW / imgW;

  ctx.save();
  ctx.translate(cssW / 2, cssH / 2);
  ctx.rotate(-totalRot * Math.PI / 180);
  ctx.scale(scale, scale);
  ctx.translate(-imgW / 2, -imgH / 2);
  ctx.drawImage(state.image, 0, 0);

  const crop = getCropRect();
  if (crop) {
    const big = Math.max(imgW, imgH) * 3;
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.beginPath();
    ctx.rect(-big, -big, big * 3, big * 3);
    ctx.rect(crop.x, crop.y, crop.w, crop.h);
    ctx.fill("evenodd");
    ctx.restore();

    const lw = 2 / scale;
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = lw;
    ctx.strokeRect(crop.x, crop.y, crop.w, crop.h);

    ctx.strokeStyle = "rgba(56, 189, 248, 0.8)";
    ctx.lineWidth = 1 / scale;
    const eyeLineY = crop.y + crop.h * EYE_FROM_TOP_RATIO;
    ctx.beginPath();
    ctx.moveTo(crop.x, eyeLineY);
    ctx.lineTo(crop.x + crop.w, eyeLineY);
    ctx.stroke();

    const headTarget = parseFloat(els.headTarget.value);
    const headPad = crop.h * (1 - headTarget) / 2;
    const headTopY = crop.y + headPad;
    const headBotY = crop.y + crop.h - headPad;
    ctx.setLineDash([6 / scale, 6 / scale]);
    ctx.beginPath();
    ctx.moveTo(crop.x, headTopY);
    ctx.lineTo(crop.x + crop.w, headTopY);
    ctx.moveTo(crop.x, headBotY);
    ctx.lineTo(crop.x + crop.w, headBotY);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

[els.zoom, els.offX, els.offY, els.rot].forEach((el) => {
  el.addEventListener("input", () => {
    state.manual.zoom = parseFloat(els.zoom.value);
    state.manual.offX = parseFloat(els.offX.value);
    state.manual.offY = parseFloat(els.offY.value);
    state.manual.rot = parseFloat(els.rot.value);
    drawCropPreview();
  });
});

els.autoBtn.addEventListener("click", () => {
  if (!state.image) return;
  resetManual();
  detectAndPlace();
});
els.resetBtn.addEventListener("click", () => {
  resetManual();
  drawCropPreview();
});

let drag = null;
els.cropCanvas.addEventListener("pointerdown", (e) => {
  if (!state.image) return;
  els.cropCanvas.setPointerCapture(e.pointerId);
  drag = { x: e.clientX, y: e.clientY, offX: state.manual.offX, offY: state.manual.offY };
});
els.cropCanvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const rect = els.cropCanvas.getBoundingClientRect();
  const crop = getCropRect();
  if (!crop) return;
  const cssScale = rect.width / state.image.naturalWidth;
  const dxScreen = (e.clientX - drag.x) / cssScale;
  const dyScreen = (e.clientY - drag.y) / cssScale;
  const a = -totalRotationDeg() * Math.PI / 180;
  const dxImg = dxScreen * Math.cos(a) + dyScreen * Math.sin(a);
  const dyImg = -dxScreen * Math.sin(a) + dyScreen * Math.cos(a);
  state.manual.offX = clamp(drag.offX - dxImg / crop.w, -1, 1);
  state.manual.offY = clamp(drag.offY - dyImg / crop.h, -1, 1);
  els.offX.value = state.manual.offX;
  els.offY.value = state.manual.offY;
  drawCropPreview();
});
function endDrag(e) {
  if (drag) {
    try { els.cropCanvas.releasePointerCapture(e.pointerId); } catch (_) {}
    drag = null;
  }
}
els.cropCanvas.addEventListener("pointerup", endDrag);
els.cropCanvas.addEventListener("pointercancel", endDrag);

function renderCroppedPhoto(targetPx) {
  const crop = getCropRect();
  if (!crop) return null;
  const totalRot = (state.baseCrop.rollDeg + state.manual.rot) * Math.PI / 180;
  const canvas = document.createElement("canvas");
  canvas.width = targetPx.w;
  canvas.height = targetPx.h;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const cropCenterX = crop.x + crop.w / 2;
  const cropCenterY = crop.y + crop.h / 2;
  const scale = targetPx.w / crop.w;

  ctx.translate(targetPx.w / 2, targetPx.h / 2);
  ctx.scale(scale, scale);
  ctx.rotate(-totalRot);
  ctx.translate(-cropCenterX, -cropCenterY);
  ctx.drawImage(state.image, 0, 0);
  return canvas;
}

function chooseLayout(paperMm, idMm, mode) {
  const margin = 2;
  const gap = 1;
  function fits(cols, rows, paperW, paperH) {
    const w = cols * idMm.w + (cols - 1) * gap + 2 * margin;
    const h = rows * idMm.h + (rows - 1) * gap + 2 * margin;
    return w <= paperW && h <= paperH;
  }
  const orientations = [
    { w: paperMm.w, h: paperMm.h, rotated: false },
    { w: paperMm.h, h: paperMm.w, rotated: true },
  ];
  if (mode === "2x4") {
    const combos = [[4, 2], [2, 4]];
    for (const o of orientations) {
      for (const [c, r] of combos) {
        if (fits(c, r, o.w, o.h)) {
          return { cols: c, rows: r, paperW: o.w, paperH: o.h, margin, gap, rotated: o.rotated };
        }
      }
    }
  }
  let best = null;
  for (const o of orientations) {
    const maxCols = Math.floor((o.w - 2 * margin + gap) / (idMm.w + gap));
    const maxRows = Math.floor((o.h - 2 * margin + gap) / (idMm.h + gap));
    if (maxCols < 1 || maxRows < 1) continue;
    const count = maxCols * maxRows;
    if (!best || count > best.count) {
      best = { cols: maxCols, rows: maxRows, paperW: o.w, paperH: o.h, count, margin, gap, rotated: o.rotated };
    }
  }
  return best;
}

els.buildBtn.addEventListener("click", () => buildSheet());

function buildSheet() {
  if (!state.image || !state.baseCrop) {
    setStatus("Upload a photo first.", "error");
    return;
  }
  const idMm = getIdSize();
  const paperMm = getPaperSize();
  const layout = chooseLayout(paperMm, idMm, els.layout.value);
  if (!layout) {
    setStatus("ID photo doesn't fit on the chosen paper.", "error");
    return;
  }

  const sheet = document.createElement("canvas");
  sheet.width = mmToPx(layout.paperW);
  sheet.height = mmToPx(layout.paperH);
  const sctx = sheet.getContext("2d");
  sctx.imageSmoothingQuality = "high";
  sctx.fillStyle = "#fff";
  sctx.fillRect(0, 0, sheet.width, sheet.height);

  const cellPx = { w: mmToPx(idMm.w), h: mmToPx(idMm.h) };
  const photo = renderCroppedPhoto(cellPx);
  const gapPx = mmToPx(layout.gap);

  const totalW = layout.cols * cellPx.w + (layout.cols - 1) * gapPx;
  const totalH = layout.rows * cellPx.h + (layout.rows - 1) * gapPx;
  const startX = Math.round((sheet.width - totalW) / 2);
  const startY = Math.round((sheet.height - totalH) / 2);

  for (let r = 0; r < layout.rows; r++) {
    for (let c = 0; c < layout.cols; c++) {
      const x = startX + c * (cellPx.w + gapPx);
      const y = startY + r * (cellPx.h + gapPx);
      sctx.drawImage(photo, x, y);
    }
  }

  drawCutMarks(sctx, {
    startX, startY, cellPx, gapPx,
    cols: layout.cols, rows: layout.rows,
    sheetW: sheet.width, sheetH: sheet.height,
    mode: els.cutMarks.value,
  });

  const preview = els.sheetCanvas;
  const previewMaxW = 920;
  const pAspect = sheet.width / sheet.height;
  preview.style.width = previewMaxW + "px";
  preview.style.height = Math.round(previewMaxW / pAspect) + "px";
  preview.width = sheet.width;
  preview.height = sheet.height;
  preview.getContext("2d").drawImage(sheet, 0, 0);

  state.sheetDataUrl = sheet.toDataURL("image/png");
  els.downloadBtn.disabled = false;
  els.printBtn.disabled = false;

  els.sheetInfo.textContent =
    `Sheet: ${layout.paperW}×${layout.paperH} mm at ${DPI} DPI · ` +
    `${layout.cols * layout.rows} photos (${layout.cols}×${layout.rows}) of ${idMm.w}×${idMm.h} mm` +
    (layout.rotated ? " · paper rotated to fit" : "");
}

function drawCutMarks(ctx, p) {
  if (p.mode === "none") return;
  ctx.save();
  ctx.strokeStyle = "#9aa3ad";
  ctx.lineWidth = 1;
  const gridLeft = p.startX;
  const gridTop = p.startY;
  const gridRight = p.startX + p.cols * p.cellPx.w + (p.cols - 1) * p.gapPx;
  const gridBottom = p.startY + p.rows * p.cellPx.h + (p.rows - 1) * p.gapPx;

  function xAt(c) {
    if (c === 0) return gridLeft;
    if (c === p.cols) return gridRight;
    return gridLeft + c * p.cellPx.w + (c - 1) * p.gapPx + p.gapPx / 2;
  }
  function yAt(r) {
    if (r === 0) return gridTop;
    if (r === p.rows) return gridBottom;
    return gridTop + r * p.cellPx.h + (r - 1) * p.gapPx + p.gapPx / 2;
  }

  if (p.mode === "lines") {
    for (let c = 0; c <= p.cols; c++) {
      const x = xAt(c);
      ctx.beginPath();
      ctx.moveTo(x, gridTop - 8);
      ctx.lineTo(x, gridBottom + 8);
      ctx.stroke();
    }
    for (let r = 0; r <= p.rows; r++) {
      const y = yAt(r);
      ctx.beginPath();
      ctx.moveTo(gridLeft - 8, y);
      ctx.lineTo(gridRight + 8, y);
      ctx.stroke();
    }
  } else if (p.mode === "corners") {
    const tick = 16;
    const gap = 3;
    for (let r = 0; r <= p.rows; r++) {
      const y = yAt(r);
      for (let c = 0; c <= p.cols; c++) {
        const x = xAt(c);
        const inX = c > 0 && c < p.cols;
        const inY = r > 0 && r < p.rows;
        if (!inX || !inY) {
          if (c < p.cols) {
            ctx.beginPath();
            ctx.moveTo(x + gap, y);
            ctx.lineTo(x + tick, y);
            ctx.stroke();
          }
          if (c > 0) {
            ctx.beginPath();
            ctx.moveTo(x - tick, y);
            ctx.lineTo(x - gap, y);
            ctx.stroke();
          }
          if (r < p.rows) {
            ctx.beginPath();
            ctx.moveTo(x, y + gap);
            ctx.lineTo(x, y + tick);
            ctx.stroke();
          }
          if (r > 0) {
            ctx.beginPath();
            ctx.moveTo(x, y - tick);
            ctx.lineTo(x, y - gap);
            ctx.stroke();
          }
        }
      }
    }
  }
  ctx.restore();
}

els.downloadBtn.addEventListener("click", () => {
  if (!state.sheetDataUrl) return;
  const a = document.createElement("a");
  const id = getIdSize();
  const paper = getPaperSize();
  a.href = state.sheetDataUrl;
  a.download = `id-photo-${id.w}x${id.h}-${paper.name}.png`;
  a.click();
});

els.printBtn.addEventListener("click", () => {
  if (!state.sheetDataUrl) return;
  els.printArea.innerHTML = "";
  const img = document.createElement("img");
  img.src = state.sheetDataUrl;
  img.style.width = "100%";
  img.style.height = "auto";
  els.printArea.appendChild(img);
  img.onload = () => window.print();
});

window.addEventListener("resize", () => {
  if (state.image) drawCropPreview();
});

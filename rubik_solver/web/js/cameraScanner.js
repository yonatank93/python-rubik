/**
 * Browser Camera Sticker Scanner
 *
 * Uses `navigator.mediaDevices.getUserMedia` + an offscreen Canvas to sample
 * the 3x3 sticker grid in real time:
 * - Median RGB sampling per cell (resistant to specular glare)
 * - sRGB -> CIELAB + HSV classification into {y, b, r, g, o, w}
 * - Dynamic per-color calibration from confirmed face centers under actual room lighting
 * - Tap-to-correct preview tiles before accepting a face
 * - Seamless 5-face capture + Auto-Infer Bottom (or full 6-face capture)
 */

const SCAN_FACES = [
  { key: "U", offset: 0, label: "Top (U)", tip: "Hold Back edge up, Front edge down" },
  { key: "L", offset: 9, label: "Left (L)", tip: "Hold Top edge up, Front edge on right" },
  { key: "F", offset: 18, label: "Front (F)", tip: "Hold Top edge up, Left on left, Right on right" },
  { key: "R", offset: 27, label: "Right (R)", tip: "Hold Top edge up, Front edge on left" },
  { key: "B", offset: 36, label: "Back (B)", tip: "Hold Top edge up, Right on left, Left on right" },
  { key: "D", offset: 45, label: "Down (D)", tip: "Hold Front edge up, Back edge down" },
];

const COLOR_CYCLE = ["y", "b", "r", "g", "o", "w"];

// Default sRGB -> Lab reference anchors for standard Rubik's sticker colors
const DEFAULT_RGB_ANCHORS = {
  w: [235, 238, 242],
  y: [236, 208, 42],
  o: [235, 112, 32],
  r: [195, 36, 36],
  g: [30, 152, 68],
  b: [32, 82, 205],
};

function rgbToLab(r, g, b) {
  let sr = r / 255;
  let sg = g / 255;
  let sb = b / 255;
  sr = sr > 0.04045 ? Math.pow((sr + 0.055) / 1.055, 2.4) : sr / 12.92;
  sg = sg > 0.04045 ? Math.pow((sg + 0.055) / 1.055, 2.4) : sg / 12.92;
  sb = sb > 0.04045 ? Math.pow((sb + 0.055) / 1.055, 2.4) : sb / 12.92;

  // D65 reference white
  const x = (sr * 0.4124 + sg * 0.3576 + sb * 0.1805) / 0.95047;
  const y = (sr * 0.2126 + sg * 0.7152 + sb * 0.0722) / 1.0;
  const z = (sr * 0.0193 + sg * 0.1192 + sb * 0.9505) / 1.08883;

  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-5) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return [h, s, max];
}

function labDistSq(a, b) {
  const dl = a[0] - b[0];
  const da = a[1] - b[1];
  const db = a[2] - b[2];
  // Weight chroma (a, b) slightly more than lightness (L) to tolerate shadows
  return 0.45 * dl * dl + da * da + db * db;
}

function median(arr) {
  arr.sort((a, b) => a - b);
  return arr[arr.length >> 1];
}

export class CameraScanner {
  constructor(dom, callbacks = {}) {
    this.dom = dom;
    this.onFaceCaptured = callbacks.onFaceCaptured || (() => {});
    this.onFinish = callbacks.onFinish || (() => {});
    this.onInferBottom = callbacks.onInferBottom || (async () => false);
    this.onToast = callbacks.onToast || (() => {});

    this.stream = null;
    this.facingMode = "environment";
    this.mirror = false;
    this.running = false;
    this.frozen = false;
    this.faceIndex = 0;
    this.capturedFaces = new Set();

    // Live detected 9 colors + measured Lab samples for calibration
    this.currentColors = Array(9).fill("w");
    this.currentLabs = Array(9).fill(null);
    this.labAnchors = {};
    this._resetAnchors();

    this.sampleCanvas = document.createElement("canvas");
    this.sampleCtx = this.sampleCanvas.getContext("2d", { willReadFrequently: true });
    this.rafId = null;

    this._buildPreviewTiles();
    this._bindEvents();
  }

  _resetAnchors() {
    this.labAnchors = {};
    for (const [k, rgb] of Object.entries(DEFAULT_RGB_ANCHORS)) {
      this.labAnchors[k] = rgbToLab(...rgb);
    }
  }

  _classifyRgb(r, g, b) {
    const lab = rgbToLab(r, g, b);
    const [, s, v] = rgbToHsv(r, g, b);

    // Low-saturation bright tile is reliably white unless calibrated otherwise
    if (s < 0.22 && v > 0.48) {
      return { color: "w", lab };
    }

    let bestColor = "w";
    let bestDist = Infinity;
    for (const [color, anchorLab] of Object.entries(this.labAnchors)) {
      // Avoid picking white for clearly saturated stickers
      if (color === "w" && s > 0.34) continue;
      const d = labDistSq(lab, anchorLab);
      if (d < bestDist) {
        bestDist = d;
        bestColor = color;
      }
    }
    return { color: bestColor, lab };
  }

  _buildPreviewTiles() {
    this.dom.previewGrid.innerHTML = "";
    this.previewTiles = [];
    for (let i = 0; i < 9; i++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "scan-tile c-w";
      btn.title = "Click to cycle sticker color if lighting misread it";
      btn.addEventListener("click", () => {
        this.frozen = true;
        this.dom.btnFreeze.textContent = "Resume Live";
        const curIdx = COLOR_CYCLE.indexOf(this.currentColors[i]);
        const nextColor = COLOR_CYCLE[(curIdx + 1) % COLOR_CYCLE.length];
        this.currentColors[i] = nextColor;
        this._renderPreviewTiles();
      });
      this.dom.previewGrid.appendChild(btn);
      this.previewTiles.push(btn);
    }
  }

  _renderPreviewTiles() {
    for (let i = 0; i < 9; i++) {
      const col = this.currentColors[i];
      this.previewTiles[i].className = `scan-tile c-${col}`;
      this.previewTiles[i].textContent = col.toUpperCase();
    }
  }

  _updateFaceHeader() {
    const info = SCAN_FACES[this.faceIndex];
    this.dom.faceTitle.textContent = `Step ${this.faceIndex + 1}/6 — ${info.label}`;
    this.dom.faceTip.textContent = info.tip;

    // Highlight face selector pills
    this.dom.facePills.forEach((btn, idx) => {
      btn.classList.toggle("active", idx === this.faceIndex);
      btn.classList.toggle("done", this.capturedFaces.has(idx));
    });

    const firstFiveDone = [0, 1, 2, 3, 4].every((i) => this.capturedFaces.has(i));
    this.dom.btnInferFinish.classList.toggle("hidden", !firstFiveDone);
  }

  async open(startFaceIndex = 0) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.onToast("Camera API unavailable in this browser (HTTPS or localhost required).");
      return;
    }

    this.faceIndex = startFaceIndex;
    this.frozen = false;
    this.dom.btnFreeze.textContent = "Freeze Frame";
    this.dom.modal.classList.remove("hidden");
    this._updateFaceHeader();
    await this._startCamera();
  }

  close() {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    this.dom.video.srcObject = null;
    this.dom.modal.classList.add("hidden");
  }

  async _startCamera() {
    if (this.stream) {
      for (const t of this.stream.getTracks()) t.stop();
      this.stream = null;
    }

    this.dom.cameraStatus.textContent = "Requesting camera access…";
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: this.facingMode },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
    } catch {
      // Fallback to any available webcam
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      } catch (err) {
        this.dom.cameraStatus.textContent = `Camera error: ${err.message}`;
        return;
      }
    }

    // Auto-mirror desktop front cameras for natural alignment
    const track = this.stream.getVideoTracks()[0];
    const settings = track.getSettings ? track.getSettings() : {};
    this.mirror = settings.facingMode !== "environment";
    this.dom.chkMirror.checked = this.mirror;
    this.dom.video.classList.toggle("mirrored", this.mirror);

    this.dom.video.srcObject = this.stream;
    await this.dom.video.play();
    this.dom.cameraStatus.textContent = "Align face inside the 3×3 grid, then click Capture Face";
    this.running = true;
    this._sampleLoop();
  }

  _sampleLoop() {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(() => this._sampleLoop());
    if (this.frozen) return;

    const video = this.dom.video;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return;

    const size = Math.min(vw, vh);
    const cropX = Math.floor((vw - size) / 2);
    const cropY = Math.floor((vh - size) / 2);
    const targetSize = 180;
    if (this.sampleCanvas.width !== targetSize) {
      this.sampleCanvas.width = targetSize;
      this.sampleCanvas.height = targetSize;
    }

    this.sampleCtx.save();
    if (this.mirror) {
      this.sampleCtx.translate(targetSize, 0);
      this.sampleCtx.scale(-1, 1);
    }
    this.sampleCtx.drawImage(video, cropX, cropY, size, size, 0, 0, targetSize, targetSize);
    this.sampleCtx.restore();

    const imgData = this.sampleCtx.getImageData(0, 0, targetSize, targetSize).data;

    // Sample the central 66% region divided into a 3x3 grid
    const margin = targetSize * 0.17;
    const gridSize = targetSize - 2 * margin;
    const cell = gridSize / 3;
    const halfPatch = 5;

    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const cx = Math.round(margin + (c + 0.5) * cell);
        const cy = Math.round(margin + (r + 0.5) * cell);
        const rs = [];
        const gs = [];
        const bs = [];
        for (let dy = -halfPatch; dy <= halfPatch; dy += 2) {
          for (let dx = -halfPatch; dx <= halfPatch; dx += 2) {
            const p = ((cy + dy) * targetSize + (cx + dx)) * 4;
            rs.push(imgData[p]);
            gs.push(imgData[p + 1]);
            bs.push(imgData[p + 2]);
          }
        }
        const mr = median(rs);
        const mg = median(gs);
        const mb = median(bs);
        const { color, lab } = this._classifyRgb(mr, mg, mb);
        const idx = r * 3 + c;
        this.currentColors[idx] = color;
        this.currentLabs[idx] = lab;
      }
    }

    this._renderPreviewTiles();
  }

  _captureCurrentFace() {
    const info = SCAN_FACES[this.faceIndex];
    const colors9 = this.currentColors.join("");

    // Dynamically calibrate this face's center color under the user's lighting
    const centerColor = this.currentColors[4];
    const centerLab = this.currentLabs[4];
    if (centerLab && this.labAnchors[centerColor]) {
      // Blend 65% live center measurement + 35% default anchor for stability
      const def = rgbToLab(...DEFAULT_RGB_ANCHORS[centerColor]);
      this.labAnchors[centerColor] = [
        centerLab[0] * 0.65 + def[0] * 0.35,
        centerLab[1] * 0.65 + def[1] * 0.35,
        centerLab[2] * 0.65 + def[2] * 0.35,
      ];
    }

    this.capturedFaces.add(this.faceIndex);
    this.onFaceCaptured(info.offset, colors9, info.key);

    this.frozen = false;
    this.dom.btnFreeze.textContent = "Freeze Frame";

    if (this.faceIndex < 5) {
      this.faceIndex += 1;
      this._updateFaceHeader();
      this.onToast(`Captured ${info.label}! Next: ${SCAN_FACES[this.faceIndex].label}`);
    } else {
      this._updateFaceHeader();
      this.onToast("All 6 faces captured!");
      this.close();
      this.onFinish();
    }
  }

  _bindEvents() {
    this.dom.btnClose.addEventListener("click", () => this.close());
    this.dom.modal.addEventListener("click", (e) => {
      if (e.target === this.dom.modal) this.close();
    });

    this.dom.btnFreeze.addEventListener("click", () => {
      this.frozen = !this.frozen;
      this.dom.btnFreeze.textContent = this.frozen ? "Resume Live" : "Freeze Frame";
    });

    this.dom.btnCapture.addEventListener("click", () => this._captureCurrentFace());

    this.dom.btnSwitchCam.addEventListener("click", async () => {
      this.facingMode = this.facingMode === "environment" ? "user" : "environment";
      await this._startCamera();
    });

    this.dom.chkMirror.addEventListener("change", (e) => {
      this.mirror = e.target.checked;
      this.dom.video.classList.toggle("mirrored", this.mirror);
    });

    this.dom.btnInferFinish.addEventListener("click", async () => {
      const ok = await this.onInferBottom();
      if (ok) {
        this.close();
        this.onFinish();
      }
    });

    this.dom.facePills.forEach((btn, idx) => {
      btn.addEventListener("click", () => {
        this.faceIndex = idx;
        this.frozen = false;
        this.dom.btnFreeze.textContent = "Freeze Frame";
        this._updateFaceHeader();
      });
    });
  }
}

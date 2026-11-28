/**
 * Three.js 3D Rubik's Cube Engine
 *
 * Features:
 * - 27 rounded cubies + 54 individually addressable glossy sticker meshes
 * - Exact 1:1 mapping with rubik_solver's 54-char ULFRBD string format
 * - Zero-drift layer & whole-cube animations (U/D/L/R/F/B/M/E/S/X/Y/Z)
 * - Smooth move queue for snappy Play Mode input
 * - Play Mode: direct mouse/touch drag-to-twist on any sticker (background orbits camera)
 * - Paint Mode: hover highlight + click-to-paint raycasting
 * - 3D curved directional arrow overlay for solution replay & hints
 * - Smooth camera presets for Guided Face-by-Face Entry
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export const SOLVED_CUBE = "yyyyyyyyybbbbbbbbbrrrrrrrrrgggggggggooooooooowwwwwwwww";

export const COLOR_HEX = {
  y: 0xfacc15, // Yellow (U)
  b: 0x2563eb, // Blue   (L)
  r: 0xdc2626, // Red    (F)
  g: 0x16a34a, // Green  (R)
  o: 0xf97316, // Orange (B)
  w: 0xf8fafc, // White  (D)
  ".": 0x334155, // Unset / ambiguous
};

// Move specs verified against rubik_solver/Cubie.py Cube.MOVES in right-handed (+X=R, +Y=U, +Z=F)
const MOVE_SPECS = {
  U: { axis: "y", coord: 1, baseAngle: -Math.PI / 2 },
  D: { axis: "y", coord: -1, baseAngle: Math.PI / 2 },
  R: { axis: "x", coord: 1, baseAngle: -Math.PI / 2 },
  L: { axis: "x", coord: -1, baseAngle: Math.PI / 2 },
  F: { axis: "z", coord: 1, baseAngle: -Math.PI / 2 },
  B: { axis: "z", coord: -1, baseAngle: Math.PI / 2 },
  M: { axis: "x", coord: 0, baseAngle: Math.PI / 2 },
  E: { axis: "y", coord: 0, baseAngle: Math.PI / 2 },
  S: { axis: "z", coord: 0, baseAngle: -Math.PI / 2 },
  X: { axis: "x", coord: null, baseAngle: -Math.PI / 2 },
  Y: { axis: "y", coord: null, baseAngle: -Math.PI / 2 },
  Z: { axis: "z", coord: null, baseAngle: -Math.PI / 2 },
};

const FACE_NORMALS = {
  U: new THREE.Vector3(0, 1, 0),
  D: new THREE.Vector3(0, -1, 0),
  R: new THREE.Vector3(1, 0, 0),
  L: new THREE.Vector3(-1, 0, 0),
  F: new THREE.Vector3(0, 0, 1),
  B: new THREE.Vector3(0, 0, -1),
};

// Guided-entry & default camera positions
export const CAMERA_PRESETS = {
  default: { pos: new THREE.Vector3(4.6, 3.8, 5.2), up: new THREE.Vector3(0, 1, 0) },
  U: { pos: new THREE.Vector3(0.0, 6.9, 1.35), up: new THREE.Vector3(0, 1, 0) },
  L: { pos: new THREE.Vector3(-6.8, 1.1, 1.2), up: new THREE.Vector3(0, 1, 0) },
  F: { pos: new THREE.Vector3(0.0, 0.9, 7.0), up: new THREE.Vector3(0, 1, 0) },
  R: { pos: new THREE.Vector3(6.8, 1.1, 1.2), up: new THREE.Vector3(0, 1, 0) },
  B: { pos: new THREE.Vector3(0.0, 1.1, -7.0), up: new THREE.Vector3(0, 1, 0) },
  D: { pos: new THREE.Vector3(0.0, -6.9, 1.35), up: new THREE.Vector3(0, 1, 0) },
};

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function parseMove(moveStr) {
  const raw = String(moveStr).trim().toUpperCase();
  const face = raw[0];
  const spec = MOVE_SPECS[face];
  if (!spec) {
    throw new Error(`Unsupported move: ${moveStr}`);
  }
  const isDouble = raw.includes("2");
  const isPrime = raw.includes("'");
  const mult = isDouble ? 2 : isPrime ? -1 : 1;
  return {
    raw,
    face,
    axis: spec.axis,
    coord: spec.coord,
    angle: spec.baseAngle * mult,
    isDouble,
    isPrime,
  };
}

export function invertMove(moveStr) {
  const raw = String(moveStr).trim().toUpperCase();
  if (raw.endsWith("2")) return raw;
  if (raw.endsWith("'")) return raw[0];
  return `${raw[0]}'`;
}

/**
 * Convert (cubie grid position, outward world face) -> 0..53 ULFRBD sticker index.
 */
function gridFaceToIndex(x, y, z, face) {
  switch (face) {
    case "U":
      return 0 + (z + 1) * 3 + (x + 1);
    case "L":
      return 9 + (1 - y) * 3 + (z + 1);
    case "F":
      return 18 + (1 - y) * 3 + (x + 1);
    case "R":
      return 27 + (1 - y) * 3 + (1 - z);
    case "B":
      return 36 + (1 - y) * 3 + (1 - x);
    case "D":
      return 45 + (1 - z) * 3 + (x + 1);
    default:
      return -1;
  }
}

function createRoundedStickerGeometry(size = 0.82, radius = 0.1) {
  const s = size / 2;
  const r = Math.min(radius, s * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-s + r, -s);
  shape.lineTo(s - r, -s);
  shape.quadraticCurveTo(s, -s, s, -s + r);
  shape.lineTo(s, s - r);
  shape.quadraticCurveTo(s, s, s - r, s);
  shape.lineTo(-s + r, s);
  shape.quadraticCurveTo(-s, s, -s, s - r);
  shape.lineTo(-s, -s + r);
  shape.quadraticCurveTo(-s, -s, -s + r, -s);
  return new THREE.ShapeGeometry(shape, 5);
}

export class RubiksCube3D {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.onStickerPaint = callbacks.onStickerPaint || (() => {});
    this.onUserTwist = callbacks.onUserTwist || (() => {});
    this.onStateChange = callbacks.onStateChange || (() => {});

    this.interactionMode = "play"; // "play" | "paint" | "replay"
    this.activePaintColor = "r";
    this.cubies = [];
    this.stickerMeshes = [];
    this.hoveredSticker = null;

    this.moveQueue = [];
    this.currentAnim = null;
    this.cameraTween = null;
    this.arrowGroup = null;

    // Render-on-demand state (0% idle GPU/CPU)
    this._rafId = null;
    this._needsRender = false;
    this._orbitInteracting = false;

    // Drag-to-twist pointer tracking
    this.pointerState = null;

    this._initScene();
    this._buildCube();
    this._bindEvents();
    this._requestRender();
  }

  _initScene() {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);

    this.scene = new THREE.Scene();

    const aspect = width / height;
    this.camera = new THREE.PerspectiveCamera(38, aspect, 0.1, 100);
    this._lastFramingScale = this._framingScale(aspect);
    this.camera.position.copy(CAMERA_PRESETS.default.pos).multiplyScalar(this._lastFramingScale);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.container.appendChild(this.renderer.domElement);

    // Studio three-point lighting
    const ambient = new THREE.AmbientLight(0xffffff, 0.9);
    this.scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
    keyLight.position.set(6, 9, 8);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.55);
    fillLight.position.set(-7, -4, -6);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xfef3c7, 0.35);
    rimLight.position.set(0, -8, 4);
    this.scene.add(rimLight);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.minDistance = 4.6;
    this.controls.maxDistance = 14.5;
    this.controls.target.set(0, 0, 0);
    this.controls.addEventListener("start", () => {
      this._orbitInteracting = true;
      this._requestRender();
    });
    this.controls.addEventListener("end", () => {
      this._orbitInteracting = false;
      this._requestRender();
    });
    this.controls.addEventListener("change", () => this._requestRender());

    this.cubeRoot = new THREE.Group();
    this.scene.add(this.cubeRoot);

    this.pivotGroup = new THREE.Group();
    this.cubeRoot.add(this.pivotGroup);

    this.arrowHolder = new THREE.Group();
    this.scene.add(this.arrowHolder);

    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();

    // Shared geometries/materials
    this.cubieGeo = new RoundedBoxGeometry(0.94, 0.94, 0.94, 4, 0.08);
    this.bodyMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.42,
      metalness: 0.08,
    });
    this.stickerGeo = createRoundedStickerGeometry(0.8, 0.09);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
  }

  _buildCube() {
    // Clear previous cubies if rebuilding
    for (const c of this.cubies) {
      this.cubeRoot.remove(c);
    }
    this.cubies = [];
    this.stickerMeshes = [];

    const offset = 0.476;
    const faceConfigs = [
      { face: "U", check: (x, y, z) => y === 1, pos: [0, offset, 0], rot: [-Math.PI / 2, 0, 0], localNormal: new THREE.Vector3(0, 1, 0) },
      { face: "D", check: (x, y, z) => y === -1, pos: [0, -offset, 0], rot: [Math.PI / 2, 0, 0], localNormal: new THREE.Vector3(0, -1, 0) },
      { face: "R", check: (x, y, z) => x === 1, pos: [offset, 0, 0], rot: [0, Math.PI / 2, 0], localNormal: new THREE.Vector3(1, 0, 0) },
      { face: "L", check: (x, y, z) => x === -1, pos: [-offset, 0, 0], rot: [0, -Math.PI / 2, 0], localNormal: new THREE.Vector3(-1, 0, 0) },
      { face: "F", check: (x, y, z) => z === 1, pos: [0, 0, offset], rot: [0, 0, 0], localNormal: new THREE.Vector3(0, 0, 1) },
      { face: "B", check: (x, y, z) => z === -1, pos: [0, 0, -offset], rot: [0, Math.PI, 0], localNormal: new THREE.Vector3(0, 0, -1) },
    ];

    for (let x = -1; x <= 1; x++) {
      for (let y = -1; y <= 1; y++) {
        for (let z = -1; z <= 1; z++) {
          const cubie = new THREE.Group();
          cubie.position.set(x, y, z);
          cubie.userData.grid = { x, y, z };

          const body = new THREE.Mesh(this.cubieGeo, this.bodyMat);
          cubie.add(body);

          for (const cfg of faceConfigs) {
            if (!cfg.check(x, y, z)) continue;
            const mat = new THREE.MeshStandardMaterial({
              color: COLOR_HEX["."],
              roughness: 0.22,
              metalness: 0.04,
            });
            const sticker = new THREE.Mesh(this.stickerGeo, mat);
            sticker.position.set(...cfg.pos);
            sticker.rotation.set(...cfg.rot);
            sticker.userData.localNormal = cfg.localNormal.clone();
            sticker.userData.colorKey = ".";
            sticker.userData.cubie = cubie;
            cubie.add(sticker);
            this.stickerMeshes.push(sticker);
          }

          this.cubeRoot.add(cubie);
          this.cubies.push(cubie);
        }
      }
    }

    this.setState(SOLVED_CUBE);
  }

  _stickerWorldFace(sticker) {
    const worldNormal = sticker.userData.localNormal
      .clone()
      .applyQuaternion(sticker.userData.cubie.quaternion);
    const nx = Math.round(worldNormal.x);
    const ny = Math.round(worldNormal.y);
    const nz = Math.round(worldNormal.z);
    if (ny === 1) return "U";
    if (ny === -1) return "D";
    if (nx === 1) return "R";
    if (nx === -1) return "L";
    if (nz === 1) return "F";
    if (nz === -1) return "B";
    return null;
  }

  _stickerIndex(sticker) {
    const c = sticker.userData.cubie;
    const x = Math.round(c.position.x);
    const y = Math.round(c.position.y);
    const z = Math.round(c.position.z);
    const face = this._stickerWorldFace(sticker);
    return gridFaceToIndex(x, y, z, face);
  }

  setMode(mode) {
    this.interactionMode = mode;
    this._clearHover();
    if (mode !== "replay") {
      this.clearMoveArrow();
    }
    this.renderer.domElement.style.cursor = mode === "paint" ? "crosshair" : "grab";
  }

  setPaintColor(colorChar) {
    this.activePaintColor = colorChar;
  }

  /**
   * Immediately set cube visual stickers from a 54-char ULFRBD string
   * and reset cubie transforms cleanly.
   */
  setState(cubeStr) {
    this.cancelAnimations();
    const s = cubeStr.toLowerCase();
    // Reset cubie transforms to canonical grid positions before painting
    let idx = 0;
    for (let x = -1; x <= 1; x++) {
      for (let y = -1; y <= 1; y++) {
        for (let z = -1; z <= 1; z++) {
          const cubie = this.cubies[idx++];
          cubie.position.set(x, y, z);
          cubie.quaternion.identity();
          cubie.rotation.set(0, 0, 0);
          cubie.updateMatrixWorld(true);
        }
      }
    }

    for (const sticker of this.stickerMeshes) {
      const si = this._stickerIndex(sticker);
      const col = si >= 0 && si < s.length ? s[si] : ".";
      this._applyStickerColor(sticker, col);
    }
    this._requestRender();
    this.onStateChange(this.getState());
  }

  _applyStickerColor(sticker, colorChar) {
    const key = COLOR_HEX[colorChar] !== undefined ? colorChar : ".";
    sticker.userData.colorKey = key;
    sticker.material.color.setHex(COLOR_HEX[key]);
    this._requestRender();
  }

  setStickerByIndex(index, colorChar) {
    for (const sticker of this.stickerMeshes) {
      if (this._stickerIndex(sticker) === index) {
        this._applyStickerColor(sticker, colorChar);
        this.onStateChange(this.getState());
        return true;
      }
    }
    return false;
  }

  /**
   * Read the current 54-char ULFRBD cube string directly from the 3D stickers.
   */
  getState() {
    const arr = new Array(54).fill(".");
    for (const sticker of this.stickerMeshes) {
      const si = this._stickerIndex(sticker);
      if (si >= 0 && si < 54) {
        arr[si] = sticker.userData.colorKey;
      }
    }
    return arr.join("");
  }

  isSolved() {
    const s = this.getState();
    if (s.includes(".")) return false;
    for (let f = 0; f < 6; f++) {
      const start = f * 9;
      const center = s[start + 4];
      for (let i = 0; i < 9; i++) {
        if (s[start + i] !== center) return false;
      }
    }
    return true;
  }

  /**
   * Queue an animated move. Returns a Promise that resolves when that move finishes.
   */
  enqueueMove(moveStr, { duration = 220, showArrow = false } = {}) {
    return new Promise((resolve) => {
      const parsed = parseMove(moveStr);
      this.moveQueue.push({
        parsed,
        duration: parsed.isDouble ? Math.round(duration * 1.25) : duration,
        showArrow,
        resolve,
      });
      this._pumpQueue();
    });
  }

  /**
   * Apply a move instantaneously without animation (used for timeline seeking).
   */
  applyMoveInstant(moveStr) {
    const parsed = parseMove(moveStr);
    const affected = this._selectAffectedCubies(parsed);
    this._attachToPivot(affected);
    this.pivotGroup.rotation[parsed.axis] = parsed.angle;
    this.pivotGroup.updateMatrixWorld(true);
    this._detachFromPivot(affected);
    this._requestRender();
  }

  cancelAnimations() {
    if (this.currentAnim) {
      // Snap in-progress animation cleanly to its end before clearing
      const { parsed, affected, resolve } = this.currentAnim;
      this.pivotGroup.rotation[parsed.axis] = parsed.angle;
      this.pivotGroup.updateMatrixWorld(true);
      this._detachFromPivot(affected);
      this.currentAnim = null;
      resolve();
    }
    while (this.moveQueue.length > 0) {
      const item = this.moveQueue.shift();
      item.resolve();
    }
    this.clearMoveArrow();
  }

  get isAnimating() {
    return this.currentAnim !== null || this.moveQueue.length > 0;
  }

  _selectAffectedCubies(parsed) {
    if (parsed.coord === null) {
      return this.cubies.slice();
    }
    return this.cubies.filter((c) => Math.round(c.position[parsed.axis]) === parsed.coord);
  }

  _attachToPivot(cubies) {
    this.pivotGroup.rotation.set(0, 0, 0);
    this.pivotGroup.position.set(0, 0, 0);
    this.pivotGroup.updateMatrixWorld(true);
    for (const c of cubies) {
      this.pivotGroup.attach(c);
    }
  }

  _detachFromPivot(cubies) {
    for (const c of cubies) {
      this.cubeRoot.attach(c);
      // Snap position to exact integer grid {-1, 0, 1}
      c.position.set(
        Math.round(c.position.x),
        Math.round(c.position.y),
        Math.round(c.position.z)
      );
      // Snap rotation matrix entries to {-1, 0, 1} so floating-point drift never accumulates
      const m = new THREE.Matrix4().makeRotationFromQuaternion(c.quaternion);
      const e = m.elements;
      for (let i = 0; i < 16; i++) {
        e[i] = Math.round(e[i]);
      }
      c.quaternion.setFromRotationMatrix(m);
      c.updateMatrixWorld(true);
    }
    this.pivotGroup.rotation.set(0, 0, 0);
  }

  _pumpQueue() {
    if (this.currentAnim || this.moveQueue.length === 0) return;
    const next = this.moveQueue.shift();
    const affected = this._selectAffectedCubies(next.parsed);
    this._attachToPivot(affected);

    if (next.showArrow) {
      this.showMoveArrow(next.parsed.raw);
    }

    this.currentAnim = {
      parsed: next.parsed,
      affected,
      duration: Math.max(40, next.duration),
      startTime: performance.now(),
      showArrow: next.showArrow,
      resolve: next.resolve,
    };
    this._requestRender();
  }

  /**
   * Render a glowing 3D curved directional arrow on the turning face.
   */
  showMoveArrow(moveStr) {
    this.clearMoveArrow();
    const parsed = parseMove(moveStr);
    const group = new THREE.Group();

    const radius = parsed.coord === null ? 2.15 : 1.18;
    const sweep = parsed.isDouble ? Math.PI * 1.15 : Math.PI * 0.72;
    const sign = Math.sign(parsed.angle); // +1 = CCW around +axis, -1 = CW around +axis

    const startAngle = -sweep / 2;
    const endAngle = startAngle + sweep * sign;
    const segments = 28;
    const points = [];
    for (let i = 0; i <= segments; i++) {
      const a = startAngle + (endAngle - startAngle) * (i / segments);
      points.push(new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, 0));
    }

    const curve = new THREE.CatmullRomCurve3(points);
    const tubeGeo = new THREE.TubeGeometry(curve, 24, 0.055, 10, false);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.92,
    });
    const arcMesh = new THREE.Mesh(tubeGeo, mat);
    group.add(arcMesh);

    // Arrowhead cone at the end of the arc
    const tip = points[points.length - 1];
    const prev = points[points.length - 2];
    const tangent = tip.clone().sub(prev).normalize();
    const coneGeo = new THREE.ConeGeometry(0.145, 0.34, 14);
    const cone = new THREE.Mesh(coneGeo, mat);
    cone.position.copy(tip);
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent);
    group.add(cone);

    // Orient arc plane perpendicular to the rotation axis
    const dist = parsed.coord === null ? 0 : parsed.coord * 1.66;
    if (parsed.axis === "z") {
      group.position.set(0, 0, dist);
    } else if (parsed.axis === "x") {
      // Map local +Z to world +X via rotateY(+PI/2)
      group.rotation.y = Math.PI / 2;
      group.position.set(dist, 0, 0);
    } else if (parsed.axis === "y") {
      // Map local +Z to world +Y via rotateX(-PI/2)
      group.rotation.x = -Math.PI / 2;
      group.position.set(0, dist, 0);
    }

    this.arrowHolder.add(group);
    this.arrowGroup = group;
    this._requestRender();
  }

  clearMoveArrow() {
    if (this.arrowGroup) {
      this.arrowGroup.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) obj.material.dispose();
      });
      this.arrowHolder.remove(this.arrowGroup);
      this.arrowGroup = null;
      this._requestRender();
    }
  }

  _framingScale(aspect = this.camera ? this.camera.aspect : 1) {
    if (aspect >= 1.0) return 1.0;
    return Math.min(1.42, 1.0 / Math.max(0.7, aspect));
  }

  /**
   * Smoothly orbit camera to a preset view ("default", "U", "L", "F", "R", "B", "D").
   */
  focusCamera(presetName = "default", duration = 420) {
    const preset = CAMERA_PRESETS[presetName] || CAMERA_PRESETS.default;
    const scale = this._framingScale();
    this._lastFramingScale = scale;
    this.cameraTween = {
      startPos: this.camera.position.clone(),
      endPos: preset.pos.clone().multiplyScalar(scale),
      startTime: performance.now(),
      duration,
    };
    this._requestRender();
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);

    const newScale = this._framingScale(aspect);
    if (this._lastFramingScale && Math.abs(newScale - this._lastFramingScale) > 0.01) {
      const ratio = newScale / this._lastFramingScale;
      this.camera.position.multiplyScalar(ratio);
      this._lastFramingScale = newScale;
    }
    this._requestRender();
  }

  _raycastStickers(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const hits = this.raycaster.intersectObjects(this.stickerMeshes, false);
    return hits.length > 0 ? hits[0] : null;
  }

  _clearHover() {
    if (this.hoveredSticker) {
      this.hoveredSticker.material.emissive.setHex(0x000000);
      this.hoveredSticker = null;
      this._requestRender();
    }
  }

  _projectVectorToScreen(originWorld, dirWorld) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const p0 = originWorld.clone().project(this.camera);
    const p1 = originWorld.clone().add(dirWorld).project(this.camera);
    return new THREE.Vector2(
      ((p1.x - p0.x) * rect.width) / 2,
      (-(p1.y - p0.y) * rect.height) / 2
    );
  }

  /**
   * Given a sticker hit and 2D drag vector (dx, dy), determine the matching
   * Rubik's cube move using omega = N x V.
   */
  _resolveDragMove(sticker, dx, dy) {
    const cubie = sticker.userData.cubie;
    const cx = Math.round(cubie.position.x);
    const cy = Math.round(cubie.position.y);
    const cz = Math.round(cubie.position.z);

    const face = this._stickerWorldFace(sticker);
    if (!face) return null;
    const N = FACE_NORMALS[face];

    // Two world basis vectors orthogonal to N
    const tangents = [];
    if (Math.abs(N.x) < 0.5) tangents.push(new THREE.Vector3(1, 0, 0));
    if (Math.abs(N.y) < 0.5) tangents.push(new THREE.Vector3(0, 1, 0));
    if (Math.abs(N.z) < 0.5) tangents.push(new THREE.Vector3(0, 0, 1));

    const worldPos = new THREE.Vector3();
    sticker.getWorldPosition(worldPos);

    const drag2D = new THREE.Vector2(dx, dy).normalize();
    let bestTangent = null;
    let bestDot = 0;

    for (const T of tangents) {
      const screenT = this._projectVectorToScreen(worldPos, T);
      if (screenT.lengthSq() < 1e-4) continue;
      screenT.normalize();
      const dot = drag2D.dot(screenT);
      if (Math.abs(dot) > Math.abs(bestDot)) {
        bestDot = dot;
        bestTangent = T.clone().multiplyScalar(dot >= 0 ? 1 : -1);
      }
    }

    if (!bestTangent || Math.abs(bestDot) < 0.25) return null;

    // Instantaneous rotation axis omega = N x V (right-hand rule)
    const omega = new THREE.Vector3().crossVectors(N, bestTangent);
    const ox = Math.round(omega.x);
    const oy = Math.round(omega.y);
    const oz = Math.round(omega.z);

    let axis = null;
    let sign = 0;
    let layerCoord = 0;
    if (ox !== 0) {
      axis = "x";
      sign = ox;
      layerCoord = cx;
    } else if (oy !== 0) {
      axis = "y";
      sign = oy;
      layerCoord = cy;
    } else if (oz !== 0) {
      axis = "z";
      sign = oz;
      layerCoord = cz;
    } else {
      return null;
    }

    // Match (axis, layerCoord) to one of U/D/L/R/F/B/M/E/S
    for (const [moveFace, spec] of Object.entries(MOVE_SPECS)) {
      if (spec.coord === null) continue;
      if (spec.axis === axis && spec.coord === layerCoord) {
        const expectedSign = Math.sign(spec.baseAngle);
        return sign === expectedSign ? moveFace : `${moveFace}'`;
      }
    }
    return null;
  }

  _bindEvents() {
    const dom = this.renderer.domElement;

    dom.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      this.cameraTween = null;
      const hit = this._raycastStickers(e.clientX, e.clientY);

      if (this.interactionMode === "play" && hit) {
        // Lock camera orbit while checking if user is twisting a face
        this.controls.enabled = false;
        this.pointerState = {
          kind: "twist",
          sticker: hit.object,
          startX: e.clientX,
          startY: e.clientY,
          triggered: false,
        };
      } else if (this.interactionMode === "paint" && hit) {
        this.pointerState = {
          kind: "paint",
          sticker: hit.object,
          startX: e.clientX,
          startY: e.clientY,
        };
      } else {
        this.pointerState = null;
      }
    });

    dom.addEventListener("pointermove", (e) => {
      if (this.pointerState && this.pointerState.kind === "twist" && !this.pointerState.triggered) {
        const dx = e.clientX - this.pointerState.startX;
        const dy = e.clientY - this.pointerState.startY;
        if (Math.hypot(dx, dy) >= 14) {
          this.pointerState.triggered = true;
          const move = this._resolveDragMove(this.pointerState.sticker, dx, dy);
          if (move) {
            this.onUserTwist(move);
          }
        }
        return;
      }

      if (this.interactionMode === "paint" && !e.buttons) {
        const hit = this._raycastStickers(e.clientX, e.clientY);
        const target = hit ? hit.object : null;
        if (target !== this.hoveredSticker) {
          this._clearHover();
          if (target) {
            target.material.emissive.setHex(0x283548);
            this.hoveredSticker = target;
            this._requestRender();
          }
        }
      }
    });

    const endPointer = (e) => {
      if (this.pointerState) {
        if (this.pointerState.kind === "twist") {
          this.controls.enabled = true;
        } else if (this.pointerState.kind === "paint") {
          const dist = Math.hypot(
            e.clientX - this.pointerState.startX,
            e.clientY - this.pointerState.startY
          );
          if (dist < 6 && !this.isAnimating) {
            const sticker = this.pointerState.sticker;
            const si = this._stickerIndex(sticker);
            if (si >= 0) {
              this._applyStickerColor(sticker, this.activePaintColor);
              this.onStickerPaint(si, this.activePaintColor, this.getState());
            }
          }
        }
        this.pointerState = null;
      }
    };

    window.addEventListener("pointerup", endPointer);
    window.addEventListener("pointercancel", endPointer);
  }

  _requestRender() {
    this._needsRender = true;
    if (this._rafId === null) {
      this._rafId = requestAnimationFrame((now) => this._renderFrame(now));
    }
  }

  _renderFrame(now) {
    this._rafId = null;
    this._needsRender = false;

    if (this.currentAnim) {
      const anim = this.currentAnim;
      const rawT = Math.min(1, (now - anim.startTime) / anim.duration);
      const eased = easeInOutCubic(rawT);
      this.pivotGroup.rotation[anim.parsed.axis] = anim.parsed.angle * eased;

      if (rawT >= 1) {
        this.pivotGroup.rotation[anim.parsed.axis] = anim.parsed.angle;
        this.pivotGroup.updateMatrixWorld(true);
        this._detachFromPivot(anim.affected);
        const done = anim.resolve;
        this.currentAnim = null;
        this.onStateChange(this.getState());
        done();
        this._pumpQueue();
      }
    }

    if (this.cameraTween) {
      const tw = this.cameraTween;
      const rawT = Math.min(1, (now - tw.startTime) / tw.duration);
      const eased = easeInOutCubic(rawT);
      this.camera.position.lerpVectors(tw.startPos, tw.endPos, eased);
      this.camera.lookAt(0, 0, 0);
      if (rawT >= 1) {
        this.cameraTween = null;
      }
    }

    const controlsChanged = this.controls.update();
    this.renderer.render(this.scene, this.camera);

    if (
      this.currentAnim ||
      this.cameraTween ||
      this._orbitInteracting ||
      controlsChanged ||
      this._needsRender
    ) {
      this._rafId = requestAnimationFrame((t) => this._renderFrame(t));
    }
  }
}

/**
 * Main Application Wiring
 *
 * Connects:
 * - RubiksCube3D (3D viewport, drag-to-twist, click-to-paint, move arrows)
 * - SolverClient (auto-detects Local Python HTTP API vs Pyodide Web Worker)
 * - PlayModeController (virtual cube timer, scramble, undo/redo, hints)
 * - SolutionPlayer (animated step-by-step replay, stage chapters, speed)
 * - Synced 2D unfolded net, live validation, URL hash sharing & ?embed=1 mode
 */

import { RubiksCube3D, SOLVED_CUBE } from "./cube3d.js";
import { SolverClient } from "./solverClient.js";
import { PlayModeController, formatTime } from "./playMode.js";
import { SolutionPlayer, describeMove } from "./player.js";
import { SoundEffects } from "./sound.js";
import { CameraScanner } from "./cameraScanner.js";

const VALID_COLORS = ["y", "b", "r", "g", "o", "w"];
const NET_FACES = [
  { face: "U", offset: 0 },
  { face: "L", offset: 9 },
  { face: "F", offset: 18 },
  { face: "R", offset: 27 },
  { face: "B", offset: 36 },
  { face: "D", offset: 45 },
];

const GUIDED_TIPS = {
  U: "Top (U): Back edge at top, Front edge at bottom",
  L: "Left (L): Top edge up, Back at left, Front at right",
  F: "Front (F): Top edge up, Left at left, Right at right",
  R: "Right (R): Top edge up, Front at left, Back at right",
  B: "Back (B): Top edge up, Right at left, Left at right",
  D: "Down (D): Front edge at top, Back edge at bottom",
};

// DOM references
const el = {
  stage: document.getElementById("cube-stage"),
  engineStatus: document.getElementById("engine-status"),
  engineStatusText: document.getElementById("engine-status-text"),
  embedStatus: document.getElementById("embed-engine-pill"),
  embedStatusText: document.getElementById("embed-status-text"),
  stageModeHint: document.getElementById("stage-mode-hint"),
  stageBanner: document.getElementById("stage-banner"),
  bannerBadge: document.getElementById("banner-badge"),
  bannerTitle: document.getElementById("banner-title"),
  bannerSub: document.getElementById("banner-sub"),
  bannerAction: document.getElementById("banner-action"),
  toast: document.getElementById("toast"),

  // Play tab
  playTimer: document.getElementById("play-timer"),
  playMoves: document.getElementById("play-moves"),
  playBest: document.getElementById("play-best"),
  playAo5: document.getElementById("play-ao5"),
  playAo12: document.getElementById("play-ao12"),
  playPhaseBadge: document.getElementById("play-phase-badge"),
  chkInspection: document.getElementById("chk-inspection"),
  playHistoryCard: document.getElementById("play-history-card"),
  playHistoryList: document.getElementById("play-history-list"),
  btnClearHistory: document.getElementById("btn-clear-history"),
  btnPlayScramble: document.getElementById("btn-play-scramble"),
  btnPlayReset: document.getElementById("btn-play-reset"),
  btnPlayUndo: document.getElementById("btn-play-undo"),
  btnPlayRedo: document.getElementById("btn-play-redo"),
  btnPlayHint: document.getElementById("btn-play-hint"),
  btnSolveFromPlay: document.getElementById("btn-solve-from-play"),

  // Paint tab
  net2d: document.getElementById("net-2d"),
  guidedStepLabel: document.getElementById("guided-step-label"),
  btnOpenCamera: document.getElementById("btn-open-camera"),
  btnInferBottom: document.getElementById("btn-infer-bottom"),
  btnPaintClear: document.getElementById("btn-paint-clear"),
  btnPaintSolved: document.getElementById("btn-paint-solved"),
  validationBox: document.getElementById("validation-box"),
  validationText: document.getElementById("validation-text"),
  cubeStringInput: document.getElementById("cube-string-input"),
  btnApplyStr: document.getElementById("btn-apply-str"),
  btnCopyStr: document.getElementById("btn-copy-str"),
  btnSolveFromPaint: document.getElementById("btn-solve-from-paint"),

  // Replay tab
  chkSimplify: document.getElementById("chk-simplify"),
  btnRunSolve: document.getElementById("btn-run-solve"),
  btnCompareSolvers: document.getElementById("btn-compare-solvers"),
  compareResults: document.getElementById("compare-results"),
  replaySummary: document.getElementById("replay-summary"),
  replayCounter: document.getElementById("replay-counter"),
  replayScrubber: document.getElementById("replay-scrubber"),
  btnSeekStart: document.getElementById("btn-seek-start"),
  btnStepBack: document.getElementById("btn-step-back"),
  btnPlayPause: document.getElementById("btn-play-pause"),
  btnStepFwd: document.getElementById("btn-step-fwd"),
  btnSeekEnd: document.getElementById("btn-seek-end"),
  speedSlider: document.getElementById("speed-slider"),
  speedLabel: document.getElementById("speed-label"),
  chkHandsFree: document.getElementById("chk-hands-free"),
  stagesCard: document.getElementById("stages-card"),
  stagePills: document.getElementById("stage-pills"),
  movesCard: document.getElementById("moves-card"),
  movesTimeline: document.getElementById("moves-timeline"),
  btnCopyMoves: document.getElementById("btn-copy-moves"),

  // Shared
  btnCamReset: document.getElementById("btn-cam-reset"),
  btnShare: document.getElementById("btn-share"),
  btnTheme: document.getElementById("btn-theme"),
  btnSound: document.getElementById("btn-sound"),
  movePadCaption: document.getElementById("move-pad-caption"),
  notationGuide: document.getElementById("notation-guide"),

  // Mobile Menu Drawer
  mobileStatusPill: document.getElementById("mobile-status-pill"),
  mobileStatusShort: document.getElementById("mobile-status-short"),
  mobileMenu: document.getElementById("mobile-menu"),
  btnMenuOpen: document.getElementById("btn-menu-open"),
  btnEmbedMenu: document.getElementById("btn-embed-menu"),
  btnMenuClose: document.getElementById("btn-menu-close"),
  btnOpenNotation: document.getElementById("btn-open-notation"),
  menuNotationSection: document.getElementById("menu-notation-section"),
  menuEngineStatus: document.getElementById("menu-engine-status"),
  menuStatusText: document.getElementById("menu-status-text"),
  btnMenuTheme: document.getElementById("btn-menu-theme"),
  btnMenuSound: document.getElementById("btn-menu-sound"),
  chkMenuInspection: document.getElementById("chk-menu-inspection"),
  btnMenuShare: document.getElementById("btn-menu-share"),
  menuBest: document.getElementById("menu-best"),
  menuAo5: document.getElementById("menu-ao5"),
  menuAo12: document.getElementById("menu-ao12"),
  menuHistoryList: document.getElementById("menu-history-list"),
  btnMenuClearHistory: document.getElementById("btn-menu-clear-history"),
};

// App state
let activeMode = "play";
let activePaintColor = "r";
let selectedSolver = "Kociemba";
let ambiguousBottomIndices = new Set();
let validateTimer = null;
let toastTimer = null;
let cachedSolutions = {};

// Handle ?embed=1 compact iframe mode & ?theme=light|dark
const THEME_KEY = "rubik_solver_theme";
const urlParams = new URLSearchParams(window.location.search);
if (urlParams.get("embed") === "1") {
  document.body.classList.add("embed-mode");
  if (el.notationGuide) {
    el.notationGuide.open = false;
  }
}

function applyTheme(theme, persist = false) {
  const normalized = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = normalized;
  const label = normalized === "light" ? "☾ Dark" : "☀ Light";
  if (el.btnTheme) el.btnTheme.textContent = label;
  if (el.btnMenuTheme) el.btnMenuTheme.textContent = label;
  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, normalized);
    } catch {
      // ignore storage errors in sandboxed iframes
    }
  }
}

(function initTheme() {
  const paramTheme = urlParams.get("theme");
  if (paramTheme === "light" || paramTheme === "dark") {
    applyTheme(paramTheme, false);
    return;
  }
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") {
      applyTheme(saved, false);
      return;
    }
  } catch {
    // ignore
  }
  const prefersLight =
    window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
  applyTheme(prefersLight ? "light" : "dark", false);
})();

function showToast(message) {
  el.toast.textContent = message;
  el.toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.add("hidden"), 2600);
}

function updateEngineStatus({ state, label }) {
  const cls =
    state === "ready"
      ? "status-ready"
      : state === "error"
      ? "status-error"
      : "status-loading";
  const pills = [el.engineStatus, el.embedStatus, el.mobileStatusPill, el.menuEngineStatus];
  for (const pill of pills) {
    if (!pill) continue;
    pill.classList.remove("status-ready", "status-loading", "status-error");
    pill.classList.add(cls);
  }
  el.engineStatusText.textContent = label;
  el.embedStatusText.textContent = label;
  if (el.menuStatusText) el.menuStatusText.textContent = label;
  if (el.mobileStatusShort) {
    el.mobileStatusShort.textContent =
      state === "ready" ? "Ready" : state === "error" ? "Error" : "Loading";
  }
}

// Initialize core controllers
const netCells = new Array(54);
const sound = new SoundEffects();
const solverClient = new SolverClient(updateEngineStatus);

const cube3d = new RubiksCube3D(el.stage, {
  onUserTwist: (move) => {
    if (activeMode === "play") {
      playMode.performMove(move);
    }
  },
  onStickerPaint: (index, color, cubeStr) => {
    ambiguousBottomIndices.delete(index - 45);
    syncPaintDisplays(cubeStr);
    scheduleValidation(cubeStr);
  },
  onStateChange: (cubeStr) => {
    syncPaintDisplays(cubeStr);
  },
});

const playMode = new PlayModeController(cube3d, solverClient, renderPlayState, sound);
const player = new SolutionPlayer(cube3d, renderReplayState, sound);

const cameraScanner = new CameraScanner(
  {
    modal: document.getElementById("camera-modal"),
    video: document.getElementById("scan-video"),
    faceTitle: document.getElementById("scan-face-title"),
    faceTip: document.getElementById("scan-face-tip"),
    facePills: Array.from(document.querySelectorAll(".scan-face-pill")),
    previewGrid: document.getElementById("scan-preview-grid"),
    cameraStatus: document.getElementById("scan-status"),
    chkMirror: document.getElementById("chk-scan-mirror"),
    btnClose: document.getElementById("btn-scan-close"),
    btnSwitchCam: document.getElementById("btn-scan-switch"),
    btnFreeze: document.getElementById("btn-scan-freeze"),
    btnCapture: document.getElementById("btn-scan-capture"),
    btnInferFinish: document.getElementById("btn-scan-infer"),
  },
  {
    onFaceCaptured: (offset, colors9, faceKey) => {
      const chars = cube3d.getState().split("");
      for (let i = 0; i < 9; i++) {
        chars[offset + i] = colors9[i];
      }
      const nextState = chars.join("");
      cube3d.setState(nextState);
      cube3d.focusCamera(faceKey);
      syncPaintDisplays(nextState);
      scheduleValidation(nextState);
    },
    onInferBottom: () => runInferBottom(),
    onFinish: () => {
      cube3d.focusCamera("default");
      scheduleValidation(cube3d.getState());
    },
    onToast: showToast,
  }
);

// Build synced 2D unfolded net
function build2DNet() {
  el.net2d.innerHTML = "";
  for (const { face, offset } of NET_FACES) {
    const faceDiv = document.createElement("div");
    faceDiv.className = "net-face";
    faceDiv.dataset.face = face;
    for (let i = 0; i < 9; i++) {
      const idx = offset + i;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "net-cell c-blank";
      btn.title = `${face}${i + 1}`;
      btn.dataset.index = String(idx);
      btn.addEventListener("click", () => {
        if (cube3d.isAnimating) return;
        ambiguousBottomIndices.delete(idx - 45);
        cube3d.setStickerByIndex(idx, activePaintColor);
        const s = cube3d.getState();
        syncPaintDisplays(s);
        scheduleValidation(s);
      });
      faceDiv.appendChild(btn);
      netCells[idx] = btn;
    }
    el.net2d.appendChild(faceDiv);
  }
}

function syncPaintDisplays(cubeStr) {
  const counts = { y: 0, b: 0, r: 0, g: 0, o: 0, w: 0 };
  for (let i = 0; i < 54; i++) {
    const c = cubeStr[i] || ".";
    if (counts[c] !== undefined) counts[c] += 1;
    const cell = netCells[i];
    if (cell) {
      cell.className = `net-cell ${c === "." ? "c-blank" : `c-${c}`}`;
      if (i >= 45 && ambiguousBottomIndices.has(i - 45)) {
        cell.classList.add("ambiguous");
      }
    }
  }

  for (const c of VALID_COLORS) {
    const badge = document.querySelector(`[data-count="${c}"]`);
    if (!badge) continue;
    badge.textContent = String(counts[c]);
    badge.classList.remove("count-low", "count-high");
    if (counts[c] < 9) badge.classList.add("count-low");
    if (counts[c] > 9) badge.classList.add("count-high");
  }

  if (document.activeElement !== el.cubeStringInput) {
    el.cubeStringInput.value = cubeStr;
  }
}

function scheduleValidation(cubeStr) {
  clearTimeout(validateTimer);
  // Instant local quick check for blanks/counts
  if (cubeStr.includes(".")) {
    setValidationUI(false, "Fill all 54 stickers (or click Auto-Infer Bottom once the first 5 faces are filled).");
    return;
  }
  validateTimer = setTimeout(async () => {
    try {
      const res = await solverClient.validate(cubeStr);
      setValidationUI(res.valid, res.message);
    } catch {
      // Fallback basic check while Pyodide is still booting
      const counts = VALID_COLORS.every(
        (c) => cubeStr.split(c).length - 1 === 9
      );
      setValidationUI(
        counts,
        counts
          ? "Colors look balanced (full solvability check will run when Python finishes loading)."
          : "Each color must appear exactly 9 times."
      );
    }
  }, 180);
}

function setValidationUI(isValid, message) {
  el.validationBox.classList.toggle("valid", isValid);
  el.validationBox.classList.toggle("invalid", !isValid);
  el.validationText.textContent = message;
}

// Mode switching
function switchMode(mode) {
  activeMode = mode;
  player.pause();
  cube3d.setMode(mode);
  playMode.setActive(mode === "play");

  document.querySelectorAll(".mode-tab").forEach((btn) => {
    const isThis = btn.dataset.mode === mode;
    btn.classList.toggle("active", isThis);
    btn.setAttribute("aria-selected", String(isThis));
  });

  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `panel-${mode}`);
  });

  if (mode === "play") {
    el.stageModeHint.textContent = "Drag a sticker to twist · Drag background to orbit";
    renderPlayState(playMode.getSnapshot());
  } else if (mode === "paint") {
    el.stageModeHint.textContent = "Click any sticker to paint · Drag to orbit";
    hideBanner();
    const s = cube3d.getState();
    syncPaintDisplays(s);
    scheduleValidation(s);
  } else if (mode === "replay") {
    el.stageModeHint.textContent = "Space: Play/Pause · ←/→: Step · Drag to orbit";
    renderReplayState(player.getSnapshot());
  }
}

function showBanner({ badge, title, sub, solved = false, actionLabel = null, onAction = null }) {
  el.stageBanner.classList.remove("hidden");
  el.stageBanner.classList.toggle("banner-solved", solved);
  el.bannerBadge.textContent = badge;
  el.bannerTitle.textContent = title;
  el.bannerSub.textContent = sub || "";
  if (actionLabel && onAction) {
    el.bannerAction.textContent = actionLabel;
    el.bannerAction.classList.remove("hidden");
    el.bannerAction.onclick = onAction;
  } else {
    el.bannerAction.classList.add("hidden");
    el.bannerAction.onclick = null;
  }
}

function hideBanner() {
  el.stageBanner.classList.add("hidden");
}

// Render Play Mode HUD
function renderPlayState(snap) {
  if (snap.phase === "inspecting") {
    if (snap.inspectionRemainingMs >= 0) {
      el.playTimer.textContent = `${Math.ceil(snap.inspectionRemainingMs / 1000)}s`;
    } else {
      el.playTimer.textContent = "+2s";
    }
  } else {
    el.playTimer.textContent = formatTime(snap.elapsedMs);
  }

  el.playMoves.textContent = String(snap.moveCount);
  const bestText = snap.bestTimeMs ? formatTime(snap.bestTimeMs) : "—";
  const ao5Text = formatTime(snap.ao5Ms);
  const ao12Text = formatTime(snap.ao12Ms);
  el.playBest.textContent = bestText;
  if (el.playAo5) el.playAo5.textContent = ao5Text;
  if (el.playAo12) el.playAo12.textContent = ao12Text;
  if (el.menuBest) el.menuBest.textContent = bestText;
  if (el.menuAo5) el.menuAo5.textContent = ao5Text;
  if (el.menuAo12) el.menuAo12.textContent = ao12Text;
  if (el.chkInspection) el.chkInspection.checked = snap.inspectionEnabled;
  if (el.chkMenuInspection) el.chkMenuInspection.checked = snap.inspectionEnabled;
  el.btnPlayUndo.disabled = !snap.canUndo;
  el.btnPlayRedo.disabled = !snap.canRedo;
  el.btnPlayScramble.disabled = snap.phase === "scrambling";

  const phaseLabels = {
    idle: ["Free Play", ""],
    scrambling: ["Scrambling…", "phase-ready"],
    inspecting: [
      snap.inspectionRemainingMs >= 0 ? "Inspecting" : "Overtime (+2s)",
      "phase-ready",
    ],
    ready: ["Ready — Twist!", "phase-ready"],
    timing: ["Solving", "phase-timing"],
    solved: ["Solved!", "phase-solved"],
  };
  const [text, cls] = phaseLabels[snap.phase] || ["Free Play", ""];
  el.playPhaseBadge.textContent = text;
  el.playPhaseBadge.className = `phase-tag ${cls}`;

  // Recent solves list (desktop sidebar + mobile menu drawer)
  if (el.playHistoryCard && el.playHistoryList) {
    const hasHistory = snap.history && snap.history.length > 0;
    const key = hasHistory ? `${snap.history.length}:${snap.history[0].ts}` : "";
    if (hasHistory) {
      el.playHistoryCard.classList.remove("hidden");
      if (el.playHistoryList.dataset.key !== key) {
        el.playHistoryList.dataset.key = key;
        const renderInto = (container) => {
          if (!container) return;
          container.innerHTML = "";
          snap.history.slice(0, 12).forEach((entry, i) => {
            const row = document.createElement("div");
            row.className = "history-row";
            const pen = entry.penalty ? `<span class="penalty">${entry.penalty}</span>` : "";
            row.innerHTML = `<span class="muted-xs">#${snap.history.length - i}</span><strong class="mono">${formatTime(entry.timeMs)}${pen}</strong><span class="muted-xs">${entry.moves} moves</span>`;
            container.appendChild(row);
          });
        };
        renderInto(el.playHistoryList);
        renderInto(el.menuHistoryList);
      }
    } else {
      el.playHistoryCard.classList.add("hidden");
      el.playHistoryList.innerHTML = "";
      el.playHistoryList.dataset.key = "";
      if (el.menuHistoryList) {
        el.menuHistoryList.innerHTML = `<div class="muted-xs">No timed solves yet — hit Scramble to start!</div>`;
      }
    }
  }

  if (activeMode !== "play") return;

  if (snap.phase === "solved") {
    const rec = snap.isNewRecord ? " · New Best!" : "";
    const penNote = snap.penaltyMs > 0 ? " (incl. +2s inspection)" : "";
    showBanner({
      badge: "✓",
      title: `Solved in ${formatTime(snap.elapsedMs)}!${penNote}`,
      sub: `${snap.moveCount} moves (${snap.tps.toFixed(2)} TPS)${rec}`,
      solved: true,
      actionLabel: "Scramble Again",
      onAction: () => playMode.scramble(),
    });
  } else if (snap.lastHint) {
    if (snap.lastHint.move) {
      showBanner({
        badge: snap.lastHint.move,
        title: `Hint: ${describeMove(snap.lastHint.move)}`,
        sub: `${snap.lastHint.remaining} moves to solve (${snap.lastHint.solver})`,
        actionLabel: "Apply Move",
        onAction: () => playMode.performMove(snap.lastHint.move),
      });
    } else {
      showBanner({
        badge: "i",
        title: snap.lastHint.text,
        sub: "",
      });
    }
  } else {
    hideBanner();
  }
}

// Render Replay Mode UI
function renderReplayState(snap) {
  const has = snap.hasSolution;
  el.replayScrubber.max = String(snap.totalMoves);
  el.replayScrubber.value = String(snap.currentIndex);
  el.replayScrubber.disabled = !has || snap.totalMoves === 0;
  el.btnSeekStart.disabled = !has || snap.currentIndex === 0;
  el.btnStepBack.disabled = !has || snap.currentIndex === 0;
  el.btnPlayPause.disabled = !has || snap.totalMoves === 0;
  el.btnStepFwd.disabled = !has || snap.currentIndex >= snap.totalMoves;
  el.btnSeekEnd.disabled = !has || snap.currentIndex >= snap.totalMoves;
  el.btnPlayPause.textContent = snap.playing ? "Pause" : "Play";

  el.replayCounter.textContent = `${snap.currentIndex} / ${snap.totalMoves}`;
  el.speedLabel.textContent = `${snap.speed.toFixed(2).replace(/\.00$/, ".0")}×`;

  if (!has) {
    el.replaySummary.textContent = "Click Solve Cube to compute moves";
    el.stagesCard.classList.add("hidden");
    el.movesCard.classList.add("hidden");
    if (activeMode === "replay") hideBanner();
    return;
  }

  const saved =
    snap.rawMoveCount > snap.totalMoves
      ? ` (simplified from ${snap.rawMoveCount})`
      : "";
  el.replaySummary.textContent = `${snap.solverName} · ${snap.totalMoves} moves${saved} · ${snap.elapsedMs}ms`;

  // Stage chapters
  if (snap.stages.length > 0) {
    el.stagesCard.classList.remove("hidden");
    el.stagePills.innerHTML = "";
    snap.stages.forEach((stage, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `stage-pill${idx === snap.activeStageIdx ? " active" : ""}`;
      btn.textContent = `${stage.name} (${stage.moves.length})`;
      btn.addEventListener("click", () => player.seek(stage.start_index));
      el.stagePills.appendChild(btn);
    });
  } else {
    el.stagesCard.classList.add("hidden");
  }

  // Move chips
  if (snap.moves.length > 0) {
    el.movesCard.classList.remove("hidden");
    if (el.movesTimeline.childElementCount !== snap.moves.length || el.movesTimeline.dataset.key !== snap.moves.join(" ")) {
      el.movesTimeline.innerHTML = "";
      el.movesTimeline.dataset.key = snap.moves.join(" ");
      snap.moves.forEach((m, idx) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "move-chip";
        chip.textContent = m;
        chip.title = `${m}: ${describeMove(m)}`;
        chip.dataset.idx = String(idx);
        chip.addEventListener("click", () => player.seek(idx + 1));
        el.movesTimeline.appendChild(chip);
      });
    }
    Array.from(el.movesTimeline.children).forEach((chip, idx) => {
      chip.classList.toggle("done", idx < snap.currentIndex);
      chip.classList.toggle("current", idx === snap.currentIndex);
      if (idx === snap.currentIndex) {
        chip.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    });
  } else {
    el.movesCard.classList.add("hidden");
  }

  if (activeMode === "replay") {
    if (snap.totalMoves === 0 || snap.currentIndex >= snap.totalMoves) {
      showBanner({
        badge: "✓",
        title: snap.totalMoves === 0 ? "Cube is already solved!" : "Solution complete!",
        sub: `${snap.solverName} · ${snap.totalMoves} moves`,
        solved: true,
        actionLabel: snap.totalMoves > 0 ? "Replay" : null,
        onAction: snap.totalMoves > 0 ? () => { player.seek(0); player.play(); } : null,
      });
    } else {
      const stageName =
        snap.activeStageIdx >= 0 ? ` · ${snap.stages[snap.activeStageIdx].name}` : "";
      showBanner({
        badge: snap.nextMove,
        title: snap.nextMoveText,
        sub: `Next move ${snap.currentIndex + 1} of ${snap.totalMoves}${stageName}`,
      });
    }
  }
}

// Infer bottom face from first 45 stickers (Top+Left+Front+Right+Back)
async function runInferBottom() {
  const current = cube3d.getState();
  const first45 = current.slice(0, 45);
  if (first45.includes(".")) {
    showToast("Please finish painting Top, Left, Front, Right, and Back first.");
    return false;
  }
  el.btnInferBottom.disabled = true;
  try {
    const res = await solverClient.inferBottom(first45);
    if (!res.ok) {
      showToast(res.error || "Could not infer bottom face.");
      return false;
    }
    ambiguousBottomIndices = new Set(res.ambiguous_indices || []);
    const updated = first45 + res.bottom;
    cube3d.setState(updated);
    cube3d.focusCamera("D");
    scheduleValidation(updated);
    if (res.complete) {
      showToast("Bottom face automatically deduced!");
    } else {
      showToast(
        `Deduced most of bottom face — fill highlighted edge(s): ${res.ambiguous_locations.join(", ")}`
      );
    }
    return true;
  } catch (err) {
    showToast(`Inference error: ${err.message}`);
    return false;
  } finally {
    el.btnInferBottom.disabled = false;
  }
}

// Run solver and load into Replay player
async function runSolve(method = selectedSolver, cubeStrOverride = null) {
  const startState = cubeStrOverride || cube3d.getState();
  el.btnRunSolve.disabled = true;
  el.btnRunSolve.textContent = `Solving (${method})…`;

  try {
    const res = await solverClient.solve(startState, method, el.chkSimplify.checked);
    if (!res.ok) {
      showToast(res.error || "Could not solve this cube state.");
      return null;
    }
    cachedSolutions[method] = { cube: startState, res };
    player.loadSolution(startState, res);
    return res;
  } catch (err) {
    showToast(`Solver error: ${err.message}`);
    return null;
  } finally {
    el.btnRunSolve.disabled = false;
    el.btnRunSolve.textContent = "Solve Cube";
  }
}

async function compareAllSolvers() {
  const startState = player.initialCubeStr && activeMode === "replay"
    ? player.initialCubeStr
    : cube3d.getState();

  el.btnCompareSolvers.disabled = true;
  el.btnCompareSolvers.textContent = "Comparing…";
  el.compareResults.classList.remove("hidden");
  el.compareResults.innerHTML = `<div class="muted-xs" style="grid-column:span 3">Running Beginner, CFOP & Kociemba…</div>`;

  const methods = ["Kociemba", "CFOP", "Beginner"];
  const results = [];
  for (const m of methods) {
    try {
      const res = await solverClient.solve(startState, m, el.chkSimplify.checked);
      results.push({ method: m, res });
      if (res.ok) cachedSolutions[m] = { cube: startState, res };
    } catch (err) {
      results.push({ method: m, res: { ok: false, error: err.message } });
    }
  }

  el.compareResults.innerHTML = "";
  for (const { method, res } of results) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "compare-chip";
    if (res.ok) {
      chip.innerHTML = `<span>${method}</span><strong>${res.move_count} moves</strong><span class="muted-xs">${res.elapsed_ms}ms</span>`;
      chip.addEventListener("click", () => {
        selectSolverUI(method);
        player.loadSolution(startState, res);
      });
    } else {
      chip.innerHTML = `<span>${method}</span><strong style="color:var(--danger)">Error</strong>`;
      chip.title = res.error || "";
    }
    el.compareResults.appendChild(chip);
  }

  // Load selected solver if it succeeded
  const chosen = results.find((r) => r.method === selectedSolver && r.res.ok);
  if (chosen) {
    player.loadSolution(startState, chosen.res);
  }

  el.btnCompareSolvers.disabled = false;
  el.btnCompareSolvers.textContent = "Compare All 3";
}

function selectSolverUI(solverName) {
  selectedSolver = solverName;
  document.querySelectorAll(".solver-choice").forEach((b) => {
    b.classList.toggle("active", b.dataset.solver === solverName);
  });
}

function setPaintColor(c) {
  if (!VALID_COLORS.includes(c)) return;
  activePaintColor = c;
  cube3d.setPaintColor(c);
  document.querySelectorAll(".swatch").forEach((b) => {
    b.classList.toggle("active", b.dataset.color === c);
  });
}

// Event bindings
function bindUIEvents() {
  // Mode tabs
  document.querySelectorAll(".mode-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchMode(btn.dataset.mode));
  });

  // Camera, Sound, Theme, Menu Drawer & Share
  el.btnCamReset.addEventListener("click", () => cube3d.focusCamera("default"));

  const updateSoundLabels = () => {
    const label = sound.enabled ? "🔊 Sound" : "🔇 Muted";
    if (el.btnSound) el.btnSound.textContent = label;
    if (el.btnMenuSound) el.btnMenuSound.textContent = label;
  };
  updateSoundLabels();

  const toggleSound = () => {
    sound.toggle();
    updateSoundLabels();
    if (sound.enabled) sound.playTurn(false);
  };
  if (el.btnSound) el.btnSound.addEventListener("click", toggleSound);
  if (el.btnMenuSound) el.btnMenuSound.addEventListener("click", toggleSound);

  const toggleTheme = () => {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    applyTheme(next, true);
  };
  if (el.btnTheme) el.btnTheme.addEventListener("click", toggleTheme);
  if (el.btnMenuTheme) el.btnMenuTheme.addEventListener("click", toggleTheme);

  const shareCurrentCube = async () => {
    const state = cube3d.getState();
    const url = new URL(window.location.href);
    url.hash = `cube=${encodeURIComponent(state)}&mode=${activeMode}&solver=${selectedSolver}`;
    try {
      await navigator.clipboard.writeText(url.toString());
      showToast("Shareable cube link copied!");
    } catch {
      window.location.hash = url.hash;
      showToast("Updated URL hash with current cube!");
    }
  };
  el.btnShare.addEventListener("click", shareCurrentCube);
  if (el.btnMenuShare) {
    el.btnMenuShare.addEventListener("click", async () => {
      await shareCurrentCube();
      closeMobileMenu();
    });
  }

  const openMobileMenu = (scrollToNotation = false) => {
    if (!el.mobileMenu) return;
    el.mobileMenu.classList.remove("hidden");
    if (el.btnMenuOpen) el.btnMenuOpen.setAttribute("aria-expanded", "true");
    if (scrollToNotation && el.menuNotationSection) {
      el.menuNotationSection.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };
  const closeMobileMenu = () => {
    if (!el.mobileMenu) return;
    el.mobileMenu.classList.add("hidden");
    if (el.btnMenuOpen) el.btnMenuOpen.setAttribute("aria-expanded", "false");
  };

  if (el.btnMenuOpen) el.btnMenuOpen.addEventListener("click", () => openMobileMenu(false));
  if (el.btnEmbedMenu) el.btnEmbedMenu.addEventListener("click", () => openMobileMenu(false));
  if (el.btnOpenNotation) el.btnOpenNotation.addEventListener("click", () => openMobileMenu(true));
  if (el.btnMenuClose) el.btnMenuClose.addEventListener("click", closeMobileMenu);
  if (el.mobileMenu) {
    el.mobileMenu.addEventListener("click", (e) => {
      if (e.target === el.mobileMenu) closeMobileMenu();
    });
  }
  if (el.chkMenuInspection) {
    el.chkMenuInspection.addEventListener("change", (e) => {
      playMode.setInspectionEnabled(e.target.checked);
    });
  }
  if (el.btnMenuClearHistory) {
    el.btnMenuClearHistory.addEventListener("click", () => {
      playMode.clearHistory();
      showToast("Solve history cleared.");
    });
  }

  // Play Mode controls
  el.btnPlayScramble.addEventListener("click", () => playMode.scramble(20));
  el.btnPlayReset.addEventListener("click", () => playMode.reset());
  el.btnPlayUndo.addEventListener("click", () => playMode.undo());
  el.btnPlayRedo.addEventListener("click", () => playMode.redo());
  if (el.chkInspection) {
    el.chkInspection.addEventListener("change", (e) => {
      playMode.setInspectionEnabled(e.target.checked);
    });
  }
  if (el.btnClearHistory) {
    el.btnClearHistory.addEventListener("click", () => {
      playMode.clearHistory();
      showToast("Solve history cleared.");
    });
  }
  el.btnPlayHint.addEventListener("click", async () => {
    el.btnPlayHint.disabled = true;
    try {
      await playMode.requestHint(selectedSolver);
    } catch (err) {
      showToast(`Hint failed: ${err.message}`);
    } finally {
      el.btnPlayHint.disabled = false;
    }
  });

  const defaultCaption = "Hover any button to see its meaning & 3D arrow preview";
  document.querySelectorAll(".move-btn[data-move]").forEach((btn) => {
    const move = btn.dataset.move;
    const desc = describeMove(move);
    btn.title = `${move}: ${desc}`;
    btn.addEventListener("click", () => playMode.performMove(move));

    const previewMove = () => {
      if (el.movePadCaption) {
        el.movePadCaption.innerHTML = `<strong>${move}</strong><span>${desc}</span>`;
      }
      if (activeMode === "play" && !cube3d.isAnimating) {
        cube3d.showMoveArrow(move);
      }
    };

    const clearPreview = () => {
      if (el.movePadCaption) {
        el.movePadCaption.textContent = defaultCaption;
      }
      if (activeMode === "play" && !cube3d.isAnimating) {
        const hintMove = playMode.lastHint && playMode.lastHint.move;
        if (hintMove) {
          cube3d.showMoveArrow(hintMove);
        } else {
          cube3d.clearMoveArrow();
        }
      }
    };

    btn.addEventListener("pointerenter", previewMove);
    btn.addEventListener("focus", previewMove);
    btn.addEventListener("pointerleave", clearPreview);
    btn.addEventListener("blur", clearPreview);
  });

  el.btnSolveFromPlay.addEventListener("click", async () => {
    const current = cube3d.getState();
    switchMode("replay");
    await runSolve(selectedSolver, current);
  });

  // Paint Mode controls
  document.querySelectorAll(".swatch[data-color]").forEach((btn) => {
    btn.addEventListener("click", () => setPaintColor(btn.dataset.color));
  });

  document.querySelectorAll(".face-focus-btn[data-face]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.dataset.face;
      document.querySelectorAll(".face-focus-btn").forEach((x) => {
        x.classList.toggle("active", x === btn);
      });
      el.guidedStepLabel.textContent = GUIDED_TIPS[f] || "";
      cube3d.focusCamera(f);
    });
  });

  el.btnPaintSolved.addEventListener("click", () => {
    ambiguousBottomIndices.clear();
    cube3d.setState(SOLVED_CUBE);
    scheduleValidation(SOLVED_CUBE);
  });

  el.btnPaintClear.addEventListener("click", () => {
    ambiguousBottomIndices.clear();
    // Keep standard centers so user has orientation anchors
    const blank = Array(54).fill(".");
    const centers = { 4: "y", 13: "b", 22: "r", 31: "g", 40: "o", 49: "w" };
    for (const [idx, col] of Object.entries(centers)) {
      blank[Number(idx)] = col;
    }
    const s = blank.join("");
    cube3d.setState(s);
    scheduleValidation(s);
  });

  if (el.btnOpenCamera) {
    el.btnOpenCamera.addEventListener("click", () => cameraScanner.open(0));
  }

  el.btnInferBottom.addEventListener("click", () => runInferBottom());

  el.btnApplyStr.addEventListener("click", () => {
    const raw = el.cubeStringInput.value.trim().toLowerCase();
    if (raw.length !== 54) {
      showToast("Cube string must be exactly 54 characters.");
      return;
    }
    ambiguousBottomIndices.clear();
    cube3d.setState(raw);
    scheduleValidation(raw);
  });

  el.btnCopyStr.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(cube3d.getState());
      showToast("54-char cube string copied!");
    } catch {
      showToast("Copy failed — select from the input field.");
    }
  });

  el.btnSolveFromPaint.addEventListener("click", async () => {
    const current = cube3d.getState();
    switchMode("replay");
    await runSolve(selectedSolver, current);
  });

  // Replay Mode controls
  document.querySelectorAll(".solver-choice[data-solver]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectSolverUI(btn.dataset.solver);
      const cached = cachedSolutions[selectedSolver];
      if (cached && player.initialCubeStr && cached.cube === player.initialCubeStr) {
        player.loadSolution(cached.cube, cached.res);
      }
    });
  });

  el.btnRunSolve.addEventListener("click", () => {
    const state =
      player.initialCubeStr && player.currentIndex > 0
        ? player.initialCubeStr
        : cube3d.getState();
    runSolve(selectedSolver, state);
  });
  el.btnCompareSolvers.addEventListener("click", compareAllSolvers);

  el.btnPlayPause.addEventListener("click", () => player.togglePlay());
  el.btnStepFwd.addEventListener("click", () => player.stepForward());
  el.btnStepBack.addEventListener("click", () => player.stepBack());
  el.btnSeekStart.addEventListener("click", () => player.seek(0));
  el.btnSeekEnd.addEventListener("click", () => player.seek(player.moves.length));
  el.replayScrubber.addEventListener("input", (e) => {
    player.seek(Number(e.target.value));
  });
  el.speedSlider.addEventListener("input", (e) => {
    player.setSpeed(Number(e.target.value));
  });
  el.chkHandsFree.addEventListener("change", (e) => {
    player.setHandsFree(e.target.checked);
  });
  el.btnCopyMoves.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(player.moves.join(" "));
      showToast("Solution moves copied!");
    } catch {
      showToast("Could not copy to clipboard.");
    }
  });

  // Global keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && el.mobileMenu && !el.mobileMenu.classList.contains("hidden")) {
      closeMobileMenu();
      return;
    }
    if (e.target && ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) {
      return;
    }

    if (activeMode === "play") {
      playMode.handleKeyDown(e);
    } else if (activeMode === "paint") {
      const k = e.key.toLowerCase();
      if (VALID_COLORS.includes(k) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        setPaintColor(k);
      }
    } else if (activeMode === "replay") {
      if (e.code === "Space") {
        e.preventDefault();
        player.togglePlay();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        player.stepForward();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        player.stepBack();
      } else if (e.key === "Home") {
        e.preventDefault();
        player.seek(0);
      } else if (e.key === "End") {
        e.preventDefault();
        player.seek(player.moves.length);
      }
    }
  });
}

// Parse optional URL hash (#cube=...&mode=...&solver=...)
function applyInitialHash() {
  const hash = window.location.hash.replace(/^#/, "");
  if (!hash) return;
  const params = new URLSearchParams(hash);
  const cube = params.get("cube");
  const mode = params.get("mode");
  const solver = params.get("solver");

  if (solver && ["Kociemba", "CFOP", "Beginner"].includes(solver)) {
    selectSolverUI(solver);
  }
  if (cube && cube.length === 54) {
    cube3d.setState(cube.toLowerCase());
  }
  if (mode && ["play", "paint", "replay"].includes(mode)) {
    switchMode(mode);
  }
}

// Bootstrap
build2DNet();
bindUIEvents();
syncPaintDisplays(cube3d.getState());
setPaintColor("r");
applyInitialHash();
renderPlayState(playMode.getSnapshot());

// Kick off solver engine detection / Pyodide background boot without blocking Play Mode
solverClient.init().catch(() => {
  // Status pill already displays error details; Play Mode stays 100% usable
});

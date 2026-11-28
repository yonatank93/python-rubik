/**
 * Play Mode Controller (Interactive Virtual Rubik's Cube)
 *
 * Manages:
 * - Instant client-side WCA scramble generation (0ms, no Python wait needed)
 * - Optional WCA 15-second inspection countdown (with 8s/12s audio cues & +2s overtime)
 * - Auto-start high-resolution timer on first move after scramble
 * - Move counter (HTM), TPS, Solve History (last 50 solves), Best, Ao5, and Ao12
 * - Undo / Redo history stack
 * - Keyboard bindings (U/D/L/R/F/B/M/E/S/X/Y/Z + Shift for prime)
 * - Hint button (asks SolverClient for next optimal move & displays 3D arrow)
 */

import { SOLVED_CUBE, invertMove } from "./cube3d.js";

const BEST_TIME_KEY = "rubik_solver_best_time_ms";
const HISTORY_KEY = "rubik_solver_solve_history";
const INSPECTION_KEY = "rubik_solver_wca_inspection";
const MAX_HISTORY = 50;

const SCRAMBLE_FACES = ["U", "D", "L", "R", "F", "B"];
const AXIS_GROUP = { U: 0, D: 0, L: 1, R: 1, F: 2, B: 2 };
const MODIFIERS = ["", "'", "2"];
const ROTATION_ONLY = new Set(["X", "Y", "Z"]);

export function generateLocalScramble(length = 20) {
  const moves = [];
  let prevFace = null;
  let prevAxis = null;
  let prevPrevAxis = null;

  while (moves.length < length) {
    const face = SCRAMBLE_FACES[Math.floor(Math.random() * SCRAMBLE_FACES.length)];
    const axis = AXIS_GROUP[face];
    if (face === prevFace) continue;
    if (prevAxis === axis && prevPrevAxis === axis) continue;
    const mod = MODIFIERS[Math.floor(Math.random() * MODIFIERS.length)];
    moves.push(face + mod);
    prevPrevAxis = prevAxis;
    prevAxis = axis;
    prevFace = face;
  }
  return moves;
}

export function formatTime(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  const totalSeconds = ms / 1000;
  const mins = Math.floor(totalSeconds / 60);
  const secs = (totalSeconds % 60).toFixed(2).padStart(5, "0");
  return mins > 0 ? `${mins}:${secs}` : `${secs}s`;
}

/**
 * Compute WCA trimmed average of the most recent `n` solves (drops 1 best & 1 worst).
 */
export function computeTrimmedAverage(history, n) {
  if (!history || history.length < n) return null;
  const recent = history.slice(0, n).map((entry) => entry.timeMs);
  recent.sort((a, b) => a - b);
  const trimmed = recent.slice(1, recent.length - 1);
  const sum = trimmed.reduce((acc, v) => acc + v, 0);
  return sum / trimmed.length;
}

export class PlayModeController {
  constructor(cube3d, solverClient, onUpdate = () => {}, sound = null) {
    this.cube3d = cube3d;
    this.solverClient = solverClient;
    this.onUpdate = onUpdate;
    this.sound = sound;

    this.active = true;
    this.phase = "idle"; // "idle" | "scrambling" | "inspecting" | "ready" | "timing" | "solved"
    this.moveCount = 0;
    this.startTime = 0;
    this.elapsedMs = 0;
    this.inspectionEnabled = this._loadInspectionPref();
    this.inspectionStart = 0;
    this.inspectionRemainingMs = 15000;
    this.penaltyMs = 0;
    this._beeped8s = false;
    this._beeped12s = false;

    this.history = this._loadHistory();
    this.bestTimeMs = this._loadBestTime();
    this.isNewRecord = false;
    this.undoStack = [];
    this.redoStack = [];
    this.lastHint = null;
    this._timerRaf = null;
  }

  _loadInspectionPref() {
    try {
      return localStorage.getItem(INSPECTION_KEY) === "1";
    } catch {
      return false;
    }
  }

  setInspectionEnabled(enabled) {
    this.inspectionEnabled = Boolean(enabled);
    try {
      localStorage.setItem(INSPECTION_KEY, this.inspectionEnabled ? "1" : "0");
    } catch {
      // ignore
    }
    this._emit();
  }

  _loadHistory() {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(0, MAX_HISTORY) : [];
    } catch {
      return [];
    }
  }

  _saveHistory() {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(this.history.slice(0, MAX_HISTORY)));
    } catch {
      // ignore
    }
  }

  _loadBestTime() {
    let best = null;
    try {
      const raw = localStorage.getItem(BEST_TIME_KEY);
      const val = raw ? Number(raw) : null;
      if (val && Number.isFinite(val) && val > 0) best = val;
    } catch {
      // ignore
    }
    for (const h of this.history) {
      if (best === null || h.timeMs < best) best = h.timeMs;
    }
    return best;
  }

  _saveBestTime(ms) {
    this.bestTimeMs = ms;
    try {
      localStorage.setItem(BEST_TIME_KEY, String(Math.round(ms)));
    } catch {
      // ignore
    }
  }

  clearHistory() {
    this.history = [];
    this.bestTimeMs = null;
    try {
      localStorage.removeItem(HISTORY_KEY);
      localStorage.removeItem(BEST_TIME_KEY);
    } catch {
      // ignore
    }
    this._emit();
  }

  setActive(isActive) {
    this.active = isActive;
    if (!isActive) {
      this._stopTimerLoop();
      this.lastHint = null;
    }
    this._emit();
  }

  async scramble(length = 20) {
    this._stopTimerLoop();
    this.cube3d.cancelAnimations();
    this.cube3d.clearMoveArrow();
    this.lastHint = null;
    this.isNewRecord = false;
    this.undoStack = [];
    this.redoStack = [];
    this.moveCount = 0;
    this.elapsedMs = 0;
    this.penaltyMs = 0;
    this.phase = "scrambling";
    this._emit();

    const moves = generateLocalScramble(length);
    for (const m of moves) {
      await this.cube3d.enqueueMove(m, { duration: 65, showArrow: false });
    }

    if (this.inspectionEnabled) {
      this.phase = "inspecting";
      this.inspectionStart = performance.now();
      this.inspectionRemainingMs = 15000;
      this._beeped8s = false;
      this._beeped12s = false;
      this._startTimerLoop();
    } else {
      this.phase = "ready";
    }
    this._emit();
    return moves;
  }

  reset() {
    this._stopTimerLoop();
    this.cube3d.setState(SOLVED_CUBE);
    this.cube3d.clearMoveArrow();
    this.undoStack = [];
    this.redoStack = [];
    this.moveCount = 0;
    this.elapsedMs = 0;
    this.penaltyMs = 0;
    this.inspectionRemainingMs = 15000;
    this.lastHint = null;
    this.isNewRecord = false;
    this.phase = "idle";
    this._emit();
  }

  async performMove(moveStr, { recordHistory = true, isUndoRedo = false } = {}) {
    if (this.phase === "scrambling") return;
    this.cube3d.clearMoveArrow();
    this.lastHint = null;

    const base = moveStr[0].toUpperCase();
    const isWholeCubeRot = ROTATION_ONLY.has(base);

    if ((this.phase === "ready" || this.phase === "inspecting") && !isWholeCubeRot) {
      if (this.phase === "inspecting") {
        const inspectElapsed = performance.now() - this.inspectionStart;
        this.penaltyMs = inspectElapsed > 15000 ? 2000 : 0;
      }
      this.phase = "timing";
      this.startTime = performance.now();
      this._startTimerLoop();
    }

    if (recordHistory) {
      this.undoStack.push(moveStr);
      this.redoStack = [];
    }

    if (!isWholeCubeRot && !isUndoRedo) {
      this.moveCount += 1;
    }

    if (this.sound) {
      this.sound.playTurn(moveStr.includes("2"));
    }

    this._emit();
    await this.cube3d.enqueueMove(moveStr, { duration: 150, showArrow: false });

    if (this.phase === "timing" && this.cube3d.isSolved()) {
      this.elapsedMs = performance.now() - this.startTime + this.penaltyMs;
      this._stopTimerLoop();
      this.phase = "solved";

      this.history.unshift({
        timeMs: Math.round(this.elapsedMs),
        moves: this.moveCount,
        penalty: this.penaltyMs > 0 ? "+2" : null,
        ts: Date.now(),
      });
      if (this.history.length > MAX_HISTORY) {
        this.history.length = MAX_HISTORY;
      }
      this._saveHistory();

      if (this.bestTimeMs === null || this.elapsedMs < this.bestTimeMs) {
        this._saveBestTime(this.elapsedMs);
        this.isNewRecord = true;
      }
      if (this.sound) {
        this.sound.playSolved();
      }
      this._emit();
    }
  }

  async undo() {
    if (this.phase === "scrambling" || this.undoStack.length === 0) return;
    const last = this.undoStack.pop();
    this.redoStack.push(last);
    const inv = invertMove(last);
    if (!ROTATION_ONLY.has(last[0].toUpperCase()) && this.moveCount > 0) {
      this.moveCount -= 1;
    }
    await this.performMove(inv, { recordHistory: false, isUndoRedo: true });
    this._emit();
  }

  async redo() {
    if (this.phase === "scrambling" || this.redoStack.length === 0) return;
    const next = this.redoStack.pop();
    this.undoStack.push(next);
    if (!ROTATION_ONLY.has(next[0].toUpperCase())) {
      this.moveCount += 1;
    }
    await this.performMove(next, { recordHistory: false, isUndoRedo: true });
    this._emit();
  }

  async requestHint(preferredSolver = "Kociemba") {
    if (this.cube3d.isSolved()) {
      this.lastHint = { move: null, text: "Cube is already solved!" };
      this._emit();
      return null;
    }

    const state = this.cube3d.getState();
    const solver =
      this.solverClient.mode === "native" || this.solverClient.kociembaReady
        ? preferredSolver
        : "CFOP";

    const res = await this.solverClient.solve(state, solver, true);
    if (!res.ok || !res.moves || res.moves.length === 0) {
      this.lastHint = { move: null, text: res.error || "No hint available." };
      this._emit();
      return null;
    }

    const nextMove = res.moves[0];
    this.lastHint = {
      move: nextMove,
      remaining: res.moves.length,
      solver: res.solver,
    };
    this.cube3d.showMoveArrow(nextMove);
    this._emit();
    return nextMove;
  }

  handleKeyDown(e) {
    if (!this.active) return false;
    if (e.target && ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) {
      return false;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) {
        this.redo();
      } else {
        this.undo();
      }
      return true;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      this.redo();
      return true;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return false;

    const k = e.key.toUpperCase();
    if ("UDLRFBMESXYZ".includes(k) && k.length === 1) {
      e.preventDefault();
      const move = e.shiftKey ? `${k}'` : k;
      this.performMove(move);
      return true;
    }
    return false;
  }

  _startTimerLoop() {
    this._stopTimerLoop();
    const step = () => {
      if (this.phase === "timing") {
        this.elapsedMs = performance.now() - this.startTime + this.penaltyMs;
        this._emit();
        this._timerRaf = requestAnimationFrame(step);
      } else if (this.phase === "inspecting") {
        const elapsed = performance.now() - this.inspectionStart;
        this.inspectionRemainingMs = 15000 - elapsed;
        if (elapsed >= 8000 && !this._beeped8s) {
          this._beeped8s = true;
          if (this.sound) this.sound.playTick(false);
        }
        if (elapsed >= 12000 && !this._beeped12s) {
          this._beeped12s = true;
          if (this.sound) this.sound.playTick(true);
        }
        this._emit();
        this._timerRaf = requestAnimationFrame(step);
      }
    };
    this._timerRaf = requestAnimationFrame(step);
  }

  _stopTimerLoop() {
    if (this._timerRaf !== null) {
      cancelAnimationFrame(this._timerRaf);
      this._timerRaf = null;
    }
  }

  getSnapshot() {
    const secs = this.elapsedMs / 1000;
    const tps = secs > 0.05 ? this.moveCount / secs : 0;
    return {
      phase: this.phase,
      moveCount: this.moveCount,
      elapsedMs: this.elapsedMs,
      penaltyMs: this.penaltyMs,
      inspectionEnabled: this.inspectionEnabled,
      inspectionRemainingMs: this.inspectionRemainingMs,
      bestTimeMs: this.bestTimeMs,
      ao5Ms: computeTrimmedAverage(this.history, 5),
      ao12Ms: computeTrimmedAverage(this.history, 12),
      history: this.history,
      isNewRecord: this.isNewRecord,
      tps,
      canUndo: this.undoStack.length > 0 && this.phase !== "scrambling",
      canRedo: this.redoStack.length > 0 && this.phase !== "scrambling",
      lastHint: this.lastHint,
    };
  }

  _emit() {
    this.onUpdate(this.getSnapshot());
  }
}

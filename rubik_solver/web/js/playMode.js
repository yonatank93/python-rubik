/**
 * Play Mode Controller (Interactive Virtual Rubik's Cube)
 *
 * Manages:
 * - Instant client-side WCA scramble generation (0ms, no Python wait needed)
 * - Auto-start high-resolution timer on first move after scramble
 * - Move counter (HTM), TPS, and localStorage personal best persistence
 * - Undo / Redo history stack
 * - Keyboard bindings (U/D/L/R/F/B/M/E/S/X/Y/Z + Shift for prime)
 * - Hint button (asks SolverClient for next optimal move & displays 3D arrow)
 */

import { SOLVED_CUBE, invertMove } from "./cube3d.js";

const BEST_TIME_KEY = "rubik_solver_best_time_ms";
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
  const totalSeconds = ms / 1000;
  const mins = Math.floor(totalSeconds / 60);
  const secs = (totalSeconds % 60).toFixed(2).padStart(5, "0");
  return mins > 0 ? `${mins}:${secs}` : `${secs}s`;
}

export class PlayModeController {
  constructor(cube3d, solverClient, onUpdate = () => {}) {
    this.cube3d = cube3d;
    this.solverClient = solverClient;
    this.onUpdate = onUpdate;

    this.active = true;
    this.phase = "idle"; // "idle" | "scrambling" | "ready" | "timing" | "solved"
    this.moveCount = 0;
    this.startTime = 0;
    this.elapsedMs = 0;
    this.bestTimeMs = this._loadBestTime();
    this.isNewRecord = false;
    this.undoStack = [];
    this.redoStack = [];
    this.lastHint = null;
    this._timerRaf = null;
  }

  _loadBestTime() {
    try {
      const raw = localStorage.getItem(BEST_TIME_KEY);
      const val = raw ? Number(raw) : null;
      return val && Number.isFinite(val) && val > 0 ? val : null;
    } catch {
      return null;
    }
  }

  _saveBestTime(ms) {
    this.bestTimeMs = ms;
    try {
      localStorage.setItem(BEST_TIME_KEY, String(Math.round(ms)));
    } catch {
      // ignore storage restrictions (e.g., sandboxed iframe)
    }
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
    this.phase = "scrambling";
    this._emit();

    const moves = generateLocalScramble(length);
    for (const m of moves) {
      await this.cube3d.enqueueMove(m, { duration: 65, showArrow: false });
    }

    this.phase = "ready";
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

    if (this.phase === "ready" && !isWholeCubeRot) {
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

    this._emit();
    await this.cube3d.enqueueMove(moveStr, { duration: 150, showArrow: false });

    if (this.phase === "timing" && this.cube3d.isSolved()) {
      this.elapsedMs = performance.now() - this.startTime;
      this._stopTimerLoop();
      this.phase = "solved";
      if (this.bestTimeMs === null || this.elapsedMs < this.bestTimeMs) {
        this._saveBestTime(this.elapsedMs);
        this.isNewRecord = true;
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
    // Use Kociemba if already ready (or native mode), otherwise fast CFOP so hint stays snappy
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

    // Undo / Redo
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
      if (this.phase !== "timing") return;
      this.elapsedMs = performance.now() - this.startTime;
      this._emit();
      this._timerRaf = requestAnimationFrame(step);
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
      bestTimeMs: this.bestTimeMs,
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

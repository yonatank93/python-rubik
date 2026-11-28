/**
 * Solution Replay Controller
 *
 * Manages step-by-step animated playback of a solver solution:
 * - Play / Pause, Step Forward, Step Back (animates inverse move)
 * - Instant Seek to any move index `0..N`
 * - Speed multiplier (0.25x .. 3x) & Hands-Free pause delay
 * - Stage chapter tracking & plain-English move descriptions
 */

import { invertMove } from "./cube3d.js";

const FACE_NAMES = {
  U: "Top (U)",
  D: "Bottom (D)",
  L: "Left (L)",
  R: "Right (R)",
  F: "Front (F)",
  B: "Back (B)",
  M: "Middle slice (M)",
  E: "Equatorial slice (E)",
  S: "Standing slice (S)",
  X: "whole cube (X — like R)",
  Y: "whole cube (Y — like U)",
  Z: "whole cube (Z — like F)",
};

export function describeMove(moveStr) {
  if (!moveStr) return "Ready to begin";
  const raw = moveStr.toUpperCase();
  const face = raw[0];
  const isDouble = raw.includes("2");
  const isPrime = raw.includes("'");
  const label = FACE_NAMES[face] || face;

  if ("XYZ".includes(face)) {
    const dir = isDouble
      ? "180°"
      : isPrime
      ? "90° counter-clockwise"
      : "90° clockwise";
    return `Rotate ${label} ${dir}`;
  }

  const dir = isDouble
    ? "180° (half turn)"
    : isPrime
    ? "90° counter-clockwise"
    : "90° clockwise";
  return `Turn ${label} face ${dir}`;
}

export class SolutionPlayer {
  constructor(cube3d, onUpdate = () => {}, sound = null) {
    this.cube3d = cube3d;
    this.onUpdate = onUpdate;
    this.sound = sound;

    this.initialCubeStr = null;
    this.solverName = "Kociemba";
    this.moves = [];
    this.stages = [];
    this.rawMoveCount = 0;
    this.elapsedMs = 0;

    this.currentIndex = 0; // number of moves applied so far (0..moves.length)
    this.playing = false;
    this.speed = 1.0;
    this.handsFree = false;
    this._playToken = 0;
    this._busy = false;
  }

  loadSolution(initialCubeStr, solutionResult) {
    this.pause();
    this.initialCubeStr = initialCubeStr;
    this.solverName = solutionResult.solver;
    this.moves = solutionResult.moves || [];
    this.stages = solutionResult.stages || [];
    this.rawMoveCount = solutionResult.raw_move_count || this.moves.length;
    this.elapsedMs = solutionResult.elapsed_ms || 0;
    this.currentIndex = 0;

    this.cube3d.setState(initialCubeStr);
    this._showUpcomingArrow();
    this._emit();
  }

  clear() {
    this.pause();
    this.initialCubeStr = null;
    this.moves = [];
    this.stages = [];
    this.currentIndex = 0;
    this.cube3d.clearMoveArrow();
    this._emit();
  }

  setSpeed(speed) {
    this.speed = Math.max(0.25, Math.min(3.0, Number(speed) || 1.0));
    this._emit();
  }

  setHandsFree(enabled) {
    this.handsFree = Boolean(enabled);
    this._emit();
  }

  _moveDurationMs() {
    return Math.round(380 / this.speed);
  }

  _pauseBetweenMovesMs() {
    if (this.handsFree) {
      return Math.round(1800 / Math.max(0.5, this.speed));
    }
    return Math.round(120 / this.speed);
  }

  _showUpcomingArrow() {
    if (this.currentIndex < this.moves.length) {
      this.cube3d.showMoveArrow(this.moves[this.currentIndex]);
    } else {
      this.cube3d.clearMoveArrow();
    }
  }

  async stepForward() {
    if (this._busy || this.currentIndex >= this.moves.length) return false;
    this._busy = true;
    const move = this.moves[this.currentIndex];
    this.currentIndex += 1;
    if (this.sound) this.sound.playTurn(move.includes("2"));
    this._emit();

    await this.cube3d.enqueueMove(move, {
      duration: this._moveDurationMs(),
      showArrow: true,
    });

    this._busy = false;
    this._showUpcomingArrow();
    if (this.currentIndex >= this.moves.length && this.sound) {
      this.sound.playSolved();
    }
    this._emit();
    return true;
  }

  async stepBack() {
    if (this._busy || this.currentIndex <= 0) return false;
    this.pause();
    this._busy = true;
    this.currentIndex -= 1;
    const inv = invertMove(this.moves[this.currentIndex]);
    this._emit();

    await this.cube3d.enqueueMove(inv, {
      duration: Math.round(this._moveDurationMs() * 0.85),
      showArrow: false,
    });

    this._busy = false;
    this._showUpcomingArrow();
    this._emit();
    return true;
  }

  seek(targetIndex) {
    if (!this.initialCubeStr) return;
    this.pause();
    this.cube3d.cancelAnimations();
    this._busy = false;

    const clamped = Math.max(0, Math.min(this.moves.length, targetIndex));
    this.cube3d.setState(this.initialCubeStr);
    for (let i = 0; i < clamped; i++) {
      this.cube3d.applyMoveInstant(this.moves[i]);
    }
    this.currentIndex = clamped;
    this._showUpcomingArrow();
    this._emit();
  }

  async play() {
    if (this.playing || this.moves.length === 0) return;
    if (this.currentIndex >= this.moves.length) {
      this.seek(0);
    }
    this.playing = true;
    const token = ++this._playToken;
    this._emit();

    while (this.playing && token === this._playToken && this.currentIndex < this.moves.length) {
      await this.stepForward();
      if (!this.playing || token !== this._playToken) break;
      if (this.currentIndex < this.moves.length) {
        await new Promise((r) => setTimeout(r, this._pauseBetweenMovesMs()));
      }
    }

    if (token === this._playToken) {
      this.playing = false;
      this._emit();
    }
  }

  pause() {
    this._playToken += 1;
    if (this.playing) {
      this.playing = false;
      this._emit();
    }
  }

  togglePlay() {
    if (this.playing) {
      this.pause();
    } else {
      this.play();
    }
  }

  getActiveStageIndex() {
    if (this.stages.length === 0) return -1;
    const idx = Math.min(this.currentIndex, Math.max(0, this.moves.length - 1));
    let active = 0;
    for (let i = 0; i < this.stages.length; i++) {
      if (idx >= this.stages[i].start_index) {
        active = i;
      }
    }
    return active;
  }

  getSnapshot() {
    const nextMove =
      this.currentIndex < this.moves.length ? this.moves[this.currentIndex] : null;
    const lastApplied =
      this.currentIndex > 0 ? this.moves[this.currentIndex - 1] : null;
    const activeStageIdx = this.getActiveStageIndex();
    return {
      hasSolution: this.initialCubeStr !== null,
      solverName: this.solverName,
      moves: this.moves,
      stages: this.stages,
      activeStageIdx,
      currentIndex: this.currentIndex,
      totalMoves: this.moves.length,
      rawMoveCount: this.rawMoveCount,
      elapsedMs: this.elapsedMs,
      playing: this.playing,
      speed: this.speed,
      handsFree: this.handsFree,
      nextMove,
      nextMoveText: nextMove
        ? describeMove(nextMove)
        : this.moves.length > 0
        ? "Solved!"
        : "Already solved!",
      lastApplied,
    };
  }

  _emit() {
    this.onUpdate(this.getSnapshot());
  }
}

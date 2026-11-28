/**
 * Dual-Mode SolverClient
 *
 * Automatically detects the runtime environment:
 *  1. Local CLI mode (`rubik_solver --ui`): probes `./api/health`; if reachable,
 *     calls native CPython endpoints directly (0ms boot, works offline).
 *  2. Static / GitHub Pages mode: boots a Pyodide Web Worker running the exact
 *     same `rubik_solver` Python package in WebAssembly, with lazy-loaded
 *     Kociemba pruning tables.
 */

export class SolverClient {
  constructor(onStatusChange = () => {}) {
    this.onStatusChange = onStatusChange;
    this.mode = "detecting"; // "native" | "pyodide" | "error"
    this.kociembaReady = false;
    this.worker = null;
    this.pending = new Map();
    this.reqId = 0;
    this._initPromise = null;
  }

  async init() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = this._detectAndBoot();
    return this._initPromise;
  }

  async _detectAndBoot() {
    this.onStatusChange({ state: "detecting", label: "Connecting to solver…" });

    // 1. Try local native Python server first
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 700);
      const resp = await fetch("./api/health", { signal: controller.signal });
      clearTimeout(timer);
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.status === "ok") {
          this.mode = "native";
          this.kociembaReady = Boolean(data.kociemba_loaded);
          this.onStatusChange({
            state: "ready",
            mode: "native",
            label: "Local Python",
          });
          return;
        }
      }
    } catch {
      // Not running under local Python server; fall back to Pyodide Web Worker
    }

    // 2. Boot Pyodide Web Worker for static hosting (GitHub Pages)
    this.mode = "pyodide";
    this.onStatusChange({
      state: "loading",
      mode: "pyodide",
      label: "Loading Python (Pyodide)…",
    });

    await this._bootWorker();
  }

  _bootWorker() {
    return new Promise((resolve, reject) => {
      const workerUrl = new URL("./pyodideWorker.js", import.meta.url);
      this.worker = new Worker(workerUrl);

      this.worker.onmessage = (event) => {
        const msg = event.data;
        if (msg.type === "status") {
          if (msg.kociembaReady) this.kociembaReady = true;
          this.onStatusChange({
            state: msg.state,
            mode: "pyodide",
            label: msg.label,
          });
          return;
        }
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        if (msg.ok) {
          entry.resolve(msg.result);
        } else {
          entry.reject(new Error(msg.error || "Worker error"));
        }
      };

      this.worker.onerror = (err) => {
        const message = err.message || "Pyodide worker failed to start";
        this.mode = "error";
        this.onStatusChange({ state: "error", mode: "pyodide", label: message });
        reject(new Error(message));
      };

      // Base URL so worker can fetch ./assets/rubik_solver_lite.zip relatively
      const baseUrl = new URL("./", window.location.href).href;
      this._callWorker("init", { baseUrl })
        .then(() => {
          this.onStatusChange({
            state: "ready",
            mode: "pyodide",
            label: "Browser Python (Pyodide)",
          });
          // Quietly warm up compact Kociemba binary tables in background after short idle
          setTimeout(() => {
            if (!this.kociembaReady) {
              this._callWorker("prefetchKociemba", {}).catch(() => {});
            }
          }, 1200);
          resolve();
        })
        .catch((err) => {
          this.mode = "error";
          this.onStatusChange({
            state: "error",
            mode: "pyodide",
            label: `Python load failed: ${err.message}`,
          });
          reject(err);
        });
    });
  }

  _callWorker(action, payload) {
    return new Promise((resolve, reject) => {
      const id = ++this.reqId;
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, action, payload });
    });
  }

  async _postJson(path, body) {
    const resp = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return resp.json();
  }

  async validate(cubeStr) {
    await this.init();
    if (this.mode === "native") {
      return this._postJson("./api/validate", { cube: cubeStr });
    }
    return this._callWorker("validate", { cube: cubeStr });
  }

  async inferBottom(faces45) {
    await this.init();
    if (this.mode === "native") {
      return this._postJson("./api/infer-bottom", { faces: faces45 });
    }
    return this._callWorker("inferBottom", { faces: faces45 });
  }

  async scramble(length = 20) {
    await this.init();
    if (this.mode === "native") {
      return this._postJson("./api/scramble", { length });
    }
    return this._callWorker("scramble", { length });
  }

  async solve(cubeStr, solver = "Kociemba", simplify = true) {
    await this.init();
    if (this.mode === "native") {
      const res = await this._postJson("./api/solve", {
        cube: cubeStr,
        solver,
        simplify,
      });
      if (solver === "Kociemba" && res.ok) this.kociembaReady = true;
      return res;
    }
    return this._callWorker("solve", { cube: cubeStr, solver, simplify });
  }
}

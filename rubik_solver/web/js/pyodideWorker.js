/**
 * Pyodide Web Worker for 100% Static Hosting (GitHub Pages)
 *
 * Loads Pyodide from CDN, unpacks the lightweight pure-Python `rubik_solver_lite.zip`
 * (~35 KB) so validation, bottom-face inference, Beginner, and CFOP work immediately,
 * and lazily downloads `kociemba_tables.zip` (~3.5 MB) on first Kociemba solve.
 */

/* eslint-disable no-restricted-globals */

const PYODIDE_INDEX_URL = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/";

let pyodide = null;
let baseUrl = "./";
let kociembaTablesLoaded = false;
let kociembaLoadPromise = null;

function postStatus(state, label, extra = {}) {
  self.postMessage({ type: "status", state, label, ...extra });
}

async function initPyodide(rootUrl) {
  baseUrl = rootUrl;
  postStatus("loading", "Loading Python runtime…");

  importScripts(`${PYODIDE_INDEX_URL}pyodide.js`);
  pyodide = await loadPyodide({ indexURL: PYODIDE_INDEX_URL });

  postStatus("loading", "Loading rubik_solver package…");
  const pkgResp = await fetch(`${baseUrl}assets/rubik_solver_lite.zip`);
  if (!pkgResp.ok) {
    throw new Error(`Could not fetch rubik_solver_lite.zip (${pkgResp.status})`);
  }
  const pkgBuffer = await pkgResp.arrayBuffer();
  pyodide.unpackArchive(pkgBuffer, "zip", { extractDir: "/app" });

  await pyodide.runPythonAsync(`
import sys, json
if "/app" not in sys.path:
    sys.path.insert(0, "/app")
from rubik_solver import web_api
from rubik_solver.CoordCube import CoordCube
  `);
}

async function ensureKociembaTables(silent = false) {
  if (kociembaTablesLoaded) return;
  if (kociembaLoadPromise) return kociembaLoadPromise;

  kociembaLoadPromise = (async () => {
    if (!silent) {
      postStatus("loading", "Downloading Kociemba tables…");
    }
    const resp = await fetch(`${baseUrl}assets/kociemba_tables.bin.zlib`);
    if (!resp.ok) {
      throw new Error(`Could not fetch kociemba_tables.bin.zlib (${resp.status})`);
    }
    const buf = new Uint8Array(await resp.arrayBuffer());
    if (!silent) {
      postStatus("loading", "Loading Kociemba tables…");
    }
    pyodide.globals.set("_kociemba_bin_bytes", buf);
    await pyodide.runPythonAsync(`
CoordCube.ensure_loaded(bin_bytes=bytes(_kociemba_bin_bytes.to_py()))
del _kociemba_bin_bytes
    `);
    kociembaTablesLoaded = true;
    postStatus("ready", "Browser Python (Kociemba ready)", { kociembaReady: true });
  })();

  try {
    await kociembaLoadPromise;
  } catch (err) {
    kociembaLoadPromise = null;
    throw err;
  }
}

async function runPythonJson(code, vars = {}) {
  for (const [k, v] of Object.entries(vars)) {
    pyodide.globals.set(k, v);
  }
  const jsonStr = await pyodide.runPythonAsync(code);
  return JSON.parse(jsonStr);
}

self.onmessage = async (event) => {
  const { id, action, payload } = event.data;
  try {
    if (action === "init") {
      await initPyodide(payload.baseUrl);
      self.postMessage({ id, ok: true, result: { ready: true } });
      return;
    }

    if (action === "prefetchKociemba") {
      await ensureKociembaTables(true);
      self.postMessage({ id, ok: true, result: { kociembaReady: true } });
      return;
    }

    if (action === "validate") {
      const result = await runPythonJson(
        "json.dumps(web_api.validate_cube(_cube))",
        { _cube: payload.cube }
      );
      self.postMessage({ id, ok: true, result });
      return;
    }

    if (action === "inferBottom") {
      const result = await runPythonJson(
        "json.dumps(web_api.infer_bottom(_faces))",
        { _faces: payload.faces }
      );
      self.postMessage({ id, ok: true, result });
      return;
    }

    if (action === "scramble") {
      const result = await runPythonJson(
        "json.dumps(web_api.scramble_cube(length=_length))",
        { _length: payload.length || 20 }
      );
      self.postMessage({ id, ok: true, result });
      return;
    }

    if (action === "solve") {
      if (String(payload.solver).toLowerCase() === "kociemba") {
        await ensureKociembaTables();
      }
      const result = await runPythonJson(
        "json.dumps(web_api.solve_cube(_cube, method=_solver, simplify=_simplify))",
        {
          _cube: payload.cube,
          _solver: payload.solver || "Kociemba",
          _simplify: Boolean(payload.simplify),
        }
      );
      self.postMessage({ id, ok: true, result });
      return;
    }

    throw new Error(`Unknown worker action: ${action}`);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err.message || String(err) });
  }
};

"""Framework-agnostic JSON API for the 3D Web UI and Pyodide Web Worker.

Every public function returns plain JSON-serializable Python dicts/lists so it
can be called directly from:
  1. rubik_solver.server (local stdlib HTTP server)
  2. rubik_solver/web/js/pyodideWorker.js (static GitHub Pages via Pyodide)
"""

from collections import Counter, deque
import random
import time

from .Cubie import Cube
from .CubieCube import (
    DupedCorner,
    DupedEdge,
    FlipError,
    ParityError,
    TwistError,
)
from .Move import Move, simplify_moves
from .NaiveCube import NaiveCube
from .Solver import Beginner, CFOP, Kociemba
from .Solver.Kociemba.Search import DupedFacelet, NoSolution, SolverTimeoutError
from .main import _align_centers, _transform_solution
from .utils import center_indices, colors as VALID_COLORS, infer_bottom_face

SOLVED_CUBE_STR = "yyyyyyyyybbbbbbbbbrrrrrrrrrgggggggggooooooooowwwwwwwww"
CANONICAL_CENTERS = ("y", "b", "r", "g", "o", "w")

_WHOLE_CUBE_MOVES = ("X", "X'", "X2", "Y", "Y'", "Y2", "Z", "Z'", "Z2")
_SCRAMBLE_FACES = ("U", "D", "L", "R", "F", "B")
_AXIS_GROUP = {"U": 0, "D": 0, "L": 1, "R": 1, "F": 2, "B": 2}
_MODIFIERS = ("", "'", "2")

_ORIENTATION_TO_ALIGN_MOVES = None


def _centers_of(cube_str):
    return tuple(cube_str[i] for i in center_indices)


def _get_orientation_map():
    """Return mapping from each of the 24 valid center 6-tuples (U,L,F,R,B,D)
    to a shortest list of whole-cube rotation strings (X/Y/Z) that aligns that
    orientation back to CANONICAL_CENTERS.
    """
    global _ORIENTATION_TO_ALIGN_MOVES
    if _ORIENTATION_TO_ALIGN_MOVES is not None:
        return _ORIENTATION_TO_ALIGN_MOVES

    # BFS starting from canonical cube; if applying `seq` reaches `centers`,
    # then applying `reverse(seq)` restores canonical orientation from `centers`.
    mapping = {CANONICAL_CENTERS: []}
    queue = deque([(Cube(), [])])
    while queue and len(mapping) < 24:
        cube_obj, seq = queue.popleft()
        for move_str in _WHOLE_CUBE_MOVES:
            nxt = Cube()
            nxt.from_naive_cube(cube_obj.to_naive_cube())
            nxt.move(Move(move_str))
            centers = _centers_of(nxt.to_naive_cube().get_cube())
            if centers not in mapping:
                next_seq = seq + [move_str]
                mapping[centers] = [str(Move(m).reverse()) for m in reversed(next_seq)]
                queue.append((nxt, next_seq))

    _ORIENTATION_TO_ALIGN_MOVES = mapping
    return mapping


def _build_cube(cube_str):
    nc = NaiveCube()
    nc.set_cube(cube_str)
    cube = Cube()
    cube.from_naive_cube(nc)
    return cube


def validate_cube(cube_str):
    """Validate a 54-char ULFRBD cube string in any rigid orientation."""
    if not isinstance(cube_str, str):
        return {
            "valid": False,
            "error_code": "INVALID_TYPE",
            "message": "Cube definition must be a 54-character string.",
            "counts": {c: 0 for c in VALID_COLORS},
        }

    s = cube_str.strip().lower()
    counts = {c: s.count(c) for c in VALID_COLORS}

    if len(s) != 54:
        return {
            "valid": False,
            "error_code": "INVALID_LENGTH",
            "message": f"Expected 54 stickers, got {len(s)}.",
            "counts": counts,
        }

    bad_chars = sorted(set(ch for ch in s if ch not in VALID_COLORS))
    if bad_chars:
        return {
            "valid": False,
            "error_code": "INVALID_COLOR",
            "message": f"Invalid sticker color(s): {', '.join(bad_chars)}. Use y, b, r, g, o, w.",
            "counts": counts,
        }

    wrong_counts = {c: cnt for c, cnt in counts.items() if cnt != 9}
    if wrong_counts:
        details = ", ".join(f"{c.upper()}={cnt}" for c, cnt in wrong_counts.items())
        return {
            "valid": False,
            "error_code": "INVALID_COUNTS",
            "message": f"Each color must appear exactly 9 times ({details}).",
            "counts": counts,
        }

    centers = _centers_of(s)
    orient_map = _get_orientation_map()
    if len(set(centers)) != 6 or centers not in orient_map:
        return {
            "valid": False,
            "error_code": "INVALID_CENTERS",
            "message": (
                "Center stickers do not match a standard Rubik's cube "
                "(Yellow opposite White, Red opposite Orange, Blue opposite Green, right-handed)."
            ),
            "counts": counts,
        }

    # Align to canonical orientation before running CubieCube.verify()
    cube = _build_cube(s)
    for rot in orient_map[centers]:
        cube.move(Move(rot))

    try:
        face_cube = cube.to_naive_cube().to_face_cube()
        cubie_cube = face_cube.toCubieCube()
        cubie_cube.verify()
    except DupedEdge:
        return {
            "valid": False,
            "error_code": "DUPED_EDGE",
            "message": "Not all 12 edge pieces exist once — check for duplicate or impossible edge color pairs.",
            "counts": counts,
        }
    except FlipError:
        return {
            "valid": False,
            "error_code": "FLIP_ERROR",
            "message": "Edge orientation error: an edge piece appears flipped in place.",
            "counts": counts,
        }
    except DupedCorner:
        return {
            "valid": False,
            "error_code": "DUPED_CORNER",
            "message": "Not all 8 corner pieces exist once — check for duplicate or impossible corner triplets.",
            "counts": counts,
        }
    except TwistError:
        return {
            "valid": False,
            "error_code": "TWIST_ERROR",
            "message": "Corner twist error: a corner piece appears twisted in place.",
            "counts": counts,
        }
    except ParityError:
        return {
            "valid": False,
            "error_code": "PARITY_ERROR",
            "message": "Parity error: two corners or two edges appear swapped (unsolvable state).",
            "counts": counts,
        }
    except (DupedFacelet, Exception) as exc:
        return {
            "valid": False,
            "error_code": "VERIFY_ERROR",
            "message": f"Cube state is not solvable: {exc}",
            "counts": counts,
        }

    is_solved = _build_cube(s).to_naive_cube().is_solved()
    return {
        "valid": True,
        "error_code": None,
        "message": "Cube is already solved!" if is_solved else "Valid solvable cube.",
        "counts": counts,
        "solved": is_solved,
    }


def infer_bottom(faces_no_bottom):
    """Infer the 9 bottom-face stickers from the 45-character U+L+F+R+B string."""
    if not isinstance(faces_no_bottom, str):
        return {"ok": False, "error": "Expected a 45-character string for the first 5 faces."}

    s = faces_no_bottom.strip().lower()
    if len(s) != 45 or any(ch not in VALID_COLORS for ch in s):
        return {
            "ok": False,
            "error": "First 5 faces (Top, Left, Front, Right, Back) must contain 45 valid colors (y/b/r/g/o/w).",
        }

    known_centers = [s[i] for i in center_indices[:-1]]
    if len(set(known_centers)) != 5:
        return {
            "ok": False,
            "error": "The first 5 center stickers must all be distinct colors.",
        }

    try:
        result = infer_bottom_face(s)
    except Exception as exc:
        return {"ok": False, "error": str(exc)}

    return {"ok": True, **result}


def scramble_cube(seed=None, length=20):
    """Generate a clean non-redundant WCA-style scramble and resulting cube string."""
    rng = random.Random(seed)
    length = max(1, min(int(length), 60))
    moves = []
    prev_face = None
    prev_axis = None
    prev_prev_axis = None

    while len(moves) < length:
        face = rng.choice(_SCRAMBLE_FACES)
        axis = _AXIS_GROUP[face]
        if face == prev_face:
            continue
        # Avoid redundant opposite-face oscillation like U D U
        if prev_axis == axis and prev_prev_axis == axis:
            continue
        mod = rng.choice(_MODIFIERS)
        moves.append(face + mod)
        prev_prev_axis = prev_axis
        prev_axis = axis
        prev_face = face

    cube = Cube()
    for m in moves:
        cube.move(Move(m))

    return {
        "cube": cube.to_naive_cube().get_cube(),
        "scramble_moves": moves,
    }


def solve_cube(cube_str, method="Kociemba", simplify=True, max_depth=23, timeout=30):
    """Solve a 54-char cube string and return moves + stage metadata."""
    validation = validate_cube(cube_str)
    if not validation["valid"]:
        return {
            "ok": False,
            "error_code": validation["error_code"],
            "error": validation["message"],
        }

    method_map = {
        "beginner": "Beginner",
        "cfop": "CFOP",
        "kociemba": "Kociemba",
    }
    norm_method = method_map.get(str(method).strip().lower())
    if norm_method is None:
        return {
            "ok": False,
            "error_code": "INVALID_SOLVER",
            "error": f"Unknown solver '{method}'. Must be Beginner, CFOP, or Kociemba.",
        }

    s = cube_str.strip().lower()
    t0 = time.perf_counter()

    if validation.get("solved"):
        return {
            "ok": True,
            "solver": norm_method,
            "moves": [],
            "stages": [],
            "move_count": 0,
            "raw_move_count": 0,
            "elapsed_ms": round((time.perf_counter() - t0) * 1000, 2),
        }

    stages_raw = []

    try:
        if norm_method == "Kociemba":
            aligned_str, rotation_list = _align_centers(s)
            aligned_cube = _build_cube(aligned_str)
            solver = Kociemba.KociembaSolver(aligned_cube)
            aligned_sol = solver.solution(maxDepth=max_depth, timeOut=timeout)
            sol = _transform_solution(aligned_sol, rotation_list)
            stages_raw = [("Kociemba Two-Phase", sol)]
        else:
            centers = _centers_of(s)
            orient_moves = [Move(m) for m in _get_orientation_map()[centers]]
            cube = _build_cube(s)
            for m in orient_moves:
                cube.move(m)
            if orient_moves:
                stages_raw.append(("Orient Cube", orient_moves))

            solver_cls = (
                Beginner.BeginnerSolver
                if norm_method == "Beginner"
                else CFOP.CFOPSolver
            )
            stages_raw.extend(solver_cls(cube).solution_by_stage())
    except (SolverTimeoutError, NoSolution) as exc:
        return {
            "ok": False,
            "error_code": "SOLVER_ERROR",
            "error": str(exc),
        }
    except Exception as exc:
        return {
            "ok": False,
            "error_code": "SOLVER_ERROR",
            "error": f"Solver failed: {exc}",
        }

    raw_move_count = sum(len(m_list) for _, m_list in stages_raw)
    flat_moves = []
    stages_out = []

    for stage_name, stage_moves in stages_raw:
        processed = simplify_moves(stage_moves) if simplify else list(stage_moves)
        move_strs = [str(m) for m in processed]
        if not move_strs:
            continue
        stages_out.append(
            {
                "name": stage_name,
                "start_index": len(flat_moves),
                "moves": move_strs,
            }
        )
        flat_moves.extend(move_strs)

    elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
    return {
        "ok": True,
        "solver": norm_method,
        "moves": flat_moves,
        "stages": stages_out,
        "move_count": len(flat_moves),
        "raw_move_count": raw_move_count,
        "elapsed_ms": elapsed_ms,
    }

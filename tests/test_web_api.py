import json
import os
import tempfile
import threading
import unittest
from urllib import request
import zipfile

from rubik_solver.CoordCube import CoordCube
from rubik_solver.Cubie import Cube
from rubik_solver.Move import Move, simplify_moves
from rubik_solver.NaiveCube import NaiveCube
from rubik_solver.server import create_server
from rubik_solver import web_api


def _apply_moves(cube_str, moves):
    nc = NaiveCube()
    nc.set_cube(cube_str)
    c = Cube()
    c.from_naive_cube(nc)
    for m in moves:
        c.move(Move(m))
    return c


class TestSimplifyMoves(unittest.TestCase):
    def test_cancellations_and_merges(self):
        self.assertEqual([str(m) for m in simplify_moves(["U", "U", "U", "U"])], [])
        self.assertEqual([str(m) for m in simplify_moves(["R", "R'"])], [])
        self.assertEqual([str(m) for m in simplify_moves(["F", "F"])], ["F2"])
        self.assertEqual([str(m) for m in simplify_moves(["U2", "U'"])], ["U"])
        self.assertEqual([str(m) for m in simplify_moves(["U", "R", "R'", "U'"])], [])
        self.assertEqual([str(m) for m in simplify_moves(["Y", "Y", "Y", "Y"])], [])
        self.assertEqual(
            [str(m) for m in simplify_moves(["R", "U", "R'", "U'"])],
            ["R", "U", "R'", "U'"],
        )


class TestWebApi(unittest.TestCase):
    def test_validate_solved_and_scrambled(self):
        res = web_api.validate_cube(web_api.SOLVED_CUBE_STR)
        self.assertTrue(res["valid"])
        self.assertTrue(res["solved"])

        scr = web_api.scramble_cube(seed=42, length=20)
        self.assertEqual(len(scr["cube"]), 54)
        self.assertEqual(len(scr["scramble_moves"]), 20)
        res2 = web_api.validate_cube(scr["cube"])
        self.assertTrue(res2["valid"])
        self.assertFalse(res2["solved"])

    def test_validate_arbitrary_orientations(self):
        scr = web_api.scramble_cube(seed=7, length=18)["cube"]
        for rot_seq in [["X"], ["Y"], ["Z"], ["X", "Y"], ["X2", "Z'"], ["Y'", "X'"]]:
            rotated = _apply_moves(scr, rot_seq).to_naive_cube().get_cube()
            res = web_api.validate_cube(rotated)
            self.assertTrue(res["valid"], f"Failed validation for rotation {rot_seq}: {res}")

    def test_validate_error_diagnostics(self):
        # Wrong length
        self.assertEqual(web_api.validate_cube("yyyy")["error_code"], "INVALID_LENGTH")
        # Invalid color
        bad_color = "x" + web_api.SOLVED_CUBE_STR[1:]
        self.assertEqual(web_api.validate_cube(bad_color)["error_code"], "INVALID_COLOR")
        # Wrong counts
        bad_counts = "b" + web_api.SOLVED_CUBE_STR[1:]
        self.assertEqual(web_api.validate_cube(bad_counts)["error_code"], "INVALID_COUNTS")

        # Invalid centers (swapped two center stickers -> must NOT infinite loop!)
        chars = list(web_api.SOLVED_CUBE_STR)
        chars[4], chars[22] = chars[22], chars[4]
        res_centers = web_api.validate_cube("".join(chars))
        self.assertFalse(res_centers["valid"])
        self.assertEqual(res_centers["error_code"], "INVALID_CENTERS")

        # Twisted corner (URF: indices 8, 20, 27 -> cyclic twist)
        chars = list(web_api.SOLVED_CUBE_STR)
        chars[8], chars[20], chars[27] = chars[20], chars[27], chars[8]
        res_twist = web_api.validate_cube("".join(chars))
        self.assertFalse(res_twist["valid"])
        self.assertEqual(res_twist["error_code"], "TWIST_ERROR")

        # Flipped edge (UF: indices 7, 19)
        chars = list(web_api.SOLVED_CUBE_STR)
        chars[7], chars[19] = chars[19], chars[7]
        res_flip = web_api.validate_cube("".join(chars))
        self.assertFalse(res_flip["valid"])
        self.assertEqual(res_flip["error_code"], "FLIP_ERROR")

        # Parity error (swap two edges UF (7,19) and UR (5,28))
        chars = list(web_api.SOLVED_CUBE_STR)
        chars[7], chars[5] = chars[5], chars[7]
        chars[19], chars[28] = chars[28], chars[19]
        res_parity = web_api.validate_cube("".join(chars))
        self.assertFalse(res_parity["valid"])
        self.assertEqual(res_parity["error_code"], "PARITY_ERROR")

    def test_infer_bottom(self):
        for seed in range(15):
            cube_str = web_api.scramble_cube(seed=seed, length=20)["cube"]
            first45 = cube_str[:45]
            expected_bottom = cube_str[45:]
            res = web_api.infer_bottom(first45)
            self.assertTrue(res["ok"], f"seed={seed}: {res}")
            self.assertEqual(len(res["bottom"]), 9)
            # Center & all 4 corners must always match ground truth
            for idx in (0, 2, 4, 6, 8):
                self.assertEqual(res["bottom"][idx], expected_bottom[idx])
            if res["complete"]:
                self.assertEqual(res["bottom"], expected_bottom)
            else:
                for idx in range(9):
                    if idx not in res["ambiguous_indices"]:
                        self.assertEqual(res["bottom"][idx], expected_bottom[idx])

    def test_solve_all_methods_and_orientations(self):
        scrambles = [
            web_api.scramble_cube(seed=10, length=20)["cube"],
            web_api.scramble_cube(seed=99, length=20)["cube"],
        ]
        # Include an arbitrarily rotated cube (white on front, green on top)
        rotated = _apply_moves(scrambles[0], ["X", "Y'"]).to_naive_cube().get_cube()
        scrambles.append(rotated)

        for cube_str in scrambles:
            for method in ("Beginner", "CFOP", "Kociemba"):
                res = web_api.solve_cube(cube_str, method=method, simplify=True)
                self.assertTrue(res["ok"], f"{method} failed: {res}")
                self.assertLessEqual(res["move_count"], res["raw_move_count"])

                # Stage consistency
                rebuilt = []
                for stage in res["stages"]:
                    self.assertEqual(stage["start_index"], len(rebuilt))
                    rebuilt.extend(stage["moves"])
                self.assertEqual(rebuilt, res["moves"])

                # Applying returned moves must yield a solved cube
                solved_cube = _apply_moves(cube_str, res["moves"])
                self.assertTrue(
                    solved_cube.to_naive_cube().is_solved(),
                    f"{method} moves did not solve cube {cube_str}",
                )

    def test_solve_already_solved(self):
        res = web_api.solve_cube(web_api.SOLVED_CUBE_STR, method="Kociemba")
        self.assertTrue(res["ok"])
        self.assertEqual(res["moves"], [])
        self.assertEqual(res["stages"], [])


class TestServerAndPagesBuild(unittest.TestCase):
    def test_local_http_server_endpoints(self):
        server = create_server(host="127.0.0.1", port=0)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{port}"

        try:
            # Static index & JS
            with request.urlopen(f"{base}/") as resp:
                html = resp.read().decode("utf-8")
                self.assertEqual(resp.status, 200)
                self.assertIn("3D Rubik's Cube", html)

            with request.urlopen(f"{base}/api/health") as resp:
                health = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(health["status"], "ok")
                self.assertEqual(health["mode"], "native")

            def post(path, body):
                req = request.Request(
                    f"{base}{path}",
                    data=json.dumps(body).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with request.urlopen(req) as r:
                    return json.loads(r.read().decode("utf-8"))

            scr = post("/api/scramble", {"seed": 123, "length": 15})
            self.assertEqual(len(scr["cube"]), 54)

            val = post("/api/validate", {"cube": scr["cube"]})
            self.assertTrue(val["valid"])

            inf = post("/api/infer-bottom", {"faces": scr["cube"][:45]})
            self.assertTrue(inf["ok"])

            sol = post("/api/solve", {"cube": scr["cube"], "solver": "Kociemba"})
            self.assertTrue(sol["ok"])
            self.assertTrue(_apply_moves(scr["cube"], sol["moves"]).to_naive_cube().is_solved())
        finally:
            server.shutdown()
            server.server_close()

    def test_build_pages_bundle_and_binary_table_loading(self):
        from scripts.build_pages import build_pages

        # Snapshot original CSV-loaded tables for bit-exact comparison
        CoordCube.ensure_loaded()
        ref_twist = [list(row) for row in CoordCube.twistMove]
        ref_ur_to_df = [list(row) for row in CoordCube.URtoDF_Move]
        ref_merge = [list(row) for row in CoordCube.MergeURtoULandUBtoDF]
        ref_prun = list(CoordCube.Slice_Flip_Prun)

        with tempfile.TemporaryDirectory() as tmpdir:
            build_pages(tmpdir)
            self.assertTrue(os.path.exists(os.path.join(tmpdir, "index.html")))
            self.assertTrue(os.path.exists(os.path.join(tmpdir, ".nojekyll")))
            lite_zip = os.path.join(tmpdir, "assets", "rubik_solver_lite.zip")
            tables_bin = os.path.join(tmpdir, "assets", "kociemba_tables.bin.zlib")
            self.assertTrue(os.path.exists(lite_zip))
            self.assertTrue(os.path.exists(tables_bin))

            with zipfile.ZipFile(lite_zip, "r") as zf:
                names = zf.namelist()
                self.assertIn("rubik_solver/web_api.py", names)
                self.assertFalse(any(n.endswith(".csv") for n in names))

            # Verify CoordCube loads cleanly & bit-identically from binary blob
            with open(tables_bin, "rb") as fh:
                bin_bytes = fh.read()
            prev_loaded = CoordCube._loaded
            try:
                CoordCube._loaded = False
                CoordCube.ensure_loaded(bin_bytes=bin_bytes)
                self.assertTrue(CoordCube._loaded)
                self.assertEqual([list(r) for r in CoordCube.twistMove], ref_twist)
                self.assertEqual([list(r) for r in CoordCube.URtoDF_Move], ref_ur_to_df)
                self.assertEqual(
                    [list(r) for r in CoordCube.MergeURtoULandUBtoDF], ref_merge
                )
                self.assertEqual(list(CoordCube.Slice_Flip_Prun), ref_prun)

                # Confirm Kociemba actually solves with binary-loaded tables
                scr = web_api.scramble_cube(seed=55, length=20)["cube"]
                sol = web_api.solve_cube(scr, method="Kociemba")
                self.assertTrue(sol["ok"])
                self.assertTrue(
                    _apply_moves(scr, sol["moves"]).to_naive_cube().is_solved()
                )
            finally:
                CoordCube._loaded = prev_loaded


if __name__ == "__main__":
    unittest.main()

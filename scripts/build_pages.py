#!/usr/bin/env python3
"""Build a 100% static bundle for GitHub Pages deployment.

Outputs `dist_pages/` containing:
  - index.html, styles.css, js/*.js (copied from rubik_solver/web/)
  - assets/rubik_solver_lite.zip (~35 KB pure-Python package for Pyodide)
  - assets/kociemba_tables.zip (~3.5 MB compressed Kociemba CSV tables)
  - .nojekyll (disables Jekyll processing on GitHub Pages)
"""

import argparse
import os
import shutil
import sys
import zipfile

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

from rubik_solver.CoordCube import CoordCube

PKG_DIR = os.path.join(REPO_ROOT, "rubik_solver")
WEB_DIR = os.path.join(PKG_DIR, "web")
COORD_DIR = os.path.join(PKG_DIR, "CoordCube")


def build_pages(output_dir):
    output_dir = os.path.abspath(output_dir)
    if os.path.exists(output_dir):
        shutil.rmtree(output_dir)
    os.makedirs(output_dir, exist_ok=True)

    # 1. Copy static web frontend files
    shutil.copytree(WEB_DIR, output_dir, dirs_exist_ok=True)

    # 2. Ensure GitHub Pages serves files as-is
    with open(os.path.join(output_dir, ".nojekyll"), "w", encoding="utf-8") as fh:
        fh.write("")

    assets_dir = os.path.join(output_dir, "assets")
    os.makedirs(assets_dir, exist_ok=True)

    # 3. Package pure-Python rubik_solver sources (excluding CSV tables & web assets)
    lite_zip_path = os.path.join(assets_dir, "rubik_solver_lite.zip")
    with zipfile.ZipFile(
        lite_zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9
    ) as zf:
        for root, dirs, files in os.walk(PKG_DIR):
            dirs[:] = [d for d in dirs if d not in ("__pycache__", "web")]
            for fname in sorted(files):
                if not fname.endswith(".py"):
                    continue
                abs_path = os.path.join(root, fname)
                rel_path = os.path.relpath(abs_path, REPO_ROOT)
                zf.write(abs_path, arcname=rel_path)

    # 4. Pack all 12 Kociemba tables into a compact zlib-compressed binary blob
    #    (much smaller download & ~10x faster to parse in Pyodide than raw CSVs)
    tables_bin_path = os.path.join(assets_dir, "kociemba_tables.bin.zlib")
    bin_blob = CoordCube.export_binary_tables()
    with open(tables_bin_path, "wb") as fh:
        fh.write(bin_blob)

    lite_kb = os.path.getsize(lite_zip_path) / 1024
    tables_mb = os.path.getsize(tables_bin_path) / (1024 * 1024)
    print(f"Built GitHub Pages bundle in {output_dir}")
    print(f"  - assets/rubik_solver_lite.zip:    {lite_kb:.1f} KB")
    print(f"  - assets/kociemba_tables.bin.zlib: {tables_mb:.2f} MB")
    return output_dir


def main():
    parser = argparse.ArgumentParser(description="Build static GitHub Pages bundle")
    parser.add_argument(
        "-o",
        "--output",
        default=os.path.join(REPO_ROOT, "dist_pages"),
        help="Output directory (default: dist_pages/)",
    )
    args = parser.parse_args()
    build_pages(args.output)


if __name__ == "__main__":
    main()

Python Rubik Solver
===================

.. image:: https://badge.fury.io/py/rubik_solver.svg
   :target: https://badge.fury.io/py/rubik_solver

.. image:: https://landscape.io/github/Wiston999/python-rubik/master/landscape.svg?style=flat
   :target: https://landscape.io/github/Wiston999/python-rubik/master
   :alt: Code Health

.. image:: https://coveralls.io/repos/github/Wiston999/python-rubik/badge.svg?branch=master
   :target: https://coveralls.io/github/Wiston999/python-rubik?branch=master

.. image:: https://travis-ci.org/Wiston999/python-rubik.svg?branch=master
   :target: https://travis-ci.org/Wiston999/python-rubik

.. image:: https://readthedocs.org/projects/rubik-solver/badge/?version=latest
   :target: https://rubik-solver.readthedocs.io/en/latest/

Rubik Cube solving library and command line utility (A fork from https://github.com/Wiston999/python-rubik)

How to install
--------------

.. code:: bash

   $ git clone https://github.com/yonatank93/python-rubik.git
   $ cd python-rubik
   $ git checkout other_input_format
   $ pip install .

How to use
----------

As a 3D Web App (Play, Paint & Solve)
-------------------------------------

Launch the interactive 3D Rubik's Cube web interface locally (no extra Python dependencies required):

.. code:: bash

   $ rubik_solver --ui
   # or:
   $ python -m rubik_solver --ui --port 8000

Features:

-  **Play Mode (Virtual Cube)**: Drag directly on 3D stickers to twist faces, use keyboard controls (``U/D/L/R/F/B`` + ``Shift`` for prime ``'``), Undo/Redo, Web Audio turn/chime sound effects, optional **WCA 15s inspection**, solve history with **Best / Ao5 / Ao12**, and a **Hint** / **Solve From Here** bridge.
-  **Paint Cube Mode**: Click-to-paint on the 3D cube or synced 2D net, **Webcam / Phone Camera Sticker Scanner** with CIELAB color calibration, Guided Face Entry camera presets, **Auto-Infer Bottom Face**, live solvability diagnostics, and 54-char string import/export.
-  **Solve & Replay Mode**: Compare ``Kociemba``, ``CFOP``, and ``Beginner`` side by side, watch animated moves with 3D directional arrows, stage chapters (``Cross → F2L → OLL → PLL``), timeline scrubbing, speed control, and hands-free mode.
-  **Light & Dark Themes**: Toggle in the header or pass ``?theme=light`` / ``?theme=dark`` to match your personal site when embedding.

Hosting on GitHub Pages
-----------------------

This app also runs **100% statically on GitHub Pages** (no backend server required) by executing ``rubik_solver`` client-side inside a Pyodide Web Worker with compact binary Kociemba tables (~2.7 MB, prefetched in the background):

.. code:: bash

   $ python scripts/build_pages.py --output dist_pages

Push with the included ``.github/workflows/deploy-pages.yml`` workflow (enable **Settings → Pages → Source: GitHub Actions**), then link to ``https://<username>.github.io/python-rubik/`` or embed it directly inside your personal website using the compact ``?embed=1`` (and optional ``&theme=light``) mode:

.. code:: html

   <iframe
     src="https://<username>.github.io/python-rubik/?embed=1&theme=light"
     style="width: 100%; height: 640px; border: 0; border-radius: 12px;"
     title="3D Rubik's Cube">
   </iframe>

As a command (this branch includes an improved command-line interface that is *not* shown in the following demonstration)

.. image:: docs/_static/cmd_tty.gif


As a module

.. code:: python
 
  >>> cube = 'wowgybwyogygybyoggrowbrgywrborwggybrbwororbwborgowryby'
  >>> from rubik_solver.main import solve
  >>> solve(cube, 'Beginner')
  [F', R, U', R', U, U, F2, Y, B', U, B, U, F2, Y, R', F', U, F, R, U, U, U, F2, Y, L, F, U', F', L', U, F2, Y, L', U, L, U', R, U, R', Y, U', F', U', F, Y, B, U, B', R, U, R', Y, Y, U', L', U, L, U, F, U', F', Y, Y, U2, Y2, U, R, U', R', U', F', U, F, Y, Y, U, R, U', R', U', F', U, F, Y, F, R, U, R', U', F', U2, F, R, U, R', U', F', F, R, U, R', U', F', U, U, U, U, R, U', L', U, R', U', L, R', D', R, D, R', D', R, D, U, R', D', R, D, R', D', R, D, U, U, R', D', R, D, R', D', R, D, U]
  >>> solve(cube, 'CFOP')
  [F', R, U', R', U, U, F2, Y, B', U, B, U, F2, Y, R', F', U, F, R, U, U, U, F2, Y, L, F, U', F', L', U, F2, Y, L', U, L, U', U, F', U, F, U, F', U2, F, Y, U, Y', R', U', R, U2, R', U', R, U, R', U', R, Y, Y, B, U, B', U, F', U2, F, U, F', U2, F, Y, U2, U', R, U, R', U, R, U, R', Y, Y, R', F, R, U, R', F', R, Y, L, U', L', U, Y, Y, Y, Y, U, Y, Y, Y, Y, U, Y, Y, R, U', R, U, R, U, R, U', R', U', R2]
  >>> solve(cube, 'Kociemba')
  [L', F, B2, R', B, R', L, B, D', F', U, B2, U, F2, D', R2, L2, U, F2, D']

Cube Notation
-------------

For a better and more in depth explanation about the cube moves notation visit https://ruwix.com/the-rubiks-cube/notation/

The configuration string of the cube corresponds to the color of the stickers according to the following figure

::

                 ----------------
                 | 0  | 1  | 2  |
                 ----------------
                 | 3  | 4  | 5  |
                 ----------------
                 | 6  | 7  | 8  |
                 ----------------
  -------------------------------------------------------------
  | 9  | 10 | 11 | 18 | 19 | 20 | 27 | 28 | 29 | 36 | 37 | 38 |
  -------------------------------------------------------------
  | 12 | 13 | 14 | 21 | 22 | 23 | 30 | 31 | 32 | 39 | 40 | 41 |
  -------------------------------------------------------------
  | 15 | 16 | 17 | 24 | 25 | 26 | 33 | 34 | 35 | 42 | 43 | 44 |
  -------------------------------------------------------------
                 ----------------
                 | 45 | 46 | 47 |
                 ----------------
                 | 48 | 49 | 50 |
                 ----------------
                 | 51 | 52 | 53 |
                 ----------------

So, the color at position 0, corresponds to the color of the sticker BLU, the color at 1 is BU and so on ...

Colors used in the implementation are:

-  [O]range
-  [B]lue
-  [R]ed
-  [W]hite
-  [Y]ellow
-  [G]reen

NOTE (Not applied for this branch)
----------------------------------

``Kociemba`` solver needs the following cubies at place:

-   **4** (Upper center): **YELLOW**
-   **13** (Left center): **BLUE**
-   **22** (Front center): **RED**
-   **31** (Right center): **GREEN**
-   **40** (Back center): **ORANGE**
-   **49** (Down center): **WHITE**

IMPROVEMENTS
------------

These are several improvements over the original `python-rubik <https://github.com/Wiston999/python-rubik>`_ repository.

-  Added an interactive command-line interface that allows the user to input each cube side one by one.
-  When using the Kociemba solver, the cube no longer needs to have a specific orientation.

TODO
----
-  Improve documentation
-  Improve Kociemba Solver tests
-  Improve the implementation that allows arbitrary cube orientation when using the Kociemba solver, which currently avoids using internal functionality and may not be optimal

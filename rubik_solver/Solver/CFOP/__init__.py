import copy
from rubik_solver.Move import Move
from .. import Solver
from ..Beginner import WhiteCrossSolver
from . import F2LSolver
from . import OLLSolver
from . import PLLSolver


class CFOPSolver(Solver):
    STAGES = [
        ("White Cross", WhiteCrossSolver.WhiteCrossSolver),
        ("F2L", F2LSolver.F2LSolver),
        ("OLL", OLLSolver.OLLSolver),
        ("PLL", PLLSolver.PLLSolver),
    ]

    def solution_by_stage(self, include_auf=True):
        cube = copy.deepcopy(self.cube)
        stages = []
        for stage_name, stage_cls in self.STAGES:
            moves = [Move(m) for m in stage_cls(cube).solution()]
            stages.append((stage_name, moves))
        # Align top layer (AUF)
        auf_moves = []
        while cube.cubies["F"].facings["F"] != cube.cubies["FU"].facings["F"]:
            cube.move(Move("U"))
            auf_moves.append(Move("U"))
        if include_auf and auf_moves:
            stages[-1] = (stages[-1][0], stages[-1][1] + auf_moves)
        return stages

    def solution(self):
        solution = []
        for _, moves in self.solution_by_stage(include_auf=False):
            solution.extend(moves)
        return solution

import copy
from rubik_solver.Move import Move
from .. import Solver
from . import WhiteCrossSolver
from . import WhiteFaceSolver
from . import SecondLayerSolver
from . import YellowCrossSolver
from . import YellowFaceSolver


class BeginnerSolver(Solver):
    STAGES = [
        ("White Cross", WhiteCrossSolver.WhiteCrossSolver),
        ("White Corners", WhiteFaceSolver.WhiteFaceSolver),
        ("Second Layer", SecondLayerSolver.SecondLayerSolver),
        ("Yellow Cross", YellowCrossSolver.YellowCrossSolver),
        ("Yellow Face", YellowFaceSolver.YellowFaceSolver),
    ]

    def solution_by_stage(self):
        cube = copy.deepcopy(self.cube)
        stages = []
        for stage_name, stage_cls in self.STAGES:
            moves = [Move(m) for m in stage_cls(cube).solution()]
            stages.append((stage_name, moves))
        return stages

    def solution(self):
        solution = []
        for _, moves in self.solution_by_stage():
            solution.extend(moves)
        return solution

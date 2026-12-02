# Two-Phase Kociemba Rubik's Cube Solver (v3, anytime)

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Riial/makefun-rubiks-cube-solver-01-run-20261129-v3/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Riial/makefun-rubiks-cube-solver-01-run-20261129-v3/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)


A from-scratch two-phase (Kociemba) Rubik's Cube solver in plain
Node.js, no dependencies. It answers a set of ten cubes in two
passes, spending one shared node budget where it buys the most
score:

- **Pass 1** runs an exhaustive ordered two-phase search (phase-1
  depth at most 12, cheapest lower bound first, optimal phase 2 per
  leaf) on six versions of each cube — three grips, each also
  inverted — pruned by a joint (twist, flip) distance table on top
  of the classic slice tables. A plain first-solution search runs
  first as insurance.
- **Pass 2** spends a global node budget on deeper phase-1 levels
  (13, then 14) for the cubes that are still long, longest first,
  adopting only strictly shorter solutions.

Every search is budgeted in nodes, never by the clock, so two runs
write byte-identical solutions.

## Run

```sh
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=<out> node main.ts
```

`main.ts` reads `<input>/<id>/cube.txt` and writes
`<output>/<id>/solution.txt` (space-separated moves, one line).

Measured on the kit practice set: score 770383 (10/10 solved,
solution lengths 16 17 16 19 18 16 16 19 19 19), about 44 s of wall
time pinned to one CPU, byte-identical outputs across runs.

## Files

- `main.ts` — entrypoint: input/output, the two-pass driver.
- `src/cube.js` — cubie model, facelets, inverse, relabelling.
- `src/twophase.js` — coordinates, move/pruning tables, the searches.

MIT licensed.

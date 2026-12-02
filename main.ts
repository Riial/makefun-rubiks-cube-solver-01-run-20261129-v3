// main.ts — Rubik's Cube solver, v3: anytime two-phase.
//
// Every cube gets two passes. Pass 1 runs an exhaustive ordered
// two-phase search (phase-1 depth at most 12) on six versions of the
// cube — three grips, each also inverted — and keeps the shortest
// result, with a plain first-solution search as insurance. Pass 2
// spends one global node budget on deeper phase-1 levels (13, then
// 14) for the cubes that are still long, adopting only strictly
// shorter solutions, so the answers improve monotonically and never
// depend on the clock: budgets are node counts, and two runs write
// byte-identical files.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, SIGMAS, invertMove, mapMoveBack, moveName } from './src/cube.js';
import { initTables, searchLevel, solve, solvePass1 } from './src/twophase.js';

const PARAMS = {
  pass1Cap: 30000000, // nodes per orientation in pass 1
  pass2Budget: 28000000, // global nodes for all of pass 2
  pass2Cap: 7000000, // nodes per pass-2 run
  pass2MinLen: 18, // pass 2 only helps cubes at least this long
};
const FALLBACK_CAP = 50000000;

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The six versions of a cube pass 1 searches: three grips of the cube
// itself, then three grips of its inverse. `back` turns a solution
// of the version into a solution of the original cube.
function versionsOf(cube) {
  const versions = [];
  SIGMAS.forEach((sigma, idx) => {
    versions.push({
      cube: cube.relabeled(sigma),
      inv: 0,
      idx,
      back: (moves) => moves.map((m) => mapMoveBack(m, sigma)),
    });
  });
  SIGMAS.forEach((sigma, idx) => {
    versions.push({
      cube: cube.inverse().relabeled(sigma),
      inv: 1,
      idx,
      back: (moves) => moves.map((m) => mapMoveBack(m, sigma)).slice().reverse().map(invertMove),
    });
  });
  return versions;
}

function solveAll(cubes) {
  initTables();
  const results = cubes.map((cube) => {
    const fallback = solve(cube, { maxLength: 22, nodes: FALLBACK_CAP, first: true });
    const vars = versionsOf(cube).map((v) => {
      const r = solvePass1(v.cube, { nodes: PARAMS.pass1Cap, d1max: 12 });
      return { v, raw: r.moves, len: r.moves ? r.moves.length : 99 };
    });
    // Shortest first; inverse versions win ties, then grip order.
    vars.sort((a, b) => a.len - b.len || b.v.inv - a.v.inv || a.v.idx - b.v.idx);
    let best = fallback.moves;
    if (vars[0].raw && (!best || vars[0].len < best.length)) best = vars[0].v.back(vars[0].raw);
    return { vars, best, bestLen: best ? best.length : 99 };
  });

  // Pass 2 tasks: level 13 round 0, level 14 round 0, level 13
  // round 1, ... A round revisits the next-best orientation of each
  // cube; cubes are visited longest-first so the budget lands where
  // the score is.
  let budget = PARAMS.pass2Budget;
  const order = results.map((_, i) => i).sort((a, b) => results[b].bestLen - results[a].bestLen || a - b);
  const tasks = [];
  for (let round = 0; round < 6; round++) {
    for (const level of [13, 14]) {
      for (const ci of order) tasks.push({ level, round, ci });
    }
  }
  for (const t of tasks) {
    if (budget <= 0) break;
    const r = results[t.ci];
    if (r.bestLen < PARAMS.pass2MinLen) continue;
    const pv = r.vars[t.round];
    if (!pv) continue;
    const cap = Math.min(PARAMS.pass2Cap, budget);
    const res = searchLevel(pv.v.cube, t.level, pv.raw, { nodes: cap });
    budget -= res.nodes;
    if (res.moves && res.moves.length < r.bestLen) {
      r.best = pv.v.back(res.moves);
      r.bestLen = res.moves.length;
      pv.raw = res.moves;
      pv.len = res.moves.length;
    }
  }
  return results.map((r) => r.best);
}

const ids = readdirSync(INPUT).sort();
const cubes = ids.map((id) => Cube.fromFacelets(readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim()));
const validAt = [];
const validCubes = [];
cubes.forEach((cube, i) => {
  if (cube) {
    validAt.push(i);
    validCubes.push(cube);
  }
});
const solutions = validCubes.length ? solveAll(validCubes) : [];
const byIndex = new Map(validAt.map((pos, k) => [pos, solutions[k]]));

ids.forEach((id, i) => {
  let best = byIndex.get(i) ?? null;
  if (best && !cubes[i].clone().apply(best).isSolved()) best = null;
  if (!best && cubes[i]) {
    // The two-pass search should never come back empty on a real
    // cube; before answering 'U', spend one plain first-solution
    // search as a last resort and keep it only if it replays solved.
    const retry = solve(cubes[i], { maxLength: 22, nodes: FALLBACK_CAP, first: true });
    if (retry.moves && cubes[i].clone().apply(retry.moves).isSolved()) best = retry.moves;
  }
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), best ? best.map(moveName).join(' ') + '\n' : 'U\n');
});

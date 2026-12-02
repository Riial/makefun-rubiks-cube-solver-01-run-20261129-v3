// src/twophase.js — Kociemba's two-phase search, tuned for short
// solutions under a node budget.
//
// Phase 1 walks the cube into the subgroup H = <U,D,R2,F2,L2,B2>
// (corner twist 0, edge flip 0, slice edges home). Phase 2 finishes
// inside H using only the ten H moves. Both phases are pruned by
// exact BFS distance tables over small coordinates, and every search
// counts visited nodes — never the clock — so two runs of the entry
// write byte-identical answers.
//
// Three searches live here:
//   solve()       plain iterative deepening; used as the cheap
//                 first-solution insurance pass.
//   solvePass1()  enumerates every phase-1 leaf up to depth 12,
//                 cheapest total lower bound first, with an optimal
//                 phase 2 per leaf.
//   searchLevel() one deep phase-1 level (13 or 14) with children
//                 ordered by their phase-1 distance, so improving
//                 leaves surface early; the anytime improvement pass.

import { Cube } from './cube.js';

// ------------------------------------------------------------ combinatorics

function binom(n, k) {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
}

function factorial(n) {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

function rotateLeft(a, l, r) {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
}

function rotateRight(a, l, r) {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
}

// ------------------------------------------------------------ coordinates
//
// A subset coordinate packs the placement of a few named cubies into
// one integer: a combination part (which slots hold them, ranked by
// binomial sums) times (span+1)! plus an order part (their sequence,
// ranked by a rotation Lehmer code). `fromEnd` ranks the combination
// from the far end; the slice coordinate uses it so that its value is
// combo*24 + order with combo 0 exactly when the slice edges are home.

function subsetCoord(isCorner, start, end, fromEnd = false) {
  const span = end - start;
  const orders = factorial(span + 1);
  const lastSlot = isCorner ? 7 : 11;
  const field = isCorner ? 'cp' : 'ep';
  const tracked = (v) => v >= start && v <= end;
  return {
    set(cube, index) {
      const our = [];
      for (let i = 0; i <= span; i++) our.push(start + i);
      let b = index % orders;
      let a = (index / orders) | 0;
      const perm = cube[field];
      for (let i = 0; i <= lastSlot; i++) perm[i] = -1;
      for (let j = 1; j <= span; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k-- > 0) rotateRight(our, 0, j);
      }
      let x = span;
      if (fromEnd) {
        for (let j = 0; j <= lastSlot; j++) {
          const c = binom(lastSlot - j, x + 1);
          if (a - c >= 0) {
            perm[j] = our[span - x];
            a -= c;
            x--;
          }
        }
      } else {
        for (let j = lastSlot; j >= 0; j--) {
          const c = binom(j, x + 1);
          if (a - c >= 0) {
            perm[j] = our[x];
            a -= c;
            x--;
          }
        }
      }
      return cube;
    },
    get(cube) {
      const perm = cube[field];
      const our = new Array(span + 1).fill(-1);
      let a = 0;
      let x = 0;
      if (fromEnd) {
        for (let j = lastSlot; j >= 0; j--) {
          if (tracked(perm[j])) {
            a += binom(lastSlot - j, x + 1);
            our[span - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= lastSlot; j++) {
          if (tracked(perm[j])) {
            a += binom(j, x + 1);
            our[x] = perm[j];
            x++;
          }
        }
      }
      let b = 0;
      for (let j = span; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) {
          rotateLeft(our, 0, j);
          k++;
        }
        b = (j + 1) * b + k;
      }
      return a * orders + b;
    },
  };
}

const twistCoord = {
  set(cube, v) {
    let parity = 0;
    for (let i = 6; i >= 0; i--) {
      const o = v % 3;
      v = (v / 3) | 0;
      cube.co[i] = o;
      parity += o;
    }
    cube.co[7] = (3 - (parity % 3)) % 3;
    return cube;
  },
  get(cube) {
    let v = 0;
    for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i];
    return v;
  },
};

const flipCoord = {
  set(cube, v) {
    let parity = 0;
    for (let i = 10; i >= 0; i--) {
      const o = v % 2;
      v = (v / 2) | 0;
      cube.eo[i] = o;
      parity += o;
    }
    cube.eo[11] = (2 - (parity % 2)) % 2;
    return cube;
  },
  get(cube) {
    let v = 0;
    for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i];
    return v;
  },
};

const COORD = {
  twist: twistCoord,
  flip: flipCoord,
  corner6: subsetCoord(true, 0, 5),
  edgeA3: subsetCoord(false, 0, 2),
  edgeB3: subsetCoord(false, 3, 5),
  edge6: subsetCoord(false, 0, 5),
  slice: subsetCoord(false, 8, 11, true),
};

function cornerParity(cube) {
  let s = 0;
  for (let i = 7; i >= 1; i--) {
    for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  }
  return s % 2;
}

// ------------------------------------------------------------ move sets

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 11880;
const N_COMBO = 495;
const N_ORDER = 24;
const N_SIX = 20160;
const N_EDGE3 = 1320;

// The ten moves that keep the cube inside H.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_H = new Uint8Array(18);
for (const m of MOVES2) IN_H[m] = 1;

// Moves that may follow a move of face `last` (6 = start): never the
// same face twice, and opposite faces only U->D, R->L, F->B, so each
// commuting pair is generated once.
function movesAfter(last, phase2) {
  const pool = phase2 ? MOVES2 : Array.from({ length: 18 }, (_, m) => m);
  if (last === 6) return pool;
  return pool.filter((m) => {
    const f = (m / 3) | 0;
    return f !== last && f !== last - 3;
  });
}
const NEXT1 = Array.from({ length: 7 }, (_, last) => Int8Array.from(movesAfter(last, false)));
const NEXT2 = Array.from({ length: 7 }, (_, last) => Int8Array.from(movesAfter(last, true)));

// A quarter turn flips corner parity; a half turn keeps it.
const parityAfter = (parity, m) => parity ^ (m % 3 === 1 ? 0 : 1);

// ------------------------------------------------------------ tables

const T = {};

function buildMoveTable(coord, size) {
  const table = new Int32Array(size * 18);
  for (let i = 0; i < size; i++) {
    const cube = COORD[coord].set(new Cube(), i);
    for (let face = 0; face < 6; face++) {
      for (let p = 0; p < 3; p++) {
        cube.turnFace(face);
        table[i * 18 + face * 3 + p] = COORD[coord].get(cube);
      }
      cube.turnFace(face);
    }
  }
  return table;
}

// Exact BFS distances from index 0 under the given moves.
function buildDistances(size, moves, step) {
  const dist = new Uint8Array(size).fill(255);
  dist[0] = 0;
  const queue = [0];
  let filled = 1;
  for (let head = 0; head < queue.length && filled < size; head++) {
    const i = queue[head];
    const d = dist[i];
    for (const m of moves) {
      const j = step(i, m);
      if (dist[j] === 255) {
        dist[j] = d + 1;
        queue.push(j);
        filled++;
      }
    }
  }
  return dist;
}

export function initTables() {
  if (T.ready) return;
  T.twist = buildMoveTable('twist', N_TWIST);
  T.flip = buildMoveTable('flip', N_FLIP);
  T.slice = buildMoveTable('slice', N_SLICE);
  T.corner6 = buildMoveTable('corner6', N_SIX);
  T.edge6 = buildMoveTable('edge6', N_SIX);
  T.edgeA3 = buildMoveTable('edgeA3', N_EDGE3);
  T.edgeB3 = buildMoveTable('edgeB3', N_EDGE3);

  // Join the two 3-edge coordinates into edge6. Inside H the six U/D
  // edges sit in the eight U/D slots, so only the 336x336 corner of
  // the pair space is reachable there.
  T.merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.edgeA3.set(a, x);
      COORD.edgeB3.set(b, y);
      let clash = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) {
            clash = true;
            break;
          }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = clash ? -1 : COORD.edge6.get(b);
    }
  }

  const ALL = Array.from({ length: 18 }, (_, m) => m);
  const comboAfter = (combo, m) => (T.slice[combo * 24 * 18 + m] / 24) | 0;

  // Joint (twist, flip) distances: exact in that projection, and
  // stronger than either slice table alone — it cuts the phase-1
  // tree roughly two to three fold.
  T.tf = buildDistances(N_TWIST * N_FLIP, ALL, (i, m) => {
    const tw = (i / N_FLIP) | 0;
    const fl = i % N_FLIP;
    return T.twist[tw * 18 + m] * N_FLIP + T.flip[fl * 18 + m];
  });
  // Phase-1 pruning, indexed coord*495 + slice-combo.
  T.sliceTwist = buildDistances(N_COMBO * N_TWIST, ALL, (i, m) => {
    const combo = i % N_COMBO;
    const twist = (i / N_COMBO) | 0;
    return T.twist[twist * 18 + m] * N_COMBO + comboAfter(combo, m);
  });
  T.sliceFlip = buildDistances(N_COMBO * N_FLIP, ALL, (i, m) => {
    const combo = i % N_COMBO;
    const flip = (i / N_COMBO) | 0;
    return T.flip[flip * 18 + m] * N_COMBO + comboAfter(combo, m);
  });
  // Phase-2 pruning, indexed (coord*24 + slice-order)*2 + parity.
  const phase2Step = (coordTable) => (i, m) => {
    const parity = i % 2;
    const order = ((i / 2) | 0) % N_ORDER;
    const c = (i / 2 / N_ORDER) | 0;
    return (coordTable[c * 18 + m] * N_ORDER + T.slice[order * 18 + m]) * 2 + parityAfter(parity, m);
  };
  T.sliceCornerParity = buildDistances(N_ORDER * N_SIX * 2, MOVES2, phase2Step(T.corner6));
  T.sliceEdgeParity = buildDistances(N_ORDER * N_SIX * 2, MOVES2, phase2Step(T.edge6));
  T.ready = true;
}

// Phase-1 lower bound: moves still needed to reach H.
function dist1(flip, twist, combo) {
  const a = T.sliceFlip[N_COMBO * flip + combo];
  const b = T.sliceTwist[N_COMBO * twist + combo];
  const c = T.tf[twist * N_FLIP + flip];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}

// Phase-2 lower bound inside H.
function dist2(edge6, corner6, order, parity) {
  const a = T.sliceEdgeParity[(N_ORDER * edge6 + order) * 2 + parity];
  const b = T.sliceCornerParity[(N_ORDER * corner6 + order) * 2 + parity];
  return a > b ? a : b;
}

// ------------------------------------------------------------ shared search pieces

function startCoords(cube) {
  const slice = COORD.slice.get(cube);
  return {
    flip: COORD.flip.get(cube),
    twist: COORD.twist.get(cube),
    slice,
    combo: (slice / 24) | 0,
    parity: cornerParity(cube),
    corner6: COORD.corner6.get(cube),
    edgeA3: COORD.edgeA3.get(cube),
    edgeB3: COORD.edgeB3.get(cube),
  };
}

// A leaf store in flat arrays: one row per phase-1 leaf (its path,
// total lower bound, and the phase-2 coordinates it lands on), paths
// packed back to back in one Int8Array. Rows stay in discovery order;
// sorting happens on an index array, stable by lower bound.
function makeLeaves() {
  return {
    n: 0,
    lb: new Int32Array(1024),
    d1: new Int32Array(1024),
    e6: new Int32Array(1024),
    c6: new Int32Array(1024),
    ord: new Int32Array(1024),
    par: new Int32Array(1024),
    last: new Int32Array(1024),
    off: new Int32Array(1024),
    paths: new Int8Array(8192),
    pathsLen: 0,
  };
}

function growLeaves(L) {
  const cap = L.lb.length * 2;
  for (const k of ['lb', 'd1', 'e6', 'c6', 'ord', 'par', 'last', 'off']) {
    const next = new Int32Array(cap);
    next.set(L[k]);
    L[k] = next;
  }
}

function pushLeaf(L, path, depth, lb, edge6, corner6, order, parity, last) {
  if (L.n === L.lb.length) growLeaves(L);
  if (L.pathsLen + depth > L.paths.length) {
    const next = new Int8Array(Math.max(L.paths.length * 2, L.pathsLen + depth));
    next.set(L.paths);
    L.paths = next;
  }
  const i = L.n++;
  L.lb[i] = lb;
  L.d1[i] = depth;
  L.e6[i] = edge6;
  L.c6[i] = corner6;
  L.ord[i] = order;
  L.par[i] = parity;
  L.last[i] = last;
  L.off[i] = L.pathsLen;
  for (let k = 0; k < depth; k++) L.paths[L.pathsLen++] = path[k];
}

function sortedLeafOrder(L) {
  const idx = new Array(L.n);
  for (let i = 0; i < L.n; i++) idx[i] = i;
  idx.sort((x, y) => L.lb[x] - L.lb[y]);
  return idx;
}

function leafPath(L, i) {
  const out = new Array(L.d1[i]);
  for (let k = 0; k < L.d1[i]; k++) out[k] = L.paths[L.off[i] + k];
  return out;
}

// ------------------------------------------------------------ plain search (insurance pass)

/**
 * Iterative-deepening two-phase search. Returns the shortest
 * solution of at most maxLength moves found within the node budget,
 * or the first one when `first` is set. {moves, nodes}.
 */
export function solve(cube, { maxLength = 22, nodes = Infinity, first = false } = {}) {
  initTables();
  const s = startCoords(cube);
  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  function phase2(depth, togo, edge6, corner6, order, parity, last) {
    if (++spent > nodes) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(edge6, corner6, order, parity) === 0;
    if (dist2(edge6, corner6, order, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.edge6[edge6 * 18 + m], T.corner6[corner6 * 18 + m], T.slice[order * 18 + m], parityAfter(parity, m), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let corner6 = s.corner6;
    let slice = s.slice;
    let parity = s.parity;
    let edgeA3 = s.edgeA3;
    let edgeB3 = s.edgeB3;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      corner6 = T.corner6[corner6 * 18 + m];
      slice = T.slice[slice * 18 + m];
      parity = parityAfter(parity, m);
      edgeA3 = T.edgeA3[edgeA3 * 18 + m];
      edgeB3 = T.edgeB3[edgeB3 * 18 + m];
    }
    const edge6 = T.merge[edgeA3 * 336 + edgeB3];
    const order = slice % 24;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    for (let d2 = dist2(edge6, corner6, order, parity); d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, edge6, corner6, order, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, combo, last) {
    if (++spent > nodes) {
      stop = true;
      return;
    }
    if (togo === 0) {
      // A leaf whose last move is itself an H move is reachable one
      // depth sooner; skipping it avoids duplicate work.
      if (dist1(flip, twist, combo) === 0 && (depth === 0 || !IN_H[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, combo) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], (T.slice[combo * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, s.flip, s.twist, s.combo, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// ------------------------------------------------------------ pass 1: ordered exhaustive

/**
 * Every phase-1 leaf with depth at most d1max, level by level; each
 * level's leaves are tried cheapest-lower-bound first with an optimal
 * phase 2. Children that cannot reach H in the remaining depth are
 * never entered. {moves, nodes}.
 */
export function solvePass1(cube, { nodes = 30000000, d1max = 12 } = {}) {
  initTables();
  const s = startCoords(cube);
  const path = new Int8Array(64);
  const p2path = new Int8Array(64);
  let spent = 0;
  let stop = false;
  let best = null;
  let bestLen = 23;

  function phase2(depth, togo, edge6, corner6, order, parity, last) {
    if (++spent > nodes) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(edge6, corner6, order, parity) === 0;
    if (dist2(edge6, corner6, order, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      p2path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.edge6[edge6 * 18 + m], T.corner6[corner6 * 18 + m], T.slice[order * 18 + m], parityAfter(parity, m), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function dfs(depth, togo, flip, twist, combo, slice, edgeA3, edgeB3, corner6, parity, last, leaves) {
    if (++spent > nodes) {
      stop = true;
      return;
    }
    const d1d = dist1(flip, twist, combo);
    if (togo === 0) {
      if (d1d === 0 && (depth === 0 || !IN_H[path[depth - 1]])) {
        const edge6 = T.merge[edgeA3 * 336 + edgeB3];
        const order = slice % 24;
        const lb = depth + dist2(edge6, corner6, order, parity);
        if (lb < bestLen) pushLeaf(leaves, path, depth, lb, edge6, corner6, order, parity, depth === 0 ? 6 : (path[depth - 1] / 3) | 0);
      }
      return;
    }
    if (d1d > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      const nf = T.flip[flip * 18 + m];
      const nt = T.twist[twist * 18 + m];
      const ns = T.slice[slice * 18 + m];
      const nc = (ns / 24) | 0;
      if (dist1(nf, nt, nc) > togo - 1) continue;
      path[depth] = m;
      dfs(depth + 1, togo - 1, nf, nt, nc, ns, T.edgeA3[edgeA3 * 18 + m], T.edgeB3[edgeB3 * 18 + m], T.corner6[corner6 * 18 + m], parityAfter(parity, m), (m / 3) | 0, leaves);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 <= d1max; d1++) {
    if (d1 >= bestLen) break;
    const leaves = makeLeaves();
    dfs(0, d1, s.flip, s.twist, s.combo, s.slice, s.edgeA3, s.edgeB3, s.corner6, s.parity, 6, leaves);
    for (const i of sortedLeafOrder(leaves)) {
      if (leaves.lb[i] >= bestLen) break;
      for (let d2 = leaves.lb[i] - leaves.d1[i]; leaves.d1[i] + d2 < bestLen; d2++) {
        if (phase2(leaves.d1[i], d2, leaves.e6[i], leaves.c6[i], leaves.ord[i], leaves.par[i], leaves.last[i])) {
          best = leafPath(leaves, i).concat(Array.from(p2path.subarray(leaves.d1[i], leaves.d1[i] + d2)));
          bestLen = leaves.d1[i] + d2;
          break;
        }
        if (stop) break;
      }
      if (stop) break;
    }
    if (stop) break;
  }
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// ------------------------------------------------------------ pass 2: one deep level, greedy order

/**
 * A single phase-1 level (13 or 14) searched with children ordered
 * by their phase-1 distance, so promising subtrees go first. Leaves
 * are tried in lower-bound order every million nodes spent, which
 * surfaces improvements long before the level is exhausted. Only a
 * strictly shorter solution replaces the incumbent. {moves, nodes}.
 */
export function searchLevel(cube, level, initBest, { nodes = 7000000 } = {}) {
  initTables();
  const s = startCoords(cube);
  const path = new Int8Array(64);
  const p2path = new Int8Array(64);
  // Child buffers, one row of 18 per depth: move, its dist1 key, and
  // the child's coordinates, so the recursion reads them back instead
  // of recomputing table steps.
  const mvBuf = new Int8Array(18 * 32);
  const keyBuf = new Int16Array(18 * 32);
  const nfBuf = new Int32Array(18 * 32);
  const ntBuf = new Int32Array(18 * 32);
  const nsBuf = new Int32Array(18 * 32);
  let spent = 0;
  let stop = false;
  let best = initBest ? initBest.slice() : null;
  let bestLen = best ? best.length : 23;
  let leaves = makeLeaves();
  let lastProcess = 0;

  function phase2(depth, togo, edge6, corner6, order, parity, last) {
    if (++spent > nodes) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(edge6, corner6, order, parity) === 0;
    if (dist2(edge6, corner6, order, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      p2path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.edge6[edge6 * 18 + m], T.corner6[corner6 * 18 + m], T.slice[order * 18 + m], parityAfter(parity, m), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function processLeaves() {
    for (const i of sortedLeafOrder(leaves)) {
      if (leaves.lb[i] >= bestLen) break;
      for (let d2 = leaves.lb[i] - leaves.d1[i]; leaves.d1[i] + d2 < bestLen; d2++) {
        if (phase2(leaves.d1[i], d2, leaves.e6[i], leaves.c6[i], leaves.ord[i], leaves.par[i], leaves.last[i])) {
          best = leafPath(leaves, i).concat(Array.from(p2path.subarray(leaves.d1[i], leaves.d1[i] + d2)));
          bestLen = leaves.d1[i] + d2;
          break;
        }
        if (stop) break;
      }
      if (stop) break;
    }
    leaves = makeLeaves();
  }

  function dfs(depth, togo, flip, twist, combo, slice, edgeA3, edgeB3, corner6, parity, last) {
    if (++spent > nodes) {
      stop = true;
      return;
    }
    if (spent - lastProcess >= 1000000 && leaves.n > 0) {
      lastProcess = spent;
      processLeaves();
      if (stop) return;
    }
    const d1d = dist1(flip, twist, combo);
    if (togo === 0) {
      if (d1d === 0 && (depth === 0 || !IN_H[path[depth - 1]])) {
        const edge6 = T.merge[edgeA3 * 336 + edgeB3];
        const order = slice % 24;
        const lb = depth + dist2(edge6, corner6, order, parity);
        if (lb < bestLen) pushLeaf(leaves, path, depth, lb, edge6, corner6, order, parity, depth === 0 ? 6 : (path[depth - 1] / 3) | 0);
      }
      return;
    }
    if (d1d > togo) return;
    const next = NEXT1[last];
    const base = depth * 18;
    let cnt = 0;
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      const nf = T.flip[flip * 18 + m];
      const nt = T.twist[twist * 18 + m];
      const ns = T.slice[slice * 18 + m];
      const nd1 = dist1(nf, nt, (ns / 24) | 0);
      if (nd1 > togo - 1) continue;
      mvBuf[base + cnt] = m;
      keyBuf[base + cnt] = nd1 * 16;
      nfBuf[base + cnt] = nf;
      ntBuf[base + cnt] = nt;
      nsBuf[base + cnt] = ns;
      cnt++;
    }
    // Stable insertion sort by key: equal keys keep move order.
    for (let i = 1; i < cnt; i++) {
      const km = mvBuf[base + i];
      const kk = keyBuf[base + i];
      const kf = nfBuf[base + i];
      const kt = ntBuf[base + i];
      const ks = nsBuf[base + i];
      let j = i - 1;
      while (j >= 0 && keyBuf[base + j] > kk) {
        mvBuf[base + j + 1] = mvBuf[base + j];
        keyBuf[base + j + 1] = keyBuf[base + j];
        nfBuf[base + j + 1] = nfBuf[base + j];
        ntBuf[base + j + 1] = ntBuf[base + j];
        nsBuf[base + j + 1] = nsBuf[base + j];
        j--;
      }
      mvBuf[base + j + 1] = km;
      keyBuf[base + j + 1] = kk;
      nfBuf[base + j + 1] = kf;
      ntBuf[base + j + 1] = kt;
      nsBuf[base + j + 1] = ks;
    }
    for (let i = 0; i < cnt; i++) {
      const m = mvBuf[base + i];
      const ns = nsBuf[base + i];
      path[depth] = m;
      dfs(depth + 1, togo - 1, nfBuf[base + i], ntBuf[base + i], (ns / 24) | 0, ns, T.edgeA3[edgeA3 * 18 + m], T.edgeB3[edgeB3 * 18 + m], T.corner6[corner6 * 18 + m], parityAfter(parity, m), (m / 3) | 0);
      if (stop) return;
    }
  }

  dfs(0, level, s.flip, s.twist, s.combo, s.slice, s.edgeA3, s.edgeB3, s.corner6, s.parity, 6);
  if (leaves.n > 0) processLeaves();
  return { moves: best, nodes: Math.min(spent, nodes) };
}

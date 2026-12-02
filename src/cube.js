// src/cube.js — a 3x3x3 cube in cubie form.
//
// The cube is stored as four small arrays: where each corner cubie sits
// and how it is twisted (cp, co), and the same for edges (ep, eo).
// Slots follow Kociemba's naming: corners URF UFL ULB UBR DFR DLF DBL
// DRB, edges UR UF UL UB DR DF DL DB FR FL BL BR. A move is numbered
// face*3 + power with faces U R F D L B = 0..5 and power 0/1/2 for a
// clockwise quarter, a half turn, and a counter-clockwise quarter;
// every power costs one move (half-turn metric). Facelet strings use
// the kit's order: faces U,R,F,D,L,B, nine stickers each, read row by
// row as the face is seen from outside.

export const FACES = 'URFDLB';

const CORNER_NAMES = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_NAMES = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Which facelet indices (0..53) each corner / edge slot shows, in the
// slot order above; a slot's first index is its U/D-facing sticker for
// corners and its primary sticker for edges.
const CORNER_FACELETS = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELETS = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];

// One clockwise quarter turn of each face, as cubie motion: slot `to`
// receives the cubie from slot `from[to]`, twisted by `twist[to]`
// (corners, mod 3) or flipped by `flip[to]` (edges, mod 2).
const FACE_TURNS = [
  { cFrom: [3, 0, 1, 2, 4, 5, 6, 7], cTwist: [0, 0, 0, 0, 0, 0, 0, 0],
    eFrom: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eFlip: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cFrom: [4, 1, 2, 0, 7, 5, 6, 3], cTwist: [2, 0, 0, 1, 1, 0, 0, 2],
    eFrom: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eFlip: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cFrom: [1, 5, 2, 3, 0, 4, 6, 7], cTwist: [1, 2, 0, 0, 2, 1, 0, 0],
    eFrom: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eFlip: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cFrom: [0, 1, 2, 3, 5, 6, 7, 4], cTwist: [0, 0, 0, 0, 0, 0, 0, 0],
    eFrom: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eFlip: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cFrom: [0, 2, 6, 3, 4, 1, 5, 7], cTwist: [0, 1, 2, 0, 0, 2, 1, 0],
    eFrom: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eFlip: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cFrom: [0, 1, 3, 7, 4, 5, 2, 6], cTwist: [0, 0, 1, 2, 0, 0, 2, 1],
    eFrom: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eFlip: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const faceLetterOf = (faceletIdx) => FACES[(faceletIdx / 9) | 0];

export function moveName(m) {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

export function invertMove(m) {
  const power = m % 3;
  return ((m / 3) | 0) * 3 + (power === 1 ? 1 : 2 - power);
}

export class Cube {
  constructor(cp, co, ep, eo) {
    this.cp = cp ? cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = co ? co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = ep ? ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = eo ? eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }

  clone() {
    return new Cube(this.cp, this.co, this.ep, this.eo);
  }

  // Apply one clockwise quarter turn of `face` on top of the moves
  // this cube already encodes.
  turnFace(face) {
    const t = FACE_TURNS[face];
    const cp = new Array(8);
    const co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = t.cFrom[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + t.cTwist[to]) % 3;
    }
    const ep = new Array(12);
    const eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = t.eFrom[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + t.eFlip[to]) % 2;
    }
    this.cp = cp;
    this.co = co;
    this.ep = ep;
    this.eo = eo;
    return this;
  }

  turn(m) {
    for (let k = 0; k <= m % 3; k++) this.turnFace((m / 3) | 0);
    return this;
  }

  apply(moves) {
    for (const m of moves) this.turn(m);
    return this;
  }

  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }

  toFacelets() {
    const out = new Array(54);
    for (let f = 0; f < 6; f++) out[9 * f + 4] = FACES[f];
    for (let slot = 0; slot < 8; slot++) {
      const name = CORNER_NAMES[this.cp[slot]];
      for (let n = 0; n < 3; n++) out[CORNER_FACELETS[slot][(n + this.co[slot]) % 3]] = name[n];
    }
    for (let slot = 0; slot < 12; slot++) {
      const name = EDGE_NAMES[this.ep[slot]];
      for (let n = 0; n < 2; n++) out[EDGE_FACELETS[slot][(n + this.eo[slot]) % 2]] = name[n];
    }
    return out.join('');
  }

  // Parse a 54-letter facelet string; null when no physical cube has
  // that sticker layout (wrong centres, unknown or repeated cubie, or
  // a round-trip mismatch).
  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let f = 0; f < 6; f++) if (s[9 * f + 4] !== FACES[f]) return null;
    const cube = new Cube();
    const usedCorners = new Set();
    for (let slot = 0; slot < 8; slot++) {
      const spots = CORNER_FACELETS[slot];
      let ori = 0;
      while (ori < 3 && s[spots[ori]] !== 'U' && s[spots[ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const want = s[spots[ori]] + s[spots[(ori + 1) % 3]] + s[spots[(ori + 2) % 3]];
      const j = CORNER_NAMES.indexOf(want);
      if (j < 0 || usedCorners.has(j)) return null;
      usedCorners.add(j);
      cube.cp[slot] = j;
      cube.co[slot] = ori;
    }
    const usedEdges = new Set();
    for (let slot = 0; slot < 12; slot++) {
      const a = s[EDGE_FACELETS[slot][0]];
      const b = s[EDGE_FACELETS[slot][1]];
      let j = EDGE_NAMES.indexOf(a + b);
      let ori = 0;
      if (j < 0) {
        j = EDGE_NAMES.indexOf(b + a);
        ori = 1;
      }
      if (j < 0 || usedEdges.has(j)) return null;
      usedEdges.add(j);
      cube.ep[slot] = j;
      cube.eo[slot] = ori;
    }
    return cube.toFacelets() === s ? cube : null;
  }

  // The inverse position: applying it after this cube restores solved.
  inverse() {
    const cp = new Array(8);
    const co = new Array(8);
    const ep = new Array(12);
    const eo = new Array(12);
    for (let i = 0; i < 8; i++) {
      cp[this.cp[i]] = i;
      co[this.cp[i]] = (3 - this.co[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      ep[this.ep[i]] = i;
      eo[this.ep[i]] = this.eo[i];
    }
    return new Cube(cp, co, ep, eo);
  }

  // The same physical cube held in a rotated grip: every face letter
  // is renamed by sigma (a whole-cube rotation). Stickers are matched
  // slot to slot by their faces, never by blind letter substitution.
  relabeled(sigma) {
    const src = this.toFacelets();
    const out = new Array(54);
    const byFaceSet = (names, name) => {
      const target = name.split('').map((ch) => sigma[ch]).sort().join('');
      return names.findIndex((n) => n.split('').sort().join('') === target);
    };
    const place = (slots, names) => {
      for (let i = 0; i < slots.length; i++) {
        const j = byFaceSet(names, names[i]);
        for (const idx of slots[i]) {
          const wantFace = sigma[faceLetterOf(idx)];
          const dst = slots[j].find((k) => faceLetterOf(k) === wantFace);
          out[dst] = sigma[src[idx]];
        }
      }
    };
    place(CORNER_FACELETS, CORNER_NAMES);
    place(EDGE_FACELETS, EDGE_NAMES);
    for (let f = 0; f < 6; f++) out[9 * FACES.indexOf(sigma[FACES[f]]) + 4] = sigma[src[9 * f + 4]];
    const turned = Cube.fromFacelets(out.join(''));
    if (!turned) throw new Error('relabel produced an invalid cube');
    return turned;
  }
}

// Undo a relabelling on a move: face f of the turned cube is face
// sigma^-1(f) of the original, same power.
export function mapMoveBack(m, sigma) {
  const face = FACES[(m / 3) | 0];
  for (const k of Object.keys(sigma)) {
    if (sigma[k] === face) return FACES.indexOf(k) * 3 + (m % 3);
  }
  throw new Error('sigma is not a face permutation');
}

// The three grips the solver tries: as-is, R on top, L on top (the
// last two are quarter turns about the F axis, inverse to each other).
export const SIGMA_ID = { U: 'U', R: 'R', F: 'F', D: 'D', L: 'L', B: 'B' };
export const SIGMA_R_UP = { U: 'L', R: 'U', D: 'R', L: 'D', F: 'F', B: 'B' };
export const SIGMA_L_UP = { U: 'R', R: 'D', D: 'L', L: 'U', F: 'F', B: 'B' };
export const SIGMAS = [SIGMA_ID, SIGMA_R_UP, SIGMA_L_UP];

// =====================================================================
// moveTracker.js
//
// Keeps a *virtual* copy of the cube (driven by the vendored `Cube`
// class — see js/lib/cubejs) in lock-step with the solution sequence,
// so the UI always knows: which move is "current", what the cube
// should look like before/after it, and how far the user has progressed.
//
// It also implements a best-effort, opt-in "auto-advance" heuristic
// (spec: "rayer les moves déjà faits au fur et à mesure que le cube
// évolue devant la caméra"): we keep sampling the same centred 3x3
// grid during the solve phase and compare the 9 observed stickers
// (translated to facelet letters via the colour↔face map learned during
// the scan) against every face of the cube **as it should look right
// before** vs **right after** the current move — trying all 4 grid
// rotations, since we cannot know which way the user is holding the
// cube. A confident, sustained match against the "after" state (and
// not the "before" state) auto-advances the list.
//
// This is necessarily a heuristic: real-time 3D pose tracking of a
// cube from 2D colour sampling alone is an open problem. It is
// therefore opt-in (checkbox) and the manual ◀ ▶ controls remain the
// primary, reliable way to progress — see README "Limitations connues".
// =====================================================================

import { FACE_ORDER_URFDLB } from './cubeState.js';

const AUTO_ADVANCE_MIN_SCORE = 8; // out of 9 stickers must match the "after" face
const AUTO_ADVANCE_MARGIN = 2; // …and beat the "before" match by at least this much
const AUTO_ADVANCE_STREAK = 4; // …for this many consecutive observations

/** Rotate a row-major 3x3 array clockwise by `k` quarter turns (0-3). */
function rotateGrid(cells, k) {
  let g = cells;
  const turns = ((k % 4) + 4) % 4;
  for (let t = 0; t < turns; t++) {
    g = [g[6], g[3], g[0], g[7], g[4], g[1], g[8], g[5], g[2]];
  }
  return g;
}

function countMatches(a, b) {
  let n = 0;
  for (let i = 0; i < 9; i++) if (a[i] === b[i]) n++;
  return n;
}

/** Best (score, face, rotation) match of `observed` against any face/rotation of `facelets`. */
function bestFaceMatch(observed, facelets) {
  let best = { score: -1, face: null, rotation: 0 };
  FACE_ORDER_URFDLB.forEach((label, faceIndex) => {
    const face = facelets.slice(faceIndex * 9, faceIndex * 9 + 9).split('');
    for (let k = 0; k < 4; k++) {
      const score = countMatches(observed, rotateGrid(face, k));
      if (score > best.score) best = { score, face: label, rotation: k };
    }
  });
  return best;
}

export class MoveTracker {
  /**
   * @param {string} facelets   54-char URFDLB string of the *scanned* (unsolved) cube
   * @param {string[]} moves    solution move list, e.g. ["R", "U'", "F2", ...]
   */
  constructor(facelets, moves) {
    this.facelets = facelets;
    this.moves = moves.slice();
    this.index = 0;
    this.cube = window.Cube.fromString(facelets);
    this._autoStreak = 0;
  }

  get total() {
    return this.moves.length;
  }

  get currentMove() {
    return this.index < this.moves.length ? this.moves[this.index] : null;
  }

  get isDone() {
    return this.index >= this.moves.length;
  }

  /** Apply the current move to the virtual cube and advance the cursor. */
  advance() {
    if (this.isDone) return false;
    this.cube.move(this.moves[this.index]);
    this.index += 1;
    this._autoStreak = 0;
    return true;
  }

  /** Step back one move — recomputed by replaying from the original scan (always exact). */
  retreat() {
    if (this.index === 0) return false;
    this.index -= 1;
    this.cube = window.Cube.fromString(this.facelets);
    for (let i = 0; i < this.index; i++) this.cube.move(this.moves[i]);
    this._autoStreak = 0;
    return true;
  }

  reset() {
    this.index = 0;
    this.cube = window.Cube.fromString(this.facelets);
    this._autoStreak = 0;
  }

  /**
   * Feed a freshly-observed 3x3 grid (9 facelet letters, e.g. from
   * mapping detected sticker colours through the scan's colour→letter
   * table) into the experimental auto-advance heuristic.
   *
   * @param {string[]} observedLetters 9 letters, row-major
   * @returns {boolean} true if the tracker just auto-advanced
   */
  observeForAutoAdvance(observedLetters) {
    if (this.isDone) return false;

    const before = this.cube.asString();
    const afterClone = this.cube.clone();
    afterClone.move(this.moves[this.index]);
    const after = afterClone.asString();

    const matchBefore = bestFaceMatch(observedLetters, before);
    const matchAfter = bestFaceMatch(observedLetters, after);

    const looksLikeDone =
      matchAfter.score >= AUTO_ADVANCE_MIN_SCORE && matchAfter.score - matchBefore.score >= AUTO_ADVANCE_MARGIN;

    this._autoStreak = looksLikeDone ? this._autoStreak + 1 : 0;

    if (this._autoStreak >= AUTO_ADVANCE_STREAK) {
      this.advance();
      return true;
    }
    return false;
  }
}

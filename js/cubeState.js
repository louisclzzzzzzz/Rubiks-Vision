// =====================================================================
// cubeState.js
//
// Stores the 9 sticker colours captured for each of the 6 faces,
// converts that into the standard 54-character "URFDLB" facelet
// string Kociemba-style solvers expect, and validates that the result
// actually describes an assemblable Rubik's Cube — *before* handing it
// to the solver (an unsolvable string can make a two-phase search loop
// for a long time, and silently produces a sequence that won't solve
// the physical cube).
//
// Facelet convention
// ------------------
// 54 characters, U-face first then R, F, D, L, B, each face read in
// row-major order (top-left → bottom-right) *as seen when looking
// directly at that face from outside the cube in the solved/reference
// orientation*. This is the exact convention implemented by the
// vendored `cube.js` (see js/lib/cubejs) — the facelet/colour index
// tables below are taken from that same definition so the two stay in
// lock-step.
//
// Colour scheme independence
// --------------------------
// We never assume which physical colour is "white"/"red"/etc. maps to
// which cube face: the scan order fixes face *labels* (the first face
// shown becomes "F", etc. — see scanProtocol.js), and each face's
// **centre sticker** (which never moves on a 3x3) tells us which
// detected colour corresponds to which label. That mapping is what
// turns raw detected colours into the U/R/F/D/L/B letters the solver
// needs, and works for any cube colour scheme.
// =====================================================================

export const FACE_ORDER_URFDLB = ['U', 'R', 'F', 'D', 'L', 'B'];

// --- Facelet index tables (0-based positions in the 54-char string) ---
// U=0-8, R=9-17, F=18-26, D=27-35, L=36-44, B=45-53 (9 each, row-major).
const CORNER_FACELET = [
  [8, 9, 20], // URF
  [6, 18, 38], // UFL
  [0, 36, 47], // ULB
  [2, 45, 11], // UBR
  [29, 26, 15], // DFR
  [27, 44, 24], // DLF
  [33, 53, 42], // DBL
  [35, 17, 51], // DRB
];
const CORNER_COLOR = [
  ['U', 'R', 'F'],
  ['U', 'F', 'L'],
  ['U', 'L', 'B'],
  ['U', 'B', 'R'],
  ['D', 'F', 'R'],
  ['D', 'L', 'F'],
  ['D', 'B', 'L'],
  ['D', 'R', 'B'],
];
const EDGE_FACELET = [
  [5, 10], // UR
  [7, 19], // UF
  [3, 37], // UL
  [1, 46], // UB
  [32, 16], // DR
  [28, 25], // DF
  [30, 43], // DL
  [34, 52], // DB
  [23, 12], // FR
  [21, 41], // FL
  [50, 39], // BL
  [48, 14], // BR
];
const EDGE_COLOR = [
  ['U', 'R'],
  ['U', 'F'],
  ['U', 'L'],
  ['U', 'B'],
  ['D', 'R'],
  ['D', 'F'],
  ['D', 'L'],
  ['D', 'B'],
  ['F', 'R'],
  ['F', 'L'],
  ['B', 'L'],
  ['B', 'R'],
];

/** Parity (0 = even, 1 = odd) of a permutation, via its cycle decomposition. */
function permutationParity(perm) {
  const visited = new Array(perm.length).fill(false);
  let parity = 0;
  for (let i = 0; i < perm.length; i++) {
    if (visited[i]) continue;
    let length = 0;
    let j = i;
    while (!visited[j]) {
      visited[j] = true;
      j = perm[j];
      length++;
    }
    parity += length - 1;
  }
  return parity % 2;
}

/**
 * Decode the 54-character facelet string into corner/edge piece
 * identities + orientations, mirroring exactly the matching logic of
 * `Cube.fromString` (see js/lib/cubejs/cube.js) so that "this analysis
 * passes" <=> "the solver will receive a coherent cube" — while
 * producing actionable error messages instead of silently guessing.
 */
function analyzePieces(facelets) {
  const pieceErrors = [];
  const cornerIds = [];
  const cornerOri = [];
  const cornerSeen = new Map();

  for (let i = 0; i < 8; i++) {
    const triplet = CORNER_FACELET[i].map((pos) => facelets[pos]);
    const refIndex = triplet.findIndex((c) => c === 'U' || c === 'D');
    if (refIndex === -1) {
      pieceErrors.push(
        `Un coin (lettres lues : ${triplet.join('')}) ne contient ni U ni D : son orientation est indéterminable.`
      );
      continue;
    }
    const col1 = triplet[(refIndex + 1) % 3];
    const col2 = triplet[(refIndex + 2) % 3];
    const id = CORNER_COLOR.findIndex(([, c1, c2]) => c1 === col1 && c2 === col2);
    if (id === -1) {
      pieceErrors.push(`Un coin affiche la combinaison "${triplet.join('')}", impossible sur un Rubik's Cube standard.`);
      continue;
    }
    cornerIds[i] = id;
    cornerOri[i] = refIndex;
    cornerSeen.set(id, (cornerSeen.get(id) || 0) + 1);
  }

  const edgeIds = [];
  const edgeOri = [];
  const edgeSeen = new Map();

  for (let i = 0; i < 12; i++) {
    const [c0, c1] = EDGE_FACELET[i].map((pos) => facelets[pos]);
    let id = -1;
    let ori = 0;
    for (let j = 0; j < 12; j++) {
      if (c0 === EDGE_COLOR[j][0] && c1 === EDGE_COLOR[j][1]) {
        id = j;
        ori = 0;
        break;
      }
      if (c0 === EDGE_COLOR[j][1] && c1 === EDGE_COLOR[j][0]) {
        id = j;
        ori = 1;
        break;
      }
    }
    if (id === -1) {
      pieceErrors.push(`Une arête affiche la combinaison "${c0}${c1}", impossible sur un Rubik's Cube standard.`);
      continue;
    }
    edgeIds[i] = id;
    edgeOri[i] = ori;
    edgeSeen.set(id, (edgeSeen.get(id) || 0) + 1);
  }

  if (pieceErrors.length) return { pieceErrors };

  for (const [id, n] of cornerSeen) {
    if (n > 1) {
      pieceErrors.push(`La pièce coin "${CORNER_COLOR[id].join('')}" apparaît ${n} fois (chaque pièce n'existe qu'une fois sur un cube).`);
    }
  }
  for (let id = 0; id < 8; id++) {
    if (!cornerSeen.has(id)) pieceErrors.push(`La pièce coin "${CORNER_COLOR[id].join('')}" est introuvable dans l'état scanné.`);
  }
  for (const [id, n] of edgeSeen) {
    if (n > 1) {
      pieceErrors.push(`La pièce arête "${EDGE_COLOR[id].join('')}" apparaît ${n} fois (chaque pièce n'existe qu'une fois sur un cube).`);
    }
  }
  for (let id = 0; id < 12; id++) {
    if (!edgeSeen.has(id)) pieceErrors.push(`La pièce arête "${EDGE_COLOR[id].join('')}" est introuvable dans l'état scanné.`);
  }

  return { cornerIds, cornerOri, edgeIds, edgeOri, pieceErrors };
}

export class CubeState {
  constructor() {
    /** @type {Record<string, string[]>} face label ('U'..'B') -> 9 colour names, row-major */
    this.faces = {};
  }

  reset() {
    this.faces = {};
  }

  /** Record the 9 detected sticker colours for a face (deep-copied). */
  setFace(label, colors) {
    this.faces[label] = colors.slice();
  }

  hasFace(label) {
    return Boolean(this.faces[label]);
  }

  isComplete() {
    return FACE_ORDER_URFDLB.every((label) => this.hasFace(label));
  }

  /**
   * Validate the scanned state and, if it is sound, return the 54-char
   * facelet string ready for the solver.
   *
   * @returns {{ valid: boolean, errors: string[], facelets?: string, colorToLetter?: Record<string,string> }}
   */
  validate() {
    if (!this.isComplete()) {
      return { valid: false, errors: ["Le scan n'est pas terminé : il manque au moins une face."] };
    }

    // --- 1. Sticker-count sanity check -------------------------------
    // The single most common, easiest-to-explain scan error: wrong
    // number of distinct colours, or some colour over/under-represented
    // (the canonical example from the spec, "two yellow faces", shows up
    // here as "yellow ×18, white ×0" or similar).
    const counts = {};
    for (const label of FACE_ORDER_URFDLB) {
      for (const color of this.faces[label]) counts[color] = (counts[color] || 0) + 1;
    }
    const seenColors = Object.keys(counts);
    const errors = [];
    if (seenColors.length !== 6) {
      errors.push(
        `${seenColors.length} couleurs distinctes détectées au lieu de 6 (${seenColors.join(', ') || 'aucune'}). ` +
          'Le scan a probablement confondu deux couleurs proches (ex. rouge/orange).'
      );
    }
    for (const color of seenColors) {
      if (counts[color] !== 9) {
        errors.push(`La couleur « ${color} » apparaît ${counts[color]} fois au lieu de 9.`);
      }
    }
    if (errors.length) return { valid: false, errors };

    // --- 2. Centre uniqueness -> colour-to-face-letter map -----------
    // A sticker's centre never moves: its colour uniquely identifies
    // the physical face. Two faces sharing a centre colour (the spec's
    // "two yellow faces" example) is caught right here.
    const colorToLetter = {};
    for (const label of FACE_ORDER_URFDLB) {
      const center = this.faces[label][4];
      if (colorToLetter[center]) {
        errors.push(
          `Les centres des faces "${colorToLetter[center]}" et "${label}" ont tous les deux été lus comme « ${center} » ` +
            '— sur un cube valide, les 6 centres ont des couleurs différentes.'
        );
      } else {
        colorToLetter[center] = label;
      }
    }
    if (errors.length) return { valid: false, errors };

    // --- 3. Build the facelet string & analyse every piece -----------
    const facelets = this.toFaceletString(colorToLetter);
    const { cornerIds, cornerOri, edgeIds, edgeOri, pieceErrors } = analyzePieces(facelets);
    if (pieceErrors.length) return { valid: false, errors: pieceErrors, facelets };

    // --- 4. Orientation & permutation-parity laws --------------------
    // A physically-assemblable cube always satisfies all three:
    const cornerOriSum = cornerOri.reduce((a, b) => a + b, 0);
    if (cornerOriSum % 3 !== 0) {
      errors.push('Somme des orientations de coins incohérente — au moins un coin semble vrillé par rapport aux autres (erreur de scan probable).');
    }
    const edgeOriSum = edgeOri.reduce((a, b) => a + b, 0);
    if (edgeOriSum % 2 !== 0) {
      errors.push("Somme des orientations d'arêtes incohérente — un Rubik's Cube ne peut pas avoir un nombre impair d'arêtes retournées.");
    }
    if (permutationParity(cornerIds) !== permutationParity(edgeIds)) {
      errors.push(
        'Permutation des coins et des arêtes incompatible — cette combinaison ne peut pas exister sur un cube assemblé normalement ' +
          '(deux autocollants ont probablement été lus à la mauvaise position).'
      );
    }
    if (errors.length) return { valid: false, errors };

    return { valid: true, errors: [], facelets, colorToLetter };
  }

  /** Build the 54-char URFDLB facelet string given a colour -> face-letter map. */
  toFaceletString(colorToLetter) {
    let out = '';
    for (const label of FACE_ORDER_URFDLB) {
      for (const color of this.faces[label]) {
        out += colorToLetter[color] || '?';
      }
    }
    return out;
  }
}

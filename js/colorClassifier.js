// =====================================================================
// colorClassifier.js
//
// Converts sampled sRGB sticker colours into one of the six standard
// Rubik's Cube colours (white / yellow / red / orange / blue / green),
// using a hybrid HSV + CIE-LAB strategy:
//
//   1. HSV is used for fast, perceptually-intuitive heuristics that
//      resolve the two pairs that are notoriously hard to separate
//      under artificial or warm lighting: white vs. yellow (hue is
//      similar, the discriminator is saturation/brightness) and
//      red vs. orange (hue ranges overlap and shift with white balance).
//   2. CIE-LAB nearest-centroid distance gives a perceptually uniform
//      "confidence" score and lets us flag a sticker as *ambiguous*
//      whenever two candidate colours are nearly equidistant — those
//      cases are surfaced to the user for manual confirmation instead
//      of being silently guessed.
//
// Everything here is pure / synchronous and framework-free so it can
// run inside the render loop (≈10+ FPS) without allocating much.
// =====================================================================

export const CUBE_COLORS = ['white', 'yellow', 'red', 'orange', 'blue', 'green'];

// Seed centroids (sRGB, 0-255) approximating standard sticker colours
// under neutral daylight (~D65). They are intentionally *not* pure
// primaries (e.g. cube "red" reads closer to crimson than #ff0000,
// "white" stickers are rarely perfectly neutral) — these values were
// picked to sit close to real sticker photographs. They are only a
// starting point: classification leans primarily on hue/saturation
// heuristics, with LAB distance as a tie-breaker and confidence proxy.
const REFERENCE_RGB = {
  white: [242, 242, 240],
  yellow: [228, 200, 20],
  red: [183, 28, 38],
  orange: [232, 120, 24],
  blue: [22, 78, 168],
  green: [18, 132, 72],
};

const REFERENCE_LAB = Object.fromEntries(
  Object.entries(REFERENCE_RGB).map(([name, rgb]) => [name, rgbToLab(...rgb)])
);

// Pairs that commonly get confused depending on white balance / exposure.
// When the two best LAB matches form one of these pairs *and* are close,
// we mark the sample as ambiguous rather than silently picking one.
const CONFUSABLE_PAIRS = new Set(['red|orange', 'orange|red', 'white|yellow', 'yellow|white', 'blue|green', 'green|blue']);

/** Clamp a number between two bounds. */
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Convert sRGB (0-255 each) to HSV.
 * @returns {{h: number, s: number, v: number}} h in [0,360), s & v in [0,1]
 */
export function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta !== 0) {
    if (max === rn) h = 60 * (((gn - bn) / delta) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / delta + 2);
    else h = 60 * ((rn - gn) / delta + 4);
  }
  if (h < 0) h += 360;

  const s = max === 0 ? 0 : delta / max;
  const v = max;
  return { h, s, v };
}

/**
 * Convert sRGB (0-255 each) to CIE LAB (D65 illuminant).
 * Used for perceptually-uniform nearest-centroid distance & confidence.
 * @returns {{L: number, a: number, b: number}}
 */
export function rgbToLab(r, g, b) {
  // sRGB -> linear RGB
  const toLinear = (c) => {
    const cs = c / 255;
    return cs <= 0.04045 ? cs / 12.92 : Math.pow((cs + 0.055) / 1.055, 2.4);
  };
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);

  // Linear RGB -> XYZ (sRGB matrix, D65)
  const x = lr * 0.4124564 + lg * 0.3575761 + lb * 0.1804375;
  const y = lr * 0.2126729 + lg * 0.7151522 + lb * 0.072175;
  const z = lr * 0.0193339 + lg * 0.119192 + lb * 0.9503041;

  // Normalise by the D65 reference white, then XYZ -> LAB
  const xn = x / 0.95047;
  const yn = y / 1.0;
  const zn = z / 1.08883;

  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : (903.3 * t + 16) / 116);
  const fx = f(xn);
  const fy = f(yn);
  const fz = f(zn);

  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

/** Euclidean distance in LAB space (a reasonable approximation of perceptual ΔE). */
function labDistance(a, b) {
  const dl = a.L - b.L;
  const da = a.a - b.a;
  const db = a.b - b.b;
  return Math.sqrt(dl * dl + da * da + db * db);
}

/**
 * Classify a sampled sticker colour.
 *
 * @param {[number, number, number]} rgb sampled average colour, 0-255 each
 * @returns {{
 *   color: string,            // best-guess colour name (one of CUBE_COLORS)
 *   confidence: number,       // 0-1, higher = more certain
 *   ambiguous: boolean,       // true when manual confirmation is recommended
 *   candidates: string[],     // ranked candidate colour names (best first)
 *   hsv: {h:number, s:number, v:number},
 *   lab: {L:number, a:number, b:number},
 * }}
 */
export function classifyColor([r, g, b]) {
  const hsv = rgbToHsv(r, g, b);
  const lab = rgbToLab(r, g, b);

  // --- Step 1: hue/saturation heuristics -----------------------------
  // White is identified by low saturation regardless of hue (a washed
  // out sticker under warm light can drift towards a yellowish hue —
  // saturation + brightness are far more reliable discriminators here).
  const isAchromatic = hsv.s < 0.22 && hsv.v > 0.55;

  let heuristicOrder;
  if (isAchromatic) {
    heuristicOrder = ['white', 'yellow'];
  } else if (hsv.h >= 36 && hsv.h < 75) {
    heuristicOrder = ['yellow', 'orange'];
  } else if (hsv.h >= 75 && hsv.h < 170) {
    heuristicOrder = ['green'];
  } else if (hsv.h >= 170 && hsv.h < 260) {
    heuristicOrder = ['blue'];
  } else if (hsv.h >= 14 && hsv.h < 36) {
    heuristicOrder = ['orange', 'red', 'yellow'];
  } else {
    // hue near 0/360 — could be red, or a saturated orange that wrapped around
    heuristicOrder = ['red', 'orange'];
  }

  // --- Step 2: rank every reference colour by perceptual (LAB) distance
  const ranked = CUBE_COLORS
    .map((name) => ({ name, distance: labDistance(lab, REFERENCE_LAB[name]) }))
    .sort((a, b2) => a.distance - b2.distance);

  // Combine: prefer the heuristic short-list order, but fall back to the
  // full LAB ranking for anything the heuristic didn't shortlist. This
  // keeps the robust hue-based intuition as the primary signal while
  // still producing a complete, distance-ranked candidate list.
  const seen = new Set();
  const candidates = [];
  for (const name of heuristicOrder) {
    if (!seen.has(name)) {
      seen.add(name);
      candidates.push(name);
    }
  }
  for (const { name } of ranked) {
    if (!seen.has(name)) {
      seen.add(name);
      candidates.push(name);
    }
  }

  const best = candidates[0];
  const bestEntry = ranked.find((entry) => entry.name === best);
  const secondBest = candidates.find((name) => name !== best);
  const secondEntry = ranked.find((entry) => entry.name === secondBest);

  // Confidence: how much closer the best LAB match is than the runner-up,
  // normalised to 0-1. A tiny gap => low confidence => flagged as ambiguous.
  const gap = Math.max(0, secondEntry.distance - bestEntry.distance);
  const confidence = clamp(gap / 18, 0, 1);

  const pairKey = `${best}|${secondBest}`;
  const ambiguous = confidence < 0.28 && CONFUSABLE_PAIRS.has(pairKey);

  return { color: best, confidence, ambiguous, candidates, hsv, lab };
}

/** Hex string for a cube colour name — used to render swatches/overlays. */
export function colorToHex(name) {
  const rgb = REFERENCE_RGB[name];
  if (!rgb) return '#9aa1ad';
  return `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

// =====================================================================
// faceScanner.js
//
// Samples the 3x3 sticker grid that is overlaid in the centre of the
// camera frame, classifies each cell's colour, and tracks *temporal
// stability* so a face only "locks in" once the same 9-colour reading
// has been observed continuously for a configurable duration (spec:
// > 1 second). This is what lets the app auto-advance through the scan
// without the user pressing a button for every face.
//
// Design notes
// ------------
// • A single `getImageData` read per frame covers the whole grid
//   bounding box; every per-cell average and the "is a cube actually
//   there?" brightness-contrast check are derived from that one buffer.
//   This keeps the hot path cheap enough to comfortably exceed 10 FPS
//   on a mid-range laptop (no contour detection, no WASM).
// • The grid is a fixed, centred square overlay — the user aligns the
//   cube to it (a well-established, robust pattern for browser-based
//   cube scanners that avoids the complexity & failure modes of
//   automatic cube localisation via contour detection).
// =====================================================================

import { classifyColor } from './colorClassifier.js';

// Fraction of the smaller camera-frame dimension occupied by the grid.
export const GRID_FRACTION = 0.58;

// Fraction of each cell's side that is actually averaged (centred) —
// keeping this well below 1 avoids bleeding in neighbouring stickers
// or the cube's plastic bezel when alignment isn't pixel-perfect.
const SAMPLE_FRACTION = 0.4;

// How far back we keep frames to evaluate stability.
const HISTORY_WINDOW_MS = 2200;

// Spec requirement: lock automatically after >1s of stable reading.
export const REQUIRED_STABLE_MS = 1050;

// Guards against locking on noise at very low frame rates.
const MIN_STREAK_SAMPLES = 6;

// Empirical luma contrast (0-255 scale) between sticker centres and the
// gaps/bezel between them — used as a lightweight "is a cube actually
// filling the grid?" heuristic.
const CUBE_PRESENCE_CONTRAST = 14;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Average the R/G/B channels of a sub-rectangle of an ImageData buffer. */
function averageRect(data, bufW, bufH, x, y, w, h) {
  const x0 = clamp(Math.floor(x), 0, bufW - 1);
  const y0 = clamp(Math.floor(y), 0, bufH - 1);
  const x1 = clamp(Math.ceil(x + w), x0 + 1, bufW);
  const y1 = clamp(Math.ceil(y + h), y0 + 1, bufH);

  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let yy = y0; yy < y1; yy++) {
    let offset = (yy * bufW + x0) * 4;
    for (let xx = x0; xx < x1; xx++) {
      r += data[offset];
      g += data[offset + 1];
      b += data[offset + 2];
      offset += 4;
      n++;
    }
  }
  if (n === 0) return [0, 0, 0];
  return [r / n, g / n, b / n];
}

function luma([r, g, b]) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

export class FaceScanner {
  constructor() {
    /** @type {Array<{ time: number, colors: string[] }>} */
    this.history = [];
  }

  /** Reset the stability buffer — call when switching faces or rescanning. */
  reset() {
    this.history = [];
  }

  /** Pixel rectangle (in the *sampling* canvas's own pixel space) of the 3x3 grid overlay. */
  computeGridRegion(width, height) {
    const size = Math.min(width, height) * GRID_FRACTION;
    return {
      x: (width - size) / 2,
      y: (height - size) / 2,
      size,
    };
  }

  /**
   * Sample the current frame already drawn onto `canvas`/`ctx`.
   *
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} width  canvas pixel width
   * @param {number} height canvas pixel height
   * @returns {ScanFrame}
   */
  sample(ctx, width, height) {
    const region = this.computeGridRegion(width, height);
    const cellSize = region.size / 3;
    const sampleSize = Math.max(3, cellSize * SAMPLE_FRACTION);
    const pad = (cellSize - sampleSize) / 2;

    // Single readback for the whole grid bounding box — the expensive part.
    const rx = Math.max(0, Math.floor(region.x));
    const ry = Math.max(0, Math.floor(region.y));
    const rw = Math.min(width - rx, Math.ceil(region.size));
    const rh = Math.min(height - ry, Math.ceil(region.size));
    const buffer = ctx.getImageData(rx, ry, Math.max(1, rw), Math.max(1, rh));
    const data = buffer.data;
    const bufW = buffer.width;
    const bufH = buffer.height;

    const cells = [];
    const cellLumas = [];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const cellX = col * cellSize - (rx - region.x);
        const cellY = row * cellSize - (ry - region.y);
        const rgb = averageRect(data, bufW, bufH, cellX + pad, cellY + pad, sampleSize, sampleSize);
        const classification = classifyColor(rgb);
        cellLumas.push(luma(rgb));
        cells.push({
          row,
          col,
          rgb,
          ...classification,
          // Centre of the cell in canvas pixel space — handy for overlay drawing.
          cx: region.x + cellSize * (col + 0.5),
          cy: region.y + cellSize * (row + 0.5),
        });
      }
    }

    const cubePresent = this._estimateCubePresence(data, bufW, bufH, region, cellSize, cellLumas);

    const colors = cells.map((c) => c.color);
    const now = performance.now();
    this.history.push({ time: now, colors });
    while (this.history.length && now - this.history[0].time > HISTORY_WINDOW_MS) {
      this.history.shift();
    }

    const { stable, progress, streakSamples } = this._evaluateStability(now, colors);
    const anyAmbiguous = cells.some((c) => c.ambiguous);
    const locked = cubePresent && stable && progress >= 1 && streakSamples >= MIN_STREAK_SAMPLES;

    return {
      cells,
      colors,
      region,
      cellSize,
      cubePresent,
      stable,
      progress,
      anyAmbiguous,
      locked,
    };
  }

  /**
   * Heuristic "is there actually a cube filling the grid?" check: a real
   * cube face shows a measurable brightness drop along the bezels/gaps
   * between stickers compared to the sticker centres. An empty
   * background (table, hand, wall…) produces near-zero contrast.
   */
  _estimateCubePresence(data, bufW, bufH, region, cellSize, cellLumas) {
    const gapSamples = [];
    const gapPatch = Math.max(2, cellSize * 0.06);
    for (const t of [1, 2]) {
      for (let k = 0; k < 3; k++) {
        // Vertical gap lines (between columns), sampled at 3 heights.
        gapSamples.push(
          luma(
            averageRect(
              data,
              bufW,
              bufH,
              t * cellSize - gapPatch / 2,
              cellSize * (k + 0.5) - gapPatch / 2,
              gapPatch,
              gapPatch
            )
          )
        );
        // Horizontal gap lines (between rows), sampled at 3 widths.
        gapSamples.push(
          luma(
            averageRect(
              data,
              bufW,
              bufH,
              cellSize * (k + 0.5) - gapPatch / 2,
              t * cellSize - gapPatch / 2,
              gapPatch,
              gapPatch
            )
          )
        );
      }
    }

    const avgGap = gapSamples.reduce((a, b) => a + b, 0) / gapSamples.length;
    const avgCell = cellLumas.reduce((a, b) => a + b, 0) / cellLumas.length;
    return avgCell - avgGap > CUBE_PRESENCE_CONTRAST;
  }

  /** Walk the history backwards to find how long the *current* reading has persisted. */
  _evaluateStability(now, currentColors) {
    let i = this.history.length - 1;
    let streakStart = now;
    let streakSamples = 0;
    while (i >= 0 && arraysEqual(this.history[i].colors, currentColors)) {
      streakStart = this.history[i].time;
      streakSamples++;
      i--;
    }
    const span = now - streakStart;
    const progress = clamp(span / REQUIRED_STABLE_MS, 0, 1);
    const stable = streakSamples >= MIN_STREAK_SAMPLES && span >= REQUIRED_STABLE_MS * 0.4;
    return { stable, progress, streakSamples };
  }
}

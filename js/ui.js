// =====================================================================
// ui.js
//
// All direct DOM/canvas rendering lives here, as small focused
// functions/classes that `main.js` (the state machine / orchestrator)
// calls with plain data. Nothing in this file knows *why* something is
// being shown — it only knows how to draw it.
// =====================================================================

import { CUBE_COLORS, colorToHex } from './colorClassifier.js';

const THEME_KEY = 'rubiks-vision-theme';

// --------------------------------------------------------------- theme

/** Wires the dark/light toggle button, persisting the choice in localStorage. */
export function setupThemeToggle(button) {
  const stored = localStorage.getItem(THEME_KEY);
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  let theme = stored || (prefersDark ? 'dark' : 'light');

  const apply = (t) => {
    document.documentElement.dataset.theme = t;
    button.setAttribute('aria-pressed', String(t === 'dark'));
    const icon = button.querySelector('.theme-icon');
    if (icon) icon.textContent = t === 'dark' ? '🌞' : '🌙';
  };

  apply(theme);
  button.addEventListener('click', () => {
    theme = theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, theme);
    apply(theme);
  });
}

// ------------------------------------------------------------- screens

const SCREEN_IDS = ['intro', 'scan', 'invalid', 'solving', 'solve', 'done'];

/** Show exactly one of the top-level <section data-screen="…"> panels. */
export function showScreen(name) {
  for (const id of SCREEN_IDS) {
    const el = document.querySelector(`[data-screen="${id}"]`);
    if (el) el.hidden = id !== name;
  }
}

// ------------------------------------------------------- scan progress

/** Render the row of face chips showing scan progress (done / current / pending). */
export function renderScanProgress(container, steps, currentIndex, doneFaces) {
  container.innerHTML = '';
  steps.forEach((step, i) => {
    const chip = document.createElement('span');
    chip.className = 'face-chip';
    if (doneFaces.has(step.face)) chip.classList.add('is-done');
    else if (i === currentIndex) chip.classList.add('is-current');
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.setAttribute('aria-hidden', 'true');
    chip.appendChild(dot);
    chip.appendChild(document.createTextNode(` ${step.badge}`));
    container.appendChild(chip);
  });
}

/** Update the confidence ring (0-1 progress) and its label. */
export function renderConfidence(ringEl, labelEl, { progress, locked, stable, cubePresent }) {
  ringEl.style.setProperty('--progress', String(Math.round(progress * 100)));
  ringEl.classList.toggle('is-locked', locked);
  if (locked) labelEl.textContent = 'verrouillé ✓';
  else if (!cubePresent) labelEl.textContent = 'aucun cube';
  else if (stable) labelEl.textContent = `${Math.round(progress * 100)}%`;
  else labelEl.textContent = 'instable';
}

// ------------------------------------------------------- canvas overlay

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Draw the 3x3 alignment grid + (optionally) a colour swatch per cell
 * onto the overlay <canvas>. `canvas` must already share its internal
 * pixel dimensions with the sampling canvas (see main.js) so that the
 * `region`/`cells` coordinates from a ScanFrame line up perfectly.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} width
 * @param {number} height
 * @param {import('./faceScanner.js').FaceScanner['sample'] extends (...a:any) => infer R ? R : never} scanFrame
 * @param {{ showSwatches?: boolean }} [opts]
 */
export function drawGridOverlay(ctx, width, height, scanFrame, opts = {}) {
  const showSwatches = opts.showSwatches !== false;
  ctx.clearRect(0, 0, width, height);
  if (!scanFrame) return;

  const { region, cellSize, cells, locked, cubePresent } = scanFrame;
  const lineColor = locked
    ? 'rgba(34, 197, 94, 0.95)'
    : cubePresent
    ? 'rgba(255, 255, 255, 0.85)'
    : 'rgba(255, 255, 255, 0.4)';

  ctx.lineWidth = Math.max(1.5, width * 0.0026);
  ctx.strokeStyle = lineColor;
  ctx.strokeRect(region.x, region.y, region.size, region.size);
  for (let i = 1; i <= 2; i++) {
    ctx.beginPath();
    ctx.moveTo(region.x + i * cellSize, region.y);
    ctx.lineTo(region.x + i * cellSize, region.y + region.size);
    ctx.moveTo(region.x, region.y + i * cellSize);
    ctx.lineTo(region.x + region.size, region.y + i * cellSize);
    ctx.stroke();
  }

  if (showSwatches) {
    const swatchSize = cellSize * 0.34;
    for (const cell of cells) {
      const sx = cell.cx - swatchSize / 2;
      const sy = cell.cy - swatchSize / 2;
      roundRectPath(ctx, sx, sy, swatchSize, swatchSize, swatchSize * 0.22);
      ctx.fillStyle = colorToHex(cell.color);
      ctx.fill();
      ctx.lineWidth = cell.ambiguous ? 3 : 1.4;
      ctx.strokeStyle = cell.ambiguous ? 'rgba(217, 119, 6, 0.95)' : 'rgba(0, 0, 0, 0.4)';
      ctx.stroke();
      if (cell.ambiguous) {
        ctx.fillStyle = '#fff';
        ctx.font = `700 ${Math.round(swatchSize * 0.62)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('?', cell.cx, cell.cy + swatchSize * 0.05);
      }
    }
  }
}

/** Briefly flash the green "locked" overlay over the camera pane. */
export function flashLock(el, duration = 420) {
  return new Promise((resolve) => {
    el.classList.add('is-active');
    setTimeout(() => {
      el.classList.remove('is-active');
      resolve();
    }, duration);
  });
}

// --------------------------------------------------- ambiguous-colour modal

/** Modal letting the user manually confirm an ambiguous sticker colour. */
export class ColorModal {
  constructor() {
    this.modal = document.getElementById('modal-color');
    this.desc = document.getElementById('modal-color-desc');
    this.grid = document.getElementById('swatch-grid');
    this.cancelBtn = document.getElementById('btn-cancel-color');
    this._resolve = null;
    this.cancelBtn.addEventListener('click', () => this._close(null));
  }

  /**
   * Show the modal and resolve once the user picks a colour (or cancels -> null).
   * @param {{ candidates?: string[] }} [info] best-guess candidates, used to phrase the question
   * @returns {Promise<string|null>}
   */
  ask(info) {
    if (info && info.candidates && info.candidates.length >= 2) {
      const [a, b] = info.candidates;
      this.desc.textContent = `Cette case hésite entre « ${a} » et « ${b} » selon l'éclairage actuel. Quelle est la bonne couleur ?`;
    } else {
      this.desc.textContent = 'Quelle est la couleur correcte de cette case ?';
    }
    this.grid.innerHTML = '';
    for (const name of CUBE_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch';
      btn.style.backgroundColor = colorToHex(name);
      btn.textContent = name;
      btn.addEventListener('click', () => this._close(name));
      this.grid.appendChild(btn);
    }
    this.modal.hidden = false;
    return new Promise((resolve) => {
      this._resolve = resolve;
    });
  }

  _close(value) {
    this.modal.hidden = true;
    const resolve = this._resolve;
    this._resolve = null;
    if (resolve) resolve(value);
  }
}

// ----------------------------------------------------------- move list

const FACE_NAMES_FR = { U: 'DESSUS', D: 'DESSOUS', R: 'DROITE', L: 'GAUCHE', F: 'AVANT', B: 'ARRIÈRE' };

/** Human-readable French explanation of a single move, e.g. "R'" -> "Face DROITE …". */
export function explainMove(move) {
  if (!move) return '';
  const face = move[0];
  const modifier = move.slice(1);
  const faceName = FACE_NAMES_FR[face] || face;
  if (modifier === '') return `Face ${faceName} — quart de tour sens horaire`;
  if (modifier === "'") return `Face ${faceName} — quart de tour sens antihoraire`;
  if (modifier === '2') return `Face ${faceName} — demi-tour (180°)`;
  return `Face ${faceName} — ${modifier}`;
}

/** Render the scrollable move-list, marking done/current items. */
export function renderMoveList(container, moves, currentIndex) {
  container.innerHTML = '';
  moves.forEach((move, i) => {
    const li = document.createElement('li');
    li.textContent = move;
    if (i < currentIndex) li.classList.add('is-done');
    else if (i === currentIndex) li.classList.add('is-current');
    container.appendChild(li);
  });
  const current = container.querySelector('.is-current');
  if (current) current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** Render the "X coups · Y / Z effectués" summary line. */
export function renderSolveSummary(countEl, progressEl, total, doneCount) {
  countEl.textContent = String(total);
  progressEl.textContent = `${doneCount} / ${total} effectués`;
}

/** Update the big "current move" card. */
export function renderCurrentMove(glyphEl, explainEl, move) {
  if (!move) {
    glyphEl.textContent = '✓';
    explainEl.textContent = 'Cube résolu — bravo !';
    return;
  }
  glyphEl.textContent = move;
  explainEl.textContent = explainMove(move);
}

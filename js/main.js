// =====================================================================
// main.js — application orchestrator / state machine.
//
// Owns the high-level flow:
//
//   intro → scanning (×6 faces) → [invalid → scanning] → solving
//         → solve (guided execution) → done → (restart) → scanning
//
// and drives a single requestAnimationFrame loop that, depending on
// the current phase, feeds camera frames to the face scanner (during
// scanning) or to the experimental auto-advance heuristic (during the
// guided solve). Every other module is intentionally "dumb" — this
// file is where their results are interpreted and turned into UI state
// or transitions.
// =====================================================================

import { startCamera } from './camera.js';
import { FaceScanner } from './faceScanner.js';
import { CubeState } from './cubeState.js';
import { Solver } from './solver.js';
import { MoveTracker } from './moveTracker.js';
import { SCAN_STEPS } from './scanProtocol.js';
import * as ui from './ui.js';

const $ = (id) => document.getElementById(id);

const els = {
  themeToggle: $('theme-toggle'),

  // intro
  btnStart: $('btn-start'),
  introError: $('intro-error'),

  // shared camera pane (re-parented between the scan & solve screens)
  cameraPane: $('camera-pane'),
  video: $('video'),
  overlayCanvas: $('overlay-canvas'),
  repositionBanner: $('reposition-banner'),
  lockFlash: $('lock-flash'),
  cameraSlotScan: $('camera-slot-scan'),
  cameraSlotSolve: $('camera-slot-solve'),

  // scan
  progressFaces: $('progress-faces'),
  scanFaceName: $('scan-face-name'),
  scanInstruction: $('scan-instruction'),
  confidenceRing: $('confidence-ring'),
  confidenceLabel: $('confidence-label'),
  btnRescanFace: $('btn-rescan-face'),
  btnRestartScan: $('btn-restart-scan'),

  // invalid
  invalidReasons: $('invalid-reasons'),
  btnRescanAll: $('btn-rescan-all'),

  // solving
  solvingStatus: $('solving-status'),

  // guided solve
  solveMoveCount: $('solve-move-count'),
  solveProgressText: $('solve-progress-text'),
  currentMoveGlyph: $('current-move-glyph'),
  currentMoveExplain: $('current-move-explain'),
  moveList: $('move-list'),
  btnPrevMove: $('btn-prev-move'),
  btnNextMove: $('btn-next-move'),
  chkAutoDetect: $('chk-auto-detect'),
  btnRestartSolve: $('btn-restart-solve'),

  // done
  btnRestartDone: $('btn-restart-done'),
};

const overlayCtx = els.overlayCanvas.getContext('2d');
const samplingCanvas = document.createElement('canvas');
const samplingCtx = samplingCanvas.getContext('2d', { willReadFrequently: true });

// ----------------------------------------------------------- app state

const scanner = new FaceScanner();
const cubeState = new CubeState();
const colorModal = new ui.ColorModal();

/** @type {'intro'|'scanning'|'invalid'|'solving'|'solve'|'done'} */
let phase = 'intro';
let stream = null;
let solver = null;
let rafId = null;

let currentStepIndex = 0;
let isProcessingLock = false;
let noCubeStreak = 0;

/** @type {MoveTracker|null} */
let moveTracker = null;
/** @type {Record<string,string>|null} colour name -> face letter, learned from the scan's centres */
let colorToLetter = null;
let autoDetectEnabled = false;

// --------------------------------------------------------------- setup

ui.setupThemeToggle(els.themeToggle);
wireEvents();
ui.showScreen('intro');

function wireEvents() {
  els.btnStart.addEventListener('click', handleStartClicked);
  els.btnRescanFace.addEventListener('click', () => {
    scanner.reset();
    noCubeStreak = 0;
  });
  els.btnRestartScan.addEventListener('click', beginScan);
  els.btnRescanAll.addEventListener('click', beginScan);
  els.btnRestartSolve.addEventListener('click', beginScan);
  els.btnRestartDone.addEventListener('click', beginScan);

  els.btnPrevMove.addEventListener('click', handlePrevMove);
  els.btnNextMove.addEventListener('click', handleNextMove);
  els.chkAutoDetect.addEventListener('change', (event) => {
    autoDetectEnabled = event.target.checked;
  });

  document.addEventListener('keydown', (event) => {
    if (phase !== 'solve') return;
    if (event.target instanceof HTMLInputElement) return;
    if (event.code === 'Space' || event.code === 'ArrowRight') {
      event.preventDefault();
      handleNextMove();
    } else if (event.code === 'ArrowLeft') {
      event.preventDefault();
      handlePrevMove();
    }
  });
}

// ------------------------------------------------------------- 1. intro

async function handleStartClicked() {
  els.btnStart.disabled = true;
  setIntroError(null);
  try {
    if (!stream) {
      stream = await startCamera(els.video);
      rafId = requestAnimationFrame(tick);
    }
    if (!solver) {
      // Kick off the ~5s pruning-table build *now*, in a worker, in the
      // background — by the time the user finishes scanning all 6
      // faces, `solver.whenReady()` will most likely resolve instantly.
      solver = new Solver();
      solver.onStatus = (status) => {
        if (status === 'building-tables') {
          els.solvingStatus.textContent = 'Construction des tables de recherche du solveur (quelques secondes, une seule fois)…';
        }
      };
    }
    beginScan();
  } catch (err) {
    setIntroError((err && err.message) || String(err));
  } finally {
    els.btnStart.disabled = false;
  }
}

function setIntroError(message) {
  if (message) {
    els.introError.textContent = message;
    els.introError.hidden = false;
  } else {
    els.introError.hidden = true;
    els.introError.textContent = '';
  }
}

// --------------------------------------------------------- 2. scanning

function beginScan() {
  cubeState.reset();
  currentStepIndex = 0;
  isProcessingLock = false;
  noCubeStreak = 0;
  moveTracker = null;
  colorToLetter = null;

  attachCameraPane(els.cameraSlotScan);
  ui.showScreen('scan');
  renderScanStep();
  phase = 'scanning';
}

function attachCameraPane(slot) {
  if (els.cameraPane.parentElement !== slot) slot.appendChild(els.cameraPane);
  els.cameraPane.hidden = false;
}

function renderScanStep() {
  const step = SCAN_STEPS[currentStepIndex];
  els.scanFaceName.textContent = step.title;
  els.scanInstruction.textContent = step.instruction;
  ui.renderScanProgress(els.progressFaces, SCAN_STEPS, currentStepIndex, doneFaces());
  scanner.reset();
  noCubeStreak = 0;
}

function doneFaces() {
  return new Set(SCAN_STEPS.slice(0, currentStepIndex).map((s) => s.face));
}

function processScanFrame(width, height) {
  const frame = scanner.sample(samplingCtx, width, height);

  ui.drawGridOverlay(overlayCtx, width, height, frame, { showSwatches: true });
  ui.renderConfidence(els.confidenceRing, els.confidenceLabel, frame);

  // Smooth the "no cube in frame" signal over ~10 frames to avoid flicker.
  noCubeStreak = frame.cubePresent ? 0 : noCubeStreak + 1;
  els.repositionBanner.hidden = noCubeStreak < 10;

  if (frame.locked && !isProcessingLock) {
    handleFaceLocked(frame);
  }
}

async function handleFaceLocked(frame) {
  isProcessingLock = true;
  try {
    const colors = frame.cells.map((c) => c.color);

    // Spec requirement: ambiguous stickers (e.g. red vs orange) are
    // confirmed manually rather than guessed — one modal per cell.
    const ambiguousIndices = frame.cells.map((c, i) => (c.ambiguous ? i : -1)).filter((i) => i >= 0);
    for (const index of ambiguousIndices) {
      const choice = await colorModal.ask(frame.cells[index]);
      if (choice === null) {
        // User cancelled: drop this reading and keep scanning.
        scanner.reset();
        return;
      }
      colors[index] = choice;
    }

    const step = SCAN_STEPS[currentStepIndex];
    cubeState.setFace(step.face, colors);

    await ui.flashLock(els.lockFlash);

    currentStepIndex += 1;
    if (currentStepIndex >= SCAN_STEPS.length) {
      await finishScan();
    } else {
      renderScanStep();
    }
  } finally {
    isProcessingLock = false;
  }
}

async function finishScan() {
  const result = cubeState.validate();
  if (!result.valid) {
    showInvalid(result.errors);
    return;
  }
  colorToLetter = result.colorToLetter;
  await runSolve(result.facelets);
}

// ------------------------------------------------------ 3. invalid state

function showInvalid(errors) {
  els.invalidReasons.innerHTML = '';
  for (const message of errors) {
    const li = document.createElement('li');
    li.textContent = message;
    els.invalidReasons.appendChild(li);
  }
  phase = 'invalid';
  ui.showScreen('invalid');
}

// ------------------------------------------------------------ 4. solving

async function runSolve(facelets) {
  phase = 'solving';
  ui.showScreen('solving');
  els.solvingStatus.textContent = 'Préparation du solveur (algorithme de Kociemba, deux phases)…';

  try {
    await solver.whenReady();
    els.solvingStatus.textContent = 'Recherche de la séquence optimale (objectif : ≤ ~20 coups)…';
    const moves = await solver.solve(facelets);

    moveTracker = new MoveTracker(facelets, moves);
    beginGuide();
  } catch (err) {
    showInvalid([`Le solveur a rencontré une erreur inattendue : ${(err && err.message) || err}`]);
  }
}

// -------------------------------------------------- 5. guided resolution

function beginGuide() {
  attachCameraPane(els.cameraSlotSolve);
  scanner.reset();
  els.chkAutoDetect.checked = false;
  autoDetectEnabled = false;

  phase = 'solve';
  ui.showScreen('solve');
  renderGuide();
}

function renderGuide() {
  ui.renderSolveSummary(els.solveMoveCount, els.solveProgressText, moveTracker.total, moveTracker.index);
  ui.renderMoveList(els.moveList, moveTracker.moves, moveTracker.index);
  ui.renderCurrentMove(els.currentMoveGlyph, els.currentMoveExplain, moveTracker.currentMove);
  els.btnPrevMove.disabled = moveTracker.index === 0;
  els.btnNextMove.disabled = moveTracker.isDone;
}

function handleNextMove() {
  if (!moveTracker || moveTracker.isDone) return;
  moveTracker.advance();
  renderGuide();
  if (moveTracker.isDone) setTimeout(showDone, 550);
}

function handlePrevMove() {
  if (!moveTracker || moveTracker.index === 0) return;
  moveTracker.retreat();
  renderGuide();
}

function processSolveFrame(width, height) {
  const frame = scanner.sample(samplingCtx, width, height);
  ui.drawGridOverlay(overlayCtx, width, height, frame, { showSwatches: true });

  if (!autoDetectEnabled || !moveTracker || moveTracker.isDone || !colorToLetter) return;
  if (frame.anyAmbiguous || !frame.cubePresent) return;

  const letters = frame.cells.map((c) => colorToLetter[c.color]);
  if (letters.some((letter) => !letter)) return; // an unmapped colour slipped in — skip this frame

  const advanced = moveTracker.observeForAutoAdvance(letters);
  if (advanced) {
    renderGuide();
    if (moveTracker.isDone) setTimeout(showDone, 550);
  }
}

// --------------------------------------------------------------- 6. done

function showDone() {
  if (phase !== 'solve' || !moveTracker || !moveTracker.isDone) return;
  phase = 'done';
  ui.showScreen('done');
}

// --------------------------------------------------------- render loop

function tick() {
  rafId = requestAnimationFrame(tick);

  if (els.video.readyState < 2) return; // HAVE_CURRENT_DATA
  const width = els.video.videoWidth;
  const height = els.video.videoHeight;
  if (!width || !height) return;

  ensureCanvasSize(samplingCanvas, width, height);
  ensureCanvasSize(els.overlayCanvas, width, height);

  if (phase === 'scanning') {
    samplingCtx.drawImage(els.video, 0, 0, width, height);
    processScanFrame(width, height);
  } else if (phase === 'solve') {
    samplingCtx.drawImage(els.video, 0, 0, width, height);
    processSolveFrame(width, height);
  } else {
    overlayCtx.clearRect(0, 0, els.overlayCanvas.width, els.overlayCanvas.height);
  }
}

function ensureCanvasSize(canvas, width, height) {
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}

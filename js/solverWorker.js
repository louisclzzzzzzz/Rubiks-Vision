// =====================================================================
// solverWorker.js — runs entirely off the main thread.
//
// `Cube.initSolver()` (from the vendored js/lib/cubejs/solve.js) builds
// the two-phase algorithm's move & pruning tables, which the upstream
// project documents as taking "4-5 seconds on a modern computer". Doing
// that — and every subsequent search — here means the camera preview,
// overlay rendering and UI stay perfectly responsive throughout.
//
// Classic (non-module) worker so it can use `importScripts` to load the
// vendored library files directly (they attach a global `Cube`).
// =====================================================================

importScripts('./lib/cubejs/cube.js', './lib/cubejs/solve.js');

postMessage({ type: 'status', status: 'building-tables' });
Cube.initSolver();
postMessage({ type: 'ready' });

self.onmessage = (event) => {
  const { type, id, facelets, maxDepth } = event.data || {};
  if (type !== 'solve') return;

  try {
    const cube = Cube.fromString(facelets);
    // Two-phase search: `maxDepth` bounds phase-2 length; 22 is the
    // library's proven worst case, giving solutions of ≤ ~20-22 moves
    // (well inside the ≤ 25-move objective from the spec).
    const solution = cube.solve(maxDepth || 22);
    if (!solution) {
      postMessage({ type: 'error', id, message: 'Aucune solution trouvée pour cet état (limite de profondeur atteinte).' });
      return;
    }
    const moves = solution.trim().split(/\s+/).filter(Boolean);
    postMessage({ type: 'solution', id, moves });
  } catch (err) {
    postMessage({ type: 'error', id, message: (err && err.message) || String(err) });
  }
};

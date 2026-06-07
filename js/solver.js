// =====================================================================
// solver.js — main-thread façade over the solver Web Worker.
//
// Talks to js/solverWorker.js with a tiny message protocol and exposes
// a promise-based API (`whenReady`, `solve`) so the rest of the app
// never has to think about `postMessage`/`onmessage` plumbing.
// =====================================================================

export class Solver {
  constructor() {
    this.worker = new Worker(new URL('./solverWorker.js', import.meta.url));
    this._pending = new Map();
    this._nextId = 1;
    /** @type {((status: string) => void) | null} */
    this.onStatus = null;

    this._readyPromise = new Promise((resolve) => {
      this._resolveReady = resolve;
    });

    this.worker.onmessage = (event) => {
      const msg = event.data || {};
      switch (msg.type) {
        case 'status':
          if (this.onStatus) this.onStatus(msg.status);
          break;
        case 'ready':
          this._resolveReady();
          break;
        case 'solution': {
          const pending = this._pending.get(msg.id);
          if (pending) {
            this._pending.delete(msg.id);
            pending.resolve(msg.moves);
          }
          break;
        }
        case 'error': {
          const pending = this._pending.get(msg.id);
          if (pending) {
            this._pending.delete(msg.id);
            pending.reject(new Error(msg.message));
          }
          break;
        }
      }
    };
  }

  /** Resolves once the two-phase pruning tables are built and the worker can solve. */
  whenReady() {
    return this._readyPromise;
  }

  /**
   * Solve a 54-character URFDLB facelet string.
   * @param {string} facelets
   * @param {number} [maxDepth]
   * @returns {Promise<string[]>} move list, e.g. ['R', "U'", 'F2', ...]
   */
  solve(facelets, maxDepth = 22) {
    const id = this._nextId++;
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject });
      this.worker.postMessage({ type: 'solve', id, facelets, maxDepth });
    });
  }

  dispose() {
    this.worker.terminate();
    this._pending.clear();
  }
}

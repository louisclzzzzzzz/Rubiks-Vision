# cube.js (vendored)

Source: https://github.com/ldez/cubejs (npm package `cubejs`, v1.3.2)
License: MIT (see `LICENSE`)

`cube.js` implements Herbert Kociemba's two-phase algorithm and solves any
3x3x3 cube state in 22 moves or fewer. It is vendored here (rather than
pulled from a CDN) so the app keeps working fully offline once loaded, and
so the exact version used is pinned and auditable.

Files `cube.js` and `solve.js` are the compiled (plain JavaScript) library
files, used unmodified. They are loaded as classic scripts (not ES modules)
in this order:

```html
<script src="js/lib/cubejs/cube.js"></script>
<script src="js/lib/cubejs/solve.js"></script>
```

Both attach a global `Cube` constructor (`window.Cube`) which the app's
solver worker (`js/solverWorker.js`) consumes.

// =====================================================================
// scanProtocol.js
//
// Defines the fixed sequence of 6 face captures and the *exact*
// physical rotation the user must perform before each one.
//
// Why a fixed protocol at all? Six independent photos of six faces are
// not enough to reconstruct a cube: the solver also needs to know each
// face's *orientation* relative to the others (which sticker is the
// "UR edge", etc.). Asking the user to always return to one reference
// pose and then perform ONE specific, named rotation lets the app know
// that orientation with certainty — without any contour/pose-estimation
// guesswork.
//
// The rotations below were chosen and verified (see the project README
// "Comment fonctionne le protocole de scan ?" section, and the inline
// derivation in git history) so that **every captured grid already
// reads in the exact row-major order the facelet string expects** — no
// per-face rotation correction is needed in cubeState.js:
//
//   1. F  — reference: whichever face is shown first, "as is".
//   2. U  — tilt the cube *toward* you (its top tips toward your face).
//   3. D  — tilt the cube *away* from you (its top tips away from you).
//   4. R  — yaw the cube 90° to the right (viewed from above).
//   5. B  — yaw the cube 180° (a half-turn).
//   6. L  — yaw the cube 90° to the left (viewed from above) — i.e. the
//           opposite of step 4, or equivalently 270° to the right.
//
// All rotations in steps 2-6 are performed *from the reference pose*
// reached in step 1 (not chained from one another) — that's what keeps
// each one a single, easy-to-follow, easy-to-verify motion.
// =====================================================================

export const SCAN_STEPS = [
  {
    face: 'F',
    badge: 'Référence',
    title: 'Face de référence',
    instruction:
      "Présente n'importe quelle face du cube à la caméra, bien droite (le dessus du cube vers le haut de l'écran). " +
      'Cette face devient ta « face de référence » : mémorise cette position, tu devras y revenir avant chaque étape suivante.',
    glyph: '◼︎',
  },
  {
    face: 'U',
    badge: 'Dessus',
    title: 'Face du dessus',
    instruction:
      'Reviens à la position de référence, puis incline le cube vers toi (son dessus se rapproche de la caméra) ' +
      'pour présenter sa face du DESSUS.',
    glyph: '⤴',
  },
  {
    face: 'D',
    badge: 'Dessous',
    title: 'Face du dessous',
    instruction:
      "Reviens à la position de référence, puis incline le cube vers l'arrière (son dessus s'éloigne de toi) " +
      'pour présenter sa face du DESSOUS.',
    glyph: '⤵',
  },
  {
    face: 'R',
    badge: 'Droite',
    title: 'Face de droite',
    instruction:
      'Reviens à la position de référence, puis fais pivoter le cube d’un quart de tour vers la DROITE ' +
      '(comme un volant tourné à droite, vu de dessus) pour présenter sa face de DROITE.',
    glyph: '↻',
  },
  {
    face: 'B',
    badge: 'Arrière',
    title: 'Face arrière',
    instruction:
      'Reviens à la position de référence, puis fais pivoter le cube d’un demi-tour complet (180°) ' +
      'pour présenter sa face ARRIÈRE.',
    glyph: '⇄',
  },
  {
    face: 'L',
    badge: 'Gauche',
    title: 'Face de gauche',
    instruction:
      'Reviens à la position de référence, puis fais pivoter le cube d’un quart de tour vers la GAUCHE ' +
      '(vu de dessus) pour présenter sa face de GAUCHE.',
    glyph: '↺',
  },
];

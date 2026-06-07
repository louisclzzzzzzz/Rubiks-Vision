# Rubik's Vision

Scanne ton Rubik's Cube avec la webcam et obtiens, étape par étape, la
séquence de mouvements optimale pour le résoudre — entièrement dans le
navigateur, sans serveur ni envoi d'images.

## Sommaire

- [Aperçu](#aperçu)
- [Dépendances](#dépendances)
- [Lancer l'application](#lancer-lapplication)
- [Comment ça marche](#comment-ça-marche)
- [Comment fonctionne le protocole de scan ?](#comment-fonctionne-le-protocole-de-scan-)
- [Structure du code](#structure-du-code)
- [Limitations connues](#limitations-connues)

## Aperçu

1. Autorise l'accès à la webcam.
2. Présente chacune des 6 faces du cube à la caméra, en suivant les
   instructions de rotation affichées à l'écran (un protocole précis,
   voir plus bas, garantit que l'app peut reconstruire l'état complet du
   cube à partir de 6 photos indépendantes).
3. L'app calcule la solution optimale (algorithme de Kociemba, deux
   phases — 22 coups maximum, généralement ~20) dans un Web Worker.
4. Suis le guide de résolution coup par coup, avec liste des mouvements,
   explication en français de chacun, et navigation précédent/suivant
   (au clavier aussi : flèches ou espace).

Tout le traitement (vision par ordinateur, reconstruction de l'état,
résolution) s'exécute **localement** dans le navigateur : aucune image
n'est jamais envoyée à un serveur.

## Dépendances

Aucune dépendance npm et aucun CDN externe : tout le code est en
JavaScript natif (modules ES) et la seule bibliothèque tierce est
**vendorisée** (copiée) directement dans le dépôt :

- [`cubejs`](https://github.com/ldez/cubejs) (licence MIT, v1.3.2) —
  implémentation pure JS de l'algorithme de Kociemba en deux phases,
  copiée dans `js/lib/cubejs/` (voir `NOTICE.md` à cet endroit pour la
  provenance exacte et les détails de licence).

Délibérément, **OpenCV.js n'est pas utilisé** : son binaire WebAssembly
pèse plusieurs Mo et sa pipeline de détection de contours est lourde à
mettre en œuvre de façon fiable pour ce cas d'usage précis (un cube tenu
face à une grille d'alignement fixe). À la place, l'app échantillonne
directement les pixels de la zone de la grille via Canvas 2D
(`getImageData`), ce qui est largement suffisant ici, beaucoup plus léger
et plus simple à fiabiliser — voir `js/faceScanner.js`.

Aucune installation (`npm install`) n'est donc nécessaire : il suffit de
servir les fichiers statiques.

## Lancer l'application

⚠️ **L'app doit être servie via HTTP(S), pas ouverte directement comme
fichier (`file://`)** : les modules ES (`<script type="module">`) et
l'accès à la caméra (`getUserMedia`) sont tous deux bloqués par les
navigateurs en contexte `file://`. Un simple serveur de fichiers statiques
suffit — par exemple, depuis la racine du dépôt :

```bash
# Avec Node (aucune installation globale nécessaire) :
npx serve .

# ... ou avec Python 3 :
python3 -m http.server 8000

# ... ou l'extension "Live Server" de VS Code, etc.
```

Puis ouvre l'URL affichée (p. ex. `http://localhost:8000`) dans un
navigateur récent (Chrome, Firefox, Edge, Safari).

> 💡 `getUserMedia` exige un **contexte sécurisé** : `http://localhost`
> (ou `127.0.0.1`) fonctionne pour le développement local ; pour un accès
> depuis un autre appareil ou un déploiement, il faut du HTTPS.

Au premier lancement, clique sur « Démarrer la caméra » et autorise
l'accès demandé par le navigateur.

## Comment ça marche

Le pipeline complet, dans l'ordre :

1. **Capture** (`js/camera.js`) — `getUserMedia` avec préférence pour la
   caméra arrière (`facingMode: 'environment'`, avec repli automatique).
   Une seule capture vidéo est ouverte pour toute la session ; le
   `<video>`/`<canvas>` partagés sont ré-attachés dynamiquement entre
   l'écran de scan et l'écran de résolution guidée (voir
   `attachCameraPane` dans `js/main.js`).

2. **Détection & échantillonnage** (`js/faceScanner.js`) — à chaque
   frame, une seule lecture `getImageData` couvre la zone de la grille
   d'alignement 3×3 affichée à l'écran ; la couleur moyenne de chacune
   des 9 cases est calculée, ainsi qu'une estimation de présence du cube
   (contraste de luminance entre les jointures et les centres de case) et
   un suivi de stabilité dans le temps (verrouillage automatique après
   ~1 seconde de lecture stable).

3. **Classification des couleurs** (`js/colorClassifier.js`) — chaque
   couleur moyenne (RGB) est convertie en HSV et en CIE-LAB, puis
   comparée à des couleurs de référence pour les 6 couleurs standard
   (blanc, jaune, rouge, orange, bleu, vert). Une heuristique combinée
   (classement par teinte + distance LAB) détecte les cas ambigus
   (typiquement rouge/orange ou blanc/jaune selon l'éclairage) et les
   signale pour confirmation manuelle plutôt que de deviner.

4. **Guidage du scan** (`js/scanProtocol.js`, écran « scan ») — l'app
   affiche, face par face, l'instruction de rotation précise à effectuer
   (voir la section dédiée ci-dessous). Une fois une face verrouillée
   (détection stable >1 s), toute case ambiguë déclenche une petite
   modale de confirmation (`ColorModal` dans `js/ui.js`) où l'utilisateur
   choisit la bonne couleur parmi les 6.

5. **Reconstruction de l'état** (`js/cubeState.js`) — les 6 × 9 couleurs
   relevées sont converties en chaîne de facelets au format URFDLB (54
   caractères, attendu par le solveur), avec un mappage couleur → lettre
   de face déduit automatiquement des centres scannés (le centre de
   chaque face donne sa couleur de référence). L'état est ensuite
   validé en profondeur *avant* d'être transmis au solveur :
   - comptage des stickers (9 par couleur, 6 couleurs) ;
   - unicité des couleurs de centre ;
   - analyse pièce par pièce (coins et arêtes) — détecte combinaisons de
     couleurs impossibles, pièces dupliquées ou manquantes ;
   - lois de parité/orientation d'un cube physique réel (somme
     d'orientation des coins, somme d'orientation des arêtes, parité de
     permutation) — un état qui passe les étapes précédentes mais viole
     ces lois ne peut tout simplement pas exister sur un vrai cube.

   Toute violation produit un message d'erreur clair sur l'écran « état
   invalide », avec une invitation à recommencer le scan.

6. **Résolution** (`js/solver.js`, `js/solverWorker.js`,
   `js/lib/cubejs/`) — la chaîne de facelets validée est envoyée à un Web
   Worker qui exécute le solveur de Kociemba en deux phases (vendorisé
   depuis `cubejs`). La construction des tables de pré-calcul du solveur
   (~4-5 secondes, une seule fois) est lancée **en arrière-plan dès que
   l'utilisateur clique sur « Démarrer »** — le temps qu'il termine de
   scanner les 6 faces (généralement bien plus de 5 secondes), le
   solveur est déjà prêt, et la résolution proprement dite est quasi
   instantanée. Le calcul lourd ne bloque jamais l'interface.

7. **Guide de résolution adaptatif** (`js/moveTracker.js`, écran
   « solve ») — la séquence de coups (≤ 22, typiquement ~20) est
   présentée un par un : glyphe du mouvement, explication en français,
   liste complète avec le coup courant mis en évidence et les coups
   déjà faits barrés. Navigation au clic (`◀ Précédent` / `Suivant ▶`)
   ou au clavier (flèches gauche/droite, espace). Une case à cocher
   « Détection automatique des coups (expérimentale) » peut être activée
   : l'app compare alors en continu la face actuellement visible à ce
   qu'elle *devrait* être avant/après le coup courant (en testant les 4
   rotations possibles de la grille observée) et avance automatiquement
   le guide si une correspondance suffisamment nette et stable est
   détectée. Voir la section Limitations pour le statut de cette
   fonctionnalité.

## Comment fonctionne le protocole de scan ?

Six photos indépendantes des six faces ne suffisent pas à reconstruire un
cube : le solveur a aussi besoin de connaître l'**orientation relative**
de chaque face par rapport aux autres (quel autocollant correspond à
l'arête « UR », etc.). Demander à l'utilisateur de toujours repartir
d'une **pose de référence** puis d'effectuer **une seule rotation nommée
et précise** permet à l'app de connaître cette orientation avec
certitude — sans aucune estimation de contour ou de pose 3D.

Le protocole fixe utilisé (`SCAN_STEPS` dans `js/scanProtocol.js`), dans
l'ordre :

1. **F** — Référence : n'importe quelle face, présentée bien droite.
   Cette pose devient la référence à laquelle revenir avant chaque étape.
2. **U** — Incliner le cube *vers soi* (son dessus se rapproche de la
   caméra) depuis la position de référence.
3. **D** — Incliner le cube *vers l'arrière* (son dessus s'éloigne) 
   depuis la position de référence.
4. **R** — Pivoter le cube d'un quart de tour vers la **droite** (vu de
   dessus) depuis la position de référence.
5. **B** — Pivoter le cube d'un demi-tour (180°) depuis la position de
   référence.
6. **L** — Pivoter le cube d'un quart de tour vers la **gauche** (vu de
   dessus) depuis la position de référence — soit l'opposé de l'étape R.

Toutes les rotations des étapes 2 à 6 sont effectuées **depuis la pose de
référence** (et non enchaînées les unes aux autres) : cela garde chaque
geste simple, indépendant et facile à vérifier visuellement.

Ces six rotations ont été choisies puis vérifiées par dérivation
géométrique (matrices de rotation 3D) recoupée avec les tables exactes
d'adjacence des facelets utilisées par le solveur vendorisé, de sorte que
**chaque grille capturée se lit déjà dans l'ordre exact (lecture par
lignes) attendu par la chaîne de facelets** — aucune correction de
rotation par face n'est nécessaire dans `cubeState.js`. Voir les
commentaires en tête de `js/scanProtocol.js` pour le détail du
raisonnement.

## Structure du code

```
index.html              Structure de la page, 6 écrans, modale de couleur
css/style.css           Thème clair/sombre (variables CSS), mise en page
js/
  main.js               Orchestrateur / machine à états — relie tous les modules
  camera.js             Démarrage/arrêt de la capture webcam
  faceScanner.js        Échantillonnage pixel par frame, présence/stabilité du cube
  colorClassifier.js    Conversion HSV/LAB, classification des couleurs, ambiguïté
  scanProtocol.js       Définition du protocole de scan (6 étapes + rotations)
  cubeState.js          Reconstruction et validation de l'état complet du cube
  solver.js             Wrapper du Web Worker de résolution (API par promesses)
  solverWorker.js       Web Worker : charge cubejs, construit les tables, résout
  moveTracker.js        Suivi de la progression dans la séquence de coups
  ui.js                 Rendu DOM/canvas pur (aucune logique métier)
  lib/cubejs/           Bibliothèque cubejs vendorisée (MIT) — voir NOTICE.md
```

## Limitations connues

- **Conditions d'éclairage** — la classification des couleurs repose sur
  un échantillonnage direct des pixels (HSV + LAB comparés à des
  couleurs de référence fixes). Un éclairage très faible, très coloré
  (ex. lumière chaude artificielle) ou des reflets directs sur les
  autocollants peuvent dégrader la précision et augmenter la fréquence
  des cas « ambigus » nécessitant une confirmation manuelle. Une pièce
  bien éclairée, de préférence en lumière naturelle diffuse, donne les
  meilleurs résultats (voir l'astuce affichée sur l'écran d'accueil).

- **Détection par grille fixe, pas par contours** — l'app suppose que
  l'utilisateur aligne le cube sur la grille 3×3 affichée à l'écran,
  plutôt que de détecter automatiquement les contours et l'orientation
  du cube dans l'image (ce qu'aurait permis une pipeline OpenCV.js plus
  lourde). C'est un compromis assumé : plus simple, plus léger, plus
  prévisible — mais cela demande à l'utilisateur de bien positionner le
  cube dans le cadre (d'où le message « Repositionne le cube » qui
  apparaît si aucun cube n'est détecté dans la zone pendant un moment).

- **Le protocole de scan doit être suivi précisément** — comme expliqué
  plus haut, l'orientation relative des faces est déduite d'un
  enchaînement précis de rotations *depuis une pose de référence*. Si
  l'utilisateur ne respecte pas l'instruction affichée pour une étape
  donnée (mauvaise rotation, mauvais axe), l'état reconstruit sera
  incorrect — généralement détecté par les vérifications de validité
  (parité/orientation impossibles), menant à l'écran « état invalide » et
  une invitation à recommencer plutôt qu'à une solution erronée
  silencieuse.

- **Détection automatique des coups = fonctionnalité expérimentale** —
  la case à cocher correspondante (écran de résolution) compare la face
  actuellement visible aux faces attendues avant/après le coup courant
  (`MoveTracker.observeForAutoAdvance`). C'est une heuristique de
  comparaison de grilles 2D, pas un véritable suivi de pose 3D en temps
  réel (un problème de recherche ouvert) : elle peut se tromper ou ne
  rien détecter selon l'angle de prise de vue, la vitesse d'exécution
  des mouvements ou l'éclairage. La navigation manuelle
  (précédent/suivant, au clic ou au clavier) reste le mécanisme principal
  et fiable ; l'auto-détection est désactivée par défaut.

- **Cubes pris en charge** — l'app cible le Rubik's Cube 3×3×3 standard
  avec un schéma de couleurs classique (6 couleurs unies, une par face).
  Elle est agnostique à l'ordre exact des couleurs sur le cube physique
  (le mappage couleur → face est déduit automatiquement des centres
  scannés), mais suppose des autocollants/inserts de couleur unie par
  case — les variantes à motifs, autocollants personnalisés très ternes,
  ou cubes plus grands (4×4 et au-delà) ne sont pas pris en charge.

- **Performance dépendante du matériel** — la classification des
  couleurs et le rendu de l'overlay tournent sur le thread principal à
  chaque frame de la boucle `requestAnimationFrame` ; le calcul de la
  solution s'exécute dans un Web Worker pour ne jamais bloquer
  l'interface, mais nécessite tout de même que le navigateur supporte les
  Web Workers et les modules ES (tous les navigateurs modernes le font).

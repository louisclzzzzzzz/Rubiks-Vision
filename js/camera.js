// =====================================================================
// camera.js
//
// Thin wrapper around getUserMedia(): requests the rear/back camera
// when available (best for scanning a held object), attaches the
// stream to a <video>, and normalises the various permission/hardware
// errors into short, user-presentable French messages.
// =====================================================================

/**
 * Start the webcam and attach it to `videoEl`.
 * @param {HTMLVideoElement} videoEl
 * @returns {Promise<MediaStream>}
 */
export async function startCamera(videoEl) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("Ce navigateur ne permet pas d'accéder à la caméra (getUserMedia indisponible). Essaie une version récente de Chrome, Edge ou Firefox, en HTTPS ou sur localhost.");
  }

  const constraints = {
    audio: false,
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },
  };

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch (err) {
    // Some laptops have no rear camera and reject `facingMode: environment`
    // outright (OverconstrainedError) — retry with no preference at all.
    if (err && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')) {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
    } else {
      throw normalizeCameraError(err);
    }
  }

  videoEl.srcObject = stream;
  await videoEl.play();
  return stream;
}

/** Stop every track of a stream (releases the camera light/indicator). */
export function stopCamera(stream) {
  if (!stream) return;
  for (const track of stream.getTracks()) track.stop();
}

function normalizeCameraError(err) {
  const name = err && err.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new Error("Accès à la caméra refusé. Autorise la caméra pour ce site dans les paramètres du navigateur, puis réessaie.");
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return new Error('Aucune caméra utilisable n’a été trouvée sur cet appareil.');
  }
  if (name === 'NotReadableError') {
    return new Error('La caméra est déjà utilisée par une autre application.');
  }
  return new Error(`Impossible de démarrer la caméra (${name || 'erreur inconnue'}).`);
}

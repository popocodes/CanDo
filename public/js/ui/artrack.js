// Marker AR: finds the printed Popo card in the camera and says where it is in real space,
// so Popo's animation can be fixed to it. Uses MindAR (MIT, in js/vendor/mindar).
(() => {
'use strict';
const C = window.CanDo;
const here = file => new URL(file, document.baseURI).href;

// Solve for the CSS transform that lays a w×h box onto four screen points (top-left, clockwise).
function boxToQuad(w, h, q) {
  const rows = [];
  [[0, 0], [w, 0], [w, h], [0, h]].forEach(([x, y], i) => {
    const [X, Y] = q[i];
    rows.push([x, y, 1, 0, 0, 0, -x * X, -y * X, X], [0, 0, 0, x, y, 1, -x * Y, -y * Y, Y]);
  });
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(rows[r][c]) > Math.abs(rows[p][c])) p = r;
    [rows[c], rows[p]] = [rows[p], rows[c]];
    if (!rows[c][c]) return null;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const k = rows[r][c] / rows[c][c];
      for (let j = c; j < 9; j++) rows[r][j] -= k * rows[c][j];
    }
  }
  const [a, b, c, d, e, f, g, i] = rows.map((r, n) => r[8] / r[n]);
  return `matrix3d(${[a, d, 0, g, b, e, 0, i, 0, 0, 1, 0, c, f, 0, 1].join(',')})`;
}

// onPose(project) while the card is seen, onPose(null) when it is lost.
// project(u, v, lift) turns a point on the card (0..1 across and down, lift towards the viewer) into video-box pixels.
async function trackCard(video, onPose) {
  await import(here('js/vendor/mindar/mindar-image.prod.js'));
  if (!video.videoWidth) await new Promise(r => video.addEventListener('loadedmetadata', r, { once: true }));
  const vw = video.videoWidth, vh = video.videoHeight;
  video.width = vw; video.height = vh;
  let size, stopped = false;
  const controller = new window.MINDAR.IMAGE.Controller({
    inputWidth: vw, inputHeight: vh,
    onUpdate: ({ type, worldMatrix: w }) => {
      if (stopped || type !== 'updateMatrix') return;
      if (!w) return onPose(null);
      const P = controller.getProjectionMatrix(), [mw, mh] = size;
      const mul = (m, v) => [0, 1, 2, 3].map(r => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * v[3]);
      onPose((u, v, lift = 0) => {
        const clip = mul(P, mul(w, [u * mw, mh - v * mh, lift * mw, 1]));
        const x = (clip[0] / clip[3] + 1) / 2 * vw, y = (1 - clip[1] / clip[3]) / 2 * vh;
        // the video fills its box like object-fit: cover
        const bw = video.clientWidth, bh = video.clientHeight, k = Math.max(bw / vw, bh / vh);
        return [x * k + (bw - vw * k) / 2, y * k + (bh - vh * k) / 2];
      });
    }
  });
  size = (await controller.addImageTargets(here('assets/ar/popo.mind'))).dimensions[0];
  await controller.dummyRun(video);
  controller.processVideo(video);
  return () => { if (stopped) return; stopped = true; try { controller.dispose(); } catch { /* already gone */ } };
}

Object.assign(C, { trackCard, boxToQuad });
})();

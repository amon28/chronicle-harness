// The picture viewer (decision 278, owner: "let me zoom in and out of it… the image centered and the buttons at the
// bottom… the background is black transparent"). When the preview shows a picture the sheet becomes a full-screen
// viewer: a see-through black background, the picture centred and fitted, the buttons below it. Pinch, double-tap,
// the mouse wheel or − / + zoom (1× to 8×), a drag pans a zoomed picture, Fit puts it back. Text previews are as before.
import { $ } from './core.js';

const MIN = 1;
const MAX = 8;
let z = 1;
let x = 0;
let y = 0;
const sheet = $('#preview-sheet');
const stage = $('#preview-stage');
const img = $('#preview-img');

const clampPan = () => {
  // a zoomed picture can be moved until its edge reaches the stage's edge, not further
  const r = stage.getBoundingClientRect();
  const w = img.offsetWidth * z;
  const h = img.offsetHeight * z;
  const mx = Math.max(0, (w - r.width) / 2);
  const my = Math.max(0, (h - r.height) / 2);
  x = Math.max(-mx, Math.min(mx, x));
  y = Math.max(-my, Math.min(my, y));
};
function apply() {
  if (z <= MIN) (z = MIN), (x = 0), (y = 0);
  clampPan();
  img.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
  $('#preview-zoom-level').textContent = `${Math.round(z * 100)}%`;
  stage.classList.toggle('zoomed', z > 1);
}
/** Zoom to `to`, keeping the point (cx, cy) of the stage (client coordinates) where it is. */
function zoomAt(to, cx, cy) {
  const nz = Math.max(MIN, Math.min(MAX, to));
  const r = stage.getBoundingClientRect();
  const px = cx - (r.left + r.width / 2);
  const py = cy - (r.top + r.height / 2);
  x = px - ((px - x) * nz) / z;
  y = py - ((py - y) * nz) / z;
  z = nz;
  apply();
}
const centre = () => {
  const r = stage.getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2];
};
export function resetZoom() {
  z = 1;
  x = 0;
  y = 0;
  apply();
}

// the sheet is a viewer while it shows a picture – whoever opened it (a chat file, a picture you sent, the files screen)
const sync = () => {
  const on = !img.hidden;
  sheet.classList.toggle('img-view', on);
  $('#preview-zoom').hidden = !on;
  resetZoom();
};
new MutationObserver(sync).observe(img, { attributes: true, attributeFilter: ['hidden', 'src'] });
img.addEventListener('load', resetZoom);
sync();

// pinch and drag (pointer events: touch and mouse alike)
const pts = new Map();
let pinch = null;
let drag = null;
let lastTap = 0;
stage.addEventListener('pointerdown', (e) => {
  if (img.hidden) return;
  stage.setPointerCapture?.(e.pointerId);
  pts.set(e.pointerId, [e.clientX, e.clientY]);
  if (pts.size === 2) {
    const [a, b] = [...pts.values()];
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z, cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2 };
    drag = null;
  } else if (pts.size === 1) {
    drag = { sx: e.clientX, sy: e.clientY, x, y, moved: false };
  }
});
stage.addEventListener('pointermove', (e) => {
  if (!pts.has(e.pointerId)) return;
  pts.set(e.pointerId, [e.clientX, e.clientY]);
  if (pinch && pts.size >= 2) {
    const [a, b] = [...pts.values()];
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (pinch.d > 0) zoomAt((pinch.z * d) / pinch.d, pinch.cx, pinch.cy);
    pinch.d = d;
    pinch.z = z;
    e.preventDefault();
  } else if (drag) {
    const dx = e.clientX - drag.sx;
    const dy = e.clientY - drag.sy;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    if (z > 1) {
      x = drag.x + dx;
      y = drag.y + dy;
      apply();
      e.preventDefault();
    }
  }
});
const up = (e) => {
  const wasDrag = drag;
  pts.delete(e.pointerId);
  if (pts.size < 2) pinch = null;
  if (pts.size === 0) {
    drag = null;
    // a double tap: 2.5× at that point, or back to the whole picture
    if (wasDrag && !wasDrag.moved && e.type === 'pointerup') {
      const now = Date.now();
      if (now - lastTap < 320) {
        if (z > 1) resetZoom();
        else zoomAt(2.5, e.clientX, e.clientY);
        lastTap = 0;
      } else lastTap = now;
    }
  } else if (pts.size === 1) {
    const [p] = [...pts.values()];
    drag = { sx: p[0], sy: p[1], x, y, moved: true };
  }
};
stage.addEventListener('pointerup', up);
stage.addEventListener('pointercancel', up);
stage.addEventListener(
  'wheel',
  (e) => {
    if (img.hidden) return;
    e.preventDefault();
    zoomAt(z * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX, e.clientY);
  },
  { passive: false },
);
$('#preview-zoom-in').onclick = () => zoomAt(z * 1.5, ...centre());
$('#preview-zoom-out').onclick = () => zoomAt(z / 1.5, ...centre());
$('#preview-zoom-fit').onclick = resetZoom;
// a tap on the dark area around the picture closes the viewer, as a tap outside any sheet does
stage.addEventListener('click', (e) => {
  if (z !== 1 || !sheet.classList.contains('img-view')) return;
  const r = img.getBoundingClientRect();
  const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  // not when it was the first tap of a double tap (that one resets lastTap to 0)
  const t = lastTap;
  if (outside && t) setTimeout(() => lastTap === t && sheet.classList.contains('open') && sheet.querySelector('[data-close]')?.click(), 330);
});

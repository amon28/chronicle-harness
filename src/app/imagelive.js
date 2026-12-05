// A picture being made on the phone (decision 314): the picture so far (the engine's previews), a bar that moves on
// slowly between steps, and which step it is on. One block, used in a chat (under the reply that asked for it) and in
// the Image tab.

/** message → { step, total, preview?, width, height, label? } while a picture is being made for it */
export const liveByMsg = new WeakMap();

const pct = (n) => `${Math.max(0, Math.min(100, n * 100)).toFixed(1)}%`;

/**
 * The block for progress p, made once and then updated in place (node given back): the preview is not reloaded when
 * it has not changed, and the bar keeps moving between steps instead of jumping.
 * p: { step, total, entering?: the step is being drawn (not done), preview?: data URL, width, height, label? }
 */
export function liveImageNode(p, node) {
  if (!node) {
    node = document.createElement('div');
    node.className = 'img-live';
    node.innerHTML = '<div class="img-live-pic"><img alt="" hidden><span class="img-live-wait"></span></div><div class="img-live-bar"><i></i></div><div class="img-live-text"></div>';
    node._last = { step: -1, at: 0, per: 0 };
  }
  const pic = node.querySelector('.img-live-pic');
  const w = p.width || 512;
  const h = p.height || 512;
  pic.style.aspectRatio = `${w} / ${h}`;
  const img = pic.querySelector('img');
  if (p.preview && img.getAttribute('src') !== p.preview) {
    img.src = p.preview;
    img.hidden = false;
  } else if (!p.preview && img.getAttribute('src')) {
    // a new picture in a block used before: not the last one's look (decision 314 review)
    img.removeAttribute('src');
    img.hidden = true;
  }
  pic.classList.toggle('has-pic', !!p.preview);
  const total = Math.max(1, p.total || 1);
  const step = Math.max(0, p.step || 0);
  // a step being drawn, not done (decision 355 review): the bar stands at the steps done and creeps towards this one
  const done = p.entering ? step - 1 : step;
  const bar = node.querySelector('.img-live-bar i');
  if (step < node._last.step) node._last = { step: -1, at: 0, per: 0 }; // a new picture: its own pace
  const last = node._last;
  const now = Date.now();
  if (step !== last.step) {
    // how long a step takes here: the bar creeps towards the next step in about that time, so it moves on slowly
    // (never past it) instead of sitting still and then jumping. Not from step 0: that wait is the engine starting
    if (last.step >= 1 && step > last.step) last.per = last.per ? last.per * 0.6 + ((now - last.at) / (step - last.step)) * 0.4 : (now - last.at) / (step - last.step);
    last.step = step;
    last.at = now;
    bar.style.transition = 'width 0.35s ease-out';
    bar.style.width = pct(done / total);
    clearTimeout(node._creep);
    if (step > 0 && done < total && last.per)
      node._creep = setTimeout(() => {
        bar.style.transition = `width ${Math.round(last.per * 0.95)}ms linear`;
        bar.style.width = pct((done + 0.9) / total);
      }, 360);
  }
  node.querySelector('.img-live-text').textContent = p.label || (step ? `Step ${step} of ${total}` : p.starting ? 'Starting the image engine…' : 'Getting ready…');
  node.classList.toggle('starting', !step);
  return node;
}

// Pictures on the clipboard: the browser's paste event covers some keyboards; the phone's clipboard is read natively.
import { Capacitor, registerPlugin } from '@capacitor/core';

const native = Capacitor.isNativePlatform() ? registerPlugin('Clip') : null;
/** Tests can install globalThis.__ocmClip = { hasImage(): {has, stamp}, readImages(): {images:[{mime, base64}]} } */
const impl = () => globalThis.__ocmClip || native;
export const canReadClipboardImages = () => !!impl();

export async function clipboardHasImage() {
  try {
    return (await impl()?.hasImage()) || { has: false, stamp: 0 };
  } catch {
    return { has: false, stamp: 0 };
  }
}

/** [{mime, base64}] → File[] */
export function filesFromBase64(images) {
  return images.map((im, i) => {
    const bin = atob(im.base64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const ext = (im.mime.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/[^\w]/g, '');
    return new File([bytes], `pasted-${Date.now()}${i ? '-' + i : ''}.${ext}`, { type: im.mime });
  });
}

/** → File[] of the images on the clipboard */
export async function readClipboardImages() {
  const r = await impl().readImages();
  return filesFromBase64(r.images || []);
}

/**
 * Put a picture on the phone's clipboard (decision 364), to paste in another app. On the phone: written to the app's
 * share folder and handed to the clipboard as a content link. In a browser: as a PNG (the only picture type browsers
 * take). Throws when it cannot.
 */
export async function copyImageToClipboard(bytes, name = 'image.png') {
  const b64 = () => {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const im = impl();
  if (im?.copyImage) return im.copyImage({ base64: b64(), name: String(name).split('/').pop() });
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('this browser cannot copy pictures');
  let blob = new Blob([bytes], { type: /\.png$/i.test(name) ? 'image/png' : 'application/octet-stream' });
  if (blob.type !== 'image/png') {
    const bmp = await createImageBitmap(new Blob([bytes]));
    const c = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
    c.getContext('2d').drawImage(bmp, 0, 0);
    blob = await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('could not read the picture'))), 'image/png'));
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

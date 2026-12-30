// Reads a backup for “Check a backup” (decision 741) off the screen's thread. Writes nothing anywhere.
import { inspectBackup } from './backupinspect.js';
import { askPage, farBlob } from './farblob.js';

const page = askPage((m) => self.postMessage(m));
self.onmessage = async ({ data: m }) => {
  if (m.type === 'data') return page.answered(m);
  let told = 0;
  try {
    const report = await inspectBackup(m.file || farBlob(m.size, page.read), {
      verify: m.verify,
      onProgress: (done, total) => Date.now() - told > 200 && ((told = Date.now()), self.postMessage({ progress: { done, total } })),
    });
    self.postMessage({ report });
  } catch (e) {
    self.postMessage({ error: String(e?.message || e) });
  }
};

// node server.mjs <log>: one line per request of the test page, with the time it came
import http from 'http';
import fs from 'fs';
fs.writeFileSync(process.argv[2], '');
http.createServer((q, r) => { fs.appendFileSync(process.argv[2], `${(Date.now() / 1000).toFixed(2)} ${q.url}\n`); r.end('{"ok":1}'); }).listen(8799);

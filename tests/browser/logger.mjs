// Tiny result collector for the browser tests: pages beacon their PASS/FAIL lines here (see scripts/browser-test.sh).
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
const out = process.argv[2];
writeFileSync(out, '');
createServer((req, res) => {
  const [path, q = ''] = (req.url ?? '').split('?');
  const body = decodeURIComponent(q);
  if (path?.startsWith('/s/')) writeFileSync(`${out}-${path.slice(3)}.html`, body);
  else writeFileSync(out, body);
  res.writeHead(204, { 'access-control-allow-origin': '*' }); res.end();
}).listen(5174, '0.0.0.0');

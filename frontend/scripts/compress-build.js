// Writes .gz and .br next to every text asset in build/, so nginx can serve
// them as they are (gzip_static / brotli_static) instead of the full files.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BUILD = path.join(__dirname, '..', 'build');
const TEXT = /\.(js|css|html|svg|json|txt|map|ico)$/;

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

let before = 0;
let after = 0;
for (const file of walk(BUILD)) {
  if (!TEXT.test(file) || file.includes(`${path.sep}tinymce${path.sep}`)) continue;
  const data = fs.readFileSync(file);
  if (data.length < 1024) continue;
  const br = zlib.brotliCompressSync(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
  fs.writeFileSync(`${file}.gz`, zlib.gzipSync(data, { level: 9 }));
  fs.writeFileSync(`${file}.br`, br);
  before += data.length;
  after += br.length;
}
console.log(`Compressed build: ${(before / 1e6).toFixed(1)} MB -> ${(after / 1e6).toFixed(1)} MB with brotli`);

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
export async function initialize(tool) {
  const assets = {
    '/pdf-lib.js': 'node_modules/pdf-lib/dist/pdf-lib.min.js',
    '/ranges.js': 'lib/ranges.mjs',
  };
  for (const part of ['pdf', 'pdf.worker', 'pdf.renderer'])
    assets['/' + part + '.mjs'] = 'node_modules/pdfjs-dist/build/' + part + '.min.mjs';
  for (const dir of ['cmaps', 'standard_fonts']) {
    const base = 'node_modules/pdfjs-dist/' + dir;
    for (const name of await readdir(join(tool.dir, base), { withFileTypes: true })) {
      if (name.isFile() && /^[a-zA-Z0-9_.-]+\.(?:bcmap|pfb|ttf)$/i.test(name.name))
        assets['/' + dir + '/' + name.name] = base + '/' + name.name;
    }
  }
  return { assets };
}

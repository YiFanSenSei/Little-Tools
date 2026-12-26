// Encode a recording made by the synthetic desktop test. No screen or user-profile access.
import { readFile, writeFile, mkdir, lstat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, render, gif } from './animation.mjs';

const fixture = process.argv[2];
if (!/^tool-hub-[A-Za-z0-9]{6}$/.test(fixture)) throw Error('Pass the fixture ID printed by the --demo test');
const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = path.join(root, 'tools/desktop-assistant/.runtime/app/data/tests', fixture, 'demo');
const target = path.join(root, 'release/roles');
await mkdir(target, { recursive: true });
const expected = ['library', 'selection', 'organize', 'saved', 'route', 'shelf', 'pick', 'result'];
const frames = JSON.parse(await readFile(path.join(dir, 'frames.json'), 'utf8'));
if (frames.length !== expected.length) throw Error('Incomplete workflow');
const width = 1015,
  height = 721;
const animation = gif(width, height, false);
for (const [index, { file, delay }] of frames.entries()) {
  if (file !== expected[index] + '.png' || !Number.isInteger(delay) || delay < 200 || delay > 5000)
    throw Error('Unexpected demo frame');
  const input = path.join(dir, file);
  if (!(await lstat(input)).isFile()) throw Error('Use original demo frames');
  const image = decode(await readFile(input));
  if (Math.abs(image.width / image.height - width / height) > 0.01) throw Error('Unexpected aspect ratio');
  const pixels = render(image, width, height);
  const colors = new Set();
  for (let i = 0; i < pixels.length; i += 100) colors.add(pixels[i]);
  if (colors.size < 16) throw Error('Empty demo frame');
  animation.frame(pixels, delay);
}
const bytes = animation.finish();
await writeFile(path.join(target, 'workflow.gif'), bytes);
console.log(
  'Verified ' +
    frames.length +
    ' synthetic frames, ' +
    bytes.length +
    ' bytes. Review them before publishing.'
);

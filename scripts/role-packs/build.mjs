import { createHash } from 'node:crypto';
import { readFile, mkdir, mkdtemp, writeFile, lstat, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { gif, sprite, decode } from './animation.mjs';
import { zip } from '../../tools/github-radar/scripts/zip.mjs';
import { PET_PRESETS } from '../../tools/desktop-assistant/overlay/electron/pet-presets.mjs';
import { sheets, timeline } from '../../tools/desktop-assistant/overlay/src/components/portrait-motion.mjs';
import { importPack, readPack, packFrame } from '../../tools/desktop-assistant/overlay/electron/pet-pack.mjs';

const base = fileURLToPath(new URL('../../tools/desktop-assistant/', import.meta.url));
const approved = JSON.parse(await readFile(path.join(base, 'binary-assets.json'), 'utf8'));
const output = fileURLToPath(new URL('../../release/roles/', import.meta.url));
const digest = data => createHash('sha256').update(data).digest('hex');
const classic = [
  'idle',
  'blink',
  'look',
  'drag',
  'pat',
  'wave',
  'feed',
  'play',
  'sleep',
  'wake',
  'stretch',
  'happy',
];
const actions = [...classic, 'walk', 'highfive', 'clap', 'heart', 'peek', 'found', 'toss', 'caught', 'skip'];
const roles = PET_PRESETS.filter(p => p.kind === 'portrait');
const preview = [];
const checksums = [];
const size = 300,
  thumb = 208;
await mkdir(output, { recursive: true });
if ((await lstat(output)).isSymbolicLink()) throw Error('Use a local release folder');

function sequence(id, action, clothes) {
  const snow = clothes === 'snow';
  if (action === 'blink')
    return snow
      ? [
          [62, 90],
          [63, 100],
          [62, 70],
          [60, 170],
        ]
      : [
          [2, 60],
          [3, 100],
          [2, 60],
          [0, 180],
        ];
  if (action === 'look')
    return snow
      ? [
          [61, 430],
          [60, 500],
          [61, 540],
        ]
      : [
          [36, 830],
          [0, 440],
          [37, 830],
          [0, 600],
        ];
  if (action === 'happy') action = 'signature';
  return timeline(id, action, 0, { clothes }).frames;
}

async function validate(folder, files) {
  await mkdir(folder, { recursive: true });
  for (const { name, data } of files) await writeFile(path.join(folder, name), data, { flag: 'wx' });
  const storage = path.join(folder, 'profiles');
  const old = await importPack(storage, path.join(folder, 'legacy.json'));
  if (Object.keys(old.frames).length !== classic.length) throw Error('Legacy manifest incomplete');
  const key = (await importPack(storage, path.join(folder, 'pet.json'))).key;
  const loaded = await readPack(storage, key);
  for (const action of actions) {
    const result = await packFrame(storage, loaded, action);
    const original = files.find(f => f.name === action + '.gif').data;
    if (result !== 'data:image/gif;base64,' + original.toString('base64'))
      throw Error('Import failed: ' + action);
  }
}

for (const { id, name } of roles) {
  const sources = await Promise.all(
    sheets.map(async sheet => {
      const file = 'overlay/src/assets/pets/' + id + '/' + sheet + '.png';
      const asset = approved.find(row => row.path === file);
      const bytes = await readFile(path.join(base, file));
      if (!asset || asset.sha256 !== digest(bytes)) throw Error('Unexpected source image: ' + file);
      return decode(bytes);
    })
  );
  const makeFrame = sprite(id, sources, size);
  const small = sprite(id, sources, thumb);
  const clips = [
    [
      [0, 750],
      [2, 90],
      [3, 100],
      [2, 90],
    ],
    sequence(id, 'happy', 'base'),
    [
      [48, 680],
      [49, 320],
      [50, 500],
      [51, 250],
      [48, 400],
    ],
    [
      [54, 210],
      [55, 170],
      [54, 240],
      [55, 150],
      [56, 200],
      [57, 320],
      [58, 480],
    ],
    [
      [60, 650],
      [61, 320],
      [62, 100],
      [63, 160],
      [62, 80],
    ],
    sequence(id, 'happy', 'snow'),
    [
      [60, 440],
      [61, 300],
    ],
  ];
  preview.push(clips.map(clip => clip.map(([cel, delay]) => [small(cel), delay])));
  const entries = [];
  const scratch = await mkdtemp(path.join(output, '.check-'));
  try {
    for (const variant of ['base', 'snow']) {
      const frames = {},
        files = [];
      for (const action of actions) {
        const animation = gif(size, size);
        for (const [cel, delay] of sequence(id, action, variant)) animation.frame(makeFrame(cel), delay);
        frames[action] = action + '.gif';
        files.push({ name: frames[action], data: animation.finish() });
      }
      const manifest = { version: 1, name: name + (variant === 'snow' ? ' · 冬装' : ' · 常服'), frames };
      const compatible = { ...manifest, frames: Object.fromEntries(classic.map(key => [key, frames[key]])) };
      files.push({ name: 'legacy.json', data: Buffer.from(JSON.stringify(compatible, null, 2) + '\n') });
      files.push({ name: 'pet.json', data: Buffer.from(JSON.stringify(manifest, null, 2) + '\n') });
      await validate(path.join(scratch, variant), files);
      for (const f of files) entries.push({ name: variant + '/' + f.name, data: f.data });
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  const note =
    name +
    '\n\n' +
    '先解压，再在桌面助手的角色包导入框中选择 base/pet.json 或 snow/pet.json。\n' +
    '每套含 21 个 GIF 动作。1.0 及更早版本请导入同一目录中的 legacy.json（12 个动作）。自动换装和双宠请使用内置角色。\n' +
    'Unzip and import either base/pet.json or snow/pet.json in Desktop Assistant. Each contains 21 GIF actions. For 1.0 and earlier import legacy.json instead (12 actions).\n' +
    'Use the built-in version for advanced interactions. The MIT code license does not apply to these illustrations.\n' +
    '这些角色素材由参考设定图生成，供桌宠显示与互动。代码的 MIT 许可不包含美术素材。\n' +
    'https://github.com/YiFanSenSei/Little-Tools/tree/main/tools/desktop-assistant\n';
  entries.push({ name: 'README.txt', data: Buffer.from(note) });
  const bytes = zip(entries);
  const file = 'desktop-pet-' + id + '.zip';
  await writeFile(path.join(output, file), bytes);
  checksums.push(digest(bytes) + '  ' + file);
  console.log(file, bytes.length, 'bytes, 4 imports and 42 actions verified');
}

// Synchronise the starts of gestures without changing their relative timing.
const demo = gif(thumb * roles.length, thumb);
for (let i = 0; i < preview[0].length; i++) {
  const tracks = preview.map(track => track[i]);
  const duration = Math.max(...tracks.map(t => t.reduce((n, [, ms]) => n + ms, 0)));
  const boundaries = new Set([0, duration]);
  for (const track of tracks) {
    let t = 0;
    for (const [, ms] of track.slice(0, -1)) boundaries.add(Math.round((t += ms) / 50) * 50);
  }
  const times = [...boundaries].sort((a, b) => a - b);
  for (let j = 0; j < times.length - 1; j++) {
    const row = new Uint8Array(thumb * thumb * 4 * tracks.length);
    tracks.forEach((track, index) => {
      let t = 0;
      const frame = (track.find(([, ms]) => Math.round((t += ms) / 50) * 50 > times[j]) || track.at(-1))[0];
      for (let y = 0; y < thumb; y++)
        row.set(frame.subarray(y * thumb * 4, (y + 1) * thumb * 4), (y * tracks.length + index) * thumb * 4);
    });
    demo.frame(row, times[j + 1] - times[j]);
  }
}
await writeFile(path.join(output, 'companions.gif'), demo.finish());
await writeFile(path.join(output, 'SHA256SUMS.txt'), checksums.join('\n') + '\n');

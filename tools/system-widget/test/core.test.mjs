import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, mkdtemp, writeFile, readFile, readdir, rm, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
async function workspace(t) {
  const root = fileURLToPath(new URL('../data/tests/', import.meta.url));
  await mkdir(root, { recursive: true });
  const temp = await mkdtemp(path.join(root, 'case-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  return temp;
}
import { bandwidth, cpuCounters, utilization } from '../lib/metrics.mjs';
test('CPU percentages use deltas, network resets and unavailable counters handled', () => {
  const a = cpuCounters([{ times: { user: 30, idle: 20 } }]),
    b = cpuCounters([{ times: { user: 40, idle: 50 } }]);
  assert.equal(utilization(a, b), 25);
  assert.equal(utilization(a, a), null);
  assert.deepEqual(bandwidth({ rx: 0, tx: 1000 }, { rx: 500, tx: 20 }, 2000), { down: 250, up: 0 });
  assert.deepEqual(bandwidth(null, null, 10), { down: null, up: null });
});

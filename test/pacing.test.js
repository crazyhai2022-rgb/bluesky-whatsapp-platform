import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bsa-pace-'));
const pacing = await import('../server/lib/pacing.js');

test('auto pacing follows the Meta limit and switches off once warmed up', () => {
  assert.deepEqual(pick(pacing.resolve({ messaging_limit: 'TIER_250' })), { on: true, batch: 50, delay: 180 });
  assert.deepEqual(pick(pacing.resolve({ messaging_limit: 'TIER_1K' })), { on: true, batch: 100, delay: 120 });
  assert.deepEqual(pick(pacing.resolve({ messaging_limit: null })), { on: true, batch: 50, delay: 180 }); // unknown = new number
  assert.equal(pacing.resolve({ messaging_limit: 'TIER_10K' }).on, false);
  assert.equal(pacing.resolve({ messaging_limit: 'TIER_10K' }).reason, 'warmed');
  assert.equal(pacing.resolve({ messaging_limit: 'TIER_10K', pace_off_tier: 'NEVER' }).on, true);
  assert.equal(pacing.resolve({ messaging_limit: 'TIER_250', pace_mode: 'off' }).on, false);
});

test('custom batch: sends the batch, then holds until the pause is over', () => {
  const cfg = { messaging_limit: 'TIER_1K', pace_mode: 'custom', pace_batch: 3, pace_delay: 60 };
  const go = [1, 2, 3, 4, 5].map(() => pacing.gate(901, cfg));
  assert.deepEqual(go, [true, true, true, false, false]);
  assert.ok(pacing.heldProjects().includes(901));
  assert.equal(pacing.info(901, cfg).waiting, 'batch');
  assert.equal(pacing.gate(902, cfg), true); // another project is not affected
  assert.equal(pacing.gate(903, { messaging_limit: 'TIER_10K' }), true); // off: never blocks
});

const pick = (r) => ({ on: r.on, batch: r.batch, delay: r.delay });

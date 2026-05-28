import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { getChannelSize } from '../size';

test('micro below 10k', () => {
  assert.equal(getChannelSize(0), 'micro');
  assert.equal(getChannelSize(9999), 'micro');
});

test('mid from 10k to just under 50k', () => {
  assert.equal(getChannelSize(10000), 'mid');
  assert.equal(getChannelSize(49999), 'mid');
});

test('large at 50k and above', () => {
  assert.equal(getChannelSize(50000), 'large');
  assert.equal(getChannelSize(2_000_000), 'large');
});

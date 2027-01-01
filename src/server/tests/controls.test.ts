import assert from 'node:assert/strict';
import test from 'node:test';
import { checkControl, PRIVATE_KINDS } from '../../lib/controls';

test('only a closed box of the right size brings both phones together', () => {
  const box = 'MgYzz8dCJ8ik3Emapi0PwlHAFKfOyN2Tppz2cDoaWxvLXEXzuZRAM7X8N+79gv9vWts=';
  const device = '0123456789abcdef';
  assert.deepEqual(checkControl('direct_meet', { device, box, more: 1 } as never), { ok: true, args: { device, box } });
  for (const bad of [{}, { device }, { box }, { device: 'x', box }, { device: device.toUpperCase(), box }, { device, box: box + 'A' }, { device, box: 5 }]) {
    assert.equal(checkControl('direct_meet', bad as never).ok, false);
  }
  assert.ok(PRIVATE_KINDS.includes('direct_meet'));
});

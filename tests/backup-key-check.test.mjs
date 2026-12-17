import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { keysMatch, publicKeyFingerprint } from '../scripts/backup-key-check.mjs';

test('backup key fingerprints identify the corresponding private key', () => {
  const first = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const second = generateKeyPairSync('rsa', { modulusLength: 2048 });
  assert.equal(keysMatch(first.publicKey, first.privateKey), true);
  assert.equal(keysMatch(first.publicKey, second.privateKey), false);
  assert.notEqual(publicKeyFingerprint(first.publicKey), publicKeyFingerprint(second.publicKey));
});

import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function publicKeyFingerprint(key) {
  const publicKey = key?.type === 'public' ? key : createPublicKey(key);
  return createHash('sha256')
    .update(publicKey.export({ format: 'der', type: 'spki' }))
    .digest('hex');
}

export function keysMatch(publicKey, privateKey) {
  const privateObject = privateKey?.type === 'private' ? privateKey : createPrivateKey(privateKey);
  return publicKeyFingerprint(publicKey) === publicKeyFingerprint(createPublicKey(privateObject));
}

async function main() {
  const committedKey = await readFile(new URL('../security/backup-public.pem', import.meta.url), 'utf8');
  const committedFingerprint = publicKeyFingerprint(committedKey);
  const mode = process.argv[2];

  if (mode === 'workflow') {
    if (!process.env.SECURITY_BACKUP_PUBLIC_KEY) throw Error('Backup public key variable is missing');
    const configuredFingerprint = publicKeyFingerprint(process.env.SECURITY_BACKUP_PUBLIC_KEY);
    console.log(`Committed backup public key SHA-256: ${committedFingerprint}`);
    console.log(`Configured backup public key SHA-256: ${configuredFingerprint}`);
    if (configuredFingerprint !== committedFingerprint) throw Error('Backup public key mismatch; export blocked');
    console.log('Backup public key matches the configured workflow variable.');
    return;
  }

  if (mode === 'pair') {
    const privateKeyPath = process.env.SECURITY_BACKUP_PRIVATE_KEY_FILE;
    if (!privateKeyPath) throw Error('Private key file path is missing');
    const publicKey = process.argv[3] ? await readFile(process.argv[3], 'utf8') : committedKey;
    const privateKey = await readFile(privateKeyPath, 'utf8');
    if (!keysMatch(publicKey, privateKey)) throw Error('Private key does not match the selected backup public key');
    console.log(`Backup key pair matches. Public key SHA-256: ${publicKeyFingerprint(publicKey)}`);
    return;
  }

  throw Error('Usage: backup-key-check.mjs workflow | pair [public-key-file]');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : 'Backup key verification failed');
    process.exitCode = 1;
  });
}

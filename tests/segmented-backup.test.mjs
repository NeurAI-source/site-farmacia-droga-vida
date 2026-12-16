import test from 'node:test';
import assert from 'node:assert/strict';
import { constants, createCipheriv, createDecipheriv, createHash, createHmac, generateKeyPairSync, privateDecrypt, randomBytes } from 'node:crypto';
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createSegmentedBackup, recoverSegmentedBackup, verifyCiphertext } from '../scripts/segmented-backup.mjs';
import { TABLES, encryptBackup } from '../scripts/backup.mjs';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const newlyProtectedTables = ['trier_discount_sync_state', 'trier_price_runs', 'trier_price_observations'];

async function openV4Archive(archive) {
  const header = JSON.parse(await readFile(join(archive, 'header.json'), 'utf8'));
  const key = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(header.wrappedKey, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(header.manifest.iv, 'base64'));
  decipher.setAAD(Buffer.from('droga-vida-backup-v4:manifest.enc'));
  decipher.setAuthTag(Buffer.from(header.manifest.tag, 'base64'));
  const encrypted = await readFile(join(archive, 'manifest.enc'));
  const manifest = JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8'));
  return { header, key, manifest };
}

test('operational checkpoint and Trier price history are included; temporary tables are excluded', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dv-backup-coverage-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const samples = {
    trier_discount_sync_state: { id: 1, cursor_code: 'synthetic' },
    trier_price_runs: { id: 'synthetic-run', status: 'complete' },
    trier_price_observations: { run_id: 'synthetic-run', source: 'product', offer_key: 'synthetic' }
  };
  const methods = [];
  const fetcher = async (input, options) => {
    const url = new URL(input);
    methods.push(options.method || 'GET');
    if (url.pathname.startsWith('/rest/v1/')) {
      const name = url.pathname.split('/').at(-1), rows = samples[name] ? [samples[name]] : [];
      return new Response(JSON.stringify(rows), { headers: { 'content-range': rows.length ? '0-0/1' : '*/0' } });
    }
    return new Response('[]');
  };
  const archive = join(root, 'archive'), output = join(root, 'recovered');
  await createSegmentedBackup({ url: 'https://example.supabase.co', serviceKey: 'synthetic-key', publicKey, output: archive, fetcher });
  const { header, key, manifest } = await openV4Archive(archive);
  key.fill(0);
  for (const name of newlyProtectedTables) assert.equal(manifest.tables.find(table => table.name === name).count, 1);
  for (const name of ['security_request_quotas', 'trier_registration_cache', 'trier_provider_lock']) assert.equal(TABLES[name], undefined);
  assert.equal(manifest.totalRows, 3);
  assert.equal(JSON.stringify(header).includes('synthetic'), false);
  assert.equal((await readFile(join(archive, 'manifest.enc'))).includes(Buffer.from('synthetic')), false);
  assert.ok(methods.every(method => method === 'GET' || method === 'POST'));
  await recoverSegmentedBackup({ input: archive, output, privateKey });
  for (const name of newlyProtectedTables) assert.deepEqual(JSON.parse(await readFile(join(output, 'tables', `${name}.ndjson`), 'utf8')), samples[name]);
});

test('986735 audit rows, all pages and images survive encrypted backup and isolated recovery', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dv-backup-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const total = 986735;
  const calls = { auditPages: 0, imageDownloads: 0 };
  const image = Buffer.from('synthetic-private-image-bytes');
  const fetcher = async (input, options) => {
    const url = new URL(input);
    if (url.pathname.startsWith('/rest/v1/')) {
      const table = url.pathname.split('/').at(-1);
      if (table !== 'trier_inventory_audit') return new Response('[]', { headers: { 'content-range': '*/0' } });
      if (url.searchParams.get('select') === 'id') return new Response(JSON.stringify([{ id: total }]), { headers: { 'content-range': `0-0/${total}` } });
      calls.auditPages++;
      const lower = url.searchParams.getAll('id').find(value => value.startsWith('gt.'));
      const start = lower ? Number(lower.slice(3)) + 1 : 1;
      const end = Math.min(start + 999, total);
      const rows = Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => ({ id: start + index, product_id: 'synthetic', quantity: index % 7 }));
      return new Response(JSON.stringify(rows), { headers: { 'content-range': `0-${rows.length - 1}/${total}` } });
    }
    if (url.pathname.startsWith('/storage/v1/object/list/')) {
      const bucket = url.pathname.split('/').at(-1);
      const body = JSON.parse(options.body);
      const entries = bucket === 'product-images' && body.offset === 0 ? [{ name: 'sample.png', id: 'object-1', metadata: { size: image.length, mimetype: 'image/png' } }] : [];
      return new Response(JSON.stringify(entries));
    }
    if (url.pathname === '/storage/v1/object/authenticated/product-images/sample.png') { calls.imageDownloads++; return new Response(image); }
    throw Error('Unexpected mock request');
  };
  const archive = join(root, 'backup.enc');
  const result = await createSegmentedBackup({ url: 'https://example.supabase.co', serviceKey: 'synthetic-key', publicKey, output: archive, fetcher });
  assert.equal(result.rows, total);
  assert.equal(result.objects, 1);
  assert.equal(calls.auditPages, Math.ceil(total / 1000));
  assert.equal(calls.imageDownloads, 1);
  const { manifest, key } = await openV4Archive(archive);
  key.fill(0);
  assert.equal(manifest.tables.find(table => table.name === 'trier_inventory_audit').count, total);
  assert.equal(manifest.totalRows, total);
  assert.equal(manifest.storage[0].plain.sha256.length, 64);
  assert.equal(manifest.storage[0].encrypted.sha256.length, 64);
  assert.equal((await readdir(archive)).length, result.segments + 2);
  assert.equal((await verifyCiphertext(archive)).segments, result.segments);
  await recoverSegmentedBackup({ input: archive, privateKey, verifyOnly: true });
  const output = join(root, 'recovered');
  await recoverSegmentedBackup({ input: archive, output, privateKey });
  const rows = (await readFile(join(output, 'tables', 'trier_inventory_audit.ndjson'), 'utf8')).trim().split('\n');
  assert.equal(rows.length, total);
  assert.deepEqual(JSON.parse(rows[0]), { id: 1, product_id: 'synthetic', quantity: 0 });
  assert.equal(JSON.parse(rows.at(-1)).id, total);
  assert.deepEqual(await readFile(join(output, 'storage', '00000001.bin')), image);
  const segment = manifest.tables.find(table => table.name === 'trier_inventory_audit').segments[0];
  const file = join(archive, segment.file);
  const ciphertext = await readFile(file);
  ciphertext[0] ^= 1;
  await writeFile(file, ciphertext);
  await assert.rejects(verifyCiphertext(archive));
  await assert.rejects(recoverSegmentedBackup({ input: archive, privateKey, verifyOnly: true }));
});

test('manifest tampering and incomplete tables are rejected', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dv-backup-manifest-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fetcher = async input => new URL(input).pathname.startsWith('/rest/v1/') ? new Response('[]', { headers: { 'content-range': '*/0' } }) : new Response('[]');
  const archive = join(root, 'archive');
  await createSegmentedBackup({ url: 'https://example.supabase.co', serviceKey: 'synthetic-key', publicKey, output: archive, fetcher });
  const file = join(archive, 'manifest.enc');
  const original = await readFile(file);
  const keyFile = join(root, 'key.pem');
  await writeFile(keyFile, privateKey);
  const verify = spawnSync(process.execPath, ['scripts/backup.mjs', 'verify', archive], { cwd: new URL('..', import.meta.url), env: { ...process.env, SECURITY_BACKUP_PRIVATE_KEY_FILE: keyFile }, encoding: 'utf8' });
  assert.equal(verify.status, 0, verify.stderr);
  const ciphertextCheck = spawnSync(process.execPath, ['scripts/backup.mjs', 'verify-ciphertext', archive], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  assert.equal(ciphertextCheck.status, 0, ciphertextCheck.stderr);
  const corrupted = Buffer.from(original); corrupted[0] ^= 1;
  await writeFile(file, corrupted);
  await assert.rejects(verifyCiphertext(archive), /integrity/);
  await assert.rejects(recoverSegmentedBackup({ input: archive, privateKey, verifyOnly: true }), /integrity/);
  await writeFile(file, original);
  const { header, key, manifest } = await openV4Archive(archive);
  manifest.tables.pop();
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('droga-vida-backup-v4:manifest.enc'));
  const incomplete = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(manifest))), cipher.final()]);
  header.manifest = { file: 'manifest.enc', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), bytes: incomplete.length, sha256: createHash('sha256').update(incomplete).digest('hex') };
  await writeFile(file, incomplete);
  await writeFile(join(archive, 'header.json'), JSON.stringify(header));
  key.fill(0);
  await assert.rejects(recoverSegmentedBackup({ input: archive, privateKey, verifyOnly: true }), /Incomplete/);
});

test('a changed row count fails without leaving an apparently complete archive', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dv-backup-incomplete-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const archive = join(root, 'archive');
  const fetcher = async input => new URL(input).pathname === '/rest/v1/team_members'
    ? new Response(JSON.stringify([{ user_id: 'synthetic-1' }]), { headers: { 'content-range': '0-0/2' } })
    : new Response('[]', { headers: { 'content-range': '*/0' } });
  await assert.rejects(createSegmentedBackup({ url: 'https://example.supabase.co', serviceKey: 'synthetic-key', publicKey, output: archive, fetcher }), /Row count changed/);
  await assert.rejects(access(archive));
  assert.deepEqual(await readdir(root), []);
});

test('a storage object larger than the old 128 MiB limit is streamed and verified', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dv-backup-large-media-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const size = 129 * 1024 * 1024;
  const fetcher = async (input, options) => {
    const url = new URL(input);
    if (url.pathname.startsWith('/rest/v1/')) return new Response('[]', { headers: { 'content-range': '*/0' } });
    if (url.pathname.startsWith('/storage/v1/object/list/')) {
      const entries = url.pathname.endsWith('/product-images') && JSON.parse(options.body).offset === 0
        ? [{ name: 'large.bin', id: 'synthetic-object', metadata: { size, mimetype: 'application/octet-stream' } }] : [];
      return new Response(JSON.stringify(entries));
    }
    if (url.pathname.endsWith('/product-images/large.bin')) {
      let sent = 0;
      return new Response(new ReadableStream({ pull(controller) {
        if (sent === size) { controller.close(); return; }
        const chunkSize = Math.min(1024 * 1024, size - sent);
        controller.enqueue(Buffer.alloc(chunkSize, sent / (1024 * 1024) % 251));
        sent += chunkSize;
      } }));
    }
    throw Error('Unexpected mock request');
  };
  const archive = join(root, 'archive');
  const result = await createSegmentedBackup({ url: 'https://example.supabase.co', serviceKey: 'synthetic-key', publicKey, output: archive, fetcher });
  assert.equal(result.objects, 1);
  const { manifest, key } = await openV4Archive(archive);
  key.fill(0);
  assert.equal(manifest.storage[0].plain.bytes, size);
  assert.equal((await stat(join(archive, manifest.storage[0].file))).size, size);
  await recoverSegmentedBackup({ input: archive, privateKey, verifyOnly: true });
});

test('v3 segmented archives from badd04c remain recoverable', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dv-backup-v3-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fetcher = async input => {
    const path = new URL(input).pathname;
    if (path === '/rest/v1/team_members') return new Response(JSON.stringify([{ user_id: 'synthetic-user' }]), { headers: { 'content-range': '0-0/1' } });
    if (path.startsWith('/rest/v1/')) return new Response('[]', { headers: { 'content-range': '*/0' } });
    return new Response('[]');
  };
  const current = join(root, 'current'), old = join(root, 'old-v3');
  await createSegmentedBackup({ url: 'https://example.supabase.co', serviceKey: 'synthetic-key', publicKey, output: current, fetcher });
  const { header, key, manifest } = await openV4Archive(current);
  manifest.version = 3;
  manifest.tables = manifest.tables.filter(table => !['trier_discount_sync_state', 'trier_price_runs', 'trier_price_observations'].includes(table.name));
  manifest.wrappedKey = header.wrappedKey;
  manifest.mac = createHmac('sha256', key).update(JSON.stringify(manifest)).digest('hex');
  key.fill(0);
  await mkdir(old);
  await writeFile(join(old, 'manifest.json'), JSON.stringify(manifest));
  for (const segment of manifest.tables.flatMap(table => table.segments)) await copyFile(join(current, segment.file), join(old, segment.file));
  assert.deepEqual(await recoverSegmentedBackup({ input: old, privateKey, verifyOnly: true }), { rows: 1, objects: 0 });
});

test('legacy single-file encrypted backups still restore through the CLI', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dv-backup-legacy-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const tables = Object.fromEntries(Object.keys(TABLES).map(name => [name, []]));
  tables.products = [{ id: 'synthetic-product' }];
  const source = join(root, 'legacy.enc'), keyFile = join(root, 'key.pem'), output = join(root, 'legacy.json');
  await writeFile(source, encryptBackup({ version: 1, kind: 'application-data', createdAt: new Date().toISOString(), tables, storage: [] }, publicKey));
  await writeFile(keyFile, privateKey);
  const result = spawnSync(process.execPath, ['scripts/backup.mjs', 'restore', source, output], { cwd: new URL('..', import.meta.url), env: { ...process.env, SECURITY_BACKUP_PRIVATE_KEY_FILE: keyFile }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(await readFile(output, 'utf8')).tables.products, tables.products);
});

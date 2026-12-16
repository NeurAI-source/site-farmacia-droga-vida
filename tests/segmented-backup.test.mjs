import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile, access, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createSegmentedBackup, recoverSegmentedBackup } from '../scripts/segmented-backup.mjs';
import { TABLES, encryptBackup } from '../scripts/backup.mjs';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });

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
  const manifest = JSON.parse(await readFile(join(archive, 'manifest.json'), 'utf8'));
  assert.equal(manifest.tables.find(table => table.name === 'trier_inventory_audit').count, total);
  assert.equal(manifest.totalRows, total);
  assert.equal(manifest.storage[0].plain.sha256.length, 64);
  assert.equal(manifest.storage[0].encrypted.sha256.length, 64);
  assert.equal((await readdir(archive)).length, result.segments + 1);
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
  await assert.rejects(recoverSegmentedBackup({ input: archive, privateKey, verifyOnly: true }));
});

test('manifest tampering and incomplete tables are rejected', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dv-backup-manifest-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fetcher = async input => new URL(input).pathname.startsWith('/rest/v1/') ? new Response('[]', { headers: { 'content-range': '*/0' } }) : new Response('[]');
  const archive = join(root, 'archive');
  await createSegmentedBackup({ url: 'https://example.supabase.co', serviceKey: 'synthetic-key', publicKey, output: archive, fetcher });
  const file = join(archive, 'manifest.json');
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  const keyFile = join(root, 'key.pem');
  await writeFile(keyFile, privateKey);
  const verify = spawnSync(process.execPath, ['scripts/backup.mjs', 'verify', archive], { cwd: new URL('..', import.meta.url), env: { ...process.env, SECURITY_BACKUP_PRIVATE_KEY_FILE: keyFile }, encoding: 'utf8' });
  assert.equal(verify.status, 0, verify.stderr);
  manifest.createdAt = new Date(Date.parse(manifest.createdAt) + 1000).toISOString();
  await writeFile(file, JSON.stringify(manifest));
  await assert.rejects(recoverSegmentedBackup({ input: archive, privateKey, verifyOnly: true }), /authentication/);
  manifest.totalRows++;
  await writeFile(file, JSON.stringify(manifest));
  await assert.rejects(recoverSegmentedBackup({ input: archive, privateKey, verifyOnly: true }));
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
  const manifest = JSON.parse(await readFile(join(archive, 'manifest.json'), 'utf8'));
  assert.equal(manifest.storage[0].plain.bytes, size);
  assert.equal((await stat(join(archive, manifest.storage[0].file))).size, size);
  await recoverSegmentedBackup({ input: archive, privateKey, verifyOnly: true });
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

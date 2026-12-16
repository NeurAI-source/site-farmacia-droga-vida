import { createReadStream, createWriteStream } from 'node:fs';
import { appendFile, lstat, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable, Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { constants, createCipheriv, createDecipheriv, createHash, createHmac, createPublicKey, privateDecrypt, publicEncrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { TABLES, BUCKETS } from './backup.mjs';

const PAGE = 1000;
const MAX_PAGE_BYTES = 16 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024 * 1024;
const digest = value => createHash('sha256').update(value).digest('hex');
const safePath = path => typeof path === 'string' && path.length > 0 && path.length <= 1024 && !path.includes('\\') && !/[\x00-\x1f]/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..');
const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const validCount = value => Number.isSafeInteger(value) && value >= 0;
const credentialPattern = /sb_secret_[A-Za-z0-9_-]+|-----BEGIN (?:RSA )?PRIVATE KEY-----/;

function trackedHash() {
  const hash = createHash('sha256');
  let bytes = 0;
  return { stream: new Transform({ transform(chunk, _encoding, callback) { bytes += chunk.length; hash.update(chunk); callback(null, chunk); } }), result: () => ({ bytes, sha256: hash.digest('hex') }) };
}

function decode(value) {
  if (typeof value !== 'string' || value.length % 4 || /[^A-Za-z0-9+/=]/.test(value)) throw Error('Invalid archive key encoding');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) throw Error('Invalid archive key encoding');
  return bytes;
}

function checkKey(publicKey) {
  const key = publicKey?.type === 'public' ? publicKey : createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 2048) throw Error('Backup requires an RSA public key of at least 2048 bits');
  return key;
}

async function fetchResponse(base, serviceKey, fetcher, path, options = {}, resource = 'storage', count = false) {
  let response;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      response = await fetcher(new URL(path, base), {
        ...options,
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json', ...(count ? { Prefer: 'count=exact' } : {}) },
        redirect: 'error', signal: AbortSignal.timeout(resource === 'storage' ? 600000 : 60000)
      });
    } catch {
      if (attempt === 2) throw Error(`Backup unavailable: ${resource}`);
    }
    if (response?.ok) return response;
    if (response && ![429, 500, 502, 503, 504].includes(response.status)) throw Error(`Backup HTTP ${response.status}: ${resource}`);
    if (attempt === 2) throw Error(`Backup HTTP ${response?.status || 0}: ${resource}`);
    await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
  }
}

async function jsonPage(response, resource, serviceKey) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of Readable.fromWeb(response.body)) {
    bytes += chunk.length;
    if (bytes > MAX_PAGE_BYTES) throw Error(`Backup page exceeds 16 MiB: ${resource}`);
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (text.includes(serviceKey) || credentialPattern.test(text)) throw Error(`Credential material detected: ${resource}`);
  let page;
  try { page = JSON.parse(text); } catch { throw Error(`Invalid backup response: ${resource}`); }
  if (!Array.isArray(page) || page.length > PAGE) throw Error(`Invalid backup page: ${resource}`);
  return page;
}

function exactCount(response, resource) {
  const range = response.headers.get('content-range');
  const match = range?.match(/\/(\d+)$/);
  if (!match || !validCount(Number(match[1]))) throw Error(`Missing exact row count: ${resource}`);
  return Number(match[1]);
}

async function writeSegment(directory, index, source, key, details) {
  const file = `segment-${String(index).padStart(8, '0')}.bin`;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`droga-vida-backup-v3:${file}`));
  const plain = trackedHash(), encrypted = trackedHash();
  await pipeline(source, plain.stream, cipher, encrypted.stream, createWriteStream(join(directory, file), { flags: 'wx', mode: 0o600 }));
  return { ...details, file, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), plain: plain.result(), encrypted: encrypted.result() };
}

function validateManifest(value) {
  if (![3, 4].includes(value?.version) || value.kind !== 'segmented-application-backup' || !Number.isFinite(Date.parse(value.createdAt)) || !Array.isArray(value.tables) || !Array.isArray(value.storage) || !validCount(value.totalRows) || !validCount(value.totalObjects) || (value.version === 3 && (!validHash(value.mac) || typeof value.wrappedKey !== 'string'))) throw Error('Invalid backup manifest');
  // The three later tables are optional only when reading an older v3 archive.
  const optional = new Set(['trier_discount_sync_state', 'trier_price_runs', 'trier_price_observations']);
  const expected = Object.keys(TABLES), names = value.tables.map(table => table.name);
  if (names.some(name => !expected.includes(name)) || names.join() !== expected.filter(name => names.includes(name)).join() || (value.version === 4 && names.join() !== expected.join()) || names.filter(name => !optional.has(name)).join() !== expected.filter(name => !optional.has(name)).join() || value.storage.length !== value.totalObjects) throw Error('Incomplete backup manifest');
  const files = new Set();
  const objects = new Set();
  let totalRows = 0;
  const check = segment => {
    if (!/^segment-\d{8}\.bin$/.test(segment.file) || files.has(segment.file) || !validHash(segment.plain?.sha256) || !validHash(segment.encrypted?.sha256) || !validCount(segment.plain?.bytes) || !validCount(segment.encrypted?.bytes) || decode(segment.iv).length !== 12 || decode(segment.tag).length !== 16) throw Error('Invalid backup segment');
    files.add(segment.file);
  };
  for (const table of value.tables) {
    if (!validCount(table.count) || !Array.isArray(table.segments)) throw Error('Invalid table manifest');
    let rows = 0;
    for (const segment of table.segments) { check(segment); if (!validCount(segment.records) || segment.records < 1 || segment.records > PAGE) throw Error('Invalid table segment'); rows += segment.records; }
    if (rows !== table.count) throw Error('Table count mismatch');
    totalRows += rows;
  }
  for (const object of value.storage) {
    check(object);
    if (!BUCKETS.includes(object.bucket) || !safePath(object.path) || typeof object.contentType !== 'string' || objects.has(`${object.bucket}/${object.path}`)) throw Error('Invalid storage manifest');
    objects.add(`${object.bucket}/${object.path}`);
  }
  if (totalRows !== value.totalRows) throw Error('Total row count mismatch');
  return value;
}

async function readManifest(directory, privateKey) {
  let header;
  try { header = await loadHeader(directory); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (header) {
    const key = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, decode(header.wrappedKey));
    if (key.length !== 32) { key.fill(0); throw Error('Invalid archive key'); }
    try {
      const file = join(directory, 'manifest.enc');
      const info = await lstat(file);
      if (!info.isFile() || info.size !== header.manifest.bytes) throw Error('Encrypted manifest size mismatch');
      const encrypted = await readFile(file);
      if (digest(encrypted) !== header.manifest.sha256) throw Error('Encrypted manifest integrity mismatch');
      const decipher = createDecipheriv('aes-256-gcm', key, decode(header.manifest.iv));
      decipher.setAAD(Buffer.from('droga-vida-backup-v4:manifest.enc'));
      decipher.setAuthTag(decode(header.manifest.tag));
      const plain = Buffer.concat([decipher.update(encrypted), decipher.final()]);
      let manifest;
      try { manifest = validateManifest(JSON.parse(plain.toString('utf8'))); }
      finally { plain.fill(0); }
      if (manifest.version !== 4 || JSON.stringify(cipherIndex(manifest)) !== JSON.stringify(header.segments)) throw Error('Encrypted manifest index mismatch');
      return { manifest, key };
    } catch (error) { key.fill(0); throw error; }
  }
  // v3 archives from badd04c retain their signed plaintext manifest.
  const file = join(directory, 'manifest.json');
  const info = await lstat(file);
  if (!info.isFile() || info.size > MAX_MANIFEST_BYTES) throw Error('Backup manifest exceeds limit');
  const bytes = await readFile(file);
  const manifest = validateManifest(JSON.parse(bytes.toString('utf8')));
  if (manifest.version !== 3) throw Error('Invalid backup manifest');
  const key = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, decode(manifest.wrappedKey));
  if (key.length !== 32) { key.fill(0); throw Error('Invalid archive key'); }
  const { mac, ...unsigned } = manifest;
  const expected = createHmac('sha256', key).update(JSON.stringify(unsigned)).digest();
  const actual = Buffer.from(mac, 'hex');
  if (!timingSafeEqual(expected, actual)) { key.fill(0); throw Error('Backup manifest authentication failed'); }
  return { manifest, key };
}

function cipherIndex(manifest) {
  return [...manifest.tables.flatMap(table => table.segments), ...manifest.storage].map(segment => ({ file: segment.file, bytes: segment.encrypted.bytes, sha256: segment.encrypted.sha256 }));
}

async function loadHeader(directory) {
  const file = join(directory, 'header.json');
  const info = await lstat(file);
  if (!info.isFile() || info.size > MAX_MANIFEST_BYTES) throw Error('Invalid encrypted backup header');
  const header = JSON.parse(await readFile(file, 'utf8'));
  if (header?.version !== 4 || header.algorithm !== 'RSA-OAEP-SHA256/AES-256-GCM' || typeof header.wrappedKey !== 'string' || header.manifest?.file !== 'manifest.enc' || !validCount(header.manifest.bytes) || header.manifest.bytes > MAX_MANIFEST_BYTES || !validHash(header.manifest.sha256) || decode(header.manifest.iv).length !== 12 || decode(header.manifest.tag).length !== 16 || !Array.isArray(header.segments)) throw Error('Invalid encrypted backup header');
  const seen = new Set();
  for (const segment of header.segments) {
    if (!/^segment-\d{8}\.bin$/.test(segment.file) || seen.has(segment.file) || !validCount(segment.bytes) || !validHash(segment.sha256)) throw Error('Invalid encrypted backup index');
    seen.add(segment.file);
  }
  return header;
}

export async function verifyCiphertext(directory) {
  const source = resolve(directory), header = await loadHeader(source);
  const expected = new Set(['header.json', 'manifest.enc', ...header.segments.map(segment => segment.file)]);
  const actual = await readdir(source);
  if (actual.length !== expected.size || actual.some(file => !expected.has(file))) throw Error('Incomplete encrypted backup files');
  for (const segment of [header.manifest, ...header.segments]) {
    const file = join(source, segment.file);
    const info = await lstat(file);
    if (!info.isFile() || info.size !== segment.bytes) throw Error('Encrypted backup file size mismatch');
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    if (hash.digest('hex') !== segment.sha256) throw Error('Encrypted backup file integrity mismatch');
  }
  return { segments: header.segments.length, encryptedBytes: header.manifest.bytes + header.segments.reduce((sum, part) => sum + part.bytes, 0) };
}

async function readSegment(directory, segment, key, sink) {
  const file = join(directory, segment.file);
  if (!(await lstat(file)).isFile()) throw Error('Invalid backup segment file');
  const decipher = createDecipheriv('aes-256-gcm', key, decode(segment.iv));
  decipher.setAAD(Buffer.from(`droga-vida-backup-v3:${segment.file}`));
  decipher.setAuthTag(decode(segment.tag));
  const encrypted = trackedHash(), plain = trackedHash();
  await pipeline(createReadStream(file), encrypted.stream, decipher, plain.stream, sink);
  const encryptedResult = encrypted.result(), plainResult = plain.result();
  if (encryptedResult.bytes !== segment.encrypted.bytes || encryptedResult.sha256 !== segment.encrypted.sha256 || plainResult.bytes !== segment.plain.bytes || plainResult.sha256 !== segment.plain.sha256) throw Error('Backup segment integrity mismatch');
}

export async function createSegmentedBackup({ url, serviceKey, publicKey, output, fetcher = fetch, progress = () => {} }) {
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url || '') || !serviceKey || !output) throw Error('Invalid backup configuration');
  const base = new URL(url), recipient = checkKey(publicKey), key = randomBytes(32);
  try {
  const target = resolve(output), temp = `${target}.partial-${randomBytes(6).toString('hex')}`;
  try { await stat(target); throw Error('Backup output already exists'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await mkdir(temp, { recursive: false, mode: 0o700 });
  const manifest = { version: 4, kind: 'segmented-application-backup', createdAt: new Date().toISOString(), tables: [], storage: [], totalRows: 0, totalObjects: 0 };
  let segmentIndex = 0;
  try {
    for (const [name, order] of Object.entries(TABLES)) {
      progress(`Exporting table ${name}`);
      const table = { name, count: 0, segments: [] };
      manifest.tables.push(table);
      const audit = name === 'trier_inventory_audit';
      let ceiling;
      if (audit) {
        const response = await fetchResponse(base, serviceKey, fetcher, `/rest/v1/${name}?select=id&order=id.desc&limit=1`, {}, name, true);
        const head = await jsonPage(response, name, serviceKey);
        ceiling = head[0]?.id;
        if (ceiling === undefined && exactCount(response, name) !== 0) throw Error(`Invalid backup cursor: ${name}`);
      }
      let offset = 0, last, expected, pageLimit = PAGE;
      if (audit && ceiling === undefined) { expected = 0; }
      else for (;;) {
        const filters = audit ? `&id=lte.${encodeURIComponent(String(ceiling))}${last === undefined ? '' : `&id=gt.${encodeURIComponent(String(last))}`}` : `&offset=${offset}`;
        const path = `/rest/v1/${name}?select=*&order=${order.split(',').map(column => `${column}.asc`).join(',')}&limit=${pageLimit}${filters}`;
        const response = await fetchResponse(base, serviceKey, fetcher, path, {}, name, expected === undefined);
        if (expected === undefined) expected = exactCount(response, name);
        let page;
        try { page = await jsonPage(response, name, serviceKey); }
        catch (error) {
          if (error.message === `Backup page exceeds 16 MiB: ${name}` && pageLimit > 1) {
            pageLimit = Math.max(1, Math.floor(pageLimit / 2));
            progress(`Table ${name}: retrying with page limit=${pageLimit}`);
            continue;
          }
          throw error;
        }
        if (page.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw Error(`Invalid backup rows: ${name}`);
        if (page.length) {
          if (audit) {
            const next = page.at(-1).id;
            if (next === undefined || next === last) throw Error(`Invalid backup cursor: ${name}`);
            last = next;
          }
          const content = Buffer.from(JSON.stringify(page));
          try { table.segments.push(await writeSegment(temp, ++segmentIndex, Readable.from([content]), key, { records: page.length })); }
          finally { content.fill(0); }
          table.count += page.length;
          manifest.totalRows += page.length;
          if (table.segments.length % 50 === 0) progress(`Table ${name}: rows=${table.count}, segments=${table.segments.length}`);
        }
        offset += page.length;
        if (offset > expected || (page.length === 0 && offset < expected)) throw Error(`Row count changed during backup: ${name}`);
        if (page.length < pageLimit) break;
        if (offset === expected) break;
      }
      if (table.count !== expected) throw Error(`Row count changed during backup: ${name}`);
      progress(`Table ${name}: rows=${table.count}, segments=${table.segments.length}`);
    }
    for (const bucket of BUCKETS) {
      progress(`Exporting bucket ${bucket}`);
      const folders = [''], seen = new Set();
      while (folders.length) {
        const prefix = folders.shift();
        if (seen.has(prefix)) throw Error(`Duplicate storage folder: ${bucket}`);
        seen.add(prefix);
        for (let offset = 0;; offset += PAGE) {
          const listing = await fetchResponse(base, serviceKey, fetcher, `/storage/v1/object/list/${bucket}`, { method: 'POST', body: JSON.stringify({ prefix, limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } }) });
          const entries = await jsonPage(listing, 'storage', serviceKey);
          for (const entry of entries) {
            if (typeof entry.name !== 'string' || entry.name.includes('/')) throw Error('Invalid storage entry');
            const path = prefix ? `${prefix}/${entry.name}` : entry.name;
            if (!safePath(path) || path.split('/').length > 16) throw Error('Invalid storage path');
            if (!entry.id) { folders.push(path); continue; }
            const response = await fetchResponse(base, serviceKey, fetcher, `/storage/v1/object/authenticated/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`);
            const segment = await writeSegment(temp, ++segmentIndex, Readable.fromWeb(response.body), key, { bucket, path, contentType: typeof entry.metadata?.mimetype === 'string' ? entry.metadata.mimetype : 'application/octet-stream' });
            if (validCount(entry.metadata?.size) && entry.metadata.size !== segment.plain.bytes) throw Error('Storage changed during backup');
            manifest.storage.push(segment);
            manifest.totalObjects++;
            if (manifest.totalObjects % 100 === 0) progress(`Image objects encrypted: ${manifest.totalObjects}`);
          }
          if (entries.length < PAGE) break;
        }
      }
      progress(`Bucket ${bucket}: objects=${manifest.storage.filter(object => object.bucket === bucket).length}`);
    }
    validateManifest(manifest);
    const plain = Buffer.from(JSON.stringify(manifest));
    if (plain.length > MAX_MANIFEST_BYTES) throw Error('Backup manifest exceeds limit');
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from('droga-vida-backup-v4:manifest.enc'));
    let encrypted;
    try { encrypted = Buffer.concat([cipher.update(plain), cipher.final()]); }
    finally { plain.fill(0); }
    const header = { version: 4, algorithm: 'RSA-OAEP-SHA256/AES-256-GCM',
      wrappedKey: publicEncrypt({ key: recipient, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key).toString('base64'),
      manifest: { file: 'manifest.enc', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), bytes: encrypted.length, sha256: digest(encrypted) },
      segments: cipherIndex(manifest) };
    if (Buffer.byteLength(JSON.stringify(header)) > MAX_MANIFEST_BYTES) throw Error('Backup header exceeds limit');
    await writeFile(join(temp, 'manifest.enc'), encrypted, { flag: 'wx', mode: 0o600 });
    await writeFile(join(temp, 'header.json'), JSON.stringify(header), { flag: 'wx', mode: 0o600 });
    await rename(temp, target);
    progress(`Encrypted backup complete: rows=${manifest.totalRows}, objects=${manifest.totalObjects}, segments=${segmentIndex}`);
    return { rows: manifest.totalRows, objects: manifest.totalObjects, segments: segmentIndex };
  } catch (error) { await rm(temp, { recursive: true, force: true }); throw error; }
  } finally { key.fill(0); }
}

export async function recoverSegmentedBackup({ input, output, privateKey, verifyOnly = false, progress = () => {} }) {
  const source = resolve(input), { manifest, key } = await readManifest(source, privateKey);
  try {
  const target = output && resolve(output);
  if (!verifyOnly && !target) throw Error('Recovery requires an explicit output directory');
  if (!verifyOnly) { try { await stat(target); throw Error('Recovery output already exists'); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
  const temp = !verifyOnly && `${target}.partial-${randomBytes(6).toString('hex')}`;
  try {
    if (temp) { await mkdir(temp, { recursive: false, mode: 0o700 }); await mkdir(join(temp, 'tables')); await mkdir(join(temp, 'storage')); }
    for (const table of manifest.tables) {
      let recoveredRows = 0;
      const destination = temp && join(temp, 'tables', `${table.name}.ndjson`);
      if (destination) await writeFile(destination, '', { flag: 'wx', mode: 0o600 });
      for (const segment of table.segments) {
        const chunks = [];
        await readSegment(source, segment, key, new Writable({ write(chunk, _encoding, callback) { chunks.push(chunk); callback(); } }));
        const plaintext = Buffer.concat(chunks);
        let page;
        try { page = JSON.parse(plaintext.toString('utf8')); }
        finally { plaintext.fill(0); for (const chunk of chunks) chunk.fill(0); }
        if (!Array.isArray(page) || page.length !== segment.records || page.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw Error('Recovered table segment mismatch');
        if (destination) await appendFile(destination, `${page.map(row => JSON.stringify(row)).join('\n')}\n`);
        recoveredRows += page.length;
      }
      if (recoveredRows !== table.count) throw Error('Recovered table count mismatch');
      progress(`Verified table ${table.name}: rows=${table.count}`);
    }
    for (let index = 0; index < manifest.storage.length; index++) {
      const object = manifest.storage[index];
      const sink = temp ? createWriteStream(join(temp, 'storage', `${String(index + 1).padStart(8, '0')}.bin`), { flags: 'wx', mode: 0o600 }) : new Writable({ write(_chunk, _encoding, callback) { callback(); } });
      await readSegment(source, object, key, sink);
    }
    if (temp) {
      await writeFile(join(temp, 'manifest.json'), JSON.stringify(manifest), { flag: 'wx', mode: 0o600 });
      await rename(temp, target);
    }
    progress(`Recovery verified: rows=${manifest.totalRows}, objects=${manifest.totalObjects}`);
    return { rows: manifest.totalRows, objects: manifest.totalObjects };
  } catch (error) { if (temp) await rm(temp, { recursive: true, force: true }); throw error; }
  } finally { key.fill(0); }
}

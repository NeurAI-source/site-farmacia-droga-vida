import { readFile, stat, writeFile } from 'node:fs/promises';
import { randomBytes, createCipheriv, createDecipheriv, publicEncrypt, privateDecrypt, constants, createHash, createPublicKey } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const TABLES = Object.freeze({
  team_members: 'user_id', catalog_draft: 'id', publications: 'id', site_visits: 'day,session_id',
  price_batches: 'id', registration_batches:'id',registration_history:'id',category_history: 'id', panel_role_creation: 'role', panel_access_history: 'id', campaign_assets: 'id', campaigns: 'id', campaign_pages: 'campaign_id,position',
  product_content_history: 'product_id,catalog_version', product_ai_usage: 'id',
  trier_inventory: 'product_id,variant_id', trier_sync_state: 'id', trier_discount_sync_state: 'id', trier_inventory_audit: 'id',
  trier_price_runs: 'id', trier_price_observations: 'run_id,source,offer_key',
  banners: 'id', categories: 'id', deliveries: 'id', delivery_drivers: 'user_id',
  delivery_events: 'id', delivery_staff: 'user_id', driver_locations: 'driver_id',
  products: 'id', promotions: 'id', site_settings: 'id'
});
export const BUCKETS = Object.freeze(['product-images', 'campaign-images']);
export const MAX_BYTES = 128 * 1024 * 1024;
const MAX_ROWS = 100000, PAGE = 1000;
const aad = Buffer.from('droga-vida-application-backup:v1');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const safePath = path => typeof path === 'string' && path.length <= 1024 && path.length > 0 && !path.includes('\\') && !/[\x00-\x1f]/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..');
const decode = value => {
  if (typeof value !== 'string' || value.length % 4 || /[^A-Za-z0-9+/=]/.test(value)) throw Error('Invalid backup encoding');
  const decoded = Buffer.from(value, 'base64');
  if (decoded.toString('base64') !== value) throw Error('Invalid backup encoding');
  return decoded;
};
export function validateBackup(value) {
  const encryptedMedia = value?.version === 2 && value.kind === 'application-data-encrypted-media';
  if ((!encryptedMedia && (value?.version !== 1 || value.kind !== 'application-data')) || !Number.isFinite(Date.parse(value.createdAt)) || !value.tables || !Array.isArray(value.storage)) throw Error('Invalid application backup');
  // Backups made before classification history existed remain recoverable.
  const additive=['category_history','panel_role_creation','panel_access_history','registration_batches','registration_history','trier_discount_sync_state','trier_price_runs','trier_price_observations'];
  if (Object.keys(value.tables).filter(k=>!additive.includes(k)).sort().join() !== Object.keys(TABLES).filter(k=>!additive.includes(k)).sort().join()) throw Error('Unexpected or missing backup tables');
  for (const rows of Object.values(value.tables)) if (!Array.isArray(rows) || rows.length > MAX_ROWS || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw Error('Invalid backup rows');
  if (value.storage.length > MAX_ROWS) throw Error('Too many storage objects');
  const paths = new Set();
  for (const object of value.storage) {
    if (!BUCKETS.includes(object.bucket) || !safePath(object.path)) throw Error('Invalid storage manifest');
    const key = object.bucket + '/' + object.path;
    if (paths.has(key)) throw Error('Duplicate storage object'); paths.add(key);
    if (encryptedMedia) {
      if (!Number.isSafeInteger(object.bytes) || object.bytes < 0 || object.bytes > MAX_BYTES || !/^[a-f0-9]{64}$/.test(object.sha256) || typeof object.encryptedData !== 'string') throw Error('Invalid encrypted storage manifest');
      const envelope = JSON.parse(object.encryptedData);
      if (envelope.version !== 1 || envelope.algorithm !== 'RSA-OAEP-SHA256/AES-256-GCM' || typeof envelope.ciphertext !== 'string') throw Error('Invalid encrypted storage object');
    } else {
      const bytes = decode(object.data);
      if (object.bytes !== bytes.length || hash(bytes) !== object.sha256) throw Error('Storage integrity mismatch');
    }
  }
  if (Buffer.byteLength(JSON.stringify(value)) > MAX_BYTES) throw Error('Backup exceeds size limit');
  return value;
}
export function encryptBytes(plaintext, recipientKey, context = aad) {
  const publicKey = recipientKey?.type === 'public' ? recipientKey : createPublicKey(recipientKey);
  if (publicKey.asymmetricKeyType !== 'rsa' || publicKey.asymmetricKeyDetails.modulusLength < 2048) throw Error('Backup requires an RSA public key of at least 2048 bits');
  const key = randomBytes(32), iv = randomBytes(12);
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv); cipher.setAAD(context);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const wrapped = publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key);
    return JSON.stringify({ version: 1, algorithm: 'RSA-OAEP-SHA256/AES-256-GCM', wrappedKey: wrapped.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') });
  } finally { key.fill(0); }
}
export function encryptBackup(value, recipientKey) {
  validateBackup(value);
  const plaintext = Buffer.from(JSON.stringify(value));
  try { return encryptBytes(plaintext, recipientKey); } finally { plaintext.fill(0); }
}
export function storageContext(bucket, path) { return Buffer.from(`droga-vida-application-backup:storage:v1:${bucket}/${path}`); }
export function decryptBytes(envelopeText, recoveryKey, context = aad) {
  if (Buffer.byteLength(envelopeText) > MAX_BYTES * 1.5) throw Error('Encrypted backup exceeds size limit');
  const envelope = JSON.parse(envelopeText);
  if (envelope.version !== 1 || envelope.algorithm !== 'RSA-OAEP-SHA256/AES-256-GCM') throw Error('Unsupported backup envelope');
  const key = privateDecrypt({ key: recoveryKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, decode(envelope.wrappedKey));
  try {
    const iv = decode(envelope.iv), tag = decode(envelope.tag);
    if (key.length !== 32 || iv.length !== 12 || tag.length !== 16) throw Error('Invalid encryption metadata');
    const decipher = createDecipheriv('aes-256-gcm', key, iv); decipher.setAAD(context); decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(decode(envelope.ciphertext)), decipher.final()]);
  } finally { key.fill(0); }
}
export function decryptBackup(envelopeText, recoveryKey) {
  const plaintext = decryptBytes(envelopeText, recoveryKey);
  try {
    const value = validateBackup(JSON.parse(plaintext.toString('utf8')));
    if (value.version === 1) return value;
    const storage = value.storage.map(({ encryptedData, ...object }) => {
      const bytes = decryptBytes(encryptedData, recoveryKey, storageContext(object.bucket, object.path));
      try {
        if (bytes.length !== object.bytes || hash(bytes) !== object.sha256) throw Error('Storage integrity mismatch');
        return { ...object, data: bytes.toString('base64') };
      } finally { bytes.fill(0); }
    });
    return validateBackup({ ...value, version: 1, kind: 'application-data', storage });
  } finally { plaintext.fill(0); }
}
export async function collectBackup({ url, serviceKey, fetcher = fetch, progress = () => {}, storeImage }) {
  const base = new URL(url);
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url) || base.username || base.password || !serviceKey) throw Error('Invalid backup configuration');
  let total = 0;
  async function request(path, options = {}) {
    const resource=path.startsWith('/rest/v1/')?path.split('/')[3].split('?')[0]:'storage';
    let response;
    for(let attempt=0;attempt<3;attempt++){
      try{response=await fetcher(new URL(path,base),{...options,headers:{apikey:serviceKey,Authorization:`Bearer ${serviceKey}`,'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(30000)});}catch{
        if(attempt===2)throw Error(`Backup unavailable: ${resource}`);
      }
      if(response?.ok)break;
      if(response && ![429,500,502,503,504].includes(response.status))throw Error(`Backup HTTP ${response.status}: ${resource}`);
      if(attempt===2)throw Error(`Backup HTTP ${response?.status||0}: ${resource}`);
      await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));
    }
    const reader = response.body.getReader(), chunks = [];
    for (;;) { const { done, value } = await reader.read(); if (done) break; total += value.length; if (total > MAX_BYTES) { await reader.cancel(); throw Error('Backup exceeds transfer limit'); } chunks.push(value); }
    return Buffer.concat(chunks);
  }
  const tables = {};
  for (const [table, order] of Object.entries(TABLES)) {
    progress(`Exporting application table: ${table}`);
    const rows = [];
    for (let offset = 0;; offset += PAGE) {
      const page = JSON.parse((await request(`/rest/v1/${table}?select=*&order=${order.split(',').map(column => column + '.asc').join(',')}&limit=${PAGE}&offset=${offset}`)).toString());
      if (!Array.isArray(page) || page.length > PAGE || rows.length + page.length > MAX_ROWS) throw Error('Table exceeds backup limits');
      rows.push(...page); if (page.length < PAGE) break;
    }
    tables[table] = rows;
  }
  const storage = [];
  for (const bucket of BUCKETS) {
    progress(`Exporting image bucket: ${bucket}`);
    const folders = [''], seen = new Set();
    while (folders.length) {
      const prefix = folders.shift(); if (seen.has(prefix)) throw Error('Duplicate storage folder'); seen.add(prefix);
      if (seen.size > MAX_ROWS) throw Error('Storage exceeds folder limit');
      for (let offset = 0;; offset += PAGE) {
        const entries = JSON.parse((await request(`/storage/v1/object/list/${bucket}`, { method: 'POST', body: JSON.stringify({ prefix, limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } }) })).toString());
        if (!Array.isArray(entries) || entries.length > PAGE || offset + entries.length > MAX_ROWS) throw Error('Storage listing exceeds limit');
        for (const entry of entries) {
          if (typeof entry.name !== 'string' || entry.name.includes('/')) throw Error('Invalid storage entry');
          const path = prefix ? prefix + '/' + entry.name : entry.name;
          if (!safePath(path) || path.split('/').length > 16) throw Error('Invalid storage path');
          if (!entry.id) { folders.push(path); continue; }
          if (storage.length >= MAX_ROWS) throw Error('Storage exceeds object limit');
          const download = () => request(`/storage/v1/object/authenticated/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`);
          if (storeImage) storage.push({ bucket, path, ...await storeImage({ bucket, path, entry, download }) });
          else {
            const bytes = await download();
            storage.push({ bucket, path, bytes: bytes.length, sha256: hash(bytes), contentType: typeof entry.metadata?.mimetype === 'string' ? entry.metadata.mimetype : 'application/octet-stream', data: bytes.toString('base64') });
          }
        }
        if (entries.length < PAGE) break;
      }
    }
  }
  const backup = validateBackup({ version: storeImage ? 2 : 1, kind: storeImage ? 'application-data-encrypted-media' : 'application-data', createdAt: new Date().toISOString(), tables, storage });
  const serialized = JSON.stringify(backup);
  if (serialized.includes(serviceKey) || /sb_secret_[A-Za-z0-9_-]+|-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(serialized)) throw Error('Credential material detected in application data');
  return backup;
}
async function main() {
  if (process.argv[2] === 'restore') {
    if (!process.env.SECURITY_BACKUP_PRIVATE_KEY_FILE || !process.argv[3] || !process.argv[4]) throw Error('Restore requires private-key file, encrypted input and explicit output path');
    const privateKey = await readFile(process.env.SECURITY_BACKUP_PRIVATE_KEY_FILE, 'utf8');
    if ((await stat(process.argv[3])).isDirectory()) {
      await (await import('./segmented-backup.mjs')).recoverSegmentedBackup({ input: process.argv[3], output: process.argv[4], privateKey, progress: message => console.log(message) });
    } else {
      const backup = decryptBackup(await readFile(process.argv[3], 'utf8'), privateKey);
      await writeFile(process.argv[4], JSON.stringify(backup, null, 2), { flag: 'wx', mode: 0o600 });
    }
    console.log('Recovery verified. Database unchanged.');
  } else if (process.argv[2] === 'verify') {
    if (!process.env.SECURITY_BACKUP_PRIVATE_KEY_FILE || !process.argv[3]) throw Error('Verification requires private-key file and encrypted input directory');
    await (await import('./segmented-backup.mjs')).recoverSegmentedBackup({ input: process.argv[3], privateKey: await readFile(process.env.SECURITY_BACKUP_PRIVATE_KEY_FILE, 'utf8'), verifyOnly: true, progress: message => console.log(message) });
  } else if (process.argv[2] === 'verify-ciphertext') {
    if (!process.argv[3]) throw Error('Verification requires encrypted input directory');
    const result = await (await import('./segmented-backup.mjs')).verifyCiphertext(process.argv[3]);
    console.log(`Ciphertext verified: segments=${result.segments}, encryptedBytes=${result.encryptedBytes}. Full recovery requires the private key outside GitHub.`);
  } else if (process.argv[2] === 'backup') {
    const publicKey = process.env.SECURITY_BACKUP_PUBLIC_KEY || await readFile(new URL('../security/backup-public.pem', import.meta.url), 'utf8');
    await (await import('./segmented-backup.mjs')).createSegmentedBackup({ url: process.env.SUPABASE_URL, serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY, publicKey, output: process.argv[3] || 'application-backup.enc', progress: message => console.log(message) });
    console.log('Encrypted application backup completed.');
  } else throw Error('Usage: backup.mjs backup [encrypted-output-directory] | verify-ciphertext encrypted-input-directory | verify encrypted-input-directory | restore encrypted-input explicit-output');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => {
  const message = error?.message || '';
  const safe = /^(?:Backup (?:HTTP \d+|unavailable|page exceeds 16 MiB): [a-z_]+|(?:Missing exact row count|Invalid backup (?:response|page|rows|cursor)|Row count changed during backup|Credential material detected|Duplicate storage folder): [a-z_]+|(?:Exporting|Table|Bucket|Verified table) [a-z_]+:?[ a-z=0-9,]*|(?:Invalid|Incomplete|Recovered|Encrypted|Backup manifest|Backup segment|Backup header|Table count|Total row count|Storage changed|Recovery output|Backup output)[A-Za-z 0-9-]*)$/.test(message);
  console.error(safe ? message : 'Backup/recovery failed; no complete backup can be claimed. Check configuration and integrity.');
  process.exitCode = 1;
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { buildProductPreviews, publicProductSource } from '../scripts/product-previews.mjs';
const origin = 'https://example.supabase.co';
const source = `${origin}/storage/v1/object/public/product-images/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.png`;
test('preview builder preserves ratio/alpha and originals, reuses public source, excludes all private or external URLs', async t => {
  const root = await mkdtemp(join(tmpdir(), 'product-previews-')); t.after(() => rm(root, { recursive: true, force: true }));
  const original = await sharp({ create: { width: 1200, height: 600, channels: 4, background: { r: 240, g: 20, b: 10, alpha: .5 } } }).png().toBuffer();
  let downloads = 0;
  const catalog = { products: [source, source, source.replace('/public/', '/authenticated/'), source.replace('/public/product-images/', '/sign/campaign-images/'), source.replace('example.supabase.co', 'other.supabase.co')].map(imageUrl => ({ imageUrl })) };
  const opts = { catalog, projectUrl: origin, cacheDir: join(root, 'cache'), outDir: join(root, 'dist'), fetcher: async () => { downloads++; return new Response(original); } };
  const first = await buildProductPreviews(opts), second = await buildProductPreviews(opts);
  assert.equal(downloads, 1); assert.equal(Object.keys(first.previews).length, 1); assert.deepEqual(first.previews, second.previews);
  const preview = await readFile(join(root, 'dist', first.previews[source])), metadata = await sharp(preview).metadata();
  assert.equal(metadata.width, 480); assert.equal(metadata.height, 240); assert.equal(metadata.hasAlpha, true);
  assert.ok(preview.length < original.length); assert.deepEqual(await sharp(original).metadata().then(m => [m.width, m.height]), [1200, 600]);
});
test('source allowlist rejects credentials, querystrings, untrusted domains and private media', () => {
  assert.equal(publicProductSource(source, origin), true);
  for (const url of [source + '?token=secret', source + '#fragment', source.replace('https://', 'https://user:secret@'), source.replace('/public/', '/authenticated/'), source.replace('product-images', 'campaign-images')]) assert.equal(publicProductSource(url, origin), false);
});
test('25,000 products and variants never overflow the static preview budget',async()=>{
 const {selectProductPreviewSources,MAX_STATIC_PREVIEW_SOURCES}=await import('../scripts/product-previews.mjs');
 const image=i=>source.replace('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','bbbbbbbb-bbbb-bbbb-bbbb-'+String(i).padStart(12,'0'));
 const products=Array.from({length:25000},(_,i)=>({imageUrl:image(i),active:true,featured:i===24999,variants:i%8===0?[{imageUrl:image(i+25000)}]:[]}));
 const result=selectProductPreviewSources({products},origin);
 assert.equal(result.eligibleCount,28125);
 assert.equal(result.sources.length,MAX_STATIC_PREVIEW_SOURCES);
 assert.ok(result.sources.length<=2500);
 assert.equal(result.sources[0],image(24999));
 assert.ok(!result.sources.includes(image(24998)));
 assert.ok(result.sources.every(x=>publicProductSource(x,origin)));
 assert.ok(Buffer.byteLength(JSON.stringify(Object.fromEntries(result.sources.map(x=>[x,'assets/product-previews/'+('a'.repeat(64))+'.webp']))))<600000);
});
test('preview builder leaves uncached images on their original URLs and only fetches bounded public sources',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'product-previews-cap-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const image=i=>source.replace('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','bbbbbbbb-bbbb-bbbb-bbbb-'+String(i).padStart(12,'0'));
 const original=await sharp({create:{width:640,height:480,channels:3,background:'#e00'}}).png().toBuffer();
 const calls=[];
 const result=await buildProductPreviews({catalog:{products:[{imageUrl:image(1),active:true},{imageUrl:image(2),active:true},{imageUrl:image(3),active:true,featured:true}]},projectUrl:origin,cacheDir:join(dir,'cache'),outDir:join(dir,'dist'),maxSources:2,fetcher:async url=>{calls.push(url);return new Response(original);}});
 assert.deepEqual(calls,[image(3),image(1)]);
 assert.equal(Object.keys(result.previews).length,2);assert.equal(result.previews[image(2)],undefined);
 assert.equal(result.stats.skipped,1);
});

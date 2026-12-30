// Offline preview of the existing public storefront, without production credentials.
// Serve only explicitly public source files and assets, never secrets or server/admin files.
import http from 'node:http';
import path from 'node:path';
import {readFile,open} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {renderCategoryPage} from './category-page.mjs';
import {infoPages,renderInfoPage,renderProductFooter} from './info-page.mjs';
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
const publicFiles=new Set([
 'index.html','categoria.html','category-navigation.js','home-merchandising.js','store-hours.js','category-page.css','produto.html','produto.js','produto.css','product-detail.js','product-variants.js','product-images.js','photo-credits.js','product-media.js','robots.txt','sitemap.xml','styles.css','premium.css','home-redesign.css','seasonal-new-year.css','search-suggestions.css','search-suggestions.js','search-suggestions-utils.js','app.js','analytics.js','campaign-utils.js','campaign-images.js','campaign-viewer.js','campaign-slider.js','campaigns.js','campaigns.css','catalog-utils.js','catalog-relational-public.js','catalog-relational-utils.js','product-order.js','trier-inventory.js','product-stock.js','cart-chat.js','cart-stock.css','shade-drawer.css','catalog-validation.js','product-identities.js','content-evidence.js','catalog.json','public-config.js'
]);
for(const file of infoPages)publicFiles.add(file);
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.txt':'text/plain; charset=utf-8','.xml':'application/xml'};
const port=Number(process.env.PORT)||4173;
http.createServer(async(req,res)=>{
 try{
  if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);return res.end();}
  const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  const relative=pathname==='/'?'index.html':pathname.slice(1);
  const asset=relative.startsWith('assets/')&&/\.(png|jpe?g|webp|svg)$/i.test(relative)&&!relative.includes('\\')&&!relative.split('/').some(p=>p.startsWith('.')||!p);
  if(!publicFiles.has(relative)&&!asset){res.writeHead(404);return res.end('Não encontrado');}
  if(relative==='categoria.html'||infoPages.includes(relative)||relative==='produto.html'){
   const home=await readFile(path.join(root,'index.html'),'utf8');
   const body=relative==='categoria.html'?renderCategoryPage(home):relative==='produto.html'?renderProductFooter(await readFile(path.join(root,relative),'utf8'),home):renderInfoPage(home,relative);
   res.writeHead(200,{'Content-Type':types['.html'],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
   return res.end(req.method==='HEAD'?undefined:body);
  }
  const file=path.resolve(root,relative);
   if(!file.startsWith(root+path.sep)){res.writeHead(404);return res.end();}
   const handle=await open(file,'r');
   let body;
   try{
    if(!(await handle.stat()).isFile()){res.writeHead(404);return res.end();}
    body=await handle.readFile();
   }finally{await handle.close();}
  res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(req.method==='HEAD'?undefined:body);
 }catch{res.writeHead(404);res.end('Não encontrado');}
}).listen(port,'127.0.0.1',()=>console.log('Prévia local: http://127.0.0.1:'+port));

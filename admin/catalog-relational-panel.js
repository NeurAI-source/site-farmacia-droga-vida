// Staging path for the real panel's dashboard, product list and edit dialog.
// Every list is one bounded page; every detail/save concerns one item.
import {authorize} from './session.js';
import {adminAction} from './backend.js';
import {createCatalogClient,debounceCatalogSearch} from './catalog-relational-client.js';
import {mountShadeEditor} from './shade-editor.js';
import {mergeEditedVariant,canonicalCode} from '../product-identities.js';
import {validateCatalog} from '../catalog-validation.js';
import {money} from '../catalog-utils.js';
import {productDetailMarkup} from '../product-detail.js';

const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const validImage=s=>typeof s==='string'&&(/^https:\/\/[^\s<>"']+$/.test(s)||(/^assets\/[\w./-]+\.(png|jpe?g|webp|svg)$/i.test(s)&&!s.includes('..')));
const image=s=>validImage(s)?(/^https:\/\//.test(s)?s:'../'+s):'';
const api=createCatalogClient(adminAction);
const form=$('#product-form'),field=name=>form.elements.namedItem(name);
let newCreatedAt='',meta,view='dashboard',page=1,total=0,epoch=0,editEpoch=0,editing=null,revision=null,busy=false,pending=null,variantId=Date.now();
const pageSize=50;
const safeViews=new Set(['dashboard','products','offers','categories','stores']);
const say=s=>{$('#toast').textContent=s;};
const stagingUpload=async()=>{throw Error('Envio de fotos ainda não ativado na cópia isolada; mantenha a URL original ou informe uma URL aprovada.');};
const shade=mountShadeEditor({form,upload:stagingUpload,onModeChange:()=>shade.sync()});
$('#image-upload').disabled=true;
let categories=[];
const toolbar=$('#catalog-view .toolbar');
const sort=document.createElement('select');sort.id='catalog-sort';sort.setAttribute('aria-label','Ordenar produtos');sort.innerHTML=[['brand','Marca'],['name','Nome'],['category','Categoria'],['price','Preço'],['createdAt','Data de cadastro'],['updatedAt','Data de atualização']].map(([v,t])=>`<option value="${v}">${t}</option>`).join('');toolbar.append(sort);
const pager=document.createElement('div');pager.className='toolbar';pager.innerHTML='<button type="button" class="button white" data-prev>Anterior</button><span aria-live="polite" data-page></span><button type="button" class="button white" data-next>Próxima página</button>';$('#catalog-view .panel').append(pager);
const previous=pager.querySelector('[data-prev]'),next=pager.querySelector('[data-next]'),pageLabel=pager.querySelector('[data-page]');
function paintPager(){const pages=Math.max(1,Math.ceil(total/pageSize));pageLabel.textContent=`Página ${page} de ${pages}`;previous.disabled=page<=1;next.disabled=page>=pages;}
function rowMarkup(p){return `<tr><td><img src="${esc(image(p.imagem_url))}" alt="" loading="lazy"><div><strong>${esc(p.nome)}</strong><small>ID #${Number(p.id)} · ${p.variant_count?`${Number(p.variant_count)} apresentações`:esc(p.codigo_reduzido||p.detalhe||'')}</small></div></td><td class="catalog-actions"><button type="button" data-edit="${Number(p.id)}" class="text-button catalog-edit">Editar →</button></td><td class="catalog-meta" data-label="Categoria">${esc(p.categoria)}</td><td class="catalog-meta" data-label="Preço"><strong>${money(p.preco_centavos)}</strong>${p.old_price_cents>p.preco_centavos?`<small><del>${money(p.old_price_cents)}</del></small>`:''}</td><td class="catalog-meta" data-label="Estoque">${Number(p.estoque)}</td><td data-label="Status" class="catalog-meta"><span class="badge ${p.ativo?'':'off'}">${p.ativo?'Ativo':'Inativo'}</span></td></tr>`;}
async function loadPage(target=page){
 const current=++epoch;page=target;
 $('#result-count').textContent='Carregando produtos…';pager.setAttribute('aria-busy','true');
 previous.disabled=next.disabled=true;
 try{
  const status=$('#status-filter').value;
  const result=await api.page({page,limit:pageSize,search:$('#search').value.trim(),category:$('#category-filter').value||null,active:status==='all'?null:status==='active',sort:sort.value,offers:view==='offers'});
  if(current!==epoch)return;
  if(!result||!Array.isArray(result.rows)||result.rows.length>pageSize||!Number.isSafeInteger(result.total))throw Error('Resposta inválida do catálogo.');
  total=result.total;
  const max=Math.max(1,Math.ceil(total/pageSize));if(page>max){await loadPage(max);return;}
  $('#rows').innerHTML=result.rows.map(rowMarkup).join('');
  $('#empty').hidden=result.rows.length>0;
  $('#result-count').textContent=`${total.toLocaleString('pt-BR')} produtos encontrados`;
  paintPager();
 }catch(e){if(current!==epoch)return;$('#rows').replaceChildren();$('#empty').hidden=true;$('#result-count').textContent=e.message||'Não foi possível carregar a página.';paintPager();}
 finally{if(current===epoch)pager.removeAttribute('aria-busy');}
}
const debounced=debounceCatalogSearch(()=>loadPage(1),()=>{});
$('#search').addEventListener('input',()=>{++epoch;debounced($('#search').value);});
for(const control of [$('#category-filter'),$('#status-filter'),sort])control.addEventListener('change',()=>{debounced.cancel();loadPage(1);});
previous.onclick=()=>loadPage(page-1);next.onclick=()=>loadPage(page+1);
function fillCategories(selected=''){
 field('category').replaceChildren(...categories.map(c=>new Option(c.name,c.name)));
 if(selected)field('category').value=selected;
}
function fillSubcategories(selected=''){
 const category=categories.find(c=>c.name===field('category').value);field('subcategory').replaceChildren(new Option('Sem subcategoria',''),...(category?.subcategories||[]).map(s=>new Option(s.name,s.name)));
 if(selected&&!Array.from(field('subcategory').options).some(o=>o.value===selected))field('subcategory').append(new Option(selected,selected));
 field('subcategory').value=selected;
}
function renderMeta(){
 $('#nav-count').textContent=meta.total;
 const stats=[['Produtos no catálogo',meta.total,'▤'],['Produtos ativos',meta.active,'✓'],['Ofertas e destaques',meta.offers,'◇'],['Nossas unidades',2,'⌖']];
 $('#stats').innerHTML=stats.map(([title,n,icon])=>`<article class="stat"><i>${icon}</i><span>${title}</span><strong>${Number(n).toLocaleString('pt-BR')}</strong></article>`).join('');
 $('#recent-products').innerHTML=(meta.recent||[]).map(p=>`<div class="recent-row"><img src="${esc(image(p.imagem_url))}" alt=""><div><strong>${esc(p.nome)}</strong><small>${esc(p.categoria)}</small></div><b>${money(p.preco_centavos)}</b><button data-edit="${Number(p.id)}" class="text-button">Editar</button></div>`).join('');
 const counts=meta.category_counts||{};
 $('#category-bars').innerHTML=categories.map(c=>`<div class="bars"><span>${esc(c.name)}</span><div class="bar"><div style="width:${meta.total?Number(counts[c.name]||0)/meta.total*100:0}%"></div></div><b>${Number(counts[c.name]||0)}</b></div>`).join('');
 $('#category-cards').innerHTML=categories.map(c=>`<article class="category-card"><h2>${esc(c.name)}</h2><p>${Number(counts[c.name]||0)} produtos</p><button class="text-button" data-category="${esc(c.name)}">Ver produtos →</button></article>`).join('');
}
async function reloadMeta(){
 const result=await api.metadata();if(!result?.sealed||!Array.isArray(result?.metadata?.categories)||!Number.isSafeInteger(result.total))throw Error('A cópia relacional ainda não foi validada e selada.');
 meta=result;categories=result.metadata.categories;
 const selected=$('#category-filter').value;$('#category-filter').replaceChildren(new Option('Todas as categorias',''),...categories.map(c=>new Option(c.name,c.name)));$('#category-filter').value=selected;
 renderMeta();
}
function setView(name){
 if(!safeViews.has(name))return;
 view=name;++epoch;debounced.cancel();document.querySelectorAll('.view').forEach(v=>v.hidden=true);
 const root={dashboard:'#dashboard',categories:'#categories-view',stores:'#stores-view'}[name]||'#catalog-view';
 $(root).hidden=false;document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('selected',b.dataset.view===name));
 $('#title').textContent={dashboard:'Visão geral',products:'Produtos',offers:'Ofertas e destaques',categories:'Categorias',stores:'Nossas lojas'}[name];
 $('#new-product').hidden=!['dashboard','products','offers'].includes(name);
 if(['products','offers'].includes(name))loadPage(1);
}
function preview(){const src=image(field('imageUrl').value.trim());$('#product-preview').hidden=!src;if(src)$('#product-preview').src=src;else $('#product-preview').removeAttribute('src');}
field('imageUrl').addEventListener('input',preview);field('category').onchange=()=>{fillSubcategories();shade.sync();};field('subcategory').onchange=()=>shade.sync();
function variantRow(v={}){
 const row=document.createElement('div');row.className='variant';row.dataset.id=String(v.id||++variantId);
 const fields=[['size','Tamanho','text',v.size||''],['packageQuantity','Qtd. por pacote','number',v.packageQuantity||1],['shortCode','Código reduzido','text',v.shortCode||''],['price','Preço (R$)','number',v.priceCents!=null?v.priceCents/100:''],['stockQuantity','Estoque','number',v.stockQuantity||0]];
 for(const [key,label,type,value]of fields){const l=document.createElement('label');l.append(document.createTextNode(label));const input=document.createElement('input');input.type=type;input.dataset.field=key;input.value=value;if(type==='number'){input.min=key==='stockQuantity'?'0':key==='price'?'0.01':'1';input.step=key==='price'?'0.01':'1';}input.required=['size','packageQuantity','stockQuantity'].includes(key);l.append(input);row.append(l);}
 const remove=document.createElement('button');remove.type='button';remove.setAttribute('aria-label','Remover tamanho');remove.textContent='×';remove.onclick=()=>row.remove();row.append(remove);$('#variants').append(row);shade.decorate(row,v);row.querySelector('[data-shade-upload]').disabled=true;shade.sync();
}
$('#add-variant').onclick=()=>variantRow();
function closeEditor(){if(busy)return;if(pending){say('Confirme a gravação pendente antes de fechar.');return;}editing=null;revision=null;pending=null;++editEpoch;$('#editor').close();}
$('#cancel').onclick=$('#close-editor').onclick=closeEditor;
$('#editor').addEventListener('cancel',e=>{if(busy||pending)e.preventDefault();else{++editEpoch;editing=null;revision=null;}});
async function edit(id){
 if(busy||pending)return;const current=++editEpoch;
 try{
   const result=id==null?null:await api.detail(id);
   if(current!==editEpoch)return;if(id!=null&&!result?.produto)throw Error('Produto não encontrado.');
   editing=result?.produto||null;revision=result?.revision??null;pending=null;newCreatedAt=new Date().toISOString();
   const p=editing||{name:'',brand:'',detail:'',shortCode:'',ean:'',imageUrl:'',category:categories[0]?.name,subcategory:'',stockQuantity:0,active:true,featured:false,availableStore1:true,availableStore2:true,variants:[],badge:''};
   form.reset();fillCategories(p.category);fillSubcategories(p.subcategory||'');
   for(const n of ['name','brand','detail','shortCode','ean','imageUrl','stockQuantity','badge'])field(n).value=p[n]??'';
   field('price').value=p.priceCents?p.priceCents/100:'';field('oldPrice').value=p.oldPriceCents?p.oldPriceCents/100:'';
   for(const n of ['active','featured','availableStore1','availableStore2'])field(n).checked=!!p[n];
   field('variantType').value=p.variantType||'size';$('#variants').replaceChildren();(p.variants||[]).forEach(variantRow);shade.sync();preview();
   $('#form-error').textContent='';$('#editor-title').textContent=editing?'Editar produto':'Novo produto';$('#preview-product-page').disabled=!editing;deleteButton.hidden=!editing;
   if(!$('#editor').open)$('#editor').showModal();
 }catch(e){say(e.message);}
}
function productFromForm(){
 const id=editing?.id??0;
 const p={...(editing||{id,sortOrder:0,tone:'amber',createdAt:newCreatedAt}),id,variantType:field('variantType').value};
 for(const n of ['name','brand','detail','shortCode','ean','imageUrl','category','subcategory','badge'])p[n]=field(n).value.trim();
 p.priceCents=Math.round(Number(field('price').value)*100);p.oldPriceCents=Math.round(Number(field('oldPrice').value||0)*100);p.stockQuantity=Number(field('stockQuantity').value);
 for(const n of ['active','featured','availableStore1','availableStore2'])p[n]=field(n).checked;
 p.variants=[...$('#variants').children].map((row,i)=>{const f=k=>row.querySelector('[data-field="'+k+'"]').value,old=editing?.variants?.find(v=>v.id===Number(row.dataset.id));return mergeEditedVariant(old,{id:Number(row.dataset.id),productId:id,size:f('size').trim(),packageQuantity:Number(f('packageQuantity')),shortCode:f('shortCode').trim().toUpperCase(),priceCents:f('price')?Math.round(Number(f('price'))*100):null,stockQuantity:Number(f('stockQuantity')),sortOrder:i,...(shade.isShade()?shade.read(row):{})});});
 if(editing&&canonicalCode(p.shortCode)!==canonicalCode(editing.shortCode))delete p.trier;
 if(!editing||p.category!==editing.category||p.subcategory!==editing.subcategory)p.classification={locked:true,source:'manual'};
 if((p.variantType==='shade'||p.subcategory==='Fraldas')&&(!p.variants.length||p.shortCode||p.variants.some(v=>!v.shortCode)))throw Error('Informe um código próprio para cada apresentação, sem código geral.');
 p.imagePending=p.imageUrl==='assets/product-pending.svg';if(p.registration&&typeof p.registration==='object'&&!Array.isArray(p.registration))p.registration={...p.registration,pending:p.imagePending};
 validateCatalog({categories,products:[p]},{previousCatalog:{categories,products:editing?[editing]:[]}});
 return p;
}
function requestFor(operation,product){
 const fingerprint=JSON.stringify({operation,product,id:editing?.id??null,revision});
 if(pending){if(pending.fingerprint!==fingerprint)throw Error('Há uma gravação sem confirmação. Reenvie a mesma alteração ou confira o produto antes de iniciar outra.');return pending.id;}
 pending={fingerprint,id:crypto.randomUUID()};return pending.id;
}
async function afterWrite(){pending=null;busy=false;closeEditor();say('Produto salvo na cópia isolada.');await reloadMeta();if(view==='products'||view==='offers')await loadPage(page);}
form.onsubmit=async e=>{
 e.preventDefault();if(busy)return;const btn=form.querySelector('[type=submit]');busy=true;btn.disabled=true;
 try{const operation=editing?'update':'insert',p=productFromForm(),rid=requestFor(operation,p);
   if(editing)await api.save(p,revision,rid);else await api.insert(p,rid);
   await afterWrite();
 }catch(e){if(e.definitive)pending=null;$('#form-error').textContent=e.message||'Não foi possível confirmar a gravação.';}
 finally{busy=false;btn.disabled=false;}
};
const deleteButton=document.createElement('button');deleteButton.type='button';deleteButton.className='button white';deleteButton.textContent='Excluir produto';deleteButton.hidden=true;form.querySelector('.dialog-footer').prepend(deleteButton);
deleteButton.onclick=async()=>{if(!editing||busy||!confirm('Excluir somente este produto da cópia isolada?'))return;busy=true;deleteButton.disabled=true;try{await api.remove(editing.id,revision,requestFor('delete',null));await afterWrite();}catch(e){if(e.definitive)pending=null;$('#form-error').textContent=e.message;}finally{busy=false;deleteButton.disabled=false;}};
$('#preview-product-page').onclick=()=>{if(!editing)return;$('#product-page-preview-body').innerHTML=productDetailMarkup({...editing,imageUrl:image(editing.imageUrl)});$('#product-page-preview').showModal();};
$('#close-product-page-preview').onclick=()=>$('#product-page-preview').close();
$('#new-product').onclick=()=>edit();
document.addEventListener('click',e=>{const nav=e.target.closest('[data-view]');if(nav)setView(nav.dataset.view);const item=e.target.closest('[data-edit]');if(item)edit(Number(item.dataset.edit));const cat=e.target.closest('[data-category]');if(cat){$('#category-filter').value=cat.dataset.category;setView('products');}});
if(await authorize()){
 document.querySelectorAll('[data-view]').forEach(b=>{if(!safeViews.has(b.dataset.view))b.hidden=true;});
 for(const selector of ['#publish','#export','#product-page-settings','#manage-users','.traffic','#publication-status'])$(selector).hidden=true;
 $('.notice strong').textContent='Cópia relacional isolada';$('.notice p').textContent='Cadastro, pesquisa e edição de produtos em teste. Publicação, ERP, fotos e demais escritores ainda não ativados.';
 $('#subtitle').textContent='Prévia isolada — nenhuma alteração no catálogo oficial.';
 try{await reloadMeta();setView('dashboard');}
 catch(e){$('#subtitle').textContent=e.message;$('#new-product').disabled=true;sort.disabled=true;document.querySelectorAll('[data-view]').forEach(b=>b.disabled=true);}
}

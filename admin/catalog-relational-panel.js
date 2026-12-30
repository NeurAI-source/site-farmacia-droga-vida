// Staging path for the real panel's dashboard, product list and edit dialog.
// Every list is one bounded page; every detail/save concerns one item.
import {authorize,membership,refreshTraffic,refreshPublication} from './session.js';
import {client,adminAction,uploadProductImage} from './backend.js';
import {createCatalogClient,debounceCatalogSearch} from './catalog-relational-client.js';
import {mountShadeEditor} from './shade-editor.js';
import {mergeEditedVariant,canonicalCode} from '../product-identities.js';
import {validateCatalog} from '../catalog-validation.js';
import {config} from '../public-config.js';
import {invokeAdminRequest} from './backend-actions.js';
import {mountSimpleTrierLookup} from './simple-trier-lookup.js';
import {mountVariantLookup} from './variant-lookup.js';
import {mountProductImageUpload} from './product-image.js';
import {mountAccess} from './access.js';
import {mountCampaignManager} from './campaigns.js';
import {mountTrierStatus} from './trier.js';
import {suggestClassification,ensureClassification} from './category-intelligence.js';
import {mountRelationalCategories} from './catalog-relational-categories.js';
import {mountPublications} from './publications.js';
import {mountPhotoQueue} from './photo-queue.js';
import {mountNeurAI} from './neurai.js';
import {mountRegistrationAgent} from './registration-agent.js';
import {mountRegistration} from './registration.js';
import {money} from '../catalog-utils.js';
import {productDetailMarkup} from '../product-detail.js';

const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const validImage=s=>typeof s==='string'&&(/^https:\/\/[^\s<>"']+$/.test(s)||(/^assets\/[\w./-]+\.(png|jpe?g|webp|svg)$/i.test(s)&&!s.includes('..')));
const image=s=>validImage(s)?(/^https:\/\//.test(s)?s:'../'+s):'';
const api=createCatalogClient(adminAction);const runtime=config.relationalRuntime===true;
const form=$('#product-form'),field=name=>form.elements.namedItem(name);
let newCreatedAt='',meta,view='dashboard',page=1,total=0,epoch=0,editEpoch=0,editing=null,revision=null,busy=false,pending=null,variantId=Date.now();
const pageSize=50;
let registration,photos,publications,categoryManager,registrationAgent,accessManager,campaignManager;
const safeViews=new Set(['dashboard','products','offers','categories','stores','publications']);
const say=s=>{$('#toast').textContent=s;};
const stagingUpload=file=>uploadProductImage(file,!runtime);
const trierRequest=(action,body)=>invokeAdminRequest(client,'trier-api',{body:{action,...body}});
const loadLookupContext=rows=>adminAction('relational-registration-context',{rows:rows.map(r=>({name:r.name,shortCode:r.shortCode,ean:r.ean,externalId:r.externalId})),targetIds:[]});
const shade=mountShadeEditor({form,upload:stagingUpload,onModeChange:()=>shade.sync()});
const productImageUpload=mountProductImageUpload({dialog:$('#editor'),input:$('#image-upload'),urlField:field('imageUrl'),status:$('#image-upload-status'),upload:stagingUpload,preview});
const manualLookup=mountSimpleTrierLookup({form,dialog:$('#editor'),request:trierRequest,getCatalog:()=>({categories,products:[]}),getEditing:()=>editing,onEdit:edit,loadContext:loadLookupContext,
 onFilled:({suggestion,categoryAllowed})=>categoryAllowed&&applyCategorySuggestion({...suggestion,review:!suggestion.category}),restoreCategory:fillSubcategories});

let categoryTouched=false,categoryManual=false;
const catMessage=document.createElement('p');catMessage.className='muted';catMessage.setAttribute('role','status');
const catSuggest=document.createElement('button');catSuggest.type='button';catSuggest.className='text-button';catSuggest.textContent='Sugerir categoria pelo nome';
field('category').parentElement.append(catSuggest,catMessage);
const protectLabel=document.createElement('label');protectLabel.className='full';protectLabel.innerHTML='<span><input type="checkbox" data-protect-classification checked> Proteger esta classificação de ajustes automáticos</span>';field('category').parentElement.after(protectLabel);
const protect=protectLabel.querySelector('input');protect.onchange=()=>{categoryTouched=true;categoryManual=true;};
function applyCategorySuggestion(r){if(r.review||!r.category){catMessage.textContent=r.reason||'Revise manualmente.';return false;}if(![...field('category').options].some(o=>o.value===r.category))field('category').add(new Option(r.category,r.category));field('category').value=r.category;fillSubcategories(r.subcategory||'');categoryTouched=true;catMessage.textContent='Sugestão: '+r.category+' → '+r.subcategory+'. Confira antes de salvar.';return true;}
catSuggest.onclick=()=>{categoryManual=true;applyCategorySuggestion(suggestClassification({name:field('name').value},categories));};
field('name').addEventListener('blur',()=>{if(!editing&&!categoryManual)applyCategorySuggestion(suggestClassification({name:field('name').value},categories));});
let categories=[],pageRows=[],bulkBusy=false,bulkPending=null;const selected=new Set();
const toolbar=$('#catalog-view .toolbar');
const sort=document.createElement('select');sort.id='catalog-sort';sort.setAttribute('aria-label','Ordenar produtos');sort.innerHTML=[['brand','Marca'],['name','Nome'],['category','Categoria'],['price','Preço'],['createdAt','Data de cadastro'],['updatedAt','Data de atualização']].map(([v,t])=>`<option value="${v}">${t}</option>`).join('');toolbar.append(sort);
const pager=document.createElement('div');pager.className='toolbar';pager.innerHTML='<button type="button" class="button white" data-prev>Anterior</button><span aria-live="polite" data-page></span><button type="button" class="button white" data-next>Próxima página</button>';$('#catalog-view .panel').append(pager);
const bulk=document.createElement('div');bulk.className='bulk-status';bulk.innerHTML='<label><input type="checkbox" data-rel-all> Selecionar produtos desta página</label><span data-rel-count role="status"></span><button type="button" class="button white" data-rel-active>Ativar selecionados</button><button type="button" class="button white" data-rel-inactive>Inativar selecionados</button><button type="button" class="text-button" data-rel-clear>Limpar seleção</button><p data-rel-feedback role="status"></p>';
$('#catalog-view .table-scroll').before(bulk);
const bulkAll=bulk.querySelector('[data-rel-all]'),bulkFeedback=bulk.querySelector('[data-rel-feedback]');
const previous=pager.querySelector('[data-prev]'),next=pager.querySelector('[data-next]'),pageLabel=pager.querySelector('[data-page]');
function paintPager(){const pages=Math.max(1,Math.ceil(total/pageSize));pageLabel.textContent=`Página ${page} de ${pages}`;previous.disabled=page<=1;next.disabled=page>=pages;}
function rowMarkup(p){return `<tr><td><input type="checkbox" data-rel-product="${Number(p.id)}" aria-label="Selecionar ${esc(p.nome)}"><img src="${esc(image(p.imagem_url))}" alt="" loading="lazy"><div><strong>${esc(p.nome)}</strong><small>ID #${Number(p.id)} · ${p.variant_count?`${Number(p.variant_count)} apresentações`:esc(p.codigo_reduzido||p.detalhe||'')}</small></div></td><td class="catalog-actions"><button type="button" data-edit="${Number(p.id)}" class="text-button catalog-edit">Editar →</button></td><td class="catalog-meta" data-label="Categoria">${esc(p.categoria)}</td><td class="catalog-meta" data-label="Preço"><strong>${money(p.preco_centavos)}</strong>${p.old_price_cents>p.preco_centavos?`<small><del>${money(p.old_price_cents)}</del></small>`:''}</td><td class="catalog-meta" data-label="Estoque">${Number(p.estoque)}</td><td data-label="Status" class="catalog-meta"><span class="badge ${p.ativo?'':'off'}">${p.ativo?'Ativo':'Inativo'}</span></td></tr>`;}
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
  pageRows=result.rows;
  if(!bulkPending){const ids=new Set(pageRows.map(p=>p.id));for(const id of selected)if(!ids.has(id))selected.delete(id);}
  $('#rows').innerHTML=pageRows.map(rowMarkup).join('');
  for(const input of $('#rows').querySelectorAll('[data-rel-product]'))input.onchange=()=>{input.checked?selected.add(Number(input.dataset.relProduct)):selected.delete(Number(input.dataset.relProduct));syncBulk();};
  syncBulk();
  $('#empty').hidden=result.rows.length>0;
  $('#result-count').textContent=`${total.toLocaleString('pt-BR')} produtos encontrados`;
  paintPager();
 }catch(e){if(current!==epoch)return;$('#rows').replaceChildren();$('#empty').hidden=true;$('#result-count').textContent=e.message||'Não foi possível carregar a página.';paintPager();}
 finally{if(current===epoch)pager.removeAttribute('aria-busy');}
}
function syncBulk(){
 const pageIds=new Set(pageRows.map(p=>p.id)),onPage=[...selected].filter(id=>pageIds.has(id)).length;
 bulkAll.checked=!!pageRows.length&&onPage===pageRows.length;bulkAll.indeterminate=onPage>0&&!bulkAll.checked;
 bulkAll.disabled=bulkBusy||!!bulkPending||!pageRows.length;
 bulk.querySelector('[data-rel-count]').textContent=`${selected.size} selecionado(s)`;
 for(const b of bulk.querySelectorAll('button'))b.disabled=bulkBusy||!selected.size;
 bulk.querySelector('[data-rel-clear]').disabled=bulkBusy||!!bulkPending||!selected.size;
 for(const el of $('#rows').querySelectorAll('[data-rel-product]')){el.checked=selected.has(Number(el.dataset.relProduct));el.disabled=bulkBusy||!!bulkPending;}
}
bulkAll.onchange=()=>{selected.clear();if(bulkAll.checked)pageRows.forEach(p=>selected.add(p.id));syncBulk();};
bulk.querySelector('[data-rel-clear]').onclick=()=>{selected.clear();syncBulk();};
async function applyBulk(active){
 if(bulkBusy||busy)return;
 let operations=pageRows.filter(p=>selected.has(p.id)&&p.ativo!==active).map(p=>({operation:'patch',id:p.id,expectedRevision:p.row_revision,patch:{active}}));
 if(bulkPending){if(bulkPending.active!==active){bulkFeedback.textContent='Confirme o lote pendente antes de iniciar outro.';return;}operations=bulkPending.operations;}
 if(!operations.length){bulkFeedback.textContent='Os selecionados já estão nesse status.';return;}
 if(!bulkPending&&!confirm((active?'Ativar':'Inativar')+' '+operations.length+' produto(s) apenas na cópia isolada?'))return;
 if(!bulkPending)bulkPending={operations,active,version:meta.version,id:crypto.randomUUID()};
 bulkBusy=true;syncBulk();
 try{await api.batch(bulkPending.version,operations,null,bulkPending.id);selected.clear();bulkPending=null;bulkFeedback.textContent='Status atualizado na cópia isolada.';await reloadMeta();await loadPage(page);}
 catch(e){if(e.definitive)bulkPending=null;bulkFeedback.textContent=e.message+' Seleção preservada.';}
 finally{bulkBusy=false;syncBulk();}
}
bulk.querySelector('[data-rel-active]').onclick=()=>applyBulk(true);
bulk.querySelector('[data-rel-inactive]').onclick=()=>applyBulk(false);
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
 meta=result;categories=result.metadata.categories;$('#expanded-product-page').checked=result.metadata.expandedProductPage===true;
 const selected=$('#category-filter').value;$('#category-filter').replaceChildren(new Option('Todas as categorias',''),...categories.map(c=>new Option(c.name,c.name)));$('#category-filter').value=selected;
 renderMeta();categoryManager?.refresh();
}
function setView(name){
 if(!safeViews.has(name))return;
 if(view==='publications'&&name!=='publications')publications?.hide();
 view=name;++epoch;debounced.cancel();document.querySelectorAll('.view').forEach(v=>v.hidden=true);
 const root={dashboard:'#dashboard',categories:'#categories-view',stores:'#stores-view',access:'#access-view',campaigns:'#campaigns-view',registration:'#registration-view','registration-review':'#registration-review-view','registration-agent':'#registration-agent-view',photos:'#photo-queue-view',publications:'#publications-view'}[name]||'#catalog-view';
 $(root).hidden=false;document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('selected',b.dataset.view===name));
 $('#title').textContent={dashboard:'Visão geral',products:'Produtos',offers:'Ofertas e destaques',categories:'Categorias',stores:'Nossas lojas',access:'Usuários e acessos',campaigns:'Carrossel e encartes',registration:'Importar da Trier','registration-review':'Revisão Inteligente','registration-agent':'Cadastro Automático',photos:'Central de fotos',publications:'Publicações'}[name];
 $('#new-product').hidden=!['dashboard','products','offers'].includes(name);
 if(['products','offers'].includes(name))loadPage(1);
 if(name==='registration')registration?.show();
 if(name==='registration-review')registration?.showReview();
 if(name==='registration-agent')registrationAgent?.show();
 if(name==='photos')return photos?.show();
 if(name==='publications')publications?.show();
 if(name==='access')accessManager?.show();
 if(name==='campaigns')campaignManager?.show();
}
// Own an explicitly constructed image; never write user input to a generic
// element selected by ID (which could be an active-content element).
const productPreview=document.createElement('img');
productPreview.id='product-preview';productPreview.alt='Imagem do produto';productPreview.hidden=true;
document.querySelector('img#product-preview')?.replaceWith(productPreview);
function preview(){
 if(!productPreview.isConnected)return;
 let src=image(field('imageUrl').value.trim());
 if(src){
   try{
     const url=new URL(src,document.baseURI);
     const local=src.startsWith('../assets/')&&url.origin===location.origin;
     if(/[\u0000-\u001f\u007f\\]/.test(src)||url.username||url.password||(!local&&url.protocol!=='https:'))src='';
   }catch{src='';}
 }
 productPreview.hidden=!src;
 // URL-component escaping at the sink preserves existing encoded paths and
 // query strings. No HTML parser or unvalidated scheme is used.
 if(src)productPreview.src=src.replace(/[<>"']/g,c=>({'<':'%3C','>':'%3E','"':'%22',"'":'%27'}[c]));else productPreview.removeAttribute('src');
}
field('imageUrl').addEventListener('input',preview);field('category').onchange=()=>{categoryTouched=categoryManual=true;fillSubcategories();shade.sync();};field('subcategory').onchange=()=>{categoryTouched=categoryManual=true;shade.sync();};
function variantRow(v={}){
 const row=document.createElement('div');row.className='variant';row.dataset.id=String(v.id||++variantId);
 const fields=[['size','Tamanho','text',v.size||''],['packageQuantity','Qtd. por pacote','number',v.packageQuantity||1],['shortCode','Código reduzido','text',v.shortCode||''],['price','Preço (R$)','number',v.priceCents!=null?v.priceCents/100:''],['stockQuantity','Estoque','number',v.stockQuantity||0]];
 for(const [key,label,type,value]of fields){const l=document.createElement('label');l.append(document.createTextNode(label));const input=document.createElement('input');input.type=type;input.dataset.field=key;input.value=value;if(type==='number'){input.min=key==='stockQuantity'?'0':key==='price'?'0.01':'1';input.step=key==='price'?'0.01':'1';}input.required=['size','packageQuantity','stockQuantity'].includes(key);l.append(input);row.append(l);}
 const remove=document.createElement('button');remove.type='button';remove.setAttribute('aria-label','Remover tamanho');remove.textContent='×';remove.onclick=()=>row.remove();row.append(remove);$('#variants').append(row);shade.decorate(row,v);mountVariantLookup(row,{request:trierRequest,getCatalog:()=>({products:[]}),getProductId:()=>editing?.id,loadContext:loadLookupContext});shade.sync();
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
   form.reset();categoryTouched=categoryManual=false;protect.checked=p.classification?.locked??!editing;catMessage.textContent='';fillCategories(p.category);fillSubcategories(p.subcategory||'');
   for(const n of ['name','brand','detail','shortCode','ean','imageUrl','stockQuantity','badge'])field(n).value=p[n]??'';
   field('price').value=p.priceCents?p.priceCents/100:'';field('oldPrice').value=p.oldPriceCents?p.oldPriceCents/100:'';
   for(const n of ['active','featured','availableStore1','availableStore2'])field(n).checked=!!p[n];
   field('variantType').value=p.variantType||'size';$('#variants').replaceChildren();(p.variants||[]).forEach(variantRow);shade.sync();preview();
   $('#form-error').textContent='';$('#editor-title').textContent=editing?'Editar produto':'Novo produto';$('#preview-product-page').disabled=!editing;deleteButton.hidden=!editing;
   productImageUpload.reset();if(!$('#editor').open)$('#editor').showModal();document.dispatchEvent(new Event('dv-product-edit'));
 }catch(e){say(e.message);}
}
function productFromForm(){
 const id=editing?.id??0;
 const p={...(editing||{id,sortOrder:0,tone:'amber',createdAt:newCreatedAt}),id,variantType:field('variantType').value};
 for(const n of ['name','brand','detail','shortCode','ean','imageUrl','category','subcategory','badge'])p[n]=field(n).value.trim();
 p.priceCents=Math.round(Number(field('price').value)*100);p.oldPriceCents=Math.round(Number(field('oldPrice').value||0)*100);p.stockQuantity=Number(field('stockQuantity').value);
 for(const n of ['active','featured','availableStore1','availableStore2'])p[n]=field(n).checked;
 p.variants=[...$('#variants').children].map((row,i)=>{const f=k=>row.querySelector('[data-field="'+k+'"]').value,old=editing?.variants?.find(v=>v.id===Number(row.dataset.id));return mergeEditedVariant(old,{id:Number(row.dataset.id),productId:id,size:f('size').trim(),packageQuantity:Number(f('packageQuantity')),shortCode:f('shortCode').trim().toUpperCase(),priceCents:f('price')?Math.round(Number(f('price'))*100):null,stockQuantity:Number(f('stockQuantity')),sortOrder:i,...(shade.isShade()?shade.read(row):{})});});
 if(editing&&canonicalCode(p.shortCode)!==canonicalCode(editing.shortCode))delete p.trier;const source=manualLookup.sourceFor(p);if(source)p.trier=source;
 if(!editing||categoryTouched||p.category!==editing.category||p.subcategory!==editing.subcategory)p.classification={locked:protect.checked,source:'manual'};
 if((p.variantType==='shade'||p.subcategory==='Fraldas')&&(!p.variants.length||p.shortCode||p.variants.some(v=>!v.shortCode)))throw Error('Informe um código próprio para cada apresentação, sem código geral.');
 p.imagePending=p.imageUrl==='assets/product-pending.svg';if(p.registration&&typeof p.registration==='object'&&!Array.isArray(p.registration))p.registration={...p.registration,pending:p.imagePending};
 const next={categories:structuredClone(categories),products:[p]};ensureClassification(next,p.category,p.subcategory);
 const cat=next.categories.find(c=>c.name===p.category);if(!cat)throw Error('Categoria equivalente já existe. Revise antes de salvar.');
 validateCatalog(next,{previousCatalog:{categories,products:editing?[editing]:[]}});
 return {p,metadataPatch:JSON.stringify(categories)===JSON.stringify(next.categories)?null:{categories:next.categories}};
}
function requestFor(operation,product){
 const fingerprint=JSON.stringify({operation,product,id:editing?.id??null,revision});
 if(pending){if(pending.fingerprint!==fingerprint)throw Error('Há uma gravação sem confirmação. Reenvie a mesma alteração ou confira o produto antes de iniciar outra.');return pending.id;}
 pending={fingerprint,id:crypto.randomUUID()};return pending.id;
}
async function afterWrite(){pending=null;busy=false;closeEditor();say(runtime?'Produto salvo no rascunho.':'Produto salvo na cópia isolada.');await reloadMeta();if(view==='products'||view==='offers')await loadPage(page);}
form.onsubmit=async e=>{
 e.preventDefault();if(busy)return;const btn=form.querySelector('[type=submit]');busy=true;btn.disabled=true;
 try{const operation=editing?'update':'insert',{p,metadataPatch}=productFromForm(),rid=requestFor(operation,{p,metadataPatch});
   if(metadataPatch)await api.batch(meta.version,[{operation,id:editing?p.id:null,expectedRevision:editing?revision:null,product:p}],metadataPatch,rid);
   else if(editing)await api.save(p,revision,rid);else await api.insert(p,rid);
   await afterWrite();
 }catch(e){if(e.definitive)pending=null;$('#form-error').textContent=e.message||'Não foi possível confirmar a gravação.';}
 finally{busy=false;btn.disabled=false;}
};
const deleteButton=document.createElement('button');deleteButton.type='button';deleteButton.className='button white';deleteButton.textContent='Excluir produto';deleteButton.hidden=true;form.querySelector('.dialog-footer').prepend(deleteButton);
deleteButton.onclick=async()=>{if(!editing||busy||!confirm('Excluir somente este produto da cópia isolada?'))return;busy=true;deleteButton.disabled=true;try{await api.remove(editing.id,revision,requestFor('delete',null));await afterWrite();}catch(e){if(e.definitive)pending=null;$('#form-error').textContent=e.message;}finally{busy=false;deleteButton.disabled=false;}};
$('#preview-product-page').onclick=()=>{if(!editing)return;$('#product-page-preview-body').innerHTML=productDetailMarkup({...editing,imageUrl:image(editing.imageUrl)});$('#product-page-preview').showModal();};
$('#close-product-page-preview').onclick=()=>$('#product-page-preview').close();
$('#new-product').onclick=()=>edit();
$('#export').onclick=async()=>{
 const button=$('#export');if(button.disabled)return;button.disabled=true;
 try{await reloadMeta();const version=meta.version,seen=new Set(),parts=[];let offset=0,total=null,metadata;
  do{const result=await adminAction('relational-export-page',{version,offset,limit:100});
   if(result.version!==version||!Array.isArray(result.rows)||result.rows.length>100||!Number.isSafeInteger(result.total)||(total!=null&&result.total!==total)||result.nextOffset!==offset+result.rows.length||result.nextOffset>result.total||(result.rows.length===0&&offset<result.total))throw Error('Exportação incompleta. Reinicie.');
   if(offset===0)metadata=result.metadata;total=result.total;
   for(const p of result.rows){if(seen.has(p.id))throw Error('Produto repetido. Reinicie.');seen.add(p.id);parts.push(JSON.stringify(p));}
   offset=result.nextOffset;say('Exportando '+offset+' de '+total+' produtos…');
  }while(offset<total);
  if(!metadata||seen.size!==total)throw Error('Exportação incompleta.');
  const prefix=JSON.stringify(metadata).slice(0,-1),blob=new Blob([prefix+',"products":[',parts.join(','),']}'],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='catalog-v'+version+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);say('Cópia exportada. Nenhuma publicação foi realizada.');
 }catch(e){say(e.message);}finally{button.disabled=false;}
};
let settingsPending=null;
$('#save-product-page-mode').onclick=async()=>{
 const button=$('#save-product-page-mode'),value=$('#expanded-product-page').checked;
 if(settingsPending&&settingsPending.value!==value){say('Confirme a configuração pendente antes de mudar novamente.');return;}
 settingsPending=settingsPending||{value,version:meta.version,id:crypto.randomUUID()};button.disabled=true;
 try{await api.batch(settingsPending.version,[],{expandedProductPage:value},settingsPending.id);settingsPending=null;await reloadMeta();say('Configuração salva na cópia isolada.');}
 catch(e){if(e.definitive)settingsPending=null;say(e.message);}
 finally{button.disabled=false;}
};
document.addEventListener('click',e=>{const nav=e.target.closest('[data-view]');if(nav)setView(nav.dataset.view);const item=e.target.closest('[data-edit]');if(item)edit(Number(item.dataset.edit));const cat=e.target.closest('[data-category]');if(cat){$('#category-filter').value=cat.dataset.category;setView('products');}});
if(await authorize()){
 categoryManager=mountRelationalCategories({meta:()=>meta,reload:reloadMeta,api,action:adminAction,onEdit:edit,canAuto:()=>!busy&&!bulkBusy&&!pending&&!bulkPending});
 publications=mountPublications({root:$('#publications-view'),action:(name,body)=>adminAction(name==='publication-detail'?'relational-publication-detail':name,body)});
 const neur=mountNeurAI({getCatalog:()=>meta?{...meta.metadata,products:[]}:null,getVersion:()=>meta?.version,reloadCatalog:reloadMeta,
  action:(action,body)=>adminAction(action==='price-batch'&&!runtime?'relational-price-batch':action,body),
  onSaved:()=>{if(['products','offers'].includes(view))loadPage(page);},onEdit:edit,onOrganize:()=>{setView('categories');categoryManager?.openReview();},
  relational:{runtime,context:codes=>adminAction('relational-price-context',{codes})}});
 neur.enable(membership);
 if(['admin','owner'].includes(membership.role)){
  safeViews.add('registration');safeViews.add('registration-review');safeViews.add('registration-agent');
  registration=mountRegistration({getCatalog:()=>({...meta.metadata,products:[]}),getVersion:()=>meta.version,
   reload:reloadMeta,save:()=>{throw Error('Use o cadastro relacional.');},onEdit:edit,onNew:edit,setView,notify:say,
   relational:{context:rows=>adminAction('relational-registration-context',{rows:rows.map(r=>({name:r.name,shortCode:r.shortCode,ean:r.ean,externalId:r.externalId})),targetIds:[]}),targets:query=>api.page({limit:30,search:query}),
   review:offset=>adminAction('relational-registration-review',{offset,limit:10}),
   saveReview:async(next,ctx)=>{const operations=next.products.flatMap(p=>{const old=ctx.rows.find(r=>r.produto.id===p.id),patch={};for(const k of ['brand','detail','category','subcategory','classification','reviewIgnores'])if(JSON.stringify(p[k])!==JSON.stringify(old.produto[k]))patch[k]=p[k];return Object.keys(patch).length?[{operation:'patch',id:p.id,expectedRevision:old.revision,patch}]:[];});const metadataPatch=JSON.stringify(next.categories)===JSON.stringify(meta.metadata.categories)?null:{categories:next.categories};if(operations.length||metadataPatch)await api.batch(ctx.version,operations,metadataPatch,crypto.randomUUID());}
   }});
  registration.enable(membership);document.querySelector('[data-view="registration"]').hidden=false;
  safeViews.add('photos');
  photos=mountPhotoQueue({getCatalog:()=>({...meta.metadata,products:[]}),getVersion:()=>meta.version,reload:reloadMeta,
   save:()=>{throw Error('Use a central relacional.');},upload:stagingUpload,
   action:(action,payload)=>adminAction(runtime?action:'relational-'+action,payload),notify:say,onEdit:edit,setView,
   relational:{page:params=>adminAction('relational-photo-page',params),
    load:async(ids,version)=>{const rows=[];for(const id of ids){const d=await api.detail(id);if(!d?.produto)throw Error('Produto removido.');rows.push(d);}const m=await api.metadata();if(m.version!==version)throw Error('Catálogo alterado. Recarregue e revise.');return rows;},
    save:async(next,loaded,version)=>{const operations=next.products.flatMap(p=>{const old=loaded.find(r=>r.produto.id===p.id);const patch={};for(const key of ['imageUrl','imagePending','registration','photoReview','variants'])if(JSON.stringify(old.produto[key])!==JSON.stringify(p[key]))patch[key]=p[key];return Object.keys(patch).length?[{operation:'patch',id:p.id,expectedRevision:old.revision,patch}]:[];});
     if(operations.length)await api.batch(version,operations,null,crypto.randomUUID());return true;}
   }});
  photos.enable(membership);document.querySelector('[data-view="photos"]').hidden=false;
  registrationAgent=mountRegistrationAgent({registration,photos,getCatalog:()=>({...meta.metadata,products:[]}),setView,relational:true});registrationAgent.enable(membership);
  document.querySelector('[data-view="registration-agent"]').hidden=false;document.querySelector('[data-view="registration-review"]').hidden=false;
 }
 if(runtime){
  safeViews.add('campaigns');safeViews.add('access');accessManager=mountAccess({action:adminAction,onOpen:()=>setView('access')});await accessManager.enable(membership);
  campaignManager=mountCampaignManager(membership);mountTrierStatus(membership);$('#publish').hidden=membership.role!=='admin';
  $('#publish').onclick=async()=>{if(membership.role!=='admin')return;const button=$('#publish');button.disabled=true;try{await reloadMeta();const result=await adminAction('publish',{version:meta.version});say(result.notice||'Publicação solicitada. Aguarde confirmação.');await refreshPublication();setView('publications');}catch(e){say(e.message);button.disabled=false;}};
  try{await Promise.all([refreshTraffic(),refreshPublication()]);}catch{}setInterval(()=>{if(!document.hidden)refreshPublication();},15000);
 }
 document.querySelectorAll('[data-view]').forEach(b=>{if(!safeViews.has(b.dataset.view))b.hidden=true;});
 if(!runtime)for(const selector of ['#publish','#manage-users','.traffic','#publication-status'])$(selector).hidden=true;
 if(!runtime){$('.notice strong').textContent='Cópia relacional isolada';$('.notice p').textContent='Cadastro, pesquisa, edição e importação revisada em teste. Publicação e demais escritores ainda não ativados. A central de fotos depende de configuração isolada.';
 $('#subtitle').textContent='Prévia isolada — nenhuma alteração no catálogo oficial.';}
 try{await reloadMeta();setView('dashboard');$('#new-product').disabled=false;}
 catch(e){$('#subtitle').textContent=e.message;$('#new-product').disabled=true;sort.disabled=true;document.querySelectorAll('[data-view]').forEach(b=>b.disabled=true);}
}

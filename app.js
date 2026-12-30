import { config as publicConfig } from './public-config.js';
import { createPublicCatalogClient } from './catalog-relational-public.js';
import { debounceCatalogSearch } from './catalog-relational-utils.js';
import {photoCredit} from './photo-credits.js';
import {isShade,variantLabel,variantImage,variantPrompt} from './product-variants.js';
import { mountSearchSuggestions } from './search-suggestions.js';
import { loadInventory, startInventoryUpdates } from './trier-inventory.js';
import { productThumbnail } from './product-images.js';
import { sortCatalogProducts } from './product-order.js';
import { mountCartChat } from './cart-chat.js?v=20261021-privacy-cart';
import { stockMarkup, stockState, refreshStockMarkup } from './product-stock.js';
import { money, filterProducts, sanitizeCart, cartTotal, orderMessage, unitPrice, priceInfo, priceHtml } from './catalog-utils.js';
import { categoryHref, resolveCategoryRoute, categoryPresentation, priceBands, filterCategoryFacets } from './category-navigation.js';
import { buildHomeMerchandising } from './home-merchandising.js';
import { mountStoreHours } from './store-hours.js';
const paths = {
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
  cart:'<path d="M2 3h3l3 13h11l3-10H6m3 6h11"/><circle cx="10" cy="21" r="1"/><circle cx="18" cy="21" r="1"/>',
  heart:'<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>',
  truck:'<path d="M1 4h13v13H1zM14 9h5l4 4v4h-9M4 8H1"/><circle cx="5" cy="18" r="3"/><circle cx="18" cy="18" r="3"/>',
  tag:'<path d="M20 3h-8L2 13l9 9L22 11V3z"/><circle cx="17" cy="8" r="1"/>',
  user:'<circle cx="12" cy="7" r="4"/><path d="M3 22v-3a9 9 0 0 1 18 0v3Z"/>',
  pin:'<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  menu:'<path d="M3 6h18M3 12h18M3 18h18"/>',
  pill:'<path d="m9 3-6 6a7 7 0 0 0 10 10l6-6A7 7 0 0 0 9 3Zm-3 3 12 12M12 5l4 4"/>',
  bottle:'<path d="M8 9h8a3 3 0 0 1 3 3v9H5v-9a3 3 0 0 1 3-3Zm2 0V4h4v5M8 2h9v2M8 14h8"/>',
  leaf:'<path d="M12 22C5 19 2 14 3 7c6 0 11 4 10 11M12 22c-2-10 1-17 10-20 1 9-2 15-9 18M7 12l5 10m5-13-5 13"/>',
  baby:'<path d="M5.7 9.1a3.5 3.5 0 1 1 3.6-5.2q2.7-.8 5.4 0a3.5 3.5 0 1 1 3.6 5.2q2.2 2.3 2.2 5.3c0 4.4-3.8 6.6-8.5 6.6s-8.5-2.2-8.5-6.6q0-3 2.2-5.3Z"/><path d="M8.3 12.4h.1m7.2 0h.1M10.5 15q1.5-1 3 0l-1.5 1.5L10.5 15ZM12 16.5v1m-2.2 0q2.2 2 4.4 0"/>',
  flower:'<path d="M12 21C4 19 2 15 2 10c6 0 10 3 10 11Zm0 0c8-2 10-6 10-11-6 0-10 3-10 11Zm0-1C5 13 7 7 12 2c5 5 7 11 0 18Z"/>',
  bolt:'<path d="M13 2 3 14h7l-1 8L21 9h-8l1-7Z"/>',
  percent:'<circle cx="12" cy="12" r="10"/><path d="m8 16 8-8"/><circle cx="8" cy="8" r="1.5"/><circle cx="16" cy="16" r="1.5"/>',
  shield:'<path d="m12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6zM8 12l3 3 6-6"/>',
  store:'<path d="M3 10v12h18V10M2 3h20v5a3 3 0 0 1-5 2 3 3 0 0 1-5 0 3 3 0 0 1-5 0 3 3 0 0 1-5-2ZM9 22v-8h6v8"/>',
  message:'<path fill="currentColor" stroke="none" d="M20.52 3.48A11.9 11.9 0 0 0 12.04 0C5.43 0 .06 5.37.06 11.98c0 2.11.55 4.17 1.6 5.99L0 24l6.17-1.62a11.96 11.96 0 0 0 5.87 1.5h.01C18.65 23.88 24 18.51 24 11.91c0-3.19-1.24-6.19-3.48-8.43ZM12.05 21.86h-.01a9.94 9.94 0 0 1-5.07-1.39l-.36-.21-3.67.96.98-3.58-.24-.37a9.92 9.92 0 0 1-1.52-5.29c0-5.49 4.47-9.96 9.97-9.96a9.87 9.87 0 0 1 7.04 2.92 9.9 9.9 0 0 1 2.91 7.05c0 5.48-4.48 9.87-10.03 9.87Zm5.46-7.43c-.3-.15-1.77-.87-2.04-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.95 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.18-.3-.02-.46.13-.61.14-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.49s1.07 2.89 1.22 3.09c.15.2 2.11 3.22 5.11 4.52.71.3 1.26.49 1.69.63.71.22 1.35.19 1.85.11.57-.08 1.77-.72 2.02-1.42.25-.7.25-1.29.17-1.42-.07-.12-.27-.2-.57-.35Z"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  phone:'<path d="m4 3 4-1 3 5-2 2c1 3 3 5 6 6l2-2 5 3-1 4C10 24 0 13 4 3Z"/>',
  plus:'<path d="M12 4v16M4 12h16"/>',close:'<path d="m5 5 14 14M19 5 5 19"/>'
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.heart}</svg>`;
const imageSrc = value => { try { return new URL(String(value || ''), import.meta.url).href; } catch { return String(value || ''); } };
const renderIcons = (root = document) => root.querySelectorAll('[data-icon]').forEach(el => el.innerHTML = icon(el.dataset.icon));
renderIcons();
mountStoreHours();
const $ = s => document.querySelector(s);
const categoryPage = document.body.classList.contains('category-page');
const infoPage = document.body.classList.contains('info-page');
const publicSort=document.createElement('select');publicSort.className='catalog-sort';publicSort.setAttribute('aria-label','Ordenar produtos');publicSort.innerHTML=[['default','Ordenação padrão'],['brand','Marca'],['name','Nome'],['category','Categoria'],['price','Menor preço'],['createdAt','Mais recentes'],['updatedAt','Atualizados recentemente']].map(([v,t])=>`<option value="${v}">${t}</option>`).join('');document.querySelector('.catalog-meta')?.append(publicSort);publicSort.onchange=()=>{all=true;limit=relationalPreview?relPageSize:12;renderProducts();};
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* The catalog also works without browser storage. */ } };
const relationalPreview=publicConfig.relationalPreview===true;
const publicCatalog=createPublicCatalogClient(publicConfig);
const relPageSize=24;
let relMeta=null,relVisible=[],relTotal=0,relKey='',relSequence=0,relAbort=null,relHome=null,relHomeLoading=false;
function mergePublicRows(rows){const map=new Map(products.map(p=>[p.id,p]));for(const p of rows)map.set(p.id,p);products=[...map.values()];}
function publicRowsForCart(value){return Array.isArray(value)?value.map(p=>p?.id).filter(Number.isSafeInteger):[];}
function relCategoryCount(c,s=''){return (relMeta?.facets||[]).filter(f=>f.category===c&&(!s||f.subcategory===s)).reduce((n,f)=>n+Number(f.count),0);}
let expandedProductPage = false;
let chatCart;
let products = [], categories = [], cart = [], favorites = [], category = 'Todos', subcategory = '', query = '', favoriteOnly = false, all = false, limit = relationalPreview?relPageSize:12, toastTimer;
let categoryRoute = null;
let homeOffersOnly=false;
const facets={brand:'',price:'',offers:false};
function renderFacetOptions(){
  if(!categoryPage)return;
  const names=[...new Set((relationalPreview?(relMeta?.facets||[]).filter(f=>f.category===category&&(!subcategory||f.subcategory===subcategory)):filterProducts(products,{category,subcategory})).map(p=>p.brand).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
  $('#category-brand').replaceChildren(new Option('Todas as marcas',''),...names.map(name=>new Option(name,name)));
  if(!names.includes(facets.brand))facets.brand='';$('#category-brand').value=facets.brand;
  $('#category-price').replaceChildren(...priceBands.map(([value,label])=>new Option(label,value)));$('#category-price').value=facets.price;
}
if(categoryPage){
  for(const [selector,key] of [['#category-brand','brand'],['#category-price','price'],['#category-discounts','offers']])$(selector).addEventListener('change',event=>{facets[key]=key==='offers'?event.target.checked:event.target.value;limit=relationalPreview?relPageSize:12;renderProducts();});
  $('#category-facets-toggle').onclick=()=>{const button=$('#category-facets-toggle');const open=button.getAttribute('aria-expanded')!=='true';button.setAttribute('aria-expanded',String(open));$('#category-facets').classList.toggle('is-open',open);button.querySelector('span').textContent=open?'−':'+';};
}

const searchSuggestions=mountSearchSuggestions({input:$('#search'),form:$('#search-form'),list:$('#search-suggestions'),status:$('#search-suggestions-status'),getProducts:()=>relationalPreview?relVisible:categoryPage ? (categoryRoute ? filterProducts(products,{category,subcategory}) : []) : products,onSelect:product=>showDetail(product.id)});

const whatsapp = text => `https://wa.me/5517996630482?text=${encodeURIComponent(text)}`;
function toast(message) { $('#toast').textContent = message; $('#toast').classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 3000); }
function openDialog(dialog) { if (!dialog.open) dialog.showModal(); }
document.querySelectorAll('dialog').forEach(dialog => {
  dialog.querySelectorAll('[data-close]').forEach(button => button.onclick = () => dialog.close());
  dialog.addEventListener('click', event => { if(event.target === dialog) { const r = dialog.getBoundingClientRect(); if(event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close(); } });
});
function updateCounts() {
  $('#cart-count').textContent = cart.reduce((s, i) => s+i.qty, 0); $('#cart-total').textContent = money(cartTotal(cart, products));
  if($('#favorite-count'))$('#favorite-count').textContent=favorites.length; $('#favorites')?.setAttribute('aria-pressed', String(favoriteOnly));
  save('dv-cart', cart); save('dv-favorites', favorites); chatCart?.update();
}
function shadeCardStock(p) {
  const states=p.variants.map(v=>stockState(p,v.size));
  const available=states.filter(s=>s.known&&s.available).length;
  const unknown=states.filter(s=>!s.known).length;
  const count=unknown?states.length:available;
  const label=unknown?`${count} ${count===1?'tonalidade cadastrada':'tonalidades cadastradas'}`:`${count} ${count===1?'tonalidade disponível':'tonalidades disponíveis'}`;
  return `<div class="shade-card-stock"><strong>${label}</strong><small>${unknown?'Consulte o estoque por cor':available===0?'Sem estoque na Loja 2':'Estoque · Loja 2'}</small></div>`;
}
function syncShadeDrawer(p) {
  const dialog=$('#detail-dialog'),select=$('#variant');
  if(!dialog.classList.contains('shade-drawer')||!select)return;
  for(const option of select.options) if(option.value){const s=stockState(p,option.value);option.disabled=s.known&&!s.available;}
  const v=p.variants.find(v=>v.size===select.value),state=v?stockState(p,v.size):null;
  if(state?.known&&!state.available){select.value='';select.dispatchEvent(new Event('change'));return;}
  dialog.querySelectorAll('[data-stock-size]').forEach(b=>{
    const option=p.variants.find(item=>item.size===b.dataset.stockSize);
    if(!option)return;
    const price=money(unitPrice(p,option.size));
    b.setAttribute('aria-pressed',String(Boolean(v&&option.size===v.size)));
    let rowPrice=b.querySelector('.shade-row-price');
    if(!rowPrice){rowPrice=document.createElement('small');rowPrice.className='shade-row-price';b.append(rowPrice);}
    rowPrice.textContent=price;
    const stock=stockState(p,option.size);
    b.setAttribute('aria-label',variantLabel(p,option)+': '+stock.label+' — '+price);
  });
  $('#shade-pick-status').textContent=v?`Selecionada: ${variantLabel(p,v)}`:'Escolha uma tonalidade para continuar';
  $('#detail-add').disabled=!v;
}
function productCard(p) {
  const discount = priceInfo(p).discount;
  const categoryLabel = p.subcategory ? `${p.category === 'Perfumaria e Cuidados Pessoais' ? 'Cuidados pessoais' : p.category} · ${p.subcategory}` : (p.category === 'Perfumaria e Cuidados Pessoais' ? 'Cuidados pessoais' : p.category);
  return `<article class="product-card${p.variants.length?'':' product-card--single'}"><button class="favorite" data-favorite="${p.id}" aria-label="${favorites.includes(p.id)?'Remover':'Adicionar'} ${escape(p.name)} ${favorites.includes(p.id)?'dos':'aos'} favoritos" aria-pressed="${favorites.includes(p.id)}">${icon('heart')}</button><button class="product-image" data-detail="${p.id}" aria-label="Ver detalhes de ${escape(p.name)}"><img src="${escape(productThumbnail(p.imageUrl))}" alt="${escape(p.name)}" loading="lazy" width="180" height="180"></button><div class="product-card-body">${discount ? `<span class="offer-badge" aria-label="Desconto de ${discount}%">OFERTA</span>`:''}${photoCredit(p)}<p class="product-category${p.subcategory==='Nutracêuticos'?' product-category--nutra':''}">${escape(categoryLabel)}</p><h3><button data-detail="${p.id}">${escape(p.name)}</button></h3><p class="product-detail">${escape(p.variants.length ? (isShade(p)?'Escolha sua cor':'Vários tamanhos disponíveis') : p.detail)}</p>${isShade(p)&&p.variants.length?shadeCardStock(p):stockMarkup(p,{selectable:true})}<div class="product-card-actions"><div class="product-price">${priceHtml(p)}</div><button class="add-button" data-add="${p.id}">${icon('cart')} ${p.variants.length ? (isShade(p)?'Escolher tonalidade':'Escolher tamanho'):'Adicionar'}</button></div></div></article>`;
}
function renderHomeMerchandising(){
  const host=$('#home-merchandising');if(!host)return;
  const visible=!all&&category==='Todos'&&!query&&!favoriteOnly;host.hidden=!visible;if(!visible)return;
  const offsets=new Map([...host.querySelectorAll('.merch-track')].map(track=>[track.id,track.scrollLeft]));
  const data=relationalPreview?relHome:buildHomeMerchandising(products,categories);if(!data){host.hidden=true;return;}
  const heading=(title,href)=>`<div class="merch-heading"><h2>${escape(title)}</h2>${href?`<a href="${escape(href)}" class="text-button">Ver todos ${icon('arrow')}</a>`:''}</div>`;
  const shelf=row=>{const title=row.title||categoryPresentation(row.category).label;const href=row.category?categoryHref(row.category):row.id==='extra-offers'?'index.html?catalogo=1&ofertas=1#ofertas':'index.html?catalogo=1#ofertas';return `<section class="merch-shelf" aria-labelledby="${row.id}-title"><div class="merch-heading"><h2 id="${row.id}-title">${escape(title)}</h2><a class="text-button" href="${escape(href)}">Ver todos ${icon('arrow')}</a></div><div class="merch-scroll"><div class="merch-track" id="${row.id}" data-count="${row.items.length}" tabindex="0" aria-label="${escape(title)}">${row.items.map(productCard).join('')}</div>${row.items.length>4?`<button class="merch-arrow is-prev" type="button" data-scroll-shelf="${row.id}" data-direction="-1" aria-label="Produtos anteriores" hidden>‹</button><button class="merch-arrow is-next" type="button" data-scroll-shelf="${row.id}" data-direction="1" aria-label="Mais produtos da vitrine">›</button>`:''}</div></section>`;};
  const tiles=data.subcategories.length?`<section class="merch-subcategories">${heading('Encontre o que você precisa','')}<div class="merch-tile-grid">${data.subcategories.map(s=>`<a class="merch-tile" href="${escape(categoryHref(s.category,s.name))}"><span><strong>${escape(s.name)}</strong><small>${s.count} ${s.count===1?'produto':'produtos'}</small><span class="merch-tile-link">Explorar ${icon('arrow')}</span></span><img src="${escape(productThumbnail(s.product.imageUrl))}" alt="" width="120" height="120" loading="lazy"></a>`).join('')}</div></section>`:'';
  const brands=data.brands.length?`<section class="merch-brands">${heading('Marcas do catálogo','')}<div class="merch-brand-grid">${data.brands.map(b=>`<a href="index.html?busca=${encodeURIComponent(b.name)}#ofertas">${escape(b.name)} ${icon('arrow')}</a>`).join('')}</div></section>`:'';
  host.innerHTML=data.rows.slice(0,1).map(shelf).join('')+tiles+data.rows.slice(1,3).map(shelf).join('')+brands+data.rows.slice(3).map(shelf).join('');
  for(const track of host.querySelectorAll('.merch-track')){
    if(offsets.has(track.id))track.scrollLeft=offsets.get(track.id);
    const previous=track.parentElement.querySelector('.is-prev'),next=track.parentElement.querySelector('.is-next');
    const sync=()=>{if(previous)previous.hidden=track.scrollLeft<=2;if(next)next.hidden=track.scrollLeft+track.clientWidth>=track.scrollWidth-2;};
    track.addEventListener('scroll',sync,{passive:true});requestAnimationFrame(sync);
  }
  host.querySelectorAll('[data-scroll-shelf]').forEach(button=>button.onclick=()=>{const track=document.getElementById(button.dataset.scrollShelf);track.scrollBy({left:Number(button.dataset.direction)*track.clientWidth*.85,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});});
}
function renderSubfilters() {
  const host = $('#subfilters'); if (!host) return;
  const selected = categories.find(c => c.name === category);
  const subs = selected?.subcategories?.filter(s => s.active !== false) || [];
  host.hidden = category === 'Todos' || !subs.length;
  if (host.hidden) { host.innerHTML = ''; return; }
  if (categoryPage) {
    const options = [{name:''}, ...subs];
    const offset=host.querySelector('.category-type-list')?.scrollLeft || 0;
    host.innerHTML = '<h3>Tipo de produto</h3><div class="category-type-list">' + options.map(s => `<a href="${escape(categoryHref(category,s.name))}" data-category="${escape(category)}" data-subcategory="${escape(s.name)}" ${!s.name?'aria-label="'+escape(categoryPresentation(category).label+' — Todos os tipos')+'"':''} ${subcategory===s.name?'aria-current="page"':''}><span>${escape(s.name || categoryPresentation(category).label)}</span><small>${relationalPreview?relCategoryCount(category,s.name):filterProducts(products,{category,subcategory:s.name}).length}</small></a>`).join('')+'</div>';
    host.querySelector('.category-type-list').scrollLeft=offset;
    return;
  }
  host.innerHTML = `<button data-category="${escape(category)}" aria-pressed="${!subcategory}">Todos</button>` + subs.map(s => `<button data-category="${escape(category)}" data-subcategory="${escape(s.name)}" aria-pressed="${subcategory === s.name}">${escape(s.name)}</button>`).join('');
}
function renderCategoryIntro() {
  if (!categoryPage) return;
  const presentation = categoryRoute ? categoryPresentation(category) : {label:'Categoria não encontrada',image:'',tone:'default'};
  $('#products-title').textContent = presentation.label;
  $('#category-breadcrumb').textContent = presentation.label;
  $('#category-description').textContent = categoryRoute ? (subcategory || 'Encontre todos os produtos desta categoria.') : 'Volte ao início para escolher uma categoria disponível.';
  $('#category-intro').dataset.tone = presentation.tone;
  $('#category-filter-panel').hidden = !categoryRoute;
  const art = $('#category-image'); art.hidden = !presentation.image;
  if (presentation.image) art.src = new URL('assets/categories/'+presentation.image,import.meta.url).href;
  document.title = [subcategory,presentation.label,'Droga Vida Popular'].filter(Boolean).join(' | ');
}
function renderProducts() {
  if(relationalPreview){return renderRelationalProducts();}
  searchSuggestions.refresh();
  if(infoPage){updateCounts();return;}
  renderSubfilters();
  const matching = filterProducts(products, { category, subcategory, query, favorites: favoriteOnly ? favorites : null });
  const filtered = categoryPage ? filterCategoryFacets(matching,facets) : homeOffersOnly ? matching.filter(p=>priceInfo(p).discount>0) : matching;
  const displayed = all || category !== 'Todos' || query || favoriteOnly ? sortCatalogProducts(filtered,publicSort.value==='default'?'brand':publicSort.value) : filtered.filter(p => p.featured);
  if (categoryPage) renderCategoryIntro();
  else $('#products-title').textContent = favoriteOnly ? 'Seus favoritos' : query ? 'Resultado da busca' : homeOffersOnly ? 'Todas as ofertas' : category !== 'Todos' ? (subcategory || category) : all ? 'Todos os produtos' : 'Ofertas em destaque';
  $('#ofertas').classList.toggle('is-home', !all && category === 'Todos' && !query && !favoriteOnly);
  $('#results').textContent = `${displayed.length} ${displayed.length === 1 ? 'produto encontrado':'produtos encontrados'}${query ? ` para “${query}”` : ''}`;
  $('#products').innerHTML = displayed.length ? displayed.slice(0,limit).map(productCard).join('') : `<div class="empty"><h3>${favoriteOnly ? 'Seus favoritos ficam aqui.' : 'Não encontramos produtos nesta seleção.'}</h3><p>${favoriteOnly ? 'Toque no coração dos produtos que você gosta.' : 'Nossa equipe pode consultar a disponibilidade para você.'}</p><a class="button red-button" href="${whatsapp('Olá! Gostaria de consultar '+(query || subcategory || category)+'.')}" target="_blank" rel="noopener noreferrer">Consultar no WhatsApp ${icon('arrow')}</a></div>`;
  if (categoryPage && !categoryRoute) $('#products').innerHTML='<div class="empty"><h3>Esta categoria não está disponível.</h3><a class="button red-button" href="index.html">Voltar ao início</a></div>';
  $('#load-more').hidden = displayed.length <= limit; $('#clear-filters').hidden = categoryPage ? !query && !favoriteOnly && !subcategory && !facets.brand && !facets.price && !facets.offers : category === 'Todos' && !query && !favoriteOnly && !subcategory && !homeOffersOnly;
  $('#show-all').hidden = categoryPage || all;
  document.querySelectorAll('#filters button[data-category]').forEach(el => el.setAttribute('aria-pressed',String(el.dataset.category === category)));
  document.querySelectorAll('#category-menu a[data-category], header .nav a[data-category]').forEach(el => { if(categoryPage && el.dataset.category===category)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current'); });
  document.querySelectorAll('#subfilters button[data-subcategory]').forEach(el => el.setAttribute('aria-pressed',String(el.dataset.subcategory === subcategory)));
  updateCounts();
  renderHomeMerchandising();
}

function renderRelationalGrid(){
  searchSuggestions.refresh();if(infoPage){updateCounts();return;}
  renderSubfilters();
  if(categoryPage)renderCategoryIntro();
  else $('#products-title').textContent=favoriteOnly?'Seus favoritos':query?'Resultado da busca':homeOffersOnly?'Todas as ofertas':category!=='Todos'?(subcategory||category):all?'Todos os produtos':'Ofertas em destaque';
  $('#ofertas').classList.toggle('is-home',!all&&category==='Todos'&&!query&&!favoriteOnly);
  $('#results').textContent=`${relTotal} ${relTotal===1?'produto encontrado':'produtos encontrados'}${query?` para “${query}”`:''}`;
  $('#products').innerHTML=relVisible.length?relVisible.map(productCard).join(''):`<div class="empty"><h3>${favoriteOnly?'Seus favoritos ficam aqui.':'Não encontramos produtos nesta seleção.'}</h3><p>Nossa equipe pode consultar a disponibilidade para você.</p></div>`;
  if(categoryPage&&!categoryRoute)$('#products').innerHTML='<div class="empty"><h3>Esta categoria não está disponível.</h3><a class="button red-button" href="index.html">Voltar ao início</a></div>';
  $('#load-more').hidden=relVisible.length>=relTotal||!relVisible.length;
  $('#clear-filters').hidden=categoryPage?!query&&!favoriteOnly&&!subcategory&&!facets.brand&&!facets.price&&!facets.offers:category==='Todos'&&!query&&!favoriteOnly&&!subcategory&&!homeOffersOnly;
  $('#show-all').hidden=categoryPage||all;
  document.querySelectorAll('#filters button[data-category]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.category===category)));
  document.querySelectorAll('#category-menu a[data-category], header .nav a[data-category]').forEach(el=>{if(categoryPage&&el.dataset.category===category)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');});
  updateCounts();renderHomeMerchandising();
}
async function prepareRelHome(){
 if(relHome||relHomeLoading||infoPage||categoryPage||all||query||favoriteOnly)return;
 relHomeLoading=true;
 try{
  const departments=categories.filter(c=>c.active!==false&&relCategoryCount(c.name)>0).sort((a,b)=>relCategoryCount(b.name)-relCategoryCount(a.name)).slice(0,6);
  const sample=[...relVisible];
  for(const c of departments){const page=await publicCatalog.page({category:c.name,limit:8});sample.push(...page.rows);}
  const offers=await publicCatalog.page({offers:true,sort:'discount',limit:10});sample.push(...offers.rows);
  const discovery=await publicCatalog.page({limit:12,sort:'category'});sample.push(...discovery.rows);
  const unique=[...new Map(sample.map(p=>[p.id,p])).values()];mergePublicRows(unique);
  relHome=buildHomeMerchandising(unique,categories);
  const brandCounts=new Map(),subCounts=new Map();
  for(const f of relMeta.facets||[]){if(f.brand)brandCounts.set(f.brand,(brandCounts.get(f.brand)||0)+Number(f.count));if(f.subcategory){const k=JSON.stringify([f.category,f.subcategory]);subCounts.set(k,(subCounts.get(k)||0)+Number(f.count));}}
  relHome.brands=[...brandCounts].map(([name,count])=>({name,count})).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'pt-BR')).slice(0,8);
  relHome.subcategories=relHome.subcategories.map(x=>({...x,count:subCounts.get(JSON.stringify([x.category,x.name]))||x.count}));
  renderHomeMerchandising();
 }catch{}finally{relHomeLoading=false;}
}
async function renderRelationalProducts(){
 if(!relMeta)return;
 if(infoPage){updateCounts();return;}
 if(categoryPage&&!categoryRoute){relVisible=[];relTotal=0;renderRelationalGrid();return;}
 const [min,max]=facets.price?facets.price.split('-').map(x=>x?Number(x):null):[null,null];
 const params={search:query.trim(),category:category==='Todos'?null:category,subcategory:subcategory||null,brand:categoryPage?facets.brand||null:null,min:categoryPage?min:null,max:categoryPage?max:null,offers:homeOffersOnly||(categoryPage&&facets.offers),featured:!all&&category==='Todos'&&!query&&!favoriteOnly,sort:publicSort.value==='default'?'brand':publicSort.value};
 const key=JSON.stringify([params,favoriteOnly?favorites:null]);
 const changed=relKey!==key;if(changed){relVisible=[];relTotal=0;relKey=key;}
 const sequence=++relSequence;relAbort?.abort();relAbort=new AbortController();
 const signal=relAbort.signal;
 try{
  if(changed||!relVisible.length||relVisible.length<Math.min(limit,relTotal)){
    $('#results').textContent='Carregando produtos…';
    if(favoriteOnly){
      const ids=favorites.slice(0,limit),found=await publicCatalog.byIds(ids,signal);if(sequence!==relSequence)return;relVisible=found;
      relTotal=favorites.length;
    }else{
      let rows=changed?[]:relVisible;
      while(rows.length<limit&&(changed||rows.length<relTotal||!rows.length)){
        const result=await publicCatalog.page({...params,offset:rows.length,limit:Math.min(relPageSize,limit-rows.length),signal});
        if(sequence!==relSequence)return;
        relTotal=result.total;rows=[...rows,...result.rows];
        if(!result.rows.length||rows.length>=relTotal)break;
      }
      relVisible=rows.slice(0,limit);
    }
  }
  if(sequence!==relSequence)return;
  mergePublicRows(relVisible);renderRelationalGrid();prepareRelHome();
 }catch(e){if(sequence!==relSequence||signal.aborted)return;$('#results').textContent=e.message||'Catálogo indisponível.';$('#load-more').hidden=true;relKey='';}
}
const remoteSearch=debounceCatalogSearch(()=>renderRelationalProducts(),()=>{});
function refreshRelationalInventory(onUpdate){
 let busy=false;
 async function refresh(){if(document.hidden||busy)return;busy=true;try{
   const ids=[...new Set([...relVisible.map(p=>p.id),...cart.map(p=>p.id),...(relHome?.rows||[]).flatMap(row=>row.items.map(p=>p.id)),Number($('#detail-dialog')?.dataset.productId)].filter(Number.isSafeInteger))];
   if(!ids.length)return;
   const rows=await publicCatalog.byIds(ids),byId=new Map(rows.map(p=>[p.id,p]));
   products=products.filter(p=>!ids.includes(p.id)||byId.has(p.id));mergePublicRows(rows);
   relVisible=relVisible.map(p=>byId.get(p.id)).filter(Boolean);
   if(relHome)relHome.rows=relHome.rows.map(row=>({...row,items:row.items.map(p=>byId.get(p.id)||p)}));
   cart=sanitizeCart(cart,products);onUpdate();
 }catch{}finally{busy=false;}}
 setInterval(refresh,60000);document.addEventListener('visibilitychange',refresh);
}
function selectCategory(name, sub = '', offersOnly=false) { category=name; subcategory=sub; all=true; query=''; $('#search').value=''; favoriteOnly=false;homeOffersOnly=offersOnly; limit=relationalPreview?relPageSize:12; renderProducts(); $('#ofertas').scrollIntoView({behavior:'smooth'}); }

// A type is a filter within this department, not a new document. Keep its
// shareable address and browser history while preserving the viewport and cart.
function applyDepartmentRoute(next,{push=false,reset=false,focus=false}={}) {
  if(!categoryPage||!next||next.name!==category)return;
  const x=window.scrollX,y=window.scrollY;
  if(push&&subcategory!==next.subcategory)history.pushState(null,'',categoryHref(next.name,next.subcategory));
  categoryRoute=next;subcategory=next.subcategory;all=true;limit=relationalPreview?relPageSize:12;
  if(reset){favoriteOnly=false;query='';$('#search').value='';publicSort.value='default';facets.brand='';facets.price='';facets.offers=false;$('#category-discounts').checked=false;}
  renderFacetOptions();renderProducts();
  if(focus){const selected=$('#subfilters a[aria-current="page"]');selected?.focus({preventScroll:true});}
  window.scrollTo({left:x,top:y,behavior:'instant'});
}
if(categoryPage)window.addEventListener('popstate',()=>{
  const next=resolveCategoryRoute(window.location.search,categories);
  if(next?.name===category&&next.subcategory!==subcategory)applyDepartmentRoute(next);
});

const categoryToggle = $('#category-toggle'), categoryMenu = $('#category-menu');
const allCategoriesTrigger=$('#show-all-categories'),allCategoriesDialog=$('#all-categories-dialog'),allCategoriesGrid=$('#all-categories-grid');
allCategoriesTrigger?.addEventListener('click',()=>openDialog(allCategoriesDialog));
let categoryCloseTimer, categoryPointerType = '';
function setCategoryMenu(open) {
  clearTimeout(categoryCloseTimer);
  categoryMenu.hidden = !open;
  categoryToggle.setAttribute('aria-expanded', String(open));
}
function closeCategoryMenuSoon() {
  clearTimeout(categoryCloseTimer);
  categoryCloseTimer = setTimeout(() => {
    if (!categoryMenu.contains(document.activeElement)) setCategoryMenu(false);
  }, 220);
}
const categoryItems = () => [...categoryMenu.querySelectorAll('[data-category]')];
categoryToggle.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') setCategoryMenu(true); });
categoryToggle.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') closeCategoryMenuSoon(); });
categoryMenu.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') clearTimeout(categoryCloseTimer); });
categoryMenu.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') closeCategoryMenuSoon(); });
categoryToggle.addEventListener('pointerdown', event => { categoryPointerType = event.pointerType; });
categoryToggle.addEventListener('click', event => {
  // A mouse hover may already have opened the disclosure; touch and keyboard toggle it.
  if (event.detail !== 0 && categoryPointerType === 'mouse') { setCategoryMenu(true); return; }
  const open = categoryMenu.hidden;
  setCategoryMenu(open);
  if (open && event.detail === 0) (categoryItems()[0] || categoryMenu).focus();
});
categoryToggle.addEventListener('keydown', event => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault(); setCategoryMenu(true);
  const items = categoryItems();
  (items[event.key === 'ArrowUp' ? items.length - 1 : 0] || categoryMenu).focus();
});
categoryMenu.addEventListener('keydown', event => {
  const items = categoryItems(), index = items.indexOf(document.activeElement);
  if (!items.length || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
  items[next].focus();
});
document.addEventListener('pointerdown', event => {
  if (!categoryToggle.contains(event.target) && !categoryMenu.contains(event.target)) setCategoryMenu(false);
});
document.addEventListener('focusin', event => {
  if (!categoryToggle.contains(event.target) && !categoryMenu.contains(event.target)) setCategoryMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || categoryMenu.hidden) return;
  const restore = categoryMenu.contains(document.activeElement) || document.activeElement === categoryToggle;
  setCategoryMenu(false);
  if (restore) { event.preventDefault(); categoryToggle.focus(); }
});
function renderCategoryMenu() {
  const activeCategories = categories.filter(item => item.active !== false).map(item => item.name);
  const label = name => name === 'Todos' ? 'Todos os produtos' : name === 'Perfumaria e Cuidados Pessoais' ? 'Beleza e cuidados' : name;
  categoryMenu.innerHTML = ['Todos', ...activeCategories].map(name => `<a href="${escape(categoryHref(name))}" data-category="${escape(name)}"${name === category && categoryPage?' aria-current="page"':''}>${escape(label(name))}</a>`).join('');
  if(allCategoriesGrid){
    const tones={medicine:'pill',beauty:'bottle',baby:'baby',vitamins:'leaf',health:'heart'};
    allCategoriesGrid.innerHTML=['Todos',...activeCategories].map(name=>{
      const item=categoryPresentation(name),glyph=name==='Todos'?'menu':tones[item.tone]||'tag';
      return `<a href="${escape(categoryHref(name))}" data-category="${escape(name)}" class="all-category-tile${name==='Todos'?' all-category-first':''}"><span class="all-category-icon">${icon(glyph)}</span><strong>${escape(label(name))}</strong><span class="all-category-arrow">${icon('arrow')}</span></a>`;
    }).join('');
  }
}
document.addEventListener('click', event => {
  const categoryButton = event.target.closest('[data-category]');
  if (categoryButton) {
    if(categoryPage&&categoryButton.matches('#subfilters a[data-subcategory]')&&categoryButton.dataset.category===category&&!event.defaultPrevented&&event.button===0&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){
      const next=resolveCategoryRoute(new URL(categoryButton.href).search,categories);
      if(next){event.preventDefault();if(next.subcategory!==subcategory)applyDepartmentRoute(next,{push:true,focus:document.activeElement===categoryButton});return;}
    }
    if (categoryButton.matches('a[href]')) return; // Native navigation preserves new tabs and browser history.
    const name=categoryButton.dataset.category, sub=categoryButton.dataset.subcategory || '';
    if (categoryMenu.contains(categoryButton)) setCategoryMenu(false);
    if (!categoryPage && name==='Todos') selectCategory('Todos');
    else window.location.assign(categoryHref(name,sub));
    return;
  }
  const fav = event.target.closest('[data-favorite]'); if(fav) { const id=Number(fav.dataset.favorite); favorites=favorites.includes(id)?favorites.filter(x=>x!==id):[...favorites,id]; renderProducts(); }
  const detail = event.target.closest('[data-detail]'); if(detail) showDetail(Number(detail.dataset.detail));
  const add = event.target.closest('[data-add]'); if(add) { const p=products.find(p=>p.id===Number(add.dataset.add)); if(p.variants.length) showDetail(p.id,'',true); else addToCart(p.id); }
});
function addToCart(id, variant='') { const p=products.find(p=>p.id===id),state=stockState(p,variant),current=cart.find(i=>i.id===id&&i.variant===variant)?.qty||0;if(current>=state.limit){toast(state.known?state.label:'Limite de 99 unidades por item.');return;} const found=cart.find(i=>i.id===id && i.variant===variant); if(found?.qty===99) {toast('Limite de 99 unidades por item.');return;} if(found)found.qty++;else cart.push({id,variant,qty:1}); cart=sanitizeCart(cart,products);updateCounts();chatCart.open({added:true});toast('Produto adicionado ao carrinho'); }
function showDetail(id, chosenSize='', inPlace=false) {
  const p=products.find(p=>p.id===id); if(!p)return;
  if(expandedProductPage && !inPlace) { const params=new URLSearchParams({id:String(id)});if(chosenSize)params.set('tamanho',chosenSize);if(categoryPage&&categoryRoute){params.set('categoria',category);if(subcategory)params.set('subcategoria',subcategory);}window.location.assign(new URL(`produto.html?${params}`,import.meta.url).href); return; }
  const initialPriceHtml=priceHtml(p);
  const drawer=isShade(p)&&p.variants.length>0;
  $('#detail-dialog').classList.toggle('shade-drawer',drawer);
  $('#detail-dialog').setAttribute('aria-label',drawer?'Escolher tonalidade':'Detalhes do produto');
  $('#detail-dialog').dataset.productId=String(id);
  $('#detail-content').innerHTML=`<div class="detail-grid"><img src="${escape(imageSrc(p.imageUrl))}" alt="${escape(p.name)}"><div><p class="eyebrow red">${escape(p.category)}</p><h2>${escape(p.name)}</h2><div data-detail-photo-credit>${photoCredit(p)}</div><p>${escape(p.detail)}${p.brand ? ' · '+escape(p.brand):''}</p>${isShade(p)?'<p id="detail-shade-info" class="muted">Foto geral da linha. Selecione uma tonalidade.</p>':''}<div class="product-price" id="detail-price">${initialPriceHtml}</div>${stockMarkup(p,{selectable:true})}${p.variants.length?`<label for="variant">${variantPrompt(p)}<select id="variant"><option value="">Selecione uma opção</option>${p.variants.map(v=>`<option value="${escape(v.size)}" ${stockState(p,v.size).known&&!stockState(p,v.size).available?'disabled':''}>${escape(variantLabel(p,v))}${isShade(p)?'':` — ${v.packageQuantity} unidades`} — ${money(unitPrice(p,v.size))}</option>`).join('')}</select></label>`:''}${drawer?'<p id="shade-pick-status" class="shade-pick-status" aria-live="polite"></p><div class="shade-footer">':''}<p>Consulte a disponibilidade ${p.availableStore1&&p.availableStore2?'nas duas lojas':p.availableStore1?'na Loja 1':'na Loja 2'}. Preço sujeito à confirmação.</p><button class="button red-button" id="detail-add">${icon('cart')} Adicionar ao carrinho</button>${drawer?'</div>':''}</div></div>`;
  if(p.variants.length) $('#variant').onchange=event=>{$('#detail-price').innerHTML=priceHtml(products.find(x=>x.id===id),event.target.value);$('#detail-content .detail-grid>img').src=imageSrc(variantImage(p,event.target.value));const chosen=p.variants.find(v=>v.size===event.target.value);$('[data-detail-photo-credit]').innerHTML=photoCredit(p,event.target.value);if(isShade(p))$('#detail-shade-info').textContent=chosen?`Código: ${chosen.shortCode||'não informado'} · ${chosen.imageUrl?'Foto da tonalidade selecionada.':'Foto geral da linha; foto específica pendente.'}`:'Foto geral da linha. Selecione uma tonalidade.';syncShadeDrawer(products.find(x=>x.id===id));};
  $('#detail-add').onclick=()=>{const variant=p.variants.length?$('#variant').value:'';if(p.variants.length&&!variant){$('#variant').focus();toast(variantPrompt(p)+' para continuar.');return;}$('#detail-dialog').close();addToCart(id,variant);};
  if(chosenSize && $('#variant')){$('#variant').value=chosenSize;$('#variant').dispatchEvent(new Event('change'));}
  syncShadeDrawer(p);
  openDialog($('#detail-dialog'));
  if(drawer)$('#detail-content').scrollTop=0;
}
chatCart=mountCartChat({getProducts:()=>products,getCart:()=>cart,setCart:next=>{cart=next;updateCounts();}});
function renderCart(){chatCart.refresh();}
document.querySelectorAll('.cart-trigger').forEach(b=>b.onclick=()=>chatCart.open());
// CEP is local to this page session. No delivery estimate or stock is invented.
$('#location-trigger').onclick=()=>openDialog($('#location-dialog'));
$('#account-trigger').onclick=()=>openDialog($('#account-dialog'));
$('#location-form').addEventListener('submit',event=>{
  event.preventDefault();
  const digits=$('#postal-code').value.replace(/\D/g,'');
  if(digits.length!==8)return;
  const formatted=digits.slice(0,5)+'-'+digits.slice(5);
  $('#postal-code').value=formatted;
  $('#location-label').textContent=formatted;
  $('#location-trigger').setAttribute('aria-label','CEP informado: '+formatted);
  $('#location-dialog').close();
  toast('CEP informado. A entrega será confirmada pela equipe.');
});
$('#account-favorites').onclick=()=>{$('#account-dialog').close();if(categoryPage||infoPage){window.location.assign('index.html?favoritos=1#ofertas');return;}if(!favoriteOnly)$('#favorites').click();$('#ofertas').scrollIntoView({behavior:'smooth'});};
$('#account-cart').onclick=()=>{$('#account-dialog').close();chatCart.open();};
$('#account-privacy').onclick=()=>{$('#account-dialog').close();openDialog($('#privacy-dialog'));};
document.addEventListener('click',event=>{const stock=event.target.closest('[data-stock-product]');if(!stock)return;const id=Number(stock.dataset.stockProduct),size=stock.dataset.stockSize;if($('#detail-dialog').open&&$('#variant')){$('#variant').value=size;$('#variant').dispatchEvent(new Event('change'));}else showDetail(id,size,true);});
function updateSearch(debounced=false){query=$('#search').value;all=true;if(!categoryPage){category='Todos';subcategory='';homeOffersOnly=false;}favoriteOnly=false;limit=relationalPreview?relPageSize:12;if(relationalPreview&&debounced){++relSequence;relAbort?.abort();remoteSearch(query);}else{remoteSearch.cancel();renderProducts();}}
$('#search-form').addEventListener('submit',event=>{event.preventDefault();if(infoPage){window.location.assign('index.html?busca='+encodeURIComponent($('#search').value)+'#ofertas');return;}updateSearch();$('#ofertas').scrollIntoView({behavior:'smooth'});});
if(!infoPage)$('#search').addEventListener('input',()=>updateSearch(true));
if($('#show-all'))$('#show-all').onclick=()=>selectCategory('Todos'); if($('#load-more'))$('#load-more').onclick=()=>{limit+=relationalPreview?relPageSize:12;renderProducts();};
document.querySelectorAll('a[href="#ofertas"]').forEach(link => link.addEventListener('click', () => selectCategory('Todos','',link.matches('.nav-offer,.showcase-offers,.hero .button'))));
if($('#clear-filters'))$('#clear-filters').onclick=()=>{if(categoryPage){applyDepartmentRoute({name:category,subcategory:''},{push:true,reset:true});}else selectCategory('Todos');};
if($('#favorites'))$('#favorites').onclick=()=>{favoriteOnly=!favoriteOnly;all=true;if(!categoryPage){category='Todos';subcategory='';homeOffersOnly=false;}query='';$('#search').value='';limit=relationalPreview?relPageSize:12;renderProducts();};
$('#contact-form')?.addEventListener('submit',event=>{event.preventDefault();const data=new FormData(event.currentTarget);const text=`Olá, sou ${String(data.get('name')).trim()}.\n\n${String(data.get('message')).trim()}`;window.open(whatsapp(text),'_blank','noopener,noreferrer');});
$('#privacy').onclick=()=>openDialog($('#privacy-dialog')); $('#clear-data').onclick=()=>{cart=[];favorites=[];renderProducts();renderCart();toast('Carrinho e favoritos apagados deste navegador.');};
$('#year').textContent=new Date().getFullYear();
try {
  let sourceCatalog,data;
  if(relationalPreview){relMeta=await publicCatalog.metadata();data={...relMeta,products:await publicCatalog.byIds(publicRowsForCart(read('dv-cart',[])))};sourceCatalog=data;}
  else{const catalogUrl=new URL('catalog.json',import.meta.url);catalogUrl.searchParams.set('v','20261006-mobile-cache-fix-1');const response=await fetch(catalogUrl,{cache:'no-store'});if(!response.ok)throw Error('Catálogo indisponível');sourceCatalog=await response.json();data=await loadInventory(sourceCatalog);}
  products=data.products;categories=data.categories;expandedProductPage=data.expandedProductPage===true;
  cart=sanitizeCart(read('dv-cart',[]),products); const storedFavorites=read('dv-favorites',[]); favorites=Array.isArray(storedFavorites)?[...new Set(storedFavorites)].filter(id=>relationalPreview?Number.isSafeInteger(id):products.some(p=>p.id===id)):[];
  const pageParams=new URLSearchParams(window.location.search);
  if(categoryPage){categoryRoute=resolveCategoryRoute(pageParams,categories);category=categoryRoute?.name || '';subcategory=categoryRoute?.subcategory || '';all=true;$('#search').placeholder='Buscar nesta categoria';$('#search').disabled=!categoryRoute;renderFacetOptions();}
  else if(pageParams.get('catalogo')==='1'||pageParams.get('favoritos')==='1'||pageParams.has('busca')){all=true;favoriteOnly=pageParams.get('favoritos')==='1';homeOffersOnly=pageParams.get('ofertas')==='1';query=pageParams.get('busca')||'';$('#search').value=query;}
  if($('#filters'))$('#filters').innerHTML=['Todos',...data.categories.map(c=>c.name)].map(c=>`<button data-category="${escape(c)}" aria-pressed="${c==='Todos'}">${escape(c==='Perfumaria e Cuidados Pessoais'?'Beleza e cuidados':c)}</button>`).join('');
  renderCategoryMenu();
  await renderProducts();
  if(relationalPreview)refreshRelationalInventory(()=>{refreshStockMarkup(products);renderRelationalGrid();const detailProduct=products.find(p=>p.id===Number($('#detail-dialog').dataset.productId));if(detailProduct&&$('#detail-dialog').open){syncShadeDrawer(detailProduct);$('#detail-price').innerHTML=priceHtml(detailProduct,$('#variant')?.value||'');}chatCart.refresh();});
  else startInventoryUpdates(sourceCatalog,next=>{products=next.products;cart=sanitizeCart(cart,products);refreshStockMarkup(products);renderProducts();const detailProduct=products.find(p=>p.id===Number($('#detail-dialog').dataset.productId));if(detailProduct&&$('#detail-dialog').open){syncShadeDrawer(detailProduct);$('#detail-price').innerHTML=priceHtml(detailProduct,$('#variant')?.value||'');}updateCounts();chatCart.refresh();});
  if(new URLSearchParams(window.location.search).get('prePedido') === '1') {
    chatCart.open();
    const current=new URL(window.location.href);current.searchParams.delete('prePedido');history.replaceState(null,'',current.pathname+current.search+current.hash);
  }
} catch(error) {
  categoryMenu.innerHTML='<p class="category-menu-status">Não foi possível carregar as categorias. Tente atualizar a página.</p>';
  if($('#results'))$('#results').textContent='Não foi possível carregar o catálogo.';if($('#products'))$('#products').innerHTML=`<div class="empty"><h3>Estamos aqui para ajudar.</h3><p>Consulte nossos produtos diretamente com a equipe.</p><a class="button red-button" href="https://wa.me/5517996630482" target="_blank" rel="noopener noreferrer">Falar no WhatsApp</a></div>`;
}

document.querySelector('#statistics-preferences')?.addEventListener('click',()=>{document.querySelector('#privacy-dialog').close();document.dispatchEvent(new Event('dv-statistics-choice'));});

document.querySelector('#terms')?.addEventListener('click',()=>document.querySelector('#terms-dialog').showModal());

// Catalog rendering inserts content above the institutional sections. Resolve
// these deep links again after the catalog is mounted so they stay on target.
const institutionalAnchors = new Set(['servicos','lojas','contato','duvidas','rodape','loja-1','loja-2']);
function openInstitutionalAnchor(){
  const key=location.hash.slice(1), target=document.getElementById(key);
  if(!target)return;
  const isTopic=target.matches('.lower-faq details');
  if(!isTopic&&!institutionalAnchors.has(key))return;
  if(isTopic)target.open=true;
  requestAnimationFrame(()=>{
    if(location.hash.slice(1)===key)target.scrollIntoView({block:'start',behavior:'instant'});
  });
}
openInstitutionalAnchor();window.addEventListener('hashchange',openInstitutionalAnchor);
const policy=new URLSearchParams(location.search).get('politica');
if(policy==='privacidade'||policy==='condicoes')openDialog($(policy==='privacidade'?'#privacy-dialog':'#terms-dialog'));


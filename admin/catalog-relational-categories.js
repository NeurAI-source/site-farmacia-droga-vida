import {completeTaxonomy,ensureClassification,classificationReview,applyClassifications,restoreClassifications} from './category-intelligence.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const label=p=>[p.category,p.subcategory].filter(Boolean).join(' → ');
export function mountRelationalCategories({meta,reload,api,action,onEdit,canAuto=()=>true}){
 const root=document.createElement('section');root.className='panel';root.id='category-tools';
 root.innerHTML='<h2>Organização inteligente</h2><p>Classifique produtos em páginas de 50. As alterações permanecem no rascunho.</p><div class="checks"><button class="button white" data-taxonomy>Completar categorias da farmácia</button><button class="button white" data-new-category>Nova categoria</button><button class="button red" data-review>Organizar catálogo</button></div><label class="feature-check"><input type="checkbox" data-automatic> Completar subcategorias inequívocas automaticamente enquanto o painel estiver aberto</label><p data-category-status role="status"></p><button class="text-button" data-category-history>Consultar histórico de classificação</button><div data-category-history-list></div>';
 document.querySelector('#categories-view').prepend(root);
 const dialog=document.createElement('dialog');dialog.className='neur-dialog category-dialog';dialog.setAttribute('aria-label','Organização de categorias');document.body.append(dialog);
 const $=s=>root.querySelector(s),status=t=>{$('[data-category-status]').textContent=t;};
 let busy=false,reviewPage=0,reviewContext=null,reviewRows=[],historyPage=0,autoOffset=0,pending=null;
 const catalog=(products=[])=>({...meta().metadata,products});
 const page=(offset=0,category=null,missing=false)=>action('relational-category-page',{offset,limit:50,category,missing});
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 async function save(operations,patch,version=meta().version){
  const payload={version,operations,patch};if(pending&&!same(payload,pending.payload))throw Error('Confirmação anterior pendente. Recarregue e confira o histórico antes de repetir.');
  pending??={payload,requestId:crypto.randomUUID()};
  try{const result=await api.batch(version,operations,patch,pending.requestId);pending=null;await reload();return result;}
  catch(e){if(e.definitive)pending=null;throw e;}
 }
 async function run(fn){if(busy)return;busy=true;try{await fn();}catch(e){status(e.message);const m=dialog.querySelector('[data-review-status]');if(m)m.textContent=e.message;}finally{busy=false;refresh();}}
 const metaPatch=next=>{const patch={};for(const key of ['categories','categoryIntelligence'])if(!same(next[key],meta().metadata[key]))patch[key]=next[key];return Object.keys(patch).length?patch:null;};
 const patches=(next,rows)=>next.products.flatMap(p=>{const old=rows.find(r=>r.produto.id===p.id);const patch={};for(const k of ['category','subcategory','classification'])if(!same(p[k],old.produto[k]))patch[k]=p[k];return Object.keys(patch).length?[{operation:'patch',id:p.id,expectedRevision:old.revision,patch}]:[];});
 function refresh(){if(!meta())return;$('[data-automatic]').checked=meta().metadata.categoryIntelligence?.automatic===true;
  document.querySelectorAll('#category-cards .category-card').forEach((card,i)=>{let tools=card.querySelector('[data-category-controls]');if(!tools){tools=document.createElement('div');tools.dataset.categoryControls='';card.append(tools);}tools.innerHTML=`<button class="text-button" data-edit-category="${i}">Editar</button> <button class="text-button" data-move-category="${i}" data-direction="-1" ${i===0?'disabled':''}>↑</button> <button class="text-button" data-move-category="${i}" data-direction="1" ${i===meta().metadata.categories.length-1?'disabled':''}>↓</button> <button class="text-button" data-delete-category="${i}">Remover</button>`;});
 }
 function close(){dialog.close();}
 function open(html){dialog.innerHTML='<div class="editor-body">'+html+'<p data-review-status role="status"></p><button class="button white" data-close-category>Fechar</button></div>';dialog.querySelector('[data-close-category]').onclick=close;if(!dialog.open)dialog.showModal();}
 async function review(offset=0){await reload();const ctx=await page(offset);if(ctx.version!==meta().version)throw Error('Catálogo alterado. Recarregue.');reviewPage=offset;reviewContext=ctx;reviewRows=classificationReview(catalog(ctx.rows.map(x=>x.produto)));
  open(`<h2>Revisar classificação</h2><p>${ctx.rows.length} produtos analisados nesta página, ${ctx.total} no catálogo.</p><div class="table-scroll"><table><tbody>${reviewRows.map((r,i)=>`<tr><td><input type="checkbox" data-classify="${i}" aria-label="Classificar ${esc(r.name)}" ${r.review||r.locked?'disabled':''}></td><td>${esc(r.name)}</td><td>${esc(label(r.before))}</td><td>${r.locked?'Escolha manual protegida':r.review?esc(r.reason):esc(label(r))}</td><td><button class="text-button" data-category-edit="${r.id}">Revisar produto</button></td></tr>`).join('')}</tbody></table></div><button class="button white" data-prev-category ${offset===0?'disabled':''}>Anterior</button><button class="button white" data-next-category ${offset+50>=ctx.total?'disabled':''}>Próxima página</button><button class="button red" data-apply-classifications>Confirmar classificações selecionadas</button>`);
  dialog.querySelector('[data-prev-category]').onclick=()=>run(()=>review(Math.max(0,reviewPage-50)));
  dialog.querySelector('[data-next-category]').onclick=()=>run(()=>review(reviewPage+50));
  dialog.querySelectorAll('[data-category-edit]').forEach(b=>b.onclick=()=>{close();onEdit(Number(b.dataset.categoryEdit));});
  dialog.querySelector('[data-apply-classifications]').onclick=()=>run(async()=>{const selected=[...dialog.querySelectorAll('[data-classify]:checked')].map(x=>reviewRows[Number(x.dataset.classify)]);if(!selected.length)throw Error('Selecione pelo menos uma sugestão.');const next=applyClassifications(catalog(reviewContext.rows.map(r=>r.produto)),selected);await save(patches(next,reviewContext.rows),metaPatch(next),reviewContext.version);close();status('Classificações salvas.');});
 }
 async function transfer(old,dest,keepSub){
  while(true){const ctx=await page(0,old);if(!ctx.rows.length)break;if(ctx.version!==meta().version)throw Error('O catálogo mudou. Recarregue antes de continuar.');
   const ops=ctx.rows.map(r=>({operation:'patch',id:r.produto.id,expectedRevision:r.revision,patch:{category:dest,subcategory:keepSub?r.produto.subcategory:'',classification:{locked:true,source:'manual'}}}));
   status('Transferindo '+ops.length+' produtos; '+ctx.total+' restantes…');await save(ops,null,ctx.version);
  }
 }
 function categoryForm(index=null){const old=index==null?null:meta().metadata.categories[index];open(`<h2>${old?'Editar categoria':'Nova categoria'}</h2><form data-form><label>Nome<input name="name" maxlength="160" required value="${esc(old?.name||'')}"></label><label>Subcategorias (uma por linha)<textarea name="subs" rows="7">${esc((old?.subcategories||[]).map(x=>x.name).join('\n'))}</textarea></label><button class="button red">Salvar categoria</button></form>`);
  dialog.querySelector('[data-form]').onsubmit=e=>{e.preventDefault();run(async()=>{await reload();const name=e.target.elements.name.value.trim(),subs=e.target.elements.subs.value.split('\n').map(s=>s.trim()).filter(Boolean),next=structuredClone(catalog());
   if(!name||subs.some(s=>s.length>160)||new Set(subs.map(s=>s.toLocaleLowerCase())).size!==subs.length)throw Error('Confira os nomes das categorias.');
   if(next.categories.some(c=>c.name.toLocaleLowerCase()===name.toLocaleLowerCase()&&c.name!==old?.name))throw Error('Categoria já existe.');
   if(old&&old.name!==name){
    const current=next.categories.find(c=>c.name===old.name);if(!current)throw Error('Categoria alterada por outro usuário.');
    if(current.subcategories.some(s=>!subs.includes(s.name)))throw Error('Renomeie primeiro; remova as subcategorias em uma etapa separada.');
    if(!confirm('Transferir os produtos em pequenos lotes para a nova categoria? Em caso de interrupção, as duas categorias ficam preservadas.'))return;
    ensureClassification(next,name,'');for(const s of subs)ensureClassification(next,name,s);
    const destination=next.categories.find(c=>c.name===name);if(!destination)throw Error('Use um nome distinto para a nova categoria.');
    await save([],metaPatch(next));await transfer(old.name,name,true);
    const final=structuredClone(catalog());final.categories=final.categories.filter(c=>c.name!==old.name);const dest=final.categories.find(c=>c.name===name);dest.id=old.id;dest.sortOrder=old.sortOrder;dest.subcategories.forEach(s=>{const prior=old.subcategories.find(x=>x.name===s.name);if(prior)s.id=prior.id;s.categoryId=dest.id;});await save([],metaPatch(final));
   }else{
    let c=old?next.categories.find(c=>c.name===old.name):ensureClassification(next,name,'');if(!c)throw Error('Categoria alterada.');
    c.subcategories=c.subcategories.filter(s=>subs.includes(s.name));for(const s of subs)ensureClassification(next,name,s);
    c.subcategories.sort((a,b)=>subs.indexOf(a.name)-subs.indexOf(b.name));c.subcategories.forEach((s,i)=>s.sortOrder=(i+1)*10);await save([],metaPatch(next));
   }close();status('Categoria salva.');
  });};
 }
 async function remove(index){const old=meta().metadata.categories[index];const others=meta().metadata.categories.filter(c=>c!==old);if(!others.length)throw Error('Mantenha pelo menos uma categoria.');
  open(`<h2>Remover ${esc(old.name)}</h2><p>Os produtos serão transferidos em lotes; a categoria antiga só será removida ao final.</p><label>Destino<select data-transfer>${others.map(c=>`<option>${esc(c.name)}</option>`).join('')}</select></label><button class="button red" data-remove>Confirmar transferência e remoção</button>`);
  dialog.querySelector('[data-remove]').onclick=()=>run(async()=>{await reload();const dest=dialog.querySelector('[data-transfer]').value;await transfer(old.name,dest,false);const next=structuredClone(catalog());next.categories=next.categories.filter(c=>c.name!==old.name);await save([],metaPatch(next));close();status('Transferência e remoção concluídas.');});
 }
 async function history(offset=0){const result=await action('relational-category-history',{offset,limit:20});historyPage=offset;const list=$('[data-category-history-list]');list.innerHTML=result.rows.map((r,i)=>`<article><strong>${esc(r.name)}</strong> · ${esc(label(r.before))} → ${esc(label(r.after))}<button class="text-button" data-undo="${i}">Revisar recuperação</button></article>`).join('')||'<p>Nenhuma alteração nesta página.</p>';list.insertAdjacentHTML('beforeend',`<button class="button white" data-prev ${offset===0?'disabled':''}>Anterior</button><button class="button white" data-next ${offset+20>=result.total?'disabled':''}>Próxima</button>`);
  list.querySelector('[data-prev]').onclick=()=>run(()=>history(Math.max(0,historyPage-20)));list.querySelector('[data-next]').onclick=()=>run(()=>history(historyPage+20));
  list.querySelectorAll('[data-undo]').forEach(b=>b.onclick=()=>run(async()=>{const r=result.rows[Number(b.dataset.undo)];await reload();const d=await api.detail(r.id);const next=restoreClassifications(catalog([d.produto]),[r]);if(!confirm('Recuperar a classificação anterior de '+r.name+'?'))return;await save(patches(next,[d]),metaPatch(next));await history(historyPage);}));
 }
 $('[data-taxonomy]').onclick=()=>run(async()=>{await reload();const next=completeTaxonomy(catalog());const patch=metaPatch(next);if(patch)await save([],patch);status('Categorias da farmácia conferidas.');});
 $('[data-new-category]').onclick=()=>categoryForm();$('[data-review]').onclick=()=>run(()=>review(0));$('[data-category-history]').onclick=()=>run(()=>history(0));
 $('[data-automatic]').onchange=()=>run(async()=>{await save([],{categoryIntelligence:{automatic:$('[data-automatic]').checked}});autoOffset=0;});
 document.querySelector('#category-cards').addEventListener('click',e=>{if(busy)return;const edit=e.target.closest('[data-edit-category]'),del=e.target.closest('[data-delete-category]'),move=e.target.closest('[data-move-category]');if(edit)categoryForm(Number(edit.dataset.editCategory));if(del)run(()=>remove(Number(del.dataset.deleteCategory)));if(move)run(async()=>{const next=structuredClone(catalog()),i=Number(move.dataset.moveCategory),j=i+Number(move.dataset.direction);if(j<0||j>=next.categories.length)return;[next.categories[i],next.categories[j]]=[next.categories[j],next.categories[i]];next.categories.forEach((c,k)=>c.sortOrder=(k+1)*10);await save([],metaPatch(next));});});
 setInterval(()=>{if(!meta()?.metadata.categoryIntelligence?.automatic||busy||pending||!canAuto()||document.hidden||document.querySelector('dialog[open]'))return;
  run(async()=>{await reload();const ctx=await page(autoOffset,null,true);if(ctx.version!==meta().version)return;const c=catalog(ctx.rows.map(r=>r.produto)),suggestions=classificationReview(c).filter(r=>r.automatic);if(suggestions.length){const next=applyClassifications(c,suggestions,'automatic');await save(patches(next,ctx.rows),metaPatch(next),ctx.version);autoOffset=0;}else autoOffset=autoOffset+50>=ctx.total?0:autoOffset+50;});
 },60000);
 return {refresh,openReview:()=>run(()=>review(0))};
}

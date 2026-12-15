import { client } from './backend.js';
import { invokeAdminRequest } from './backend-actions.js';
export function mountTrierStatus(member) {
  if(!['admin','owner'].includes(member.role))return;
  const panel=document.createElement('section');panel.className='panel';panel.id='trier-status';panel.innerHTML='<h2>Preços e estoque da farmácia</h2><p data-status role="status">Consultando sincronização…</p><p data-discount-status role="status">Consultando descontos…</p><button type="button" class="button white">Atualizar estoque agora</button>';
  document.querySelector('#dashboard').prepend(panel);
  const message=panel.querySelector('[data-status]'),discountMessage=panel.querySelector('[data-discount-status]'),button=panel.querySelector('button');
  let timer,tracking=null;
  const action=name=>invokeAdminRequest(client,'trier-api',{body:{action:name}});
  const running=data=>!!data?.run_id && Date.parse(data.lease_until)>Date.now() && (!data.finished_at||Date.parse(data.started_at)>Date.parse(data.finished_at));
  function draw(data){
    message.style.color='';
    if(!data.enabled){message.textContent='Integração desativada.';discountMessage.textContent='Consulta de descontos desativada.';button.disabled=true;return;}
    if(running(data)){message.textContent='Sincronização de estoque em andamento no servidor.';button.disabled=true;}
    else {button.disabled=false;}
    const discount=data.discountSync||{},discountSummary=discount.summary||{};
    const discountRunning=running(discount),discountFailed=discountSummary.status==='failed',discountReview=discountSummary.status==='review_required';
    discountMessage.textContent=discountRunning?'Consulta de descontos em andamento.':discount.finished_at?`${discountFailed?'Falha na consulta de descontos.':discountReview?'ATENÇÃO: lote de preços bloqueado para revisão.':'Última consulta de descontos'} ${new Date(discount.finished_at).toLocaleString('pt-BR')}. Atualizados: ${discountSummary.updated||0}. ${discountSummary.lastError?'Código: '+discountSummary.lastError+'. ':''}${discountSummary.priceGuardReason?'Motivo: '+discountSummary.priceGuardReason+'.':''}`:'Aguardando a primeira consulta de descontos.';
    discountMessage.style.color=discountFailed||discountReview?'#a16207':'';
    if(running(data))return;
    const summary=data.summary||{};
    const paused=summary.priceUpdatesPaused||summary.discountStatus==='unavailable'||discountFailed||discountReview;
    const failed=summary.status==='failed';
    const stale=!data.finished_at||Date.now()-Date.parse(data.finished_at)>3600000;
    const status=failed?'Integração indisponível.':paused?'ATENÇÃO: preços precisam de revisão; consulta de descontos indisponível ou proteção acionada.':stale?'Atenção: sincronização desatualizada.':'Integração funcionando.';
    message.textContent=data.finished_at?`${status} Última sincronização: ${new Date(data.finished_at).toLocaleString('pt-BR')}. Registros atualizados: ${summary.updated||0}. ${summary.priceUpdatesPaused?'Atualização de preços suspensa. ':''}${summary.discountError?'Código da falha: '+summary.discountError+'. ':''}${summary.priceGuardReason?'Motivo da proteção: '+summary.priceGuardReason+'. ':''}${summary.errors?'Há itens que precisam de revisão.':''}`:'Aguardando a primeira sincronização.';
    message.style.color=failed?'#b91c1c':paused||stale?'#a16207':'';
  }
  async function refresh(){
    clearTimeout(timer);
    try{
      const data=await action('status');draw(data);
      if(running(data)||running(data.discountSync)){tracking??=data.run_id||data.discountSync?.run_id;timer=setTimeout(refresh,3000);}
      else tracking=null;
      return data;
    }catch(error){
      message.textContent=error.requiresLogin?error.message:tracking?'Não foi possível consultar o andamento. A atualização pode continuar no servidor.':'Não foi possível consultar a sincronização. Tente novamente.';
      tracking=null;button.disabled=false;
    }
  }
  button.onclick=async()=>{
    clearTimeout(timer);button.disabled=true;message.textContent='Solicitando atualização…';
    try{
      const data=await action('sync');
      if(data.status==='started'){tracking=data.runId;message.textContent='Atualização de estoque iniciada no servidor. Acompanhando o resultado…';timer=setTimeout(refresh,1500);return;}
      const current=await refresh();
      if(data.status==='cached'&&current&&!running(current))message.textContent+=' Aguarde o intervalo de 15 minutos para a próxima atualização.';
    }catch(error){
      // A lost response does not prove failure. Reconcile state, never replay sync.
      const current=await refresh();
      if(!current)message.textContent=error.requiresLogin?error.message:'Não foi possível confirmar a solicitação. Consulte o andamento antes de tentar novamente.';
    }finally{if(!tracking)button.disabled=false;}
  };
  refresh();
}

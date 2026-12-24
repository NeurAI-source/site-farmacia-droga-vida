(() => {
  const trigger = document.querySelector('.all-categories');
  const panel = document.getElementById('category-dropdown');
  if (!trigger || !panel) return;
  let pinned = false, timer = 0;
  const clear = () => {clearTimeout(timer);timer=0;};
  const open = () => {
    clear(); panel.hidden=false; trigger.setAttribute('aria-expanded','true'); place();
  };
  const close = (restore=false) => {
    clear(); pinned=false; panel.hidden=true; trigger.setAttribute('aria-expanded','false');
    if(restore) trigger.focus({preventScroll:true});
  };
  const place = () => {
    if(panel.hidden)return;
    const rect=trigger.getBoundingClientRect();
    if(rect.bottom<=0 || rect.top>=innerHeight){close();return;}
    const width=document.documentElement.clientWidth;
    const height=document.documentElement.clientHeight;
    panel.style.maxWidth=Math.max(0,width-24)+'px';
    panel.style.top=Math.max(8, rect.bottom)+'px';
    panel.style.left=Math.max(12, Math.min(rect.left, width-panel.offsetWidth-12))+'px';
    panel.style.maxHeight=Math.max(96, height-rect.bottom-12)+'px';
  };
  const leave = () => {
    clear();
    if(!pinned)timer=setTimeout(()=>{if(!panel.contains(document.activeElement))close();},220);
  };
  trigger.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse')open();});
  trigger.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse')leave();});
  panel.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse')clear();});
  panel.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse')leave();});
  trigger.addEventListener('click',e=>{
    if(!panel.hidden && pinned){close();return;}
    pinned=true;open();
    if(e.detail===0)panel.querySelector('button')?.focus();
  });
  trigger.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'||(e.key==='Tab'&&!e.shiftKey&&!panel.hidden)){
      e.preventDefault();pinned=true;open();panel.querySelector('button')?.focus();
    }
  });
  panel.addEventListener('keydown',e=>{
    if(e.shiftKey && e.key==='Tab' && document.activeElement===panel.querySelector('button')){
      e.preventDefault();close(true);
    }
    if(!e.shiftKey&&e.key==='Tab'&&document.activeElement===panel.querySelector('button:last-of-type')){
      e.preventDefault();close();trigger.nextElementSibling?.focus();
    }
  });
  panel.addEventListener('click',e=>{if(e.target.closest('button[data-category]'))close();});
  document.addEventListener('pointerdown',e=>{
    if(!panel.hidden&&!panel.contains(e.target)&&!trigger.contains(e.target))close();
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!panel.hidden){e.preventDefault();close(panel.contains(document.activeElement)||document.activeElement===trigger);}
  });
  document.addEventListener('focusin',e=>{
    if(!panel.hidden && !panel.contains(e.target)&&!trigger.contains(e.target))close();
  });
  window.addEventListener('resize',place);
  window.addEventListener('scroll',place,{passive:true});
  trigger.closest('nav')?.addEventListener('scroll',place,{passive:true});
})();

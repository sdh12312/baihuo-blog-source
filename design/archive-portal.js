import {entries,profile,shuffle} from './archive-data.js?v=12';

export function createArchivePortal() {
  let scene=null, hovered=null, opened=null, lastPoint=null, returnFocus=null;
  let deck=shuffle(entries), cursor=0, version=0;
  const takeEntry=()=>{if(cursor>=deck.length){deck=shuffle(entries);cursor=0;}return deck[cursor++];};
  const hero=document.querySelector('.hero');
  const actions=document.createElement('div');actions.className='archive-actions';
  actions.innerHTML='<span class="archive-instruction"></span><div><button id="archive-shuffle">洗牌档案 ↻</button><button id="archive-draw">抽取一份 ↗</button></div><span id="archive-status" class="sr-only" aria-live="polite"></span>';
  hero.append(actions);
  const peek=document.createElement('button');peek.className='archive-peek';peek.hidden=true;peek.setAttribute('aria-label','展开档案');peek.innerHTML='<small></small><strong></strong><span></span><em>轻点展开 · 上拨换一份</em>';document.body.append(peek);
  const dialog=document.createElement('dialog');dialog.className='archive-dialog';
  dialog.setAttribute('aria-labelledby','archive-detail-title');
  const mist=document.createElement('div');mist.className='archive-veil';mist.setAttribute('aria-hidden','true');
  dialog.innerHTML='<div class="archive-detail"><div class="archive-detail-controls"><button type="button" data-step="-1">上一份</button><button type="button" data-step="1">下一份</button><button class="archive-close" aria-label="关闭档案">收回 ×</button></div><a class="archive-detail-card" draggable="false"><span class="archive-detail-kind"></span><h2 id="archive-detail-title" aria-live="polite"></h2><p class="archive-detail-summary"></p><p class="archive-detail-description"></p><span class="archive-detail-date"></span><small class="archive-detail-source"></small><strong class="archive-detail-open"></strong></a><span class="archive-detail-hint">点击前往 · 上拨换一份 · Esc 收回</span></div>';
  dialog.prepend(mist);
  document.body.append(dialog);
  const panel=dialog.querySelector('.archive-detail');
  const card=dialog.querySelector('.archive-detail-card');
  const canMove=()=>document.documentElement.dataset.motion==='full'&&!document.hidden;
  const motions=new Set();let motionTicket=0,returnPose;
  function cancelMotions(){for(const a of motions)a.cancel();motions.clear();}
  function play(element,frames,options={}){
    if(!canMove())return null;
    const a=element.animate(frames,{duration:260,easing:'cubic-bezier(.22,1,.36,1)',fill:'both',...options});motions.add(a);
    a.finished.catch(()=>{}).finally(()=>{motions.delete(a);a.cancel();});return a;
  }
  async function settled(animation,limit){
    if(!animation)return;
    let timeout;await Promise.race([animation.finished.catch(()=>{}),new Promise(resolve=>{timeout=setTimeout(resolve,limit);})]);clearTimeout(timeout);
  }
  function release(){
    if(!opened)return;
    opened=null;hovered=null;scene?.close();document.body.classList.remove('archive-reading');
    returnFocus?.focus?.({preventScroll:true});returnFocus=null;
  }
  function finishClose(){motionTicket++;cancelMotions();dialog.dataset.phase='closed';dialog.close();release();}
  for(const event of ['site:motion','visibilitychange']){
    document.addEventListener(event,()=>{
      if(canMove())return;
      cancelMotions();
      for(const surface of [peek,card])surface.style.translate='';
    });
  }
  function clearPeek(){hovered=null;peek.hidden=true;scene?.hover(-1);}
  function showPeek(info,reposition=true){
    if(dialog.open)return;
    if(!info){clearPeek();return;}
    const first=peek.hidden;
    hovered=info;peek.hidden=false;
    peek.querySelector('small').textContent=info.entry.kind+' / '+info.entry.date;
    peek.querySelector('strong').textContent=info.entry.title;
    peek.querySelector('span').textContent=info.entry.summary;
    peek.setAttribute('aria-label','展开档案：'+info.entry.title);
    if(reposition)positionPeek(info);
    if(first)play(peek,[{opacity:.35,translate:'0 7px'},{opacity:1,translate:'none'}],{duration:210});
  }
  function positionPeek(info){
    if(!info||peek.hidden)return;
    const width=Math.min(innerWidth<=800?380:Math.max(400,innerWidth*.21),480,innerWidth-32);
    peek.style.width=width+'px';
    const height=peek.offsetHeight||220;
    peek.style.left=Math.max(16,Math.min(innerWidth-width-16,info.x-width/2))+'px';
    peek.style.top=Math.max(60,Math.min(innerHeight-height-18,info.y-height-20))+'px';
  }
  function renderDetail(e){
    const link=card;link.href=e.href;
    if(e.external){link.target='_blank';link.rel='noopener noreferrer';}else{link.removeAttribute('target');link.removeAttribute('rel');}
    dialog.querySelector('.archive-detail-kind').textContent=e.kind+' / PERSONAL ARCHIVE';
    dialog.querySelector('h2').textContent=e.title;
    dialog.querySelector('.archive-detail-summary').textContent=e.summary;
    dialog.querySelector('.archive-detail-description').textContent=e.detail===e.summary?'':e.detail;
    dialog.querySelector('.archive-detail-date').textContent=e.date;
    dialog.querySelector('.archive-detail-source').textContent=e.external?'新标签页打开':'';
    dialog.querySelector('.archive-detail-open').textContent=e.kind==='SNS'?(e.external?'前往个人主页 ↗':'查看联系方式 ↗'):'打开'+e.kind+' ↗';
  }
  function open(info){
    if(!info)return;
    opened=info;
    const lastFocus=document.activeElement;
    returnFocus=lastFocus===peek?document.querySelector('#archive-draw'):lastFocus;
    const source=!peek.hidden?peek.getBoundingClientRect():{left:info.x??innerWidth*.72,top:info.y??innerHeight*.55,width:120,height:70};
    const ticket=++motionTicket;cancelMotions();
    peek.hidden=true;scene?.open(info.slot??-1);
    renderDetail(info.entry);
    if(!dialog.open)dialog.showModal();dialog.querySelector('.archive-close').focus();
    document.body.classList.add('archive-reading');
    dialog.dataset.phase=canMove()?'opening':'open';
    const target=panel.getBoundingClientRect();
    const limit=(distance,max)=>Math.max(-max,Math.min(max,distance));
    const dx=limit((source.left+source.width/2-target.left-target.width/2)*.46,innerWidth*.26);
    const dy=limit((source.top+source.height/2-target.top-target.height/2)*.46,innerHeight*.24);
    returnPose=`translate(${dx}px,${dy}px) rotate(${dx<0?-3:3}deg) scale(.88)`;
    const entrance=play(panel,[{transform:returnPose,opacity:.3},{transform:'none',opacity:1}],{duration:450});
    play(mist,[{opacity:0},{opacity:1}],{duration:340});
    play(card,[{opacity:.5,translate:'0 10px'},{opacity:1,translate:'none'}],{duration:270,delay:45});
    settled(entrance,530).then(()=>{if(ticket===motionTicket&&dialog.open)dialog.dataset.phase='open';});
  }
  async function close(immediate=false){
    if(!dialog.open)return;
    if(immediate||!canMove()){finishClose();return;}
    if(['closing','departing'].includes(dialog.dataset.phase))return;
    const {transform,opacity}=getComputedStyle(panel),veil=getComputedStyle(mist).opacity;
    const ticket=++motionTicket;cancelMotions();dialog.dataset.phase='closing';
    const exit=play(panel,[{transform,opacity},{transform:returnPose,opacity:0}],{duration:280,easing:'cubic-bezier(.4,0,.25,1)'});
    play(mist,[{opacity:veil},{opacity:0}],{duration:280,easing:'ease-in'});
    await settled(exit,340);if(ticket===motionTicket)finishClose();
  }
  dialog.querySelector('.archive-close').addEventListener('click',()=>close());
  dialog.addEventListener('click',event=>{if(event.target===dialog)close();});
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  dialog.addEventListener('close',()=>{if(!dialog.open){cancelMotions();release();}});
  let turnAnimation;
  function step(direction){
    const current=opened||hovered;
    if(!current||['closing','departing'].includes(dialog.dataset.phase))return false;
    const index=entries.findIndex(e=>e.id===current.entry.id);
    const next=entries[index<0?0:(index+direction+entries.length)%entries.length];
    if(!next||next.id===current.entry.id)return false;
    const info=scene?.turn(next,direction,current)||{entry:next,slot:-1};
    if(opened){
      opened=info;
      scene?.open(info.slot);
      renderDetail(next);
    }else{
      scene?.hover(info.slot);
      showPeek(info,false);
    }
    turnAnimation?.cancel();
    turnAnimation=play(dialog.open?card:peek,[{translate:`0 ${direction*15}px`,opacity:.66},{translate:'none',opacity:1}]);
    return true;
  }
  for(const button of dialog.querySelectorAll('[data-step]')){
    button.addEventListener('click',()=>step(Number(button.dataset.step)));
  }
  for(const surface of [peek,card]){
    let gesture=null, suppressClick=false, wheelTravel=0, lastWheel=-Infinity, lastTurn=-Infinity;
    surface.addEventListener('pointerdown',event=>{
      if(!event.isPrimary||event.button!==0)return;
      suppressClick=false;
      gesture={id:event.pointerId,x:event.clientX,y:event.clientY};
      surface.setPointerCapture(event.pointerId);
    });
    surface.addEventListener('pointermove',event=>{
      if(gesture?.id!==event.pointerId||!canMove())return;
      const dy=event.clientY-gesture.y;
      if(Math.abs(dy)<6||Math.abs(dy)<Math.abs(event.clientX-gesture.x))return;
      turnAnimation?.cancel();
      surface.style.translate=`0 ${Math.sign(dy)*Math.min(31,Math.abs(dy)*.24)}px`;
    });
    function settleDrag(){
      const start=surface.style.translate;
      surface.style.translate='';
      if(start)play(surface,[{translate:start},{translate:'none'}],{duration:220});
    }
    surface.addEventListener('pointerup',event=>{
      if(gesture?.id!==event.pointerId)return;
      const dx=event.clientX-gesture.x,dy=event.clientY-gesture.y;
      gesture=null;
      suppressClick=Math.hypot(dx,dy)>12;
      if(Math.abs(dy)>=38&&Math.abs(dy)>Math.abs(dx)*1.25&&step(dy<0?1:-1))surface.style.translate='';
      else settleDrag();
    });
    surface.addEventListener('lostpointercapture',()=>{gesture=null;settleDrag();});
    surface.addEventListener('click',event=>{
      if(!suppressClick||!event.detail)return;
      suppressClick=false;
      event.preventDefault();event.stopImmediatePropagation();
    },{capture:true});
    surface.addEventListener('wheel',event=>{
      if(event.ctrlKey||Math.abs(event.deltaX)>Math.abs(event.deltaY)||!event.deltaY)return;
      // A long detail can still scroll. Turning takes over only at its edge.
      if(dialog.open&&(event.deltaY<0?dialog.scrollTop>1:dialog.scrollTop+dialog.clientHeight<dialog.scrollHeight-1))return;
      event.preventDefault();
      const now=performance.now();
      const unit=event.deltaMode===1?16:event.deltaMode===2?innerHeight:1;
      if(now-lastWheel>160||Math.sign(wheelTravel)!==Math.sign(event.deltaY))wheelTravel=0;
      lastWheel=now;
      if(now-lastTurn<280)return;
      wheelTravel+=event.deltaY*unit;
      if(Math.abs(wheelTravel)>=32&&step(wheelTravel>0?1:-1)){
        lastTurn=now;wheelTravel=0;
      }
    },{passive:false});
  }
  dialog.addEventListener('keydown',event=>{
    if(event.key!=='ArrowUp'&&event.key!=='ArrowDown')return;
    if(step(event.key==='ArrowUp'?1:-1))event.preventDefault();
  });
  dialog.querySelector('a').addEventListener('click',async event=>{
    if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.button!==0)return;
    const href=event.currentTarget.getAttribute('href');
    if(!href.startsWith('#')){returnFocus=null;close();return;}
    event.preventDefault();event.stopPropagation();
    if(dialog.dataset.phase==='departing')return;
    returnFocus=null;
    const {transform,opacity}=getComputedStyle(panel),veil=getComputedStyle(mist).opacity;
    const ticket=++motionTicket;cancelMotions();dialog.dataset.phase='departing';
    const exit=play(panel,[{transform,opacity},{transform:'translateX(-24px)',opacity:0}],{duration:240});
    play(mist,[{opacity:veil},{opacity:0}],{duration:240,easing:'ease-in'});
    await settled(exit,400);
    if(ticket!==motionTicket||!dialog.open)return;
    finishClose();document.dispatchEvent(new CustomEvent('site:navigate',{detail:{href}}));
  });
  peek.addEventListener('click',()=>open(hovered));
  document.querySelector('#archive-draw').addEventListener('click',()=>{clearPeek();open(scene?.random()||{entry:takeEntry(),slot:-1});});
  document.querySelector('#archive-shuffle').addEventListener('click',()=>{
    clearPeek();deck=shuffle(entries);cursor=0;version++;scene?.shuffle();
    document.querySelector('#archive-status').textContent='档案已重新洗牌，第 '+version+' 次。';
    actions.dataset.shuffle=String(version);
  });
  const eligible=event=>{
    if(document.body.dataset.view!=='home'||dialog.open)return false;
    if(event.target.closest('a,button,nav,.hero-copy,.archive-actions'))return false;
    const r=hero.getBoundingClientRect();
    return event.clientY>r.top&&event.clientY<r.bottom&&event.clientX>r.left+(innerWidth>800?r.width*.48:0)&&event.clientX<r.right;
  };
  document.addEventListener('pointermove',event=>{
    if(dialog.open||event.pointerType==='touch')return;
    if(event.target.closest('.archive-peek'))return;
    // Keep a stable path from the lifted page to its summary. Re-hit-testing
    // that path used to dismiss the summary before the user could click it.
    if(hovered&&lastPoint&&!event.target.closest('a,button,nav,.archive-actions')){
      const r=peek.getBoundingClientRect();
      if(event.clientX>=Math.min(r.left,lastPoint.x)-16&&event.clientX<=Math.max(r.right,lastPoint.x)+16&&event.clientY>=Math.min(r.top,lastPoint.y)-16&&event.clientY<=Math.max(r.bottom,lastPoint.y)+16)return;
    }
    if(!eligible(event)){clearPeek();lastPoint=null;return;}
    // Only hit-test when the pointer moves; a lifted page must not chase the pointer.
    if(lastPoint&&Math.hypot(event.clientX-lastPoint.x,event.clientY-lastPoint.y)<5)return;
    lastPoint={x:event.clientX,y:event.clientY};
    showPeek(scene?.pick(event.clientX,event.clientY)||null);
  },{passive:true});
  document.addEventListener('click',event=>{
    if(!eligible(event))return;
    const info=hovered||scene?.pick(event.clientX,event.clientY);if(info)open(info);
  });
  window.addEventListener('scroll',()=>{if(!dialog.open){clearPeek();lastPoint=null;}},{passive:true});
  window.addEventListener('resize',()=>{clearPeek();lastPoint=null;});
  document.addEventListener('site:route',()=>{if(dialog.open)close(true);clearPeek();});
  document.addEventListener('site:content',()=>{clearPeek();deck=shuffle(entries);cursor=0;scene?.shuffle();});
  return {takeEntry,attach(api){scene=api;},get opened(){return Boolean(opened);}};
}

export function renderPersonalPages(){
  const about=document.querySelector('#about');
  const grid=about.querySelector('.social-grid');
  for(const social of profile.socials){
    const card=document.createElement('article');
    card.id='social-'+social.id;
    card.className='social-link';
    card.tabIndex=-1;
    const title=document.createElement('h3');
    if(social.url){
      const link=document.createElement('a');
      link.href=social.url;
      link.target='_blank';
      link.rel='noopener noreferrer';
      const name=document.createElement('span');
      name.textContent=social.name;
      const arrow=document.createElement('span');
      arrow.className='contact-arrow';
      arrow.textContent='↗';
      arrow.setAttribute('aria-hidden','true');
      const address=document.createElement('small');
      address.className='contact-address';
      address.textContent=social.url;
      link.append(name,arrow,address);
      title.append(link);
      card.append(title);
    }else{
      title.textContent=social.name;
      const value=document.createElement('p');
      value.textContent=social.value;
      const copy=document.createElement('button');
      copy.type='button';
      copy.textContent='复制 QQ 号';
      const status=document.createElement('p');
      status.setAttribute('role','status');
      copy.addEventListener('click',async ()=>{
        try{
          await navigator.clipboard.writeText(social.value);
          status.textContent='已复制';
        }catch{
          status.textContent='请手动复制上方号码';
        }
      });
      card.append(title,value,copy,status);
    }
    grid.append(card);
  }
  function route(){
    const [view,id]=location.hash.slice(1).split('/');
    if(view==='entry'){
      const entry=entries.find(e=>e.id===id&&e.paragraphs),root=document.querySelector('#entry');
      root.replaceChildren();const article=document.createElement('article');article.className='prose entry-prose';
      const back=document.createElement('a');back.href='#home';back.textContent='← 回到首页';article.append(back);
      const h=document.createElement('h1');h.textContent=entry?.title||'这一页还没有收录';article.append(h);
      const meta=document.createElement('div');meta.className='meta';meta.textContent=entry?entry.kind+' / '+entry.date+'':'请返回首页选择另一份档案。';article.append(meta);
      for(const text of entry?.paragraphs||[]){const p=document.createElement('p');p.textContent=text;article.append(p);}root.append(article);
    }
    if(view==='about'&&id)requestAnimationFrame(()=>{const card=document.getElementById('social-'+id);card?.scrollIntoView({block:'center',behavior:'instant'});card?.focus({preventScroll:true});});
  }
  document.addEventListener('site:route',route);document.addEventListener('site:content',route);route();
}

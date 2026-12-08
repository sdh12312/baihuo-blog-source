const pageIds=['home','reader','thoughts','about','novels','entry'];
const canMove=()=>document.documentElement.dataset.motion==='full'&&!document.hidden;
let routeVersion=0,currentTransition,routeIndex=history.state?.routeIndex??0;

function showView(value,{initial=false,top=0,back=false,portal=false}={}) {
 if(!pageIds.includes(value))return;
 const version=++routeVersion;
 currentTransition?.skipTransition();
 const hash=location.hash;
 const transitioning=!initial&&!portal&&canMove()&&typeof document.startViewTransition==='function'&&
   CSS.supports('selector(:active-view-transition)')&&document.body.dataset.view!==value;
 const update=()=>{
  if(version!==routeVersion)return;
  document.body.dataset.view=value;
  pageIds.forEach(id=>document.getElementById(id).hidden=id!==value);
  document.querySelectorAll('[data-nav]').forEach(a=>{if(a.dataset.nav===value)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
  window.scrollTo({top,behavior:'instant'});
  document.dispatchEvent(new CustomEvent('site:route',{detail:{view:value,hash,initial,transitioning,portal}}));
  if(!initial){const heading=document.querySelector('#'+value+' h1');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}}
 };
 if(!transitioning){update();return;}
 document.documentElement.dataset.routeFlow=back?'back':'forward';
 const transition=document.startViewTransition(update);
 currentTransition=transition;
 transition.ready.catch(()=>{});
 transition.finished.catch(()=>{}).finally(()=>{
  if(currentTransition===transition)currentTransition=undefined;
 });
}
function pushRoute(hash){
 if(location.hash===hash)return;
 history.replaceState({...history.state,routeIndex,scrollTop:scrollY},'');
 history.pushState({routeIndex:++routeIndex},'',hash);
}
function navigate(value,portal=false) {
 const view=value.split('/')[0];if(!pageIds.includes(view))return;
 pushRoute('#'+value);
 showView(view,{portal});
}
function openLocation(initial=false,top,back=false){
 const hash=location.hash.slice(1).split('/')[0];
 showView(pageIds.includes(hash)?hash:'home',{initial,top,back});
}
document.addEventListener('site:navigate',event=>{
 const href=event.detail?.href;
 if(typeof href==='string'&&href.startsWith('#'))navigate(href.slice(1),event.detail.transition==='portal');
});
document.addEventListener('click',event=>{
 const link=event.target.closest('a[href^="#"]');if(!link||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.button!==0)return;
 const value=link.getAttribute('href').slice(1);
 if(!pageIds.includes(value.split('/')[0]))return;
 event.preventDefault();navigate(value);
});

window.addEventListener('popstate',event=>{
 const next=event.state?.routeIndex??0;
 const back=next<routeIndex;
 routeIndex=next;
 openLocation(false,event.state?.scrollTop,back);
});
for(const event of ['site:motion','visibilitychange']){
 document.addEventListener(event,()=>{if(!canMove())currentTransition?.skipTransition();});
}

openLocation(true);

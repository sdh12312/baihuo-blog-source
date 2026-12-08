import {currentPeriod} from './greetings.js';
import {content,loadContent} from './archive-data.js?v=12';
import {renderContentLists} from './content.js?v=16';
import {createArchivePortal,renderPersonalPages} from './archive-portal.js?v=13';
import {createPortalMotion} from './portal-motion.js?v=2';
const hero=document.querySelector('.hero');
const copy=hero.querySelector('.hero-copy');
const heading=copy.querySelector('#greeting-title'),detail=copy.querySelector('#greeting-message');
const motionAllowed=()=>document.documentElement.dataset.motion==='full';
const view=()=>document.body.dataset.view;
let period=currentPeriod(),index=0,elapsed=0,last=performance.now(),visible=false,sceneApi=null;
let sceneRequest;
let copyMotion,copyTicket=0;
async function greeting(animate=true){
  const [title,message]=period.lines[index];
  const ticket=++copyTicket;
  copyMotion?.cancel();
  const moving=()=>animate&&motionAllowed()&&view()==='home'&&visible&&!document.hidden;
  if(moving()){
    copyMotion=copy.animate([{opacity:1,translate:'none'},{opacity:.25,translate:'0 -3px'}],
      {duration:105,easing:'ease-in',fill:'forwards'});
    await copyMotion.finished.catch(()=>{});
    if(ticket!==copyTicket)return;
    copyMotion.cancel();
  }
  heading.textContent=title;detail.textContent=message;detail.hidden=!message;
  hero.dataset.period=period.id;
  if(moving()){
    copyMotion=copy.animate([{opacity:.25,translate:'0 4px'},{opacity:1,translate:'none'}],
      {duration:230,easing:'cubic-bezier(.22,1,.36,1)'});
  }
}
greeting(false);
renderPersonalPages();
renderContentLists();
const portal=createArchivePortal();
void loadContent();
const randomPortal=document.querySelector('#random-portal');
const randomMotion=createPortalMotion(randomPortal,motionAllowed);
let lastDestination;
randomPortal.addEventListener('click',()=>{
  if(randomMotion.busy)return;
  const sections=[...document.querySelectorAll('[data-nav]:not([data-nav="home"])')].map(link=>({
    href:link.hash,title:link.querySelector('span').textContent,kind:'栏目',
  }));
  const articles=content.map(({id,title,kind})=>({href:'/posts/'+id,title,kind}));
  const destinations=[...sections,...articles].filter(destination=>destination.href!==lastDestination);
  const destination=destinations[Math.floor(Math.random()*destinations.length)];
  if(!destination)return;
  randomMotion.start(destination,animated=>{
    const {href}=destination;
    lastDestination=href;
    if(href.startsWith('#'))document.dispatchEvent(new CustomEvent('site:navigate',{
      detail:{href,transition:animated?'portal':undefined},
    }));
    else location.assign(href);
  });
});
randomPortal.hidden=false;
function syncScene(){
  const active=view()==='home'&&visible&&!randomMotion.busy;
  sceneApi?.setVisible(active);
  if(!motionAllowed()||!active||document.hidden)copyMotion?.cancel();
}
new IntersectionObserver(e=>{visible=e[0].isIntersecting;syncScene();},{threshold:.02}).observe(hero);
document.addEventListener('site:motion',syncScene);
document.addEventListener('site:portal',syncScene);
document.addEventListener('pointermove',event=>{if(event.pointerType!=='touch'&&view()==='home'&&motionAllowed())sceneApi?.pointer((event.clientX/innerWidth-.5)*2,(event.clientY/innerHeight-.5)*2);},{passive:true});
document.documentElement.addEventListener('pointerleave',()=>sceneApi?.pointer(0,0));
const mist=document.createElement('div');mist.className='reading-mist';mist.setAttribute('aria-hidden','true');document.body.prepend(mist);
const contentsGrid=document.querySelector('.contents-grid');
const review=document.querySelector('.review'),masthead=document.querySelector('.masthead');
let heroHeight=Math.max(hero.offsetHeight,1),scrollFrame=0;
function updateScrollEffects(){
  if(scrollFrame||view()!=='home')return;
  scrollFrame=requestAnimationFrame(()=>{
    scrollFrame=0;
    if(view()!=='home')return;
    mist.style.setProperty('--mist-top',contentsGrid.getBoundingClientRect().top+'px');
    sceneApi?.setScroll?.(Math.min(1,Math.max(0,scrollY/heroHeight)));
  });
}
const sizing=new ResizeObserver(()=>{
  const reviewHeight=review.getBoundingClientRect().height;
  const mastheadHeight=masthead.getBoundingClientRect().height;
  if(view()==='home')heroHeight=Math.max(hero.offsetHeight,1);
  document.body.style.setProperty('--review-height',reviewHeight+'px');
  document.body.style.setProperty('--masthead-height',mastheadHeight+'px');
  updateScrollEffects();
});
[review,masthead,hero].forEach(element=>sizing.observe(element));
addEventListener('scroll',updateScrollEffects,{passive:true});addEventListener('resize',updateScrollEffects,{passive:true});
addEventListener('focus',()=>loadContent());
document.addEventListener('visibilitychange',()=>{syncScene();if(!document.hidden){const next=currentPeriod();if(next.id!==period.id){period=next;index=0;greeting();}loadContent();}});
setInterval(()=>{
  const now=performance.now(),delta=Math.min(500,now-last);last=now;
  const next=currentPeriod();if(next.id!==period.id){period=next;index=0;elapsed=0;greeting();}
  if(!document.hidden&&visible&&view()==='home'&&motionAllowed()&&!portal.opened&&!randomMotion.busy){elapsed+=delta;if(elapsed>=6500){elapsed=0;index=(index+1)%4;greeting();}}
},200);
setInterval(()=>{if(!document.hidden)loadContent();},60000);
function loadScene(){
  if(view()!=='home'||sceneRequest)return;
  sceneRequest=import('./archive-background.js?v=14')
    .then(({createArchiveBackground})=>createArchiveBackground({motionAllowed,view,portal}))
    .then(api=>{sceneApi=api;portal.attach(api);syncScene();updateScrollEffects();})
    .catch(()=>{sceneRequest=null;});
}
document.addEventListener('site:route',()=>{
  loadScene();syncScene();updateScrollEffects();
  if(view()==='entry')void loadContent();
});
loadScene();

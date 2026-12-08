const nav=document.querySelector('.masthead nav');
const header=document.querySelector('.masthead');
const links=[...nav.querySelectorAll('a')];
const canMove=()=>document.documentElement.dataset.motion==='full'&&!document.hidden;
const compact=matchMedia('(max-width: 700px)');
const motions=new Set();
let docked=false,queued=false,lastScroll=scrollY;

function cancel(){for(const a of motions)a.cancel();motions.clear();}
function track(animation){
  motions.add(animation);
  animation.finished.catch(()=>{}).finally(()=>{motions.delete(animation);animation.cancel();});
}
function place(next,animate=true){
  if(next===docked)return;
  const before=animate&&canMove()&&!compact.matches?links.map(a=>a.getBoundingClientRect()):null;
  cancel();
  if(next)header.style.minHeight=header.getBoundingClientRect().height+'px';
  docked=next;document.body.classList.toggle('nav-at-side',next);
  header.querySelector('.brand').inert=next;
  nav.dataset.position=next?'side':'top';
  // Keep the header's original footprint for both ends of the journey.
  // Release it after measuring the destination so mobile layout stays stable.
  if(!next)header.style.minHeight='';
  if(!animate||!canMove())return;
  if(!before){
    track(nav.animate([{translate:next?'0 11px':'0 -8px',opacity:.8},{translate:'none',opacity:1}],{
      duration:230,easing:'cubic-bezier(.22,1,.36,1)'
    }));
    return;
  }
  const after=links.map(link=>link.getBoundingClientRect());
  links.forEach((link,i)=>{
    const end=after[i],start=before[i];
    const a=link.animate([
      {translate:`${start.left-end.left}px ${start.top-end.top}px`},
      {translate:'none'}
    ],{duration:next?435:350,delay:(next?i:links.length-1-i)*14,easing:'cubic-bezier(.22,1,.36,1)',fill:'both'});
    track(a);
  });
}
function update(){
  queued=false;
  if(document.body.dataset.view!=='home'){place(false,false);return;}
  const top=document.querySelector('.contents-grid').getBoundingClientRect().top;
  const rising=scrollY<lastScroll;lastScroll=scrollY;
  place(top<innerHeight*(docked?(rising?.46:.64):.40));
}
function schedule(){if(!queued){queued=true;requestAnimationFrame(update);}}
addEventListener('scroll',schedule,{passive:true});
addEventListener('resize',()=>{
  cancel();
  if(docked){
    // Measure the natural header at the new breakpoint, without a painted
    // intermediate state or a stale mobile height on the desktop layout.
    document.body.classList.remove('nav-at-side');header.style.minHeight='';
    const height=header.getBoundingClientRect().height;
    document.body.classList.add('nav-at-side');header.style.minHeight=height+'px';
  }
  schedule();
},{passive:true});
new ResizeObserver(schedule).observe(document.querySelector('.hero'));
addEventListener('pageshow',schedule);
document.addEventListener('site:route',()=>{
  if(docked)place(false,false);
  else cancel();
  schedule();
});
for(const event of ['site:motion','visibilitychange']){
  document.addEventListener(event,()=>{if(!canMove())cancel();});
}
nav.dataset.position='top';schedule();

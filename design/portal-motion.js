const TAU=2*Math.PI;
const blades=['#2f1f18','#241811','#2a1c15','#21170f','#2b1d16','#261912'];
const clamp=value=>Math.min(1,Math.max(0,value));
const interval=(time,start,end)=>clamp((time-start)/(end-start));
const smooth=value=>value*value*(3-2*value);
const out=value=>1-(1-value)**3;
const lerp=(a,b,value)=>a+(b-a)*value;

function polygon(context,x,y,radius,rotation,sides=6){
  for(let i=0;i<sides;i++){
    const angle=rotation+i*TAU/sides;
    const pointX=x+radius*Math.cos(angle);
    const pointY=y+radius*Math.sin(angle);
    if(i===0)context.moveTo(pointX,pointY);
    else context.lineTo(pointX,pointY);
  }
  context.closePath();
}

function iris(context,{width,height,x,y,radius,rotation,opacity,accent}){
  if(opacity<=0||radius>Math.hypot(width,height))return;
  const extent=3*Math.hypot(width,height);
  context.save();
  context.globalAlpha=opacity;
  context.beginPath();
  context.rect(0,0,width,height);
  if(radius>.5)polygon(context,x,y,radius,rotation);
  context.clip('evenodd');
  context.fillStyle='#21170f';
  context.fillRect(0,0,width,height);

  // Creases stretch to the edge of the page as the same six paper leaves turn.
  for(let i=0;i<blades.length;i++){
    const angle=rotation+i*TAU/blades.length;
    const next=angle+TAU/blades.length;
    context.beginPath();
    context.moveTo(x+radius*Math.cos(angle),y+radius*Math.sin(angle));
    context.lineTo(x+extent*Math.cos(angle+.48),y+extent*Math.sin(angle+.48));
    context.lineTo(x+extent*Math.cos(next+.48),y+extent*Math.sin(next+.48));
    context.lineTo(x+radius*Math.cos(next),y+radius*Math.sin(next));
    context.closePath();
    context.fillStyle=blades[i];
    context.fill();
    context.strokeStyle=accent;
    context.globalAlpha=opacity*.38;
    context.stroke();
    context.globalAlpha=opacity;
  }
  context.restore();

  if(radius>.5){
    context.save();
    context.globalAlpha=opacity*.8;
    context.strokeStyle=accent;
    context.beginPath();
    polygon(context,x,y,radius,rotation);
    context.stroke();
    context.restore();
  }
}

function stamp(context,x,y,radius,rotation,accent,opacity){
  if(opacity<=0)return;
  context.save();
  context.translate(x,y);
  context.rotate(rotation);
  context.strokeStyle=accent;
  context.globalAlpha=opacity;
  context.beginPath();
  context.arc(0,0,radius,0,TAU);
  context.stroke();
  context.beginPath();
  polygon(context,0,0,radius*.36,Math.PI/2,4);
  context.stroke();
  for(let i=0;i<12;i++){
    const angle=i*TAU/12;
    const distance=radius+(i%3===0?9:4);
    context.beginPath();
    context.moveTo(radius*Math.cos(angle),radius*Math.sin(angle));
    context.lineTo(distance*Math.cos(angle),distance*Math.sin(angle));
    context.stroke();
  }
  context.restore();
}

function prepareLabel(context,title,width,serif){
  const maxWidth=Math.min(720,width-48);
  const shortTitle=Array.from(title).length<=6;
  const size=shortTitle?Math.max(36,Math.min(86,width*.11)):Math.max(25,Math.min(53,width*.078));
  const font=`500 ${size}px ${serif}`;
  context.font=font;
  const lines=[];
  let line='';
  for(const piece of title.match(/[A-Za-z0-9]+|./gu)??[]){
    if(line&&context.measureText(line+piece).width>maxWidth){
      lines.push(line.trim());
      line=piece.trimStart();
    }else line+=piece;
  }
  if(line)lines.push(line.trim());
  if(lines.length>3){
    lines.length=3;
    let last=lines[2];
    while(last&&context.measureText(`${last}…`).width>maxWidth)last=Array.from(last).slice(0,-1).join('');
    lines[2]=`${last}…`;
  }
  return {font,lines,step:size*1.32,maxWidth};
}

function printDestination(context,{x,y,label,kind,sans,accent,progress,opacity=1}){
  const alpha=smooth(progress)*opacity;
  if(alpha<=0)return;
  context.save();
  context.translate(x,y+(1-progress)*12);
  context.textAlign='center';
  context.textBaseline='middle';
  context.globalAlpha=alpha;
  const firstLine=(1-label.lines.length)*label.step/2;
  context.fillStyle=accent;
  context.font=`500 12px ${sans}`;
  context.fillText(kind,0,firstLine-38,label.maxWidth);
  context.font=label.font;
  context.fillStyle='#f3e9d5';
  for(const [index,line] of label.lines.entries())context.fillText(line,0,firstLine+index*label.step,label.maxWidth);
  const ruleY=-firstLine+40;
  const extent=48*out(progress);
  context.beginPath();
  context.strokeStyle=accent;
  context.moveTo(-extent,ruleY);
  context.lineTo(-9,ruleY);
  context.moveTo(9,ruleY);
  context.lineTo(extent,ruleY);
  polygon(context,0,ruleY,3,Math.PI/2,4);
  context.stroke();
  context.restore();
}

export function createPortalMotion(button,motionAllowed){
  let active;

  function clear(session=active){
    if(!session||active!==session)return;
    cancelAnimationFrame(session.frame);
    clearTimeout(session.timeout);
    session.node.remove();
    active=undefined;
    delete document.documentElement.dataset.portal;
    document.dispatchEvent(new Event('site:portal'));
  }

  function skip(){
    const session=active;
    if(!session)return;
    clear(session);
    if(!session.committed)session.commit(false);
  }

  document.addEventListener('site:motion',()=>{if(!motionAllowed())skip();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)skip();});
  document.addEventListener('site:route',()=>{if(active&&!active.committed)clear();});
  document.addEventListener('keydown',event=>{if(event.key==='Escape')clear();});
  document.addEventListener('click',event=>{if(event.target.closest('a[href]'))clear();},{capture:true});
  addEventListener('popstate',()=>clear());
  addEventListener('pagehide',()=>clear());
  addEventListener('resize',()=>skip(),{passive:true});

  return {
    get busy(){return Boolean(active);},
    start(destination,commit){
      if(active)return;
      if(!motionAllowed()||document.hidden){commit(false);return;}
      const node=document.createElement('canvas');
      const context=node.getContext('2d');
      if(!context){commit(false);return;}
      active={node,commit,committed:false};
      document.documentElement.dataset.portal='open';
      document.dispatchEvent(new Event('site:portal'));
      const session=active;
      const width=innerWidth,height=innerHeight;
      const pixelRatio=Math.min(devicePixelRatio,1.5,Math.sqrt(1800000/(width*height)));
      node.width=Math.ceil(width*pixelRatio);
      node.height=Math.ceil(height*pixelRatio);
      node.dataset.portalMotion='gather';
      node.setAttribute('aria-hidden','true');
      Object.assign(node.style,{position:'fixed',inset:'0',width:'100%',height:'100%',zIndex:'60',pointerEvents:'none'});
      document.body.append(node);
      context.scale(pixelRatio,pixelRatio);
      const mark=button.querySelector('.portal-mark').getBoundingClientRect();
      const startX=mark.left+mark.width/2,startY=mark.top+mark.height/2;
      const destinationX=width/2,destinationY=height*.48;
      const reach=Math.hypot(width/2,Math.max(destinationY,height-destinationY))/Math.cos(Math.PI/6)*1.06;
      const styles=getComputedStyle(document.body);
      const dark=document.documentElement.dataset.theme==='dark';
      const initialInk=dark?'#efb68c':styles.getPropertyValue('--accent').trim()||'#92523b';
      const accent='#dea878';
      const serif=styles.getPropertyValue('--serif').trim()||'serif';
      const sans=styles.getPropertyValue('--sans').trim()||'sans-serif';
      const label=prepareLabel(context,destination.title,width,serif);
      const local=destination.href.startsWith('#');
      const started=performance.now();
      let revealStart;

      function reveal(now){
        if(active!==session)return;
        revealStart??=now;
        const progress=clamp((now-revealStart)/310);
        context.clearRect(0,0,width,height);
        const opening=out(interval(progress,.11,1));
        const radius=reach*opening;
        iris(context,{width,height,x:destinationX,y:destinationY,radius,rotation:.52+.28*opening,opacity:1-smooth(interval(progress,.48,1)),accent});
        printDestination(context,{x:destinationX,y:destinationY,label,kind:destination.kind,sans,accent,progress:1,opacity:1-smooth(interval(progress,0,.11))});
        if(progress>=1){clear(session);return;}
        session.frame=requestAnimationFrame(reveal);
      }

      function arrive(now){
        if(active!==session)return;
        const time=clamp((now-started)/650);
        const approach=out(interval(time,0,.58));
        const shutter=smooth(interval(time,.18,.7));
        const x=lerp(startX,destinationX,approach);
        const y=lerp(startY,destinationY,approach)-Math.sin(Math.PI*approach)*height*.07;
        const radius=reach*(1-shutter);
        const rotation=lerp(-.24,.52,smooth(interval(time,.18,.7)));
        context.clearRect(0,0,width,height);
        iris(context,{width,height,x,y,radius,rotation,opacity:smooth(interval(time,.18,.6)),accent});
        stamp(context,x,y,lerp(mark.width/2,32,approach),rotation,shutter>.52?accent:initialInk,
          (.45+.55*out(interval(time,0,.1)))*(1-smooth(interval(time,.45,.73))));
        if(time>=.18)node.dataset.portalMotion=time>=.7?'title':'close';
        printDestination(context,{x:destinationX,y:destinationY,label,kind:destination.kind,sans,accent,progress:interval(time,.60,.89)});
        if(time<1){session.frame=requestAnimationFrame(arrive);return;}
        session.committed=true;
        node.dataset.portalMotion='transfer';
        if(!local)node.style.viewTransitionName='portal-aperture';
        commit(true);
        if(active!==session)return;
        if(local){
          session.frame=requestAnimationFrame(now=>{
            // Keep the new route behind the paper while the same iris reopens.
            node.dataset.portalMotion='reveal';
            reveal(now);
          });
        }else{
          // A slow or blocked document request always returns control to the page.
          session.timeout=setTimeout(()=>clear(session),900);
        }
      }
      session.frame=requestAnimationFrame(arrive);
    },
  };
}

// An original field of filed pages: repeated documents form the landscape.
// All geometry is generated here; no reference-site models or textures are used.
const printPalette = {
  light: {
    paper:'#f4f2eb', rule:'#c0bdb1', mark:'#726e61', divider:'#aea798', title:'#8c8779',
    lead:'#bcb6a7', lines:'#d5d0c3', index:'#94775c', catalog:'#a39a87',
  },
  dark: {
    paper:'#725141', rule:'#a77a5e', mark:'#d0ad8d', divider:'#9a6e54', title:'#caa988',
    lead:'#ad8062', lines:'#8c6350', index:'#c5926b', catalog:'#ba957b',
  },
};

export async function createArchiveBackground({ motionAllowed, view, portal }) {
  const host = document.createElement('div');
  host.className = 'archive-background';
  host.setAttribute('aria-hidden', 'true');
  host.innerHTML = '<div class="archive-fallback"></div><canvas></canvas><div class="archive-light"></div>';
  document.body.prepend(host);
  const canvas = host.querySelector('canvas');
  let api;
  try {
    const T = await import('./vendor/three.module.js');
    const renderer = new T.WebGLRenderer({canvas, antialias:true, alpha:true, powerPreference:'default'});
    renderer.setClearColor(0xf2f0e9, 0);
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
    const scene = new T.Scene();
    scene.fog = new T.Fog(0xf2f0e9, 27, 64);
    const ambient = new T.HemisphereLight(0xfffcf2, 0x958d80, 2);
    scene.add(ambient);
    const key = new T.DirectionalLight(0xfffaf0, 3.2);
    key.position.set(-9, 16, 9);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, {left:-28, right:28, top:28, bottom:-28, far:85});
    key.shadow.bias = -.00015;
    key.shadow.normalBias = .035;
    scene.add(key);
    const lamp = new T.PointLight(0xffca90, 138, 28);
    lamp.position.set(8, 7, 5);
    scene.add(lamp);
    const ground = new T.Mesh(new T.PlaneGeometry(160,160), new T.ShadowMaterial({color:0x706d61, opacity:.16}));
    ground.rotation.x = -Math.PI/2;
    ground.position.y = -1.12;
    ground.receiveShadow = true;
    scene.add(ground);

    const camera = new T.PerspectiveCamera(34, 1, .1, 120);
    const field = new T.Group(); scene.add(field);
    const rowCount=48, spacing=.58, loopLength=rowCount*spacing, fadeDistance=2.4;
    const count = 13 * rowCount;
    const records=Array.from({length:count},()=>portal.takeEntry());
    const cycles=new Int32Array(count), lifts=new Float32Array(count), positions=new Float32Array(count*3);
    const rowCycles=new Int32Array(rowCount), rowDepths=new Float32Array(rowCount), rowCoverage=new Float32Array(rowCount);
    let hoverSlot=-1,openSlot=-1,flow=0,pendingTravel=0,recycled=0,deckVersion=0;
    const pages = new T.InstancedMesh(new T.BoxGeometry(2.42,1.65,.075), new T.MeshStandardMaterial({color:0xe4e1d6,roughness:.72,metalness:.025}), count);
    pages.castShadow = true; pages.receiveShadow = true;
    pages.instanceMatrix.setUsage(T.DynamicDrawUsage);
    field.add(pages);

    // A printed archive face, using the site's real content categories.
    const textureCanvas = document.createElement('canvas');
    textureCanvas.width=768; textureCanvas.height=512;
    const ctx=textureCanvas.getContext('2d');
    const map=new T.CanvasTexture(textureCanvas);map.colorSpace=T.SRGBColorSpace;map.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
    const fronts = new T.InstancedMesh(new T.PlaneGeometry(2.38,1.61), new T.MeshStandardMaterial({map,roughness:.88,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}), count);
    fronts.instanceMatrix.setUsage(T.DynamicDrawUsage);fronts.receiveShadow=true;field.add(fronts);
    const tabs = new T.InstancedMesh(new T.BoxGeometry(.30,.035,.09), new T.MeshStandardMaterial({color:0xb29b7d,roughness:.8}), count);
    tabs.instanceMatrix.setUsage(T.DynamicDrawUsage);field.add(tabs);

    function paintPrint(theme) {
      const ink = printPalette[theme];
      ctx.fillStyle=ink.paper;ctx.fillRect(0,0,768,512);
      ctx.strokeStyle=ink.rule;ctx.lineWidth=1.4;ctx.strokeRect(20,20,728,472);
      ctx.fillStyle=ink.mark;ctx.font='17px sans-serif';ctx.fillText('PERSONAL    /    ARCHIVE',43,60);
      ctx.fillStyle=ink.divider;ctx.fillRect(43,79,682,2);
      ctx.font='48px Georgia';ctx.fillStyle=ink.title;ctx.fillText('DOCUMENT',43,170);
      for(let i=0;i<8;i++){ctx.fillStyle=i===0?ink.lead:ink.lines;ctx.fillRect(44,226+i*17,i===7?260:470+(i%3)*60,2);}
      ctx.fillStyle=ink.index;ctx.fillRect(44,420,34,4);
      ctx.font='15px monospace';ctx.fillStyle=ink.catalog;ctx.fillText('WRITING   /   NOTES   /   FICTION',44,458);
      map.needsUpdate=true;
    }

    function applyPalette() {
      const dark = document.documentElement.dataset.theme === 'dark';
      const palette = dark ? 'dark' : 'light';
      if (host.dataset.palette === palette) return;
      scene.fog.color.setHex(dark ? 0x251b17 : 0xf2f0e9);
      scene.fog.near = dark ? 19 : 27;
      scene.fog.far = dark ? 57 : 64;
      ambient.color.setHex(dark ? 0xf0ddd0 : 0xfffcf2);
      ambient.groundColor.setHex(dark ? 0x60504a : 0x958d80);
      ambient.intensity = dark ? 1.05 : 2;
      key.color.setHex(dark ? 0xffdab7 : 0xfffaf0);
      key.intensity = dark ? 1.75 : 3.2;
      key.position.set(...(dark ? [11, 12, -9] : [-9, 16, 9]));
      lamp.visible = dark;
      pages.material.color.setHex(dark ? 0x936e53 : 0xe4e1d6);
      tabs.material.color.setHex(dark ? 0xd4a375 : 0xb29b7d);
      ground.material.color.setHex(dark ? 0x160d09 : 0x706d61);
      ground.material.opacity = dark ? .27 : .16;
      paintPrint(palette);
      host.dataset.palette=palette;
      wake();
    }
    // The same per-instance coverage applies to the paper, print, tab and shadow.
    // Coverage keeps instances depth-sorted as they overlap. Use the canvas
    // multisampling for color and alpha hashing for the single-sample shadow map.
    const coverage=new T.InstancedBufferAttribute(new Float32Array(count),1).setUsage(T.DynamicDrawUsage);
    const antialias=renderer.getContext().getContextAttributes().antialias;
    function fadeInstances(material,multisampled=false){
      material.alphaToCoverage=multisampled;
      material.premultipliedAlpha=multisampled;
      material.alphaHash=!multisampled;
      material.onBeforeCompile=shader=>{
        shader.vertexShader='attribute float archiveCoverage; varying float vArchiveCoverage;\n'+
          shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvArchiveCoverage = archiveCoverage;');
        const chunk=multisampled?'opaque_fragment':'alphahash_fragment';
        const blend=multisampled
          ? '#include <opaque_fragment>\ngl_FragColor.a *= vArchiveCoverage;'
          : 'diffuseColor.a *= vArchiveCoverage;\n#include <alphahash_fragment>';
        shader.fragmentShader='varying float vArchiveCoverage;\n'+shader.fragmentShader.replace('#include <'+chunk+'>',blend);
      };
      return material;
    }
    for(const mesh of [pages,fronts,tabs]){
      mesh.geometry.setAttribute('archiveCoverage',coverage);
      fadeInstances(mesh.material,antialias);
    }
    pages.customDepthMaterial=fadeInstances(new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking}));
    // Prevent stale instance bounds from culling the moving field after a resize.
    pages.frustumCulled=false;fronts.frustumCulled=false;tabs.frustumCulled=false;
    pages.boundingSphere=new T.Sphere(new T.Vector3(),100);
    const dummy = new T.Object3D(), offsetMatrix = new T.Matrix4();
    const pointerPosition = new T.Vector2(), projection = new T.Vector3(), intersections=[];
    const ray = new T.Raycaster(), groundPlane = new T.Plane(new T.Vector3(0,1,0),0), hit = new T.Vector3();
    let pointerX=0,pointerY=0,px=0,py=0,mouseWorldX=0,mouseWorldZ=0;
    let time=0,raf=0,last=0,frames=0,scrollTarget=0,scrollStage=0;
    let active=true,dead=false,fieldWidth=1,renderWidth=0,renderHeight=0;
    const running = () => active && !dead && !document.hidden && view()==='home';
    const smoothstep=(value)=>{
      const t=Math.max(0,Math.min(1,value));
      return t*t*(3-2*t);
    };
    function draw(dt) {
      const moving=motionAllowed();
      if(moving){
        time+=dt;
        scrollStage+=(scrollTarget-scrollStage)*(1-Math.exp(-dt*9));
        const advance=pendingTravel*(1-Math.exp(-dt*6));
        flow+=advance;
        pendingTravel-=advance;
        if(hoverSlot<0&&openSlot<0){
          flow+=dt*.32;
          const damping=1-Math.exp(-dt*5);
          px+=(pointerX-px)*damping;
          py+=(pointerY-py)*damping;
        }
      }else {px=0;py=0;pendingTravel=0;scrollStage=0;}
      const aspect=innerWidth/innerHeight;
      const distance=aspect<.8?1.36:aspect>2?1.04:1;
      camera.position.set((13+px*2.2-scrollStage*4.4)*distance,(11-py*1.7+scrollStage*4.3)*distance,(20-scrollStage*2.8)*distance);
      camera.lookAt(0,-.3,-scrollStage*2.4);
      camera.updateMatrixWorld();
      ray.setFromCamera(pointerPosition.set(px,-py),camera);
      if(ray.ray.intersectPlane(groundPlane,hit)){mouseWorldX=hit.x;mouseWorldZ=hit.z;}
      field.position.x=aspect<.8?0:2.5;
      field.rotation.y=-.10+px*.025+scrollStage*.13;
      const liftDamping=1-Math.exp(-dt*8);
      for(let row=0;row<rowCount;row++){
        const travel=row*spacing+flow;
        const cycle=Math.floor(travel/loopLength);
        const progress=travel-cycle*loopLength;
        const enter=smoothstep(progress/fadeDistance);
        rowCycles[row]=cycle;
        rowCoverage[row]=enter*smoothstep((loopLength-progress)/fadeDistance);
        rowDepths[row]=progress-(rowCount-1)*spacing/2+spacing*.8*(1-enter);
      }
      let n=0;
      for(let col=0;col<13;col++){
        const x=(col-6)*2.75*fieldWidth;
        const tabX=-.87+(col%3)*.14;
        const tilt=Math.sin(col*.4+time*.25)*.012;
        const dx=x+field.position.x-mouseWorldX;
        for(let row=0;row<rowCount;row++){
          const cycle=rowCycles[row];
          if(cycle!==cycles[n]){
            cycles[n]=cycle;records[n]=portal.takeEntry();lifts[n]=0;recycled++;
          }
          const opacity=rowCoverage[row],z=rowDepths[row];
          const rowPosition=z/spacing+(rowCount-1)/2;
          const wave=Math.sin(rowPosition*.27-col*.52-time*.72)*.48 + Math.cos(rowPosition*.12+col*.58+time*.32)*.18;
          const dz=(z-mouseWorldZ)*.72;
          const response=moving?Math.exp(-(dx*dx+dz*dz)/24)*.90:0;
          const targetLift=n===openSlot?3.2:n===hoverSlot?.68:0;
          lifts[n]=moving?lifts[n]+(targetLift-lifts[n])*liftDamping:targetLift;
          const y=-.10+wave+response+lifts[n]-.26*(1-opacity);
          coverage.setX(n,opacity);
          positions[n*3]=x;positions[n*3+1]=y;positions[n*3+2]=z;
          dummy.position.set(x,y,z);
          dummy.rotation.set(-.065+Math.cos(rowPosition*.27-time*.72)*.032,0,tilt);
          dummy.updateMatrix();
          pages.setMatrixAt(n,dummy.matrix);
          // The face and tab share the sheet's rotation; translate along its local axes.
          const basis=dummy.matrix.elements;
          offsetMatrix.copy(dummy.matrix).setPosition(x+.04*basis[8],y+.04*basis[9],z+.04*basis[10]);
          fronts.setMatrixAt(n,offsetMatrix);
          offsetMatrix.setPosition(
            x+tabX*basis[0]+.83*basis[4],
            y+tabX*basis[1]+.83*basis[5],
            z+tabX*basis[2]+.83*basis[6]);
          tabs.setMatrixAt(n,offsetMatrix);
          n++;
        }
      }
      coverage.needsUpdate=true;pages.instanceMatrix.needsUpdate=true;fronts.instanceMatrix.needsUpdate=true;tabs.instanceMatrix.needsUpdate=true;
      renderer.render(scene,camera);
      if(!frames)host.dataset.renderer='webgl';
      host.dataset.frames=String(++frames);host.dataset.pointer=`${px.toFixed(3)},${py.toFixed(3)}`;host.dataset.phase=time.toFixed(3);
      host.dataset.flow=flow.toFixed(3);host.dataset.recycled=String(recycled);host.dataset.deck=String(deckVersion);host.dataset.hover=String(hoverSlot);host.dataset.open=String(openSlot);
      host.dataset.depth=scrollStage.toFixed(3);
      host.style.setProperty('--light-x',`${50+px*23}%`);host.style.setProperty('--light-y',`${40+py*20}%`);
    }
    function frame(now){raf=0;if(!running())return;const dt=last?Math.min((now-last)/1000,.05):.016;last=now;draw(dt);if(motionAllowed())raf=requestAnimationFrame(frame);}
    function wake(){if(!running()){if(raf)cancelAnimationFrame(raf);raf=0;last=0;return;}if(!raf){last=0;raf=requestAnimationFrame(frame);}}
    function resize(){
      const {clientWidth:w,clientHeight:h}=host;
      if(!w||!h||(w===renderWidth&&h===renderHeight))return;
      renderWidth=w;renderHeight=h;
      const pixelBudget=Math.sqrt(2000000/(w*h));
      renderer.setPixelRatio(Math.min(devicePixelRatio,w<=700?1.25:1.5,Math.max(.75,pixelBudget)));
      renderer.setSize(w,h,false);
      camera.aspect=w/h;camera.updateProjectionMatrix();fieldWidth=Math.max(1,(w/h)/2.1);
      host.dataset.size=`${w}x${h}`;
      wake();
    }
    addEventListener('resize',resize,{passive:true});
    new ResizeObserver(resize).observe(host);
    visualViewport?.addEventListener('resize',resize,{passive:true});
    canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();dead=true;wake();canvas.hidden=true;host.dataset.renderer='fallback';});
    function infoFor(slot){
      if(!frames||coverage.getX(slot)<.75)return null;
      const point=projection.fromArray(positions,slot*3);
      point.y+=.95;field.localToWorld(point);point.project(camera);
      const rect=host.getBoundingClientRect();return {slot,entry:records[slot],x:rect.left+(point.x+1)*rect.width/2,y:rect.top+(1-point.y)*rect.height/2};
    }
    function hover(slot){hoverSlot=slot;wake();}
    api={wake,pointer(x,y){pointerX=x;pointerY=y;wake();},setVisible(value){active=value;wake();},
      setScroll(value){scrollTarget=value;if(motionAllowed())wake();},
      hover,
      pick(x,y){
        if(!frames)return null;
        const rect=host.getBoundingClientRect();
        ray.setFromCamera(pointerPosition.set((x-rect.left)/rect.width*2-1,1-(y-rect.top)/rect.height*2),camera);
        intersections.length=0;
        const intersection=ray.intersectObject(pages,false,intersections).find(hit=>coverage.getX(hit.instanceId)>=.75);
        if(!intersection){hover(-1);return null;}
        hover(intersection.instanceId);return infoFor(intersection.instanceId);
      },
      open(slot){openSlot=slot;hoverSlot=-1;wake();},
      close(){openSlot=-1;hoverSlot=-1;wake();},
      turn(entry,direction,current){
        pendingTravel=Math.max(-spacing*3,Math.min(spacing*3,pendingTravel+direction*spacing*1.25));
        const x=current.x??innerWidth*.72,y=current.y??innerHeight*.55;
        let closest=null,bestDistance=Infinity;
        for(let slot=0;slot<count;slot++){
          if(records[slot].id!==entry.id)continue;
          const info=infoFor(slot);
          if(!info||info.x<0||info.x>innerWidth||info.y<0||info.y>innerHeight)continue;
          const distance=Math.hypot(info.x-x,info.y-y);
          if(distance<bestDistance){closest=info;bestDistance=distance;}
        }
        wake();
        return closest;
      },
      random(){const candidates=[];for(let slot=0;slot<count;slot++){const info=infoFor(slot);if(info&&info.x>innerWidth*.55&&info.x<innerWidth*.9&&info.y>innerHeight*.25&&info.y<innerHeight*.75)candidates.push(info);}return candidates[Math.floor(Math.random()*candidates.length)]||infoFor(8*48+24);},
      shuffle(){hoverSlot=-1;for(let n=0;n<count;n++)records[n]=portal.takeEntry();deckVersion++;wake();},
    };
    applyPalette();
    new MutationObserver(applyPalette).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
    resize();
  } catch(error) {
    host.dataset.renderer='fallback';canvas.hidden=true;
    console.warn('Archive background uses simplified rendering:',error.message);
    api={wake(){},pointer(x,y){if(motionAllowed()){host.style.setProperty('--fallback-x',`${x*12}px`);host.style.setProperty('--fallback-y',`${y*8}px`);}},setScroll(){},setVisible(){},hover(){},open(){},close(){},turn(){return null;},shuffle(){},pick(){return null;},random(){return {entry:portal.takeEntry(),slot:-1};}};
  }
  return api;
}

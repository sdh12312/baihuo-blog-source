export const profile={
  socials:[],
};
const socialEntries=()=>profile.socials.map(s=>({
  id:'sns-'+s.id,kind:'SNS',title:s.name,summary:s.value||'',detail:'',
  date:'',href:s.url||'#about/'+s.id,external:Boolean(s.url),
}));
export const entries=socialEntries();
export let content=[];
export let recommendation=null;
export let contentReady=false;
let lastResponse;
export function shuffle(items){const result=[...items];for(let i=result.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[result[i],result[j]]=[result[j],result[i]];}return result;}
export async function loadContent(){
  try{
    const full=document.body.dataset.view==='entry';
    const response=await fetch(full?'/api/content':'/api/content?compact=1',{signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw new Error('无法读取内容');
    const data=await response.json();
    if(full!==(document.body.dataset.view==='entry'))return true;
    const selectionChanged=JSON.stringify(recommendation)!==JSON.stringify(data.recommendation);
    recommendation=data.recommendation;
    if(selectionChanged)document.dispatchEvent(new CustomEvent('site:recommendation'));
    const snapshot=JSON.stringify(data.items);
    if(snapshot===lastResponse)return true;
    lastResponse=snapshot;
    content=data.items;
    contentReady=true;
    entries.splice(0,entries.length,...content.map(e=>({...e,summary:e.summary||e.body.slice(0,100),detail:e.summary||'',date:e.created.slice(0,10),href:'/posts/'+e.id,paragraphs:e.body.split(/\n/)})),...socialEntries());
    document.dispatchEvent(new CustomEvent('site:content'));
    return true;
  }catch{
    document.dispatchEvent(new CustomEvent('site:content-error'));
    return false;
  }
}

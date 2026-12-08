import {content,contentReady,recommendation} from './archive-data.js?v=12';
import {markdownText} from './writing-editor.js';

const yearFilter=document.querySelector('#article-year');
const journal=document.querySelector('.journal-articles');
let previewPath;
let inlineEditButton=()=>null;
const titleSizes=new ResizeObserver(entries=>{
  for(const {target,borderBoxSize,contentRect} of entries){
    const height=borderBoxSize?.[0]?.blockSize??contentRect.height;
    if(height>0)target.parentElement?.style.setProperty('--title-height',`${height}px`);
  }
});
if(document.querySelector('#inline-editor-template')){
  import('./inline-editor.js').then(module=>{
    inlineEditButton=module.inlineEditButton;
    renderContentLists();
  });
}

function showJournalPreview(row,interactive=false){
  if(!row||row.hasAttribute('data-previewed'))return;
  if(interactive)journal.setAttribute('data-preview-live','');
  journal.querySelector('[data-previewed]')?.removeAttribute('data-previewed');
  previewPath=row.getAttribute('href');
  row.setAttribute('data-previewed','');
}

function updateJournalPreview(){
  const rows=[...journal.querySelectorAll('a.content-row')];
  showJournalPreview(rows.find(row=>row.getAttribute('href')===previewPath)||rows[0]);
  for(const row of rows){
    const title=row.querySelector(':scope > h3');
    const summary=row.querySelector(':scope > p');
    if(!title||!summary)continue;
    const titleBox=document.createElement('div');
    titleBox.className='journal-title';
    title.before(titleBox);
    titleBox.append(title);
    const excerpt=document.createElement('div');
    excerpt.className='journal-excerpt';
    const clip=document.createElement('div');
    clip.className='journal-excerpt-clip';
    summary.before(excerpt);
    excerpt.append(clip);
    clip.append(summary);
    titleSizes.observe(title);
  }
  journal.setAttribute('data-preview-layout','');
}

function excerptFor(item){
  return item.summary||(item.format==='markdown'?markdownText(item.body):item.body).slice(0,100);
}

function matchesJournal(items){
  const rows=[...journal.querySelectorAll('a.content-row')];
  return items.length>0&&rows.length===items.length&&items.every((item,index)=>{
    const row=rows[index];
    return row.getAttribute('href')==='/posts/'+item.id
      &&row.querySelector('h3')?.textContent===item.title
      &&row.querySelector('time')?.textContent===item.created.slice(0,10)
      &&row.querySelector('p')?.textContent===excerptFor(item);
  });
}

// Layout changes can generate boundary events under a stationary pointer.
journal.addEventListener('pointermove',event=>{
  if(event.pointerType==='touch')return;
  showJournalPreview(event.target.closest('a.content-row'),true);
});
journal.addEventListener('focusin',event=>{
  showJournalPreview(event.target.closest('a.content-row'),true);
});

export function renderContentLists(){
  for(const root of document.querySelectorAll('[data-content-list]')){
    const section=root.closest('[data-collection]');
    if(section&&!contentReady)continue;
    if(root===journal&&!contentReady&&journal.querySelector('a.content-row')){
      updateJournalPreview();
      continue;
    }
    let items=content.filter(item=>item.kind===root.dataset.contentList);
    const indexHeading=section?.querySelector('.collection-index-heading');
    if(indexHeading){
      const previous=yearFilter.value;
      const years=[...new Set(items.map(item=>item.created.slice(0,4)).filter(year=>/^\d{4}$/.test(year)))];
      if(years.join(',')!==yearFilter.dataset.years){
        yearFilter.dataset.years=years.join(',');
        yearFilter.replaceChildren(new Option('全部',''),...years.map(year=>new Option(year,year)));
        if(years.includes(previous))yearFilter.value=previous;
      }
      yearFilter.parentElement.hidden=years.length<2;
      if(yearFilter.value)items=items.filter(item=>item.created.startsWith(yearFilter.value));
      indexHeading.querySelector('[data-collection-count]').textContent=`已发布 ${items.length} 篇`;
    }
    if(!root.hasAttribute('data-all'))items=items.slice(0,Number(root.dataset.limit||3));
    if(root===journal){
      if(matchesJournal(items)){
        updateJournalPreview();
        continue;
      }
      titleSizes.disconnect();
      journal.removeAttribute('data-preview-live');
    }
    root.replaceChildren();
    if(!items.length){
      const p=document.createElement('p');
      p.className='content-empty';
      p.textContent=section?`还没有发布${section.dataset.collection}。`:'暂时没有发布内容';
      root.append(p);
      if(section&&section.id!=='reader'){
        const browse=document.createElement('a');
        browse.href='#reader';
        browse.className='collection-link empty-link';
        browse.textContent='先读几篇文章 ↗';
        root.append(browse);
      }
      continue;
    }
    for(const item of items){
      const link=document.createElement('a');link.className='content-row';link.href='/posts/'+item.id;
      const time=document.createElement('time');time.textContent=item.created.slice(0,10);time.dateTime=time.textContent;
      const title=document.createElement('h3');title.textContent=item.title;
      const summary=document.createElement('p');
      summary.textContent=excerptFor(item);
      if(root.classList.contains('reader-index')){
        const heading=document.createElement('div');
        heading.className='content-heading';
        heading.append(time,title);
        link.append(heading,summary);
      }else{
        link.append(time,title,summary);
      }
      if(section){
        const row=document.createElement('div');
        row.className='collection-result';
        const edit=inlineEditButton(section,item);
        row.append(link);
        if(edit)row.append(edit);
        root.append(row);
      }else root.append(link);
    }
    if(root===journal)updateJournalPreview();
  }
}

function renderRecommendation(){
  const root=document.querySelector('.home-recommendation');
  const item=content.find(item=>item.id===recommendation?.id);
  root.hidden=!item;
  if(!item)return;
  const link=root.querySelector('a');
  link.href='/posts/'+item.id;
  link.textContent=item.title;
  const reason=root.querySelector('p');
  reason.textContent=recommendation.reason;
  reason.hidden=!recommendation.reason;
}

document.addEventListener('site:content',renderContentLists);
yearFilter.addEventListener('change',()=>{
  renderContentLists();
  if(document.documentElement.dataset.motion!=='full')return;
  for(const [index,row] of [...document.querySelectorAll('#reader .collection-result')].slice(0,4).entries()){
    row.animate([{opacity:.64,translate:'0 6px'},{opacity:1,translate:'none'}],{
      duration:215,delay:index*28,easing:'cubic-bezier(.22,1,.36,1)',
    });
  }
});
document.addEventListener('site:content',renderRecommendation);
document.addEventListener('site:recommendation',renderRecommendation);
document.addEventListener('site:editor-access',renderContentLists);
document.addEventListener('site:content-error',()=>{
  if(contentReady)return;
  for(const root of document.querySelectorAll('[data-content-list]')){
    if(root===journal&&journal.querySelector('a.content-row'))continue;
    const message=document.createElement('p');
    message.className='content-empty';
    message.textContent='内容暂时无法读取，请稍后刷新';
    root.replaceChildren(message);
  }
});

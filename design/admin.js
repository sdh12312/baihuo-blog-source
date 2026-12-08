import {prepareWritingEditor,titleFromBody} from './writing-editor.js';

const $=id=>document.getElementById(id);
let csrf=null,setup=false,items=[];
const notice=message=>{$('notice').textContent=message;};
const editorNotice=message=>{$('editor-status').textContent=message;};
const editorFields=['kind','title','summary','body','format'];
const uploadActions=[[$('upload-article'),'文章'],[$('upload-novel'),'小说']];
let uploadKind;
let recommendation=null;
const previewRefresh=new Map();

async function requestPreview(payload, signal){
  const data=await api('/api/admin/preview','POST',payload,signal);
  return data.html;
}
for(const form of [$('editor'),$('quick-essay')]){
  previewRefresh.set(form,prepareWritingEditor(form.querySelector('.writing-editor'),requestPreview));
}

function editItem(item){
  $('item-id').value=item.id;
  for(const field of editorFields)$(field).value=item[field];
  $('published').checked=Boolean(item.published);
  $('editor-title').textContent='编辑内容';
  $('file').value='';
  editorNotice('');
  previewRefresh.get($('editor'))();
  $('editor').scrollIntoView({behavior:'instant',block:'start'});
  $('title').focus({preventScroll:true});
}

function editorHasChanges(){
  const current=items.find(item=>item.id===$('item-id').value);
  if(!current)return ['title','summary','body'].some(field=>$(field).value);
  return editorFields.some(field=>$(field).value!==current[field])||
    $('published').checked!==Boolean(current.published);
}

function upsertItem(item, showInFilter=false){
  const index=items.findIndex(current=>current.id===item.id);
  if(index<0)items.unshift(item);
  else items[index]=item;
  if(showInFilter&&$('filter').value)$('filter').value=item.kind;
  if(recommendation?.id===item.id&&(!item.published||item.kind==='语录')){
    recommendation=null;
    syncRecommendation();
  }else renderRecommendationChoices();
  render();
}

async function api(path,method='GET',body,signal){
  const response=await fetch(path,{method,signal,headers:body?{'Content-Type':'application/json','X-CSRF-Token':csrf||''}:undefined,body:body?JSON.stringify(body):undefined});
  const data=await response.json();
  if(!response.ok){if(response.status===401&&path!=='/api/login'){await session();}throw new Error(data.error||'操作失败');}
  return data;
}
async function session(){
  const state=await api('/api/session');csrf=state.csrf;setup=state.setup;
  $('login').hidden=state.authenticated;$('workspace').hidden=!state.authenticated;$('logout').hidden=!state.authenticated;
  $('login-title').textContent=setup?'设置管理密码':'管理员登录';
  $('login-help').textContent=setup?'首次使用，请设置至少 9 位密码。':'输入管理密码后可以编辑和上传内容。';
  $('password').autocomplete=setup?'new-password':'current-password';$('password').minLength=setup?9:1;
  if(state.authenticated){
    await refresh();
    for(const update of previewRefresh.values())update();
  }
}
async function refresh(){
  const data=await api('/api/admin/content');
  items=data.items;
  recommendation=data.recommendation;
  syncRecommendation();
  render();
}
function renderRecommendationChoices(){
  const select=$('recommendation-item');
  const value=select.value;
  select.replaceChildren(new Option('关闭推荐',''),...items.filter(item=>item.published&&item.kind!=='语录')
    .map(item=>new Option(item.title,item.id)));
  select.value=[...select.options].some(option=>option.value===value)?value:(recommendation?.id||'');
  $('recommendation-reason').disabled=!select.value;
}
function syncRecommendation(){
  renderRecommendationChoices();
  $('recommendation-item').value=recommendation?.id||'';
  $('recommendation-reason').value=recommendation?.reason||'';
  $('recommendation-reason').disabled=!$('recommendation-item').value;
}
$('recommendation-item').addEventListener('change',()=>{
  const id=$('recommendation-item').value;
  $('recommendation-reason').value=id===recommendation?.id?recommendation.reason:'';
  $('recommendation-reason').disabled=!id;
});
$('recommendation').addEventListener('submit',async event=>{
  event.preventDefault();
  const button=event.submitter;
  const select=$('recommendation-item'),reason=$('recommendation-reason');
  const payload={id:select.value,reason:reason.value};
  const status=$('recommendation-status');
  button.disabled=select.disabled=reason.disabled=true;
  try{
    const data=await api('/api/admin/recommendation','POST',payload);
    recommendation=data.recommendation;
    syncRecommendation();
    status.textContent=recommendation?'首页推荐已保存。':'首页推荐已关闭。';
  }catch(error){status.textContent=error.message;}
  finally{button.disabled=select.disabled=false;reason.disabled=!select.value;}
});

function mayReplace(){
  return !editorHasChanges()||window.confirm('当前还有未保存的修改。要继续切换吗？');
}
function render(){
  $('items').replaceChildren();const filtered=items.filter(i=>!$('filter').value||i.kind===$('filter').value);
  if(!filtered.length){const p=document.createElement('p');p.className='admin-empty';p.textContent='这里还没有内容。';$('items').append(p);return;}
  for(const item of filtered){
    const card=document.createElement('article');card.className='admin-item';
    const meta=document.createElement('small');meta.textContent=item.kind+' · '+(item.published?'已发布':'草稿')+' · '+item.updated;
    const title=document.createElement('h3');title.textContent=item.title;
    const edit=document.createElement('button');edit.type='button';edit.textContent='编辑';edit.onclick=()=>{if(mayReplace())editItem(item);};
    const remove=document.createElement('button');remove.type='button';remove.textContent='删除';remove.onclick=async()=>{if(!confirm('删除「'+item.title+'」？'))return;remove.disabled=true;try{await api('/api/admin/content','DELETE',{id:item.id});if($('item-id').value===item.id)reset();await refresh();notice('已删除。');}catch(e){notice(e.message);}finally{remove.disabled=false;}};
    card.append(meta,title,edit,remove);$('items').append(card);
  }
}
function reset(){$('editor').reset();$('item-id').value='';$('editor-title').textContent='新建内容';editorNotice('');}
$('login').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;try{const data=await api(setup?'/api/setup':'/api/login','POST',{password:$('password').value});csrf=data.csrf;$('password').value='';await session();notice('已登录。');}catch(error){notice(error.message);}finally{button.disabled=false;}};
$('editor').onsubmit=async event=>{
  event.preventDefault();
  const fields=Object.fromEntries(editorFields.map(field=>[field,$(field).value]));
  const payload={...fields,published:$('published').checked};
  if($('item-id').value)payload.id=$('item-id').value;
  const controls=[...$('editor').elements].filter(field=>!field.disabled);
  controls.forEach(field=>{field.disabled=true;});
  try{
    const {item}=await api('/api/admin/content','POST',payload);
    $('item-id').value=item.id;
    $('editor-title').textContent='编辑内容';
    for(const field of editorFields)$(field).value=item[field];
    upsertItem(item);
    previewRefresh.get($('editor'))();
    editorNotice(payload.published?'已发布。':'草稿已保存。');
  }catch(error){editorNotice(error.message);}
  finally{controls.forEach(field=>{field.disabled=false;});}
};
$('file').onchange=async()=>{
  const file=$('file').files[0];
  if(!file)return;
  if($('body').value.trim()&&!window.confirm('要用所选文件替换编辑器里的正文吗？')){
    $('file').value='';
    return;
  }
  try{
    if(file.size>1_000_000)throw new Error('文件最多 1 MB');
    if(!/\.(txt|md|markdown)$/i.test(file.name))throw new Error('请选择 TXT 或 Markdown 文件');
    const source=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()).replace(/^\uFEFF/,'');
    if(!source.trim()||source.length>$('body').maxLength)throw new Error('请检查文件。正文最多 50 万字。');
    $('body').value=source;
    $('format').value=/\.txt$/i.test(file.name)?'text':'markdown';
    if(!$('title').value)$('title').value=file.name.replace(/\.[^.]+$/,'').slice(0,200);
    previewRefresh.get($('editor'))();
    editorNotice('已载入文件。点击保存提交。');
  }catch(error){editorNotice(error instanceof TypeError?'文件编码无法读取，请另存为 UTF-8。':error.message);}
  finally{$('file').value='';}
};

function fileContents(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',',2)[1]);
    reader.onerror=()=>reject(new Error('无法读取文件，请重新选择'));
    reader.readAsDataURL(file);
  });
}

for(const [button,kind] of uploadActions){
  button.addEventListener('click',()=>{
    uploadKind=kind;
    $('draft-file').click();
  });
}

$('draft-file').addEventListener('change',async ()=>{
  const input=$('draft-file');
  const file=input.files[0];
  if(!file)return;
  const kind=uploadKind;
  uploadActions.forEach(([button])=>{button.disabled=true;});
  notice('正在读取文件…');
  try{
    if(file.size>1_000_000)throw new Error('文件最多 1 MB');
    const result=await api('/api/admin/import','POST',{
      kind,filename:file.name,file:await fileContents(file),
    });
    const openDraft=!editorHasChanges();
    upsertItem(result.item,true);
    if(openDraft)editItem(result.item);
    notice('已保存草稿「'+result.item.title+'」。'+(openDraft?'可继续编辑或发布。':'可从「我的内容」打开。'));
  }catch(error){
    notice(error.message);
  }finally{
    uploadActions.forEach(([button])=>{button.disabled=false;});
    input.value='';
  }
});

$('quick-essay').addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget;
  const status=$('essay-status');
  const body=$('essay-body').value.trim();
  if(!body){
    status.textContent='请先写几句话。';
    return;
  }
  const format=$('essay-format').value;
  const title=$('essay-name').value.trim()||titleFromBody(body,format);
  if(!title){status.textContent='请为这篇随笔填写标题。';return;}
  const published=event.submitter.value==='publish';
  const controls=form.querySelectorAll('button,input,textarea,select');
  controls.forEach(control=>{control.disabled=true;});
  try{
    const {item}=await api('/api/admin/content','POST',{kind:'随笔',title,body,published,format});
    upsertItem(item,true);
    form.reset();
    status.textContent=published?'随笔已发布。':'已保存随笔草稿。';
  }catch(error){
    status.textContent=error.message;
  }finally{
    controls.forEach(control=>{control.disabled=false;});
  }
});

$('reset-editor').onclick=()=>{if(mayReplace()){reset();$('title').focus();}};$('filter').onchange=render;
$('logout').onclick=async()=>{try{await api('/api/logout','POST',{});reset();$('quick-essay').reset();$('essay-status').textContent='';items=[];await session();notice('已退出。');}catch(e){notice(e.message);}};
$('export').onclick=()=>{const blob=new Blob([JSON.stringify({version:1,exportedAt:new Date().toISOString(),items},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='baihuo-content-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
const requestedView=location.hash.slice(1).split('/')[0];
if(/^club-\d{4}$/.test(requestedView)||
    ['home','writing','reader','thoughts','novels','club','about','entry','welcome'].includes(requestedView)){
  location.replace('/?view=public'+location.hash);
}else{
  session().catch(e=>notice('无法连接管理服务：'+e.message));
}

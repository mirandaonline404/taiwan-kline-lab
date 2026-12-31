
'use strict';
function el(tag,txt,cls){const e=document.createElement(tag);if(txt)e.textContent=txt;if(cls)e.className=cls;return e}
const field=document.getElementById('vault-key'), unlock=document.getElementById('vault-open'), lock=document.getElementById('vault-lock'), pane=document.getElementById('vault-content');
const login=document.getElementById('vault-login'), info=document.getElementById('vault-msg');
const aad=new TextEncoder().encode('miranda-private-v1');
const decode=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
let vaultEpoch=0, epsVaultKey=null;
function closeVault(){
  vaultEpoch++;
  epsVaultKey=null;
  resetExcel();excelPanel.hidden=true;const update=byId('eps-update');if(update)update.open=false;
  pane.replaceChildren();pane.hidden=true;login.hidden=false;lock.hidden=true;unlock.disabled=false;field.value='';info.textContent='';
}
function showArchive(raw){
  if(!raw.trim())throw Error('內容格式不符');
  pane.replaceChildren(el('pre',raw));
}
async function openVault(){
  if(unlock.disabled)return;
  let code=field.value.trim();
  if(!/^[A-Za-z0-9_-]{43}$/.test(code)){info.textContent='請貼上完整解鎖碼。';return}
  if(!window.isSecureContext||!crypto.subtle){info.textContent='請用 HTTPS 與支援解密的瀏覽器開啟。';return}
  const ticket=++vaultEpoch;field.value='';unlock.disabled=true;info.textContent='正在解密…';
  try{
    const response=await fetch('./private-page.enc.json',{cache:'no-cache'});
    if(!response.ok)throw Error('下載失敗');
    const box=await response.json();
    if(box.version!==1)throw Error('格式不符');
    const key=await crypto.subtle.importKey('raw',decode(code),{name:'AES-GCM'},false,['encrypt','decrypt']);code='';
    const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(box.iv),additionalData:aad,tagLength:128},key,decode(box.ciphertext));
    if(ticket!==vaultEpoch)return;
    showArchive(new TextDecoder('utf-8',{fatal:true}).decode(plaintext));
    epsVaultKey=key;
    pane.hidden=false;excelPanel.hidden=false;login.hidden=true;lock.hidden=false;info.textContent='已解鎖。';lock.focus();
    void loadRepoEps(ticket);
  }catch{if(ticket===vaultEpoch)info.textContent='無法解鎖。請核對解鎖碼，或稍後重試。'}
  finally{code='';if(ticket===vaultEpoch)unlock.disabled=false}
}
unlock.addEventListener('click',openVault);field.addEventListener('keydown',e=>{if(e.key==='Enter')openVault()});
lock.addEventListener('click',()=>{closeVault();field.focus()});window.addEventListener('pagehide',closeVault);

const byId=id=>document.getElementById(id);
const excelPanel=byId('excel-panel'), excelFile=byId('excel-file'), excelClear=byId('excel-clear'),
  excelSheets=byId('excel-sheets'), excelSelect=byId('excel-sheet'), excelStatus=byId('excel-status'), excelPreview=byId('excel-preview');
let reader=null, readerTimer=0, requestNumber=0, workbookName='';
function resetExcel(){
  requestNumber++;
  clearEps();
  clearTimeout(readerTimer);
  if(reader){reader.terminate();reader=null;}
  excelFile.value='';excelSelect.replaceChildren();excelPreview.replaceChildren();
  excelPreview.hidden=true;excelSheets.hidden=true;excelClear.hidden=true;excelStatus.textContent='';workbookName='';epsRepoStatus.textContent='';
}
function readingFailed(message){resetExcel();excelStatus.textContent=message;}
function startTimeout(){
  clearTimeout(readerTimer);
  readerTimer=setTimeout(()=>readingFailed('讀取時間過久。請試試較小的 Excel 檔案。'),20000);
}
function renderPreview(result){
  excelPreview.replaceChildren();excelPreview.hidden=true;
  if(!result.rows.length){
    excelStatus.textContent=workbookName+'：此工作表前 100 列、前 30 欄沒有可預覽的資料。';
    return;
  }
  const table=el('table'), head=el('thead'), hrow=el('tr'), body=el('tbody');
  const blank=el('th');blank.scope='col';blank.setAttribute('aria-label','列號');hrow.append(blank);
  for(const column of result.columns){const h=el('th',column);h.scope='col';hrow.append(h);}
  head.append(hrow);
  result.rows.forEach((values,i)=>{
    const row=el('tr'), header=el('th',String(i+result.firstRow));header.scope='row';row.append(header);
    for(const value of values)row.append(el('td',value));
    body.append(row);
  });
  table.append(head,body);excelPreview.append(table);excelPreview.hidden=false;
  excelStatus.textContent=workbookName+'：'+result.rows.length+' 列 × '+result.columns.length+' 欄。'+(result.limited?'預覽限前 100 列、前 30 欄。':'');
}
excelFile.addEventListener('change',()=>{
  if(excelPanel.hidden)return;
  const file=excelFile.files[0];if(!file)return;
  resetExcel();
  if(!/\.(xlsx|xls)$/i.test(file.name)){readingFailed('請選擇 .xlsx 或 .xls 檔案。');return;}
  if(!file.size||file.size>10000000){readingFailed('檔案是空的，或超過 10 MB。');return;}
  workbookName=file.name;excelClear.hidden=false;excelStatus.textContent='正在讀取 '+file.name+'…';
  try{reader=new Worker('./excel-eps-worker.js');}catch{readingFailed('瀏覽器無法啟動 Excel 預覽。');return;}
  const worker=reader, epoch=vaultEpoch;
  const active=()=>reader===worker&&epoch===vaultEpoch&&!excelPanel.hidden;
  worker.onmessage=({data})=>{
    if(!active()||data.id!==requestNumber)return;
    clearTimeout(readerTimer);
    if(data.error){readingFailed(data.error);return;}
    if(data.names){
      excelSelect.replaceChildren(...data.names.map((name,i)=>{const option=el('option',name);option.value=String(i);return option;}));
      excelSelect.value=String(data.selected);excelSheets.hidden=false;
    }
    if(data.eps)showEps(data.result);
    else{clearEps();renderPreview(data.result);if(data.missingEPS)excelStatus.textContent='找不到 EPS 分頁，已顯示一般預覽。'+excelStatus.textContent;}
  };
  worker.onerror=()=>{if(active())readingFailed('無法載入 Excel 預覽。請重新整理後再試。');};
  startTimeout();
  worker.postMessage({id:requestNumber, file, type:'open'});
});
excelSelect.addEventListener('change',()=>{
  if(!reader||excelPanel.hidden)return;
  clearEps();
  excelPreview.replaceChildren();excelPreview.hidden=true;excelStatus.textContent='正在載入工作表…';
  startTimeout();
  reader.postMessage({id:++requestNumber,index:Number(excelSelect.value),type:'sheet'});
});
excelClear.addEventListener('click',()=>{resetExcel();excelStatus.textContent='已清除檔案。';excelFile.focus();});

const epsFilter=byId('eps-filter'), epsHeader=byId('eps-header'), epsColumn=byId('eps-column'), epsSector=byId('eps-sector'),
  epsSearch=byId('eps-search'),epsTip=byId('eps-tip'),epsPager=byId('eps-pagination'),epsPageText=byId('eps-page'),
  epsPrev=byId('eps-prev'),epsNext=byId('eps-next'),epsLast=byId('eps-last'),epsReload=byId('eps-reload'),epsVisible=byId('eps-visible'),epsCount=byId('eps-count');
let epsData=null,epsPage=0;
const perPage=50, nr=s=>String(s??'').normalize('NFKC').trim().toLowerCase();
const classHeading=s=>/^(類股|類股分類|產業|產業別|產業分類|產業類別|所屬產業|行業|行業別|行業分類|類別|分類|族群|次產業|次產業別|sector|industry|category)$/.test(nr(s).replace(/\s+/g,''));
const stockHeading=s=>/^(代號|股票代號|股票代碼|證券代號|證券代碼|證券名稱|公司名稱|股票名稱|個股|股票|公司|簡稱|名稱|ticker|symbol|code|company)$/.test(nr(s).replace(/\s+/g,''));
const option=(value,label)=>{const node=el('option',label);node.value=String(value);return node;};

const breakoutPanel=byId('breakout-panel'),breakoutTitle=byId('breakout-title'),breakoutStatus=byId('breakout-status'),
  breakoutGrid=byId('breakout-grid'),fullWatchlistTitle=byId('full-watchlist-title');
function clearBreakouts(){
  breakoutGrid.replaceChildren();breakoutGrid.hidden=true;breakoutStatus.textContent='';
  breakoutTitle.textContent='比上一交易日高點高';breakoutPanel.hidden=true;fullWatchlistTitle.hidden=true;
}
function renderBreakouts(labels,sourceHead){
  clearBreakouts();if(!epsData||excelPanel.hidden)return;
  const normalize=s=>nr(s).replace(/\s+/g,'');
  const heads=epsData.columns.map((col,i)=>[labels[i],sourceHead?.[i]].map(normalize));
  const find=pred=>heads.findIndex(pair=>pair.some(pred));
  const flag=find(v=>['比昨價高點高','比昨天高點高','比上週四高點高','比上一交易日高點高'].includes(v));
  if(flag<0)return;
  const col=(pred,fallback)=>{const n=find(pred);return n>=0?n:epsData.columns.indexOf(fallback)};
  const code=col(v=>/^(股票代號|股票代碼|證券代號|證券代碼|代號|代碼|ticker|symbol|code)$/.test(v),'C');
  const name=col(v=>/^(股票名稱|證券名稱|公司名稱|簡稱|名稱|company)$/.test(v),'D');
  const price=col(v=>(v.startsWith('現價')&&!v.startsWith('現價/高點'))||v==='股價','E');
  const change=col(v=>v.startsWith('漲跌'),'J');
  if([code,name,price,change].some(i=>i<0))return;
  const h=Math.max(Number(epsHeader.value),sourceHead?epsData.rows.indexOf(sourceHead):-1);
  const seen=new Set(),matched=[];
  for(const row of epsData.rows.slice(h+1)){
    const id=String(row[code]??'').trim();
    if(!/^\d[A-Za-z0-9]{3,7}$/.test(id)||normalize(row[flag])!=='y'||seen.has(id))continue;
    seen.add(id);matched.push(row);
  }
  const priceDate=String(sourceHead?.[price]||labels[price]||'').match(/\d{1,2}\/\d{1,2}(?:\s*盤中|\s*收盤)?/);
  const asof=String(sourceHead?.[change]||labels[change]||'').match(/截至\s*\d{1,2}:\d{2}/);
  const isDec28=priceDate?.[0]?.startsWith('12/28');
  breakoutTitle.textContent=isDec28?'比上週四高點高':'比上一交易日高點高';
  breakoutStatus.textContent=[matched.length+' 檔',priceDate?.[0],asof?.[0],isDec28?'比較基準：12/24（上週四）':null].filter(Boolean).join('｜');
  breakoutPanel.hidden=false;fullWatchlistTitle.hidden=false;
  if(!matched.length){breakoutStatus.textContent+='｜目前沒有符合的股票';return;}
  const table=el('table'),head=el('thead'),header=el('tr'),body=el('tbody');
  for(const label of ['股票代號','股票名稱','現價','漲跌%']){const th=el('th',label);th.scope='col';header.append(th);}
  head.append(header);
  for(const row of matched){
    const tr=el('tr'),pct=String(row[change]??'').trim(),val=Number(pct.replace(/[%％,]/g,''));
    tr.append(el('td',row[code]),el('td',row[name]),el('td',row[price]),el('td',pct,pct&&Number.isFinite(val)?(val>0?'up':val<0?'down':'flat'):null));
    body.append(tr);
  }
  table.append(head,body);breakoutGrid.append(table);breakoutGrid.hidden=false;
}

function clearEps(){
  clearBreakouts();
  epsData=null;epsPage=0;epsVisible.hidden=true;epsCount.textContent='';clearEpsDownload();epsExport.hidden=true;epsFilter.hidden=true;epsPager.hidden=true;
  epsHeader.replaceChildren();epsColumn.replaceChildren();epsSector.replaceChildren();epsSearch.value='';epsTip.textContent='';epsPageText.textContent='';
}
function watchlistHeading(row){return row?.some(v=>nr(v).replace(/\s+/g,'')==='比昨價高點高')&&row?.some(v=>/^eps[-－]?\d+/i.test(nr(v)));}
function headerLabels(){
  const h=Number(epsHeader.value),source=epsData.rows[h];
  const defaults=watchlistHeading(source)?{B:'類股',C:'股票代號',D:'股票名稱',E:'現價',K:'1',L:'2',M:'3',N:'4',O:'5'}:{};
  return epsData.columns.map((c,i)=>h<0?c:(source?.[i]?.trim()||defaults[c]||c));
}
function selectHeader(){
  const labels=headerLabels(), category=labels.findIndex(classHeading);
  epsColumn.replaceChildren(option(-1,'不分組'),...labels.map((label,i)=>option(i,epsData.columns[i]+'｜'+label)));
  epsColumn.value=String(category);
  selectCategory();
}
function categoryValues(c){
  if(c<0)return null;
  const values=epsData.rows.map(row=>String(row[c]??'').trim());
  for(const [start,end,col] of epsData.merges??[]){
    if(col!==c||!values[start])continue;
    for(let i=start+1;i<=end;i++)if(!values[i])values[i]=values[start];
  }
  return values;
}
function selectCategory(){
  const c=Number(epsColumn.value), h=Number(epsHeader.value);
  const values=categoryValues(c);
  const list=values?[...new Set(values.slice(h+1).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-Hant')):[];
  epsSector.replaceChildren(option('!all','全部類股'),...list.map(v=>option('v:'+v,v)));
  if(values)epsSector.append(option('!blank','未分類'));
  epsSector.disabled=c<0;
  epsTip.textContent=(c<0?'沒有辨識到類股欄位，可手動選擇。 ':'')+'保留 Excel 原有欄位與格式，不重新計算 EPS。'+(epsData.limited?' 此檔超出預覽範圍，最多讀前 2,000 列、60 欄。':'');
  epsPage=0;renderEps();
}
function renderEps(){
  if(!epsData)return;
  const h=Number(epsHeader.value), c=Number(epsColumn.value), sector=epsSector.value, query=nr(epsSearch.value), categories=categoryValues(c);
  const matched=[];
  epsData.rows.forEach((row,i)=>{
    if(i<=h||!row.some(v=>String(v).trim()))return;
    const group=categories?.[i]??'';
    if(sector==='!blank'&&group)return;
    if(sector.startsWith('v:')&&group!==sector.slice(2))return;
    if(query&&!row.some(v=>nr(v).includes(query))&&!nr(group).includes(query))return;
    matched.push(i);
  });
  const pages=Math.max(1,Math.ceil(matched.length/perPage));epsPage=Math.min(pages-1,Math.max(0,epsPage));
  const indexes=matched.slice(epsPage*perPage,(epsPage+1)*perPage);
  const labels=headerLabels();
  const sourceHead=epsData.rows.slice(0,10).find(watchlistHeading);
  renderBreakouts(labels,sourceHead);
  const oneCharHeaders=new Set(['比昨價高點高','比昨天低點低']);
  const isSingle=value=>oneCharHeaders.has(nr(value).replace(/\s+/g,''));
  const displayColumns=epsData.columns.map((column,i)=>{
    const numbered=/^[1-5]$/.test(nr(labels[i]))||/^[1-5]$/.test(nr(sourceHead?.[i]));
    const oneChar=isSingle(labels[i])||isSingle(sourceHead?.[i]);
    return {column,i,cls:oneChar?'eps-single':numbered?'eps-numbered':null};
  }).filter(({column})=>column!=='A');
  excelPreview.replaceChildren();excelPreview.hidden=!indexes.length;
  const table=el('table'), head=el('thead'), row=el('tr'), body=el('tbody');
  const ord=el('th','列');ord.scope='col';row.append(ord);
  for(const {i,cls} of displayColumns){const th=el('th',labels[i],cls);th.scope='col';row.append(th);}
  head.append(row);
  for(const i of indexes){
    const tr=el('tr'), th=el('th',String(i+epsData.firstRow));th.scope='row';tr.append(th);
    for(const {i:j,cls} of displayColumns){const v=epsData.rows[i][j];tr.append(el('td',j===c?(categories?.[i]||v):v,cls));}
    body.append(tr);
  }
  if(indexes.length){table.append(head,body);excelPreview.append(table);}
  epsPager.hidden=pages===1;epsPrev.disabled=epsPage===0;epsNext.disabled=epsPage===pages-1;epsLast.disabled=epsPage===pages-1;
  epsPageText.textContent='第 '+(epsPage+1)+' / '+pages+' 頁';
  const total=epsData.rows.slice(h+1).filter(r=>r.some(v=>String(v).trim())).length;
  fullWatchlistTitle.hidden=false;fullWatchlistTitle.textContent='完整追蹤股（'+total+' 筆）';epsVisible.hidden=false;epsCount.textContent=workbookName+'｜'+matched.length+' / '+total+' 筆｜顯示第 '+(indexes.length?epsPage*perPage+1:0)+'–'+Math.min((epsPage+1)*perPage,matched.length)+' 筆';
  excelStatus.textContent=workbookName+'｜EPS：'+(matched.length?'符合 '+matched.length+' 筆':'沒有符合的資料');
}
function showEps(result,source='file'){
  clearEps();excelPreview.replaceChildren();excelPreview.hidden=true;
  if(!result.rows.length){excelStatus.textContent='EPS 分頁內沒有可讀取的資料。';return;}
  epsData=result;epsFilter.hidden=false;epsExport.hidden=source!=='file';
  const candidates=result.rows.slice(0,30);
  let best=-1,score=0;
  candidates.forEach((row,i)=>{
    const s=(watchlistHeading(row)?100:0)+(row.some(classHeading)?4:0)+(row.some(stockHeading)?3:0)+(row.some(v=>/\beps\b|每股盈餘/i.test(v))?1:0);
    if(s>score){score=s;best=i;}
  });
  epsHeader.replaceChildren(option(-1,'沒有標題列'),...candidates.map((row,i)=>option(i,'Excel 第 '+(result.firstRow+i)+' 列'+(row.filter(Boolean).length?'｜'+row.filter(Boolean).slice(0,3).join('、').slice(0,44):''))));
  epsHeader.value=String(best);selectHeader();
}
epsHeader.addEventListener('change',selectHeader);epsColumn.addEventListener('change',selectCategory);
for(const [node,event] of [[epsSector,'change'],[epsSearch,'input']])node.addEventListener(event,()=>{epsPage=0;renderEps();});
epsPrev.addEventListener('click',()=>{epsPage--;renderEps();excelPreview.scrollTop=0;});epsNext.addEventListener('click',()=>{epsPage++;renderEps();excelPreview.scrollTop=0;});epsLast.addEventListener('click',()=>{epsPage=Number.MAX_SAFE_INTEGER;renderEps();excelPreview.scrollTop=0;});epsReload.addEventListener('click',()=>{if(!epsVaultKey||excelPanel.hidden)return;resetExcel();void loadRepoEps(vaultEpoch);});

const EPS_FILE='eps-data.enc.json', epsAAD=new TextEncoder().encode('miranda-eps-v1');
const epsExport=byId('eps-export'),epsDownload=byId('eps-download'),epsCopy=byId('eps-copy'),epsCopyManual=byId('eps-copy-manual'),
  epsTransfer=byId('eps-transfer-status'),epsRepoStatus=byId('eps-repository-status');
let epsDownloadURL='',epsEncryptedText='';
function clearEpsDownload(){
  if(epsDownloadURL){URL.revokeObjectURL(epsDownloadURL);epsDownloadURL='';}
  epsDownload.removeAttribute('href');epsDownload.hidden=true;epsEncryptedText='';if(epsCopy)epsCopy.hidden=true;if(epsCopyManual){epsCopyManual.value='';epsCopyManual.hidden=true;}epsExport.disabled=false;epsTransfer.textContent='';
}
function bytes64(bytes){
  let str='';
  for(let i=0;i<bytes.length;i+=8192)str+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(str).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function validateEpsSnapshot(s){
  const data=s?.data,cols=data?.columns,rows=data?.rows,merges=data?.merges;
  if(s?.version!==1||typeof s.filename!=='string'||s.filename.length>250||!Array.isArray(cols)||!cols.length||cols.length>60||
    !cols.every(v=>typeof v==='string'&&/^[A-Z]{1,2}$/.test(v))||!Array.isArray(rows)||!rows.length||rows.length>2000||
    !rows.every(row=>Array.isArray(row)&&row.length===cols.length&&row.every(v=>typeof v==='string'&&v.length<=501))||
    !Number.isInteger(data.firstRow)||data.firstRow<1||data.firstRow>2000||typeof data.limited!=='boolean'||
    !Array.isArray(merges)||merges.length>120000||!merges.every(m=>Array.isArray(m)&&m.length===3&&m.every(Number.isInteger)&&m[0]>=0&&m[0]<m[1]&&m[1]<rows.length&&m[2]>=0&&m[2]<cols.length))throw Error('Invalid EPS archive');
  return s;
}
epsExport.addEventListener('click',async()=>{
  if(!epsData||!epsVaultKey||epsExport.disabled||excelPanel.hidden)return;
  const snapshot=epsData, key=epsVaultKey, ticket=vaultEpoch, request=requestNumber;
  const current=()=>ticket===vaultEpoch&&request===requestNumber&&snapshot===epsData;
  clearEpsDownload();epsExport.disabled=true;epsTransfer.textContent='正在加密 EPS…';
  try{
    const envelope=validateEpsSnapshot({version:1,filename:workbookName.slice(0,250),data:snapshot});
    const plaintext=new TextEncoder().encode(JSON.stringify(envelope));
    if(plaintext.byteLength>15000000){epsTransfer.textContent='這份 EPS 太大，請在 Excel 中縮小資料範圍後再匯出。';return;}
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:epsAAD,tagLength:128},key,plaintext);
    if(!current())return;
    const box=JSON.stringify({version:1,iv:bytes64(iv),ciphertext:bytes64(new Uint8Array(ciphertext))});
    epsDownloadURL=URL.createObjectURL(new Blob([box],{type:'application/json'}));
    epsDownload.href=epsDownloadURL;epsDownload.hidden=false;epsEncryptedText=box;if(epsCopy)epsCopy.hidden=false;
    epsTransfer.textContent=(snapshot.limited?'加密檔只包含已讀取的前 2,000 列、60 欄。':'已產生只含 EPS 的加密檔。')+' 請下載 eps-data.enc.json 傳給 Dot，或按「複製加密資料」貼到對話。檔案尚未部署。';
  }catch{if(current())epsTransfer.textContent='無法產生加密檔。請重新選擇 Excel 後再試。';}
  finally{if(current())epsExport.disabled=false;}
});
epsCopy?.addEventListener('click',async()=>{
  if(!epsEncryptedText||excelPanel.hidden)return;
  const snapshot=epsEncryptedText,ticket=vaultEpoch;
  const current=()=>ticket===vaultEpoch&&snapshot===epsEncryptedText&&!excelPanel.hidden;
  try{
    await navigator.clipboard.writeText(snapshot);
    if(current())epsTransfer.textContent='加密資料已複製。請回到與 Dot 的對話貼上傳送（不含解鎖碼）。';
  }catch{
    if(!current())return;
    if(epsCopyManual){epsCopyManual.value=snapshot;epsCopyManual.hidden=false;epsCopyManual.focus();epsCopyManual.select();}
    epsTransfer.textContent='瀏覽器不允許直接複製。請手動複製下方加密文字，或下載加密檔傳給 Dot。';
  }
});
async function loadRepoEps(ticket){
  const key=epsVaultKey, request=requestNumber;
  const active=()=>ticket===vaultEpoch&&request===requestNumber&&key===epsVaultKey&&!excelPanel.hidden;
  try{
    epsRepoStatus.textContent='正在讀取已部署資料…';
    const response=await fetch('./'+EPS_FILE+'?refresh='+Date.now(),{cache:'no-store',credentials:'omit'});
    if(!active())return;
    if(response.status===404){epsRepoStatus.textContent='目前沒有已部署的 EPS 資料。';return;}
    if(!response.ok)throw Error('Unable to read repository file');
    const text=await response.text();
    if(!active())return;
    if(text.length>21000000)throw Error('Archive too large');
    const box=JSON.parse(text);
    if(box?.version!==1||typeof box.iv!=='string'||!/^[A-Za-z0-9_-]{16}$/.test(box.iv)||
      typeof box.ciphertext!=='string'||box.ciphertext.length<22||!/^[A-Za-z0-9_-]+$/.test(box.ciphertext))throw Error('Invalid archive format');
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(box.iv),additionalData:epsAAD,tagLength:128},key,decode(box.ciphertext));
    if(!active())return;
    const snap=validateEpsSnapshot(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain)));
    workbookName=snap.filename;excelClear.hidden=false;
    showEps(snap.data,'repo');epsRepoStatus.textContent='已讀取 GitHub 最新加密檔。';
  }catch{if(active())epsRepoStatus.textContent='無法讀取 GitHub 上的 EPS；請確認是用目前解鎖碼匯出的加密檔。仍可選擇本機 Excel。';}
}

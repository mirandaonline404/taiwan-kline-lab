
'use strict';
function el(tag,txt,cls){const e=document.createElement(tag);if(txt)e.textContent=txt;if(cls)e.className=cls;return e}
const field=document.getElementById('vault-key'), unlock=document.getElementById('vault-open'), lock=document.getElementById('vault-lock'), pane=document.getElementById('vault-content');
const login=document.getElementById('vault-login'), info=document.getElementById('vault-msg');
const aad=new TextEncoder().encode('miranda-private-v1');
const decode=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
let vaultEpoch=0;
function closeVault(){
  vaultEpoch++;
  resetExcel();excelPanel.hidden=true;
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
    const key=await crypto.subtle.importKey('raw',decode(code),{name:'AES-GCM'},false,['decrypt']);code='';
    const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(box.iv),additionalData:aad,tagLength:128},key,decode(box.ciphertext));
    if(ticket!==vaultEpoch)return;
    showArchive(new TextDecoder('utf-8',{fatal:true}).decode(plaintext));
    pane.hidden=false;excelPanel.hidden=false;login.hidden=true;lock.hidden=false;info.textContent='已解鎖。';lock.focus();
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
  clearTimeout(readerTimer);
  if(reader){reader.terminate();reader=null;}
  excelFile.value='';excelSelect.replaceChildren();excelPreview.replaceChildren();
  excelPreview.hidden=true;excelSheets.hidden=true;excelClear.hidden=true;excelStatus.textContent='';workbookName='';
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
  try{reader=new Worker('./excel-preview-worker.js');}catch{readingFailed('瀏覽器無法啟動 Excel 預覽。');return;}
  const worker=reader, epoch=vaultEpoch;
  const active=()=>reader===worker&&epoch===vaultEpoch&&!excelPanel.hidden;
  worker.onmessage=({data})=>{
    if(!active()||data.id!==requestNumber)return;
    clearTimeout(readerTimer);
    if(data.error){readingFailed(data.error);return;}
    if(data.names){
      excelSelect.replaceChildren(...data.names.map((name,i)=>{const option=el('option',name);option.value=String(i);return option;}));
      excelSheets.hidden=false;
    }
    renderPreview(data.result);
  };
  worker.onerror=()=>{if(active())readingFailed('無法載入 Excel 預覽。請重新整理後再試。');};
  startTimeout();
  worker.postMessage({id:requestNumber, file, type:'open'});
});
excelSelect.addEventListener('change',()=>{
  if(!reader||excelPanel.hidden)return;
  excelPreview.replaceChildren();excelPreview.hidden=true;excelStatus.textContent='正在載入工作表…';
  startTimeout();
  reader.postMessage({id:++requestNumber,index:Number(excelSelect.value),type:'sheet'});
});
excelClear.addEventListener('click',()=>{resetExcel();excelStatus.textContent='已清除檔案。';excelFile.focus();});

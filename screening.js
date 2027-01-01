'use strict';
const $=id=>document.getElementById(id);
const login=$('vault-login'),keyInput=$('vault-key'),openBtn=$('vault-open'),msg=$('vault-msg'),panel=$('screen-panel'),lockBtn=$('vault-lock');
let report=null,epoch=0,chartFrame=null;
window.addEventListener('message',e=>{
 if(e.origin!==location.origin||!chartFrame||e.source!==chartFrame.contentWindow||e.data?.type!=='miranda-screen-chart-height')return;
 const h=Number(e.data.height);
 if(Number.isFinite(h))chartFrame.style.height=Math.max(200,Math.min(950,Math.ceil(h)))+'px';
});
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
function decode(s){if(typeof s!=='string'||!(/^[A-Za-z0-9_-]+$/).test(s))throw Error('invalid');return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0))}
function lock(){epoch++;report=null;chartFrame=null;panel.replaceChildren();panel.hidden=true;lockBtn.hidden=true;login.hidden=false;keyInput.value='';openBtn.disabled=false;msg.textContent='已鎖定。';}
lockBtn.addEventListener('click',lock);
window.addEventListener('pagehide',lock);
$('vault-form').addEventListener('submit',async e=>{
 e.preventDefault();const token=++epoch;let code=keyInput.value.trim();keyInput.value='';
 if(!/^[A-Za-z0-9_-]{43}$/.test(code)){msg.textContent='請輸入與追蹤股相同的完整解鎖碼。';return}
 openBtn.disabled=true;msg.textContent='解鎖中…';let phase='key';
 try{
  const key=await crypto.subtle.importKey('raw',decode(code),{name:'AES-GCM'},false,['decrypt']);code='';
  phase='fetch';const response=await fetch('./screen-data.enc.json?refresh='+Date.now(),{cache:'no-store'});
  if(!response.ok)throw Error('fetch');
  const box=await response.json();if(box.version!==1)throw Error('version');
  phase='decrypt';const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(box.iv),additionalData:new TextEncoder().encode('miranda-screen-v1'),tagLength:128},key,decode(box.ciphertext));
  phase='parse';const data=JSON.parse(new TextDecoder().decode(bytes));
  if(data.version!==1||!Array.isArray(data.rows)||!Array.isArray(data.columns)||typeof data.date!=='string'||!Array.isArray(data.rules)||!Array.isArray(data.compareDates))throw Error('data');
  if(token!==epoch)return;
  report=data;render();panel.hidden=false;login.hidden=true;lockBtn.hidden=false;msg.textContent='';
 }catch(err){if(token===epoch){report=null;panel.replaceChildren();msg.textContent=phase==='fetch'?'暫時無法讀取加密資料，請稍後再試。':phase==='parse'?'資料格式有誤，請稍後再試。':'解鎖失敗，請確認解鎖碼。';}}
 finally{code='';if(token===epoch)openBtn.disabled=false;}
});
const number=v=>v!==''&&v!==undefined&&v!==null&&Number.isFinite(Number(v))?Number(v):null;
function fmt(v,dec=2){const n=number(v);return n===null?(v||'—'):n.toLocaleString('zh-TW',{maximumFractionDigits:dec})}
function plus(v){const n=number(v);return n===null?'—':(n>0?'+':'')+n.toFixed(2)+'%'}
const fields=[
 ['代號','股票'],['市場','市場'],['收盤','收盤'],['漲跌幅%','漲跌%'],['穿越均線(日)','穿越均線'],['12/31成交量(精確張數)','當日量(張)'],['大於前2日最大量倍數','量／前2日最大量'],['12/29收盤','前2日收盤'],['12/30收盤','前1日收盤'],['12/29成交量(張)','前2日量(張)'],['12/30成交量(張)','前1日量(張)'],['收盤高於前2日最高價','收盤破前2日高點'],
 ['開盤','開盤'],['最高','最高'],['最低','最低'],['紅K實體%','紅K實體%'],['實體占振幅%','實體占振幅%'],['MA5','5日線'],['MA10','10日線'],['MA20','20日線'],['MA60','60日線'],['12/29最高','前2日最高'],['12/30最高','前1日最高'],['高於前2日收盤%','高於前2日收盤%'],['前5個交易日日均量倍率','前5日均量倍數'],['收盤站上已知均線條數','站上均線條數'],['已確認穿越條數','穿越條數']
];
function render(){
 const data=report;if(!data)return;chartFrame=null;panel.replaceChildren();
 const others=data.rows.filter(r=>r['類別']!=='比對基準');
 panel.append(el('h2',data.date+' 長紅 K・價量雙突破'));
 panel.append(el('p','比較交易日：'+data.compareDates.join('、')+'｜'+data.source,'muted'));
 const stats=el('div',undefined,'grid stats');
 for(const [label,n] of [['符合（不含基準）',others.length],['穿越4條',others.filter(r=>r['已確認穿越條數']==='4').length],['穿越3條',others.filter(r=>r['已確認穿越條數']==='3').length],['穿越2條',others.filter(r=>r['已確認穿越條數']==='2').length]]){
  const c=el('div',undefined,'card');c.append(el('div',label,'muted'),el('div',String(n),'value'));stats.append(c);
 }panel.append(stats);
 const details=el('details',undefined,'rules');details.append(el('summary','篩選條件及資料口徑'));const ul=el('ul');
 data.rules.forEach(r=>ul.append(el('li',r)));details.append(ul,el('p','有成交個股 '+data.marketCount+' 檔，初步長紅多均線篩選 '+data.screenCount+' 檔（不含比較基準）；此頁為價量雙突破後清單。','muted'));panel.append(details);
 const controls=el('div',undefined,'screen-controls');
 const searchLabel=el('label','個股搜尋','search');const search=el('input');search.type='search';search.placeholder='股票代號、名稱';search.setAttribute('aria-label','搜尋股票');searchLabel.append(search);
 const filterLabel=el('label','穿越條數');const filter=el('select');filter.setAttribute('aria-label','穿越均線條數');for(const [v,t] of [['all','全部'],['4','4 條'],['3','3 條'],['2','2 條']]){const o=el('option',t);o.value=v;filter.append(o)}filterLabel.append(filter);
 const mLabel=el('label','市場');const market=el('select');market.setAttribute('aria-label','市場');for(const v of ['全部','上市','上櫃']){const o=el('option',v);o.value=v;market.append(o)}mLabel.append(market);
 const more=el('button','完整欄位');more.type='button';more.setAttribute('aria-pressed','false');
 const cLabel=el('label',undefined,'check');const strict=el('input');strict.type='checkbox';strict.setAttribute('aria-label','收盤高於前兩日最高價');cLabel.append(strict,el('span','收盤高於前兩日最高價'));
 controls.append(searchLabel,filterLabel,mLabel,more,cLabel);panel.append(controls);
 const count=el('p',undefined,'muted');count.id='screen-count';count.setAttribute('role','status');panel.append(count);
 const wrap=el('div',undefined,'table-wrap');wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label','價量突破個股清單，可左右及上下捲動');panel.append(wrap);
 const preview=el('section');preview.id='stock-preview';preview.hidden=true;preview.setAttribute('aria-labelledby','preview-title');
 const ph=el('div',undefined,'preview-header'),pt=el('h3','近 3 個月日 K');pt.id='preview-title';
 const pa=el('div',undefined,'preview-actions'),back=el('button','回到清單'),closeChart=el('button','關閉圖表');back.type=closeChart.type='button';pa.append(back,closeChart);ph.append(pt,pa);
 const outlet=el('div');preview.append(ph,outlet);panel.append(preview);
 panel.append(el('p','點股票代號可在下方查看近 3 個月日 K。新代為比較基準，符合其他條件時置頂；點選欄名排序。紅色上漲、綠色下跌。','note'));
 let selectedCode=null;
 function syncSelected(){wrap.querySelectorAll('.stock-link').forEach(btn=>{const chosen=btn.dataset.code===selectedCode;btn.setAttribute('aria-pressed',String(chosen));btn.closest('tr').classList.toggle('selected',chosen);});}
 function showChart(row){
  if(report!==data)return;selectedCode=row['代號'];syncSelected();
  pt.textContent=row['代號']+' '+row['名稱']+'｜近 3 個月日 K';
  const url=new URL('./',location.href);
  url.searchParams.set('embed','1');url.hash=new URLSearchParams({code:row['代號'],market:row['市場'],end:data.date}).toString();
  const frame=el('iframe');frame.id='stock-chart-frame';frame.title=row['代號']+' '+row['名稱']+' 三個月日 K 線圖';frame.referrerPolicy='no-referrer';frame.src=url.href;
  chartFrame=frame;outlet.replaceChildren(frame);preview.hidden=false;preview.scrollIntoView({block:'start',behavior:'smooth'});
 }
 back.addEventListener('click',()=>wrap.scrollIntoView({block:'start',behavior:'smooth'}));
 closeChart.addEventListener('click',()=>{chartFrame=null;selectedCode=null;outlet.replaceChildren();preview.hidden=true;syncSelected();wrap.scrollIntoView({block:'start',behavior:'smooth'});});
 let expanded=false,sort='已確認穿越條數',desc=true;
 function rowComparator(a,b){
  if(a['類別']==='比對基準'&&b['類別']!=='比對基準')return -1;if(b['類別']==='比對基準'&&a['類別']!=='比對基準')return 1;
  const av=sort==='穿越均線(日)'?number(a['已確認穿越條數']):number(a[sort]);const bv=sort==='穿越均線(日)'?number(b['已確認穿越條數']):number(b[sort]);
  let c;if(av!==null&&bv!==null)c=av-bv;else if(av!==null)c=-1;else if(bv!==null)c=1;else c=String(a[sort]||'').localeCompare(String(b[sort]||''),'zh-Hant');
  return (desc?-c:c)||(number(b['紅K實體%'])-number(a['紅K實體%']))||String(a['代號']).localeCompare(String(b['代號']));
 }
 function refresh(){
  const query=search.value.trim().toLocaleLowerCase();
  const list=data.rows.filter(r=>(!query||[r['代號'],r['名稱']].some(x=>String(x).toLocaleLowerCase().includes(query)))&&(filter.value==='all'||r['已確認穿越條數']===filter.value)&&(market.value==='全部'||r['市場']===market.value)&&(!strict.checked||r['收盤高於前2日最高價']==='Y')).sort(rowComparator);
  const n=list.filter(r=>r['類別']!=='比對基準').length;count.textContent='符合 '+n+' 檔'+(list.some(r=>r['類別']==='比對基準')?' ＋ 新代比較基準':'')+'｜總共 '+others.length+' 檔（不含基準）';
  wrap.replaceChildren();const table=el('table'),head=el('thead'),tr=el('tr');let visible=expanded?fields:fields.slice(0,12);
  visible.forEach(([f,label])=>{const th=el('th');th.scope='col';if(sort===f)th.setAttribute('aria-sort',desc?'descending':'ascending');const btn=el('button',label+(sort===f?(desc?' ▾':' ▴'):''));btn.type='button';btn.addEventListener('click',()=>{desc=sort===f?!desc:true;sort=f;refresh()});th.append(btn);tr.append(th)});head.append(tr);table.append(head);const tbody=el('tbody');
  if(!list.length){const row=el('tr'),td=el('td','沒有符合的股票','empty');td.colSpan=visible.length;row.append(td);tbody.append(row);}
  for(const r of list){const row=el('tr');if(r['類別']==='比對基準')row.className='benchmark';
   for(const [f] of visible){const td=el('td');const v=r[f];if(f==='代號'){const btn=el('button',r['代號'],'stock-link');btn.type='button';btn.dataset.code=r['代號'];btn.setAttribute('aria-label','查看 '+r['代號']+' '+r['名稱']+' 近三個月日 K');btn.setAttribute('aria-pressed',String(r['代號']===selectedCode));btn.addEventListener('click',()=>showChart(r));td.append(btn,el('span',r['名稱']));if(r['類別']==='比對基準')td.append(el('small','比較基準'));}
    else if(f==='漲跌幅%'){td.textContent=plus(v);td.className=number(v)>0?'up delta':number(v)<0?'down delta':'flat'}
    else if(f==='穿越均線(日)'){td.append(el('span',String(v).replaceAll('/','／'),'badge'))}
    else if(f==='市場'){td.textContent=v}
    else if(f==='收盤高於前2日最高價'){td.textContent=v==='Y'?'Y':'—';if(v==='Y')td.className='signal'}
    else if(f.endsWith('%'))td.textContent=fmt(v)+'%';
    else if(f.includes('倍數')||f==='前5個交易日日均量倍率')td.textContent=fmt(v)+'倍';
    else td.textContent=fmt(v,f.includes('量(張)')||f.includes('精確張數')?3:2);
    row.append(td);
   }tbody.append(row)
  }table.append(tbody);wrap.append(table);syncSelected();
 }
 more.addEventListener('click',()=>{expanded=!expanded;more.textContent=expanded?'精簡欄位':'完整欄位';more.setAttribute('aria-pressed',String(expanded));refresh()});
 search.addEventListener('input',refresh);[filter,market,strict].forEach(x=>x.addEventListener('change',refresh));refresh();
}

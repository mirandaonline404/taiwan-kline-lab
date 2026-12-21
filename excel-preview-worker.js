'use strict';
importScripts('./vendor/xlsx-0.20.3.full.min.js');
const MAX_ROWS=100, MAX_COLS=30, LIMIT=10000000;
let workbook=null, names=[];
const empty={rows:[],columns:[],firstRow:1,limited:false};
function preview(index){
  const ws=workbook.Sheets[names[index]];
  if(!ws?.['!ref'])return empty;
  const area=XLSX.utils.decode_range(ws['!ref']);
  const full=ws['!fullref']?XLSX.utils.decode_range(ws['!fullref']):area;
  const firstRow=Math.max(0,area.s.r), firstCol=Math.max(0,area.s.c);
  const lastRow=Math.min(MAX_ROWS-1,area.e.r), lastCol=Math.min(MAX_COLS-1,area.e.c);
  if(firstRow>lastRow||firstCol>lastCol)return empty;
  const columns=[];for(let c=firstCol;c<=lastCol;c++)columns.push(XLSX.utils.encode_col(c));
  const rows=[];
  for(let r=firstRow;r<=lastRow;r++){
    const row=[];
    for(let c=firstCol;c<=lastCol;c++){
      const cell=ws[XLSX.utils.encode_cell({r,c})];
      const text=cell?String(cell.w??cell.v??''):'';
      row.push(text.length>500?text.slice(0,500)+'…':text);
    }
    rows.push(row);
  }
  return {columns,rows,firstRow:firstRow+1,limited:full.e.r>=MAX_ROWS||full.e.c>=MAX_COLS};
}
self.onmessage=async ({data:{type,id,file,index}})=>{
  try{
    if(type==='open'){
      if(!file||file.size<=0||file.size>LIMIT)throw Error('File size');
      const bytes=new Uint8Array(await file.arrayBuffer());
      const modern=/\.xlsx$/i.test(file.name);
      const zip=bytes[0]===0x50&&bytes[1]===0x4b&&bytes[2]===3&&bytes[3]===4;
      const ole=[0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1].every((v,i)=>bytes[i]===v);
      if(modern?!zip:!ole)throw Error('File signature');
      workbook=XLSX.read(bytes,{type:'array',sheetRows:MAX_ROWS,cellHTML:false,cellFormula:false,bookVBA:false,bookDeps:false});
      names=workbook.SheetNames.filter((_,i)=>!workbook.Workbook?.Sheets?.[i]?.Hidden);
      if(!names.length){self.postMessage({id,error:'這個檔案沒有可顯示的工作表。'});return;}
      self.postMessage({id,names,result:preview(0)});
    }else if(type==='sheet'&&workbook&&Number.isInteger(index)&&index>=0&&index<names.length){
      self.postMessage({id,result:preview(index)});
    }
  }catch{
    self.postMessage({id,error:'無法讀取這個 Excel 檔案。請確認格式正確，且不是加密或損毀的檔案。'});
  }
};

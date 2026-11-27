'use strict';

let currentReceipt=null, entryOperation=null;
const status=document.createElement('small');
status.id='syncState';
$('dashboard').querySelector('header').after(status);
function resumeSync(){
  if(me)offline.sync(network).then(()=>refresh()).catch(error=>msg(error.message));
}
window.addEventListener('online',resumeSync);
window.addEventListener('offline',()=>{status.textContent='離線 · 可新增記帳'});

const receipt=document.createElement('input');
receipt.type='file';
receipt.accept='image/*';
receipt.setAttribute('capture','environment');
const receiptLabel=document.createElement('label');
const preview=document.createElement('img');
preview.className='receiptPreview hidden';
preview.alt='收據照片';
function loadReceipt(data){
  currentReceipt=data||null;
  entryOperation=null;
  receipt.value='';
  preview.classList.toggle('hidden',!data);
  if(data)preview.src=data;
  else preview.removeAttribute('src');
}
receiptLabel.append('收據照片',receipt,preview,button('移除收據',()=>loadReceipt(null)));
$('save').before(receiptLabel);
receipt.onchange=async()=>{
  if(!receipt.files[0])return;
  $('save').disabled=true;
  try {
    const url=URL.createObjectURL(receipt.files[0]);
    const image=new Image();
    try {
      image.src=url;
      await image.decode();
      const ratio=Math.min(1,1200/Math.max(image.naturalWidth,image.naturalHeight));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(image.naturalWidth*ratio));
      canvas.height=Math.max(1,Math.round(image.naturalHeight*ratio));
      canvas.getContext('2d',{alpha:false}).drawImage(image,0,0,canvas.width,canvas.height);
      loadReceipt(canvas.toDataURL('image/jpeg',0.7));
    }finally{URL.revokeObjectURL(url)}
  }catch{msg('照片無法讀取，請選用 JPEG 或 PNG')}
  finally{$('save').disabled=false}
};

entryTools.append(button('建立固定週期',async()=>{
  if(!$('expenseform').reportValidity())return;
  const choice=prompt('從表單日期起記帳。輸入 1＝每週、2＝每月');
  const cadence={'1':'weekly','2':'monthly'}[choice];
  if(!cadence)return;
  await api('/api/recurrences',{method:'POST',body:JSON.stringify({
    ...template(),amount:Number(form.amount.value),spent_on:form.spent_on.value,cadence
  })});
  await refresh();
  msg('固定週期已建立');
}));
$('signin').after(button('使用復原碼重設 PIN',async()=>{
  if(!selected)return msg('請先選擇成員');
  const code=prompt('一次性復原碼')?.trim();
  if(!code)return;
  const pin=prompt('新 PIN（4–8 位數字）');
  if(!pin)return;
  await api('/api/reset-pin',{method:'POST',body:JSON.stringify({userId:selected,code,pin})});
  msg('PIN 已重設，請重新登入');
}));

const releaseRender=render;
render=function(){
  releaseRender();
  for(const item of $('records').querySelectorAll('.record')){
    const row=expenses.find(x=>String(x.id)===item.dataset.id);
    if(row?.receipt){
      const link=document.createElement('details');
      const summary=document.createElement('summary');
      summary.textContent='查看收據';
      const image=document.createElement('img');
      image.loading='lazy';
      image.src=row.receipt;
      image.className='receiptPreview';
      image.alt='收據';
      link.append(summary,image);
      item.firstElementChild.append(link);
    }
  }
};
$('filter').onchange=render;
$('search').oninput=render;
$('catFilter').onchange=render;

const existingRefresh=window.plusRefresh;
window.plusRefresh=async()=>{
  await existingRefresh();
  const settings=$('extraSettings');
  const month=$('month').value;
  const rules=await api('/api/recurrences');
  if(rules.length){
    line(settings,'固定週期收支');
    for(const rule of rules){
      line(settings,rule.entry.title+' · '+(rule.cadence==='weekly'?'每週':'每月')+' · 下次 '+rule.next_date);
      settings.append(button('停止 '+rule.entry.title,async()=>{
        if(!confirm('停止之後的自動記帳？'))return;
        await api('/api/recurrences/'+rule.id,{method:'DELETE'});
        await window.plusRefresh();
      }));
    }
  }
  settings.append(button('建立 PIN 復原碼',async()=>{
    const pin=prompt('請輸入目前 PIN');
    if(!pin)return;
    const data=await api('/api/recovery-code',{method:'POST',body:JSON.stringify({pin})});
    download({name:me.name,code:data.code},'ledger-recovery-code.json');
    msg('請離線保存復原碼。舊復原碼已失效');
  }),button('管理自訂分類',async()=>{
    const name=prompt('分類名稱（最多 50 字）')?.trim();
    if(!name||name.length>50)return;
    const raw=prompt('子分類以逗號分隔。輸入「移除」可取消自訂設定');
    if(raw===null)return;
    const custom={...prefs.customCategories};
    if(raw==='移除')delete custom[name];
    else custom[name]={icon:(prompt('分類圖示，例如 🧸')||'✦').slice(0,12),
      children:raw.split(/[,，]/).map(x=>x.trim().slice(0,50)).filter(Boolean).slice(0,20)};
    await pref('customCategories',custom);
    grid();
  }),button('設定常用分類',async()=>{
    const raw=prompt('輸入常用分類名稱，以逗號分隔',(prefs.pinnedCategories||[]).join('、'));
    if(raw===null)return;
    await pref('pinnedCategories',[...new Set(raw.split(/[,，、]/).map(x=>x.trim().slice(0,50)).filter(Boolean))].slice(0,12));
    grid();
  }));
  if(parent()){
    const personal=await api('/api/budget?scope=personal&month='+month);
    const spent=expenses.filter(x=>x.user_id===me.id && x.kind!=='income').reduce((sum,x)=>sum+x.amount,0);
    settings.append(button('個人預算 '+(personal.amount?fmt(personal.amount):'未設定'),async()=>{
      const raw=prompt('本月個人預算（0 表示取消）',personal.amount);
      if(raw===null)return;
      await api('/api/budget',{method:'PUT',body:JSON.stringify({month,amount:Number(raw),scope:'personal'})});
      await window.plusRefresh();
    }));
    if(personal.amount)line(settings,'個人預算剩餘 '+fmt(personal.amount-spent)+(spent>personal.amount?'（超支）':''));
  }
  const active=new Set(expenses.filter(x=>x.user_id===me.id).map(x=>x.spent_on));
  for(const date of prefs.noSpend||[])if(date.startsWith(month)&&
    !expenses.some(x=>x.user_id===me.id && x.spent_on===date&&x.kind!=='income'))active.add(date);
  const saved=prefs.goals?.target>0&&prefs.goals.saved>=prefs.goals.target;
  const themes=['蜜桃',...(active.size>=7||prefs.theme?.unlocked?.includes('灰灰')?['灰灰']:[]),
    ...(saved||prefs.theme?.unlocked?.includes('金幣')?['金幣']:[])];
  document.body.dataset.theme=themes.includes(prefs.theme?.selected)?prefs.theme.selected:'蜜桃';
  line(settings,'蜜桃貓等級 '+(1+Math.floor(active.size/7))+' · 本月活躍 '+active.size+' 天');
  settings.append(...themes.map(selected=>button('使用'+selected+'主題',async()=>{
    await pref('theme',{selected,unlocked:themes});
    document.body.dataset.theme=selected;
  })));
  const reminder=document.querySelector('#reminderSummary')||document.createElement('p');
  reminder.id='reminderSummary';
  const due=(prefs.reminders||[]).filter(x=>x.date<=today()).length;
  reminder.textContent=due?'帳單提醒 · '+due+' 筆已到期':'';
  $('syncState').after(reminder);
};

setInterval(async()=>{
  if(!me||document.hidden||!navigator.onLine)return;
  try{
    if((await offline.pending(me.id)).length)resumeSync();
  }catch(error){msg(error.message)}
},15000);

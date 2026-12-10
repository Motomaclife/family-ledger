'use strict';
const reportTabs=$('reportTabs');
let reportType=0,reportRevision=0,categoryRange='month',chartRevision=0;
for(const [i,label] of ['月度分類支出','年度收支趨勢'].entries())reportTabs.append(button(label,()=>{reportType=i;return renderReport()}));
for(const [key,label] of [['month','月'],['quarter','季'],['year','年']])$('categoryPeriod').append(button(label,()=>{categoryRange=key;return categoryChart()}));
function totals(rows){return rows.reduce((s,r)=>{s[r.kind==='income'?'income':'out']+=r.amount;return s},{income:0,out:0})}
function cashSummary(parent,income,out){
  const summary=document.createElement('div');summary.className='reportCash';
  const pair=document.createElement('span');pair.className='cashPair';summary.append(pair);
  for(const [label,value] of [['收入',income],['支出',out],['盈餘',income-out]]){
    const item=document.createElement('span');item.textContent=label+' '+fmt(value);(label==='盈餘'?summary:pair).append(item);
  }
  parent.append(summary);
}
async function renderReport(){
  const rev=++reportRevision,month=$('month').value,owner=me?.id,panel=$('reportBody');
  if(!owner||$('analysis').classList.contains('hidden'))return;
  [...reportTabs.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===reportType)));
  panel.replaceChildren();
  let rows=expenses;
  if(reportType){
    try{rows=await api('/api/report-year?year='+month.slice(0,4))}
    catch{if(rev===reportRevision)panel.textContent='年度資料暫時無法讀取';return}
    if(owner!==me?.id||month!==$('month').value||rev!==reportRevision)return;
  }
  const header=document.createElement('article'),h=document.createElement('h3'),sum=totals(rows);
  h.textContent=reportType?month.slice(0,4)+' 年收支（已同步）':month+' 收支';
  header.append(h);cashSummary(header,sum.income,sum.out);panel.append(header);
  if(reportType){
    const values=Array.from({length:12},(_,i)=>{const s=totals(rows.filter(x=>Number(x.period.slice(-2))===i+1));return s.income-s.out});
    const max=Math.max(1,...values.map(Math.abs));
    values.forEach((v,i)=>{
      const item=document.createElement('div'),n=document.createElement('b'),bar=document.createElement('progress');
      item.className='netRow '+(v>0?'surplus':v<0?'deficit':'balanced');
      bar.max=max;bar.value=Math.abs(v);bar.setAttribute('aria-label',(i+1)+'月盈餘');
      n.textContent=(v>0?'+':v<0?'−':'')+fmt(Math.abs(v));item.append((i+1)+' 月',bar,n);panel.append(item)
    });
  }else{
    const grouped=new Map();
    for(const r of rows.filter(r=>r.kind!=='income'))grouped.set(r.category,(grouped.get(r.category)||0)+r.amount);
    for(const [name,value] of [...grouped].sort((a,b)=>b[1]-a[1])){
      const bar=document.createElement('progress');bar.max=Math.max(1,sum.out);bar.value=value;bar.setAttribute('aria-label',name);line(panel,name+' '+fmt(value));panel.append(bar)
    }
  }
}
async function categoryChart(){
  const rev=++chartRevision,m=$('month').value,owner=me?.id,range=categoryRange;
  const monthNum=Number(m.slice(-2)),first=range==='quarter'?shift(m,-((monthNum-1)%3)):range==='year'?m.slice(0,4)+'-01':m;
  const last=range==='year'?shift(first,11):range==='quarter'?shift(first,2):first;
  [...$('categoryPeriod').children].forEach((b,i)=>b.setAttribute('aria-pressed',String(range===['month','quarter','year'][i])));
  const label=$('categoryPeriodLabel');label.textContent=first===last?m:first+' ～ '+last;
  let rows;
  if(range==='month')rows=expenses.filter(x=>x.kind!=='income').map(x=>({period:m,category:x.category,amount:x.amount}));
  else{
    draw(0,new Map(),()=>{});
    try{
      const [synced,pending]=await Promise.all([api('/api/category-period?from='+first+'&to='+last),offline.pending(owner)]);
      rows=synced.concat(pending.filter(x=>x.kind!=='income'&&x.spent_on.slice(0,7)>=first&&x.spent_on.slice(0,7)<=last).map(x=>({...x,period:x.spent_on.slice(0,7)})));
    }catch{if(rev===chartRevision)label.textContent+=' · 資料暫時無法讀取';return}
  }
  if(rev!==chartRevision||owner!==me?.id||m!==$('month').value)return;
  const groups=new Map();for(const x of rows)groups.set(x.category,(groups.get(x.category)||0)+x.amount);
  const all=rows.reduce((n,x)=>n+x.amount,0);
  async function openMonth(month,category){
    if(historyMonth!==month){
      await loadHistory(month,month===$('month').value?expenses:null);
      if(historyMonth!==month)return;
    }
    dayFilter='';$('filter').value='all';$('search').value='';$('catFilter').value=category;render();page('history')
  }
  function drill(category){
    if(range==='month')return openMonth(m,category);
    const d=modal(category+' · '+label.textContent),parts=new Map();
    for(const x of rows.filter(x=>x.category===category))parts.set(x.period,(parts.get(x.period)||0)+x.amount);
    for(const [month,n] of [...parts].sort())d.append(button(month+' '+fmt(n),()=>{d.close();return openMonth(month,category)}));
    d.append(button('關閉',()=>d.close()));
  }
  draw(all,new Map([...groups].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'zh-Hant'))),drill);
}

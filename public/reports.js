'use strict';
const reportNames=['月度分類支出','年度收支趨勢'];
let reportType=0, reportRevision=0;
const reportTabs=$('reportTabs');
for(const [index,name] of reportNames.entries()){
  reportTabs.append(button(name,()=>{reportType=index;return renderReport()}));
}
function totals(rows){
  const result={income:0,necessary:0,wanted:0,unknown:0,out:0};
  for(const row of rows){
    if(row.kind==='income'){result.income+=row.amount;continue}
    result.out+=row.amount;
    result[row.need==='必要'?'necessary':row.need==='想要'?'wanted':'unknown']+=row.amount;
  }
  return result;
}
function showGroup(target,title,summary,detail=''){
  const block=document.createElement('article');
  const head=document.createElement('h4');
  head.textContent=title+' · 總支出 '+fmt(summary.out);
  block.append(head);
  if(detail)line(block,detail);
  line(block,'必要 '+fmt(summary.necessary)+' ｜ 想要 '+fmt(summary.wanted)+' ｜ 未標記 '+fmt(summary.unknown));
  if(summary.out){
    const chart=document.createElement('div');
    chart.className='reportBar';
    for(const key of ['necessary','wanted','unknown']){
      if(!summary[key])continue;
      const segment=document.createElement('span');
      segment.className=key;
      segment.style.flexGrow=String(summary[key]);
      chart.append(segment);
    }
    block.append(chart);
  }
  target.append(block);
}
async function renderReport(){
  const revision=++reportRevision;
  if(!me || $('analysis').classList.contains('hidden'))return;
  const month=$('month').value, owner=me.id;
  const panel=$('reportBody');
  panel.replaceChildren();
  Array.from(reportTabs.children).forEach((b,i)=>b.setAttribute('aria-pressed',String(i===reportType)));
  if(reportType===1){
    line(panel,'讀取年度資料中…');
    try{
      const rows=await api('/api/report-year?year='+month.slice(0,4));
      if(revision!==reportRevision||owner!==me?.id||month!==$('month').value)return;
      panel.replaceChildren();
      const summary=totals(rows);
      const incomeDetail=s=>'收入 '+fmt(s.income)+' ｜ 結餘 '+fmt(s.income-s.out);
      showGroup(panel,month.slice(0,4)+' 年合計（已同步）',summary,incomeDetail(summary));
      graph(panel,Array.from({length:12},(_,i)=>{const s=totals(rows.filter(x=>Number(x.period.slice(-2))===i+1));return [[(i+1)+'月收入',s.income],[(i+1)+'月支出',s.out]]}).flat(),'年度收支趨勢');
      for(let i=1;i<=12;i++){
        const period=month.slice(0,4)+'-'+String(i).padStart(2,'0');
        const s=totals(rows.filter(x=>x.period===period));
        showGroup(panel,i+' 月',s,incomeDetail(s));
      }
    }catch(error){if(revision===reportRevision)panel.textContent='年度資料讀取失敗，請連線後再點選年度報表。'}
    return;
  }
  const groups=new Map();
  for(const row of expenses.filter(x=>x.kind!=='income')){
    if(!groups.has(row.category))groups.set(row.category,[]);
    groups.get(row.category).push(row);
  }
  showGroup(panel,month+' 合計',totals(expenses));
  const sorted=[...groups].map(([name,rows])=>[name,totals(rows)]).sort((a,b)=>b[1].out-a[1].out);
  graph(panel,sorted.map(([name,s])=>[name,s.out]),'各分類支出');
  for(const [category,s] of sorted)showGroup(panel,category,s);
}
function graph(panel,groups,title){
  const figure=document.createElement('figure');
  const caption=document.createElement('figcaption');caption.textContent=title;figure.append(caption);
  const max=Math.max(1,...groups.map(x=>x[1]));
  for(const [label,n] of groups){
    const row=document.createElement('div'),bar=document.createElement('progress');
    bar.max=max;bar.value=n;bar.setAttribute('aria-label',label);
    row.append(label+' '+fmt(n),bar);figure.append(row);
  }
  panel.append(figure);
}

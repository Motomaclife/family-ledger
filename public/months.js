'use strict';
let historyRows=[],historyMonth='',financeMonth='';
let historyRequest=0,financeRequest=0;
function resetQueryMonths(){
  historyRequest++;
  financeRequest++;
  $('planPeriod')?.remove();
  $('historyPeriod').replaceChildren();
  $('calendar').replaceChildren();
  historyRows=[];
  historyMonth=financeMonth=dayFilter='';
  $('search').value='';
  $('catFilter').value='';
}
function monthPicker(id,label,month,change){
  const bar=document.createElement('div'),picker=input('month',month);
  bar.className='queryMonth';
  picker.id=id;
  picker.setAttribute('aria-label',label+'月份');
  async function choose(value){
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)||value<'0100-01'||value===month){
      picker.value=month;
      return;
    }
    picker.value=month;
    bar.inert=true;
    try{await change(value)}
    catch(error){msg(error.message)}
    finally{bar.inert=false}
  }
  picker.onchange=()=>choose(picker.value);
  const prev=button('‹',()=>choose(shift(month,-1))),next=button('›',()=>choose(shift(month,1)));
  prev.setAttribute('aria-label',label+'上個月');
  next.setAttribute('aria-label',label+'下個月');
  bar.append(prev,picker,next,button('本月',()=>choose(today().slice(0,7))));
  return bar;
}
async function loadHistory(month,homeRows){
  const request=++historyRequest,user=me.id;
  let rows=homeRows;
  if(!rows){
    const [saved,pending]=await Promise.all([api('/api/expenses?month='+month),offline.pending(user)]);
    if(request!==historyRequest||user!==me?.id)return;
    rows=pending.filter(x=>x.spent_on.startsWith(month)).map(x=>({...x,owner:me.name,pending:true})).concat(saved);
  }
  if(dayFilter&&!dayFilter.startsWith(month))dayFilter='';
  historyMonth=month;
  historyRows=rows;
  const panel=$('historyPeriod');
  panel.replaceChildren(monthPicker('historyMonth','明細',month,loadHistory));
  const sum=totals(rows);
  cashSummary(panel,sum.income,sum.out);
  const category=$('catFilter');
  for(const name of new Set(rows.map(x=>x.category))){
    if(![...category.options].some(o=>o.value===name))category.add(new Option(name,name));
  }
  calendar();
  render();
}
async function loadFinance(month,homePlans){
  const request=++financeRequest,user=me.id;
  const plans=homePlans??await api('/api/finance?month='+month);
  if(request!==financeRequest||user!==me?.id)return;
  const panel=$('planPeriod');
  if(!panel)return;
  const opened=new Set([...panel.querySelectorAll('details[open]')].map(d=>d.dataset.key));
  financeMonth=month;
  panel.replaceChildren(monthPicker('financeMonth','帳單',month,loadFinance));
  if(month>today().slice(0,7))line(panel,'未來月份 · 預估');
  showPlans(panel,plans,month);
  for(const section of panel.querySelectorAll('details'))section.open=opened.has(section.dataset.key);
}

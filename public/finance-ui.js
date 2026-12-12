'use strict';
let financeChoices={};
let unavailableCards=new Set();
function cardPayments(){
  const payment=form.payment,previous=payment.value;
  const options=new Set(['現金','信用卡','LINE Pay','轉帳','悠遊卡',...categoryConfig('信用卡').children,...(financeChoices['信用卡']||[])]);
  for(const n of unavailableCards)options.delete(n);
  const original=editing&&historyRows.find(x=>x.id===editing);
  if(original?.payment)options.add(original.payment);
  payment.replaceChildren(...[...options].map(n=>new Option(n==='信用卡'?'信用卡（未指定卡片）':n,n)));
  if(options.has(previous))payment.value=previous;
}
async function changeCard(p,state){
  if(state==='deleted'&&!confirm('確定刪除「'+p.name+'」？'))return;
  await api('/api/finance/'+p.id+'/card-state',{method:'PATCH',body:JSON.stringify({expected:p.state,state})});
  await refresh();
}
const financeTypes={loan:'貸款',card:'信用卡',insurance:'保險與車險'};
function financeForm(type){
  if(type==='loan')return loanForm();
  const d=modal('新增'+financeTypes[type]), group=type==='loan'?'貸款':type==='card'?'信用卡':'保險';
  const name=field(d,type==='insurance'?'保單名稱':'項目名稱',input('text'));
  const list=document.createElement('datalist');list.id='financeNames';name.setAttribute('list',list.id);
  for(const n of categoryConfig(group).children)list.append(new Option(n,n));d.append(list);
  if(type!=='insurance'){name.value=list.options[0]?.value||''}
  const start=field(d,type==='insurance'?'首次繳款日':type==='card'?'首期帳單起日':'貸款起日',input('date',today()));
  const end=field(d,type==='insurance'?'保單末日（選填）':type==='card'?'首期結帳日':'貸款到期日',input('date'));
  const amount=type==='card'?null:field(d,type==='loan'?'貸款總額':'每期保費',input('number'));if(amount){amount.min=1;amount.max=100000000}
  const cadence=type==='insurance'?field(d,'繳費週期',select([['monthly','每月'],['yearly','每年']])):null;
  const due=type==='card'?field(d,'每月繳款日',select(Array.from({length:31},(_,i)=>[i+1,(i+1)+' 日']))):null;
  d.append(button('儲存',async()=>{
    await api('/api/finance',{method:'POST',body:JSON.stringify({type,name:name.value.trim(),start:start.value,end:end.value,amount:Number(amount?.value||0),cadence:cadence?.value||'monthly',due_day:Number(due?.value||start.value.slice(-2))})});
    d.close();await refresh()
  }),button('取消',()=>d.close()));
}
function payForm(p,month){
  const s=p.statement,d=modal(p.name+' · '+month);
  line(d,'本期尚欠 '+fmt(s.remaining));
  let amount,date,existing;
  if(p.type==='insurance'){
    date=field(d,'付款日期',input('date',today()));amount=field(d,'本次實付',input('number',s.remaining));amount.min=1;amount.max=s.remaining;
    existing=field(d,'沖銷方式',select([['','新增一筆保費支出']]));
    api('/api/expenses').then(rows=>{
      for(const e of rows.filter(x=>x.user_id===me.id&&x.kind==='expense'&&['保險','交通'].includes(x.category)&&x.amount<=s.remaining))
        existing.add(new Option(e.spent_on+' '+e.title+' '+fmt(e.amount),e.id));
    }).catch(e=>msg(e.message));
    existing.onchange=()=>amount.disabled=date.disabled=!!existing.value;
  }else line(d,'刷卡消費已列入支出，確認繳款只會更新帳單狀態。');
  const submit=button('確認繳款',async()=>{submit.disabled=true;
    try{await api('/api/finance/'+p.id+'/pay',{method:'POST',body:JSON.stringify({month,expected:s.remaining,date:date?.value,amount:Number(amount?.value||0),expenseId:Number(existing?.value||0)})});d.close();await refresh()}
    finally{submit.disabled=false}
  });d.append(submit,button('取消',()=>d.close()));
}
function statementDetails(statement){
  const details=document.createElement('details'),summary=document.createElement('summary');
  summary.textContent='本期款項明細（'+statement.items.length+' 筆）';
  details.append(summary);
  for(const item of statement.items){
    const row=document.createElement('div'),title=document.createElement('strong');
    row.className='statementItem';
    title.textContent=item.title+' · '+fmt(item.amount);
    row.append(title);
    line(row,[item.spent_on,item.owner,item.category,item.subcategory].filter(Boolean).join(' · '));
    details.append(row);
  }
  line(details,statement.items.length?'合計 '+fmt(statement.total):'本期沒有刷卡紀錄');
  return details;
}
function renderNextCardBreakdown(plans,month){
  const el=$('nextCardBreakdown');
  if(!el)return;
  const cards=plans.filter(p=>p.type==='card');
  if(!parent()||!cards.length||cards.some(c=>c.nextStatement===undefined||c.laterStatement===undefined)){
    el.classList.add('hidden');el.replaceChildren();return;
  }
  const cardNames=new Set(cards.map(c=>c.name));
  const isCard=x=>x.category==='信用卡'||cardNames.has(x.payment);
  const monthExpenses=expenses.filter(x=>x.kind!=='income'&&x.spent_on.startsWith(month));
  const total=monthExpenses.reduce((sum,x)=>sum+x.amount,0);
  const cardTotal=monthExpenses.filter(isCard).reduce((sum,x)=>sum+x.amount,0);
  // Split this month's card spending by the month each statement is due.
  const buckets=[0,0,0];
  for(const c of cards){
    buckets[0]+=c.statement?.items.filter(item=>item.spent_on.startsWith(month)).reduce((sum,item)=>sum+item.amount,0)||0;
    buckets[1]+=c.nextStatement?.currentMonthTotal||0;
    buckets[2]+=c.laterStatement?.currentMonthTotal||0;
  }
  // Offline entries are already in the month total but not yet in server statements.
  for(const expense of monthExpenses.filter(x=>x.pending&&isCard(x))){
    const card=cards.find(c=>(expense.category==='信用卡'&&expense.subcategory===c.name)||
      ((expense.category!=='信用卡'||!expense.subcategory)&&expense.payment===c.name));
    if(!card)continue;
    const ranges=[card.statement,card.nextStatement,card.laterStatement];
    const index=ranges.findIndex(r=>r&&expense.spent_on>=r.from&&expense.spent_on<=r.until);
    if(index>=0)buckets[index]+=expense.amount;
  }
  const other=cardTotal-buckets.reduce((sum,n)=>sum+n,0);
  el.replaceChildren();
  const add=(text,sub)=>{const row=document.createElement('div');if(sub)row.className='cardSplitSub';row.textContent=text;el.append(row)};
  add('(現金消費：'+fmt(total-cardTotal)+')');
  add('(信用卡消費：'+fmt(cardTotal)+')');
  add('本期帳單（本月繳）：'+fmt(buckets[0]),true);
  add('下期帳單（下月繳）：'+fmt(buckets[1]),true);
  if(buckets[2]+other>0)add('之後帳單：'+fmt(buckets[2]+other),true);
  el.classList.remove('hidden');
}
function cardOverview(cards,month){
  const panel=document.createElement('div');
  panel.className='cardOverview';
  const heading=document.createElement('strong');
  heading.textContent=month+' 繳款 · 全部信用卡';
  panel.append(heading);
  const total=cards.reduce((sum,c)=>sum+(c.statement?.total??0),0);
  const unpaid=cards.reduce((sum,c)=>sum+Math.max(0,c.statement?.remaining??0),0);
  const hasForecast=cards.every(c=>c.nextStatement!==undefined);
  const forecast=cards.reduce((sum,c)=>sum+(c.nextStatement?.total??0),0);
  for(const [name,amount] of [
    ['本期累積總額',fmt(total)],
    ['本期尚未繳納',fmt(unpaid)],
    ['下期預估總額（'+shift(month,1)+'）',hasForecast?fmt(forecast):'連線後更新']
  ]){
    const row=document.createElement('div'),value=document.createElement('b');
    value.textContent=amount;
    row.append(name,value);
    panel.append(row);
  }
  const note=document.createElement('small');
  note.textContent='依各卡繳款日分期，結帳日決定消費歸屬，僅含已記帳款項。';
  if(cards.some(c=>c.state==='inactive'))note.textContent+='含已停用卡片。';
  panel.append(note);
  return panel;
}
function showPlans(target,plans,month){
  for(const [type,label] of Object.entries(financeTypes)){
    const details=document.createElement('details'),title=document.createElement('summary');details.dataset.key=type;title.textContent=label;details.append(title);
    const group=plans.filter(x=>x.type===type);
    if(type==='card'&&group.length)details.append(cardOverview(group,month));
    details.append(button('新增'+label,()=>financeForm(type)));
    const archived=document.createElement('details');
    if(type==='card'){const label=document.createElement('summary');archived.dataset.key='inactive';label.textContent='已停用卡片';archived.append(label)}
    for(const p of group){
      const box=document.createElement('article');const strong=document.createElement('strong');strong.textContent=p.name;box.append(strong);const s=p.statement;
      if(!s)line(box,'本月無帳期 · '+p.start+' 起');
      else if(type==='loan'){line(box,p.start+' ～ '+p.end);line(box,'總額 '+fmt(s.total)+'｜已還 '+fmt(s.paid)+'｜剩餘 '+fmt(s.remaining));
        const due=s.dues.find(x=>x.month===month);
        if(due){
          line(box,due.due+' 應繳 '+fmt(due.total)+' · 已繳 '+fmt(due.paid));
          line(box,due.remaining?(due.overdue?'逾期 ':'待繳 ')+fmt(due.remaining):'✓ 已繳納');
        }else line(box,s.terms?'本月無應繳期款':'尚未設定每期金額與期限');
        loanActions(box,p);
      }
      else{if(type==='card')line(box,s.from+' ～ '+s.until);
        line(box,(type==='card'?'本期累積（預估） ':'應繳保費 ')+fmt(s.total)+' · 繳款日 '+s.due);
        line(box,(s.paid>0&&s.remaining===0?'✓ 已繳納':s.paid?'已繳 '+fmt(s.paid):'未繳')+'｜差額 '+fmt(s.remaining));
        if(type==='card' && Array.isArray(s.items))box.append(statementDetails(s));
        if(s.remaining<0)line(box,'已繳超過目前帳款 '+fmt(-s.remaining));
        if(s.remaining>0)box.append(button(type==='card'?'勾選已繳納':'繳納或連結支出',()=>payForm(p,month)))}
      for(const section of box.querySelectorAll('details'))section.dataset.key=type+'-'+p.id;
      if(type==='card'){
        const next=p.nextStatement;
        if(next){
          const estimate=document.createElement('div');
          estimate.className='cardForecast';
          const dates=document.createElement('small');
          dates.textContent=next.from+' ～ '+next.until+(next.due?' · 繳款日 '+next.due:'');
          estimate.append('下期預估 '+fmt(next.total),dates);
          box.append(estimate);
        }else line(box,next===null?'下期無帳期':'下期預估待連線更新');
        const inactive=p.state==='inactive';
        box.append(button(inactive?'重新啟用':'停用信用卡',()=>changeCard(p,inactive?'active':'inactive')));
        if(p.canDelete)box.append(button('刪除信用卡',()=>changeCard(p,'deleted')));
        (inactive?archived:details).append(box);
      }else details.append(box)
    }if(archived.querySelector('article'))details.append(archived);target.append(details)
  }
}
const earlierSettings=window.plusRefresh;
let settingsRevision=0;
window.plusRefresh=async()=>{
  $('nextCardBreakdown')?.classList.add('hidden');
  const revision=++settingsRevision,user=me.id,month=$('month').value;
  await earlierSettings();
  const [allowances,plans,cardOptions]=await Promise.all([api('/api/allowances?month='+month),parent()?api('/api/finance?month='+month):[],api('/api/card-options')]);
  if(user!==me?.id||month!==$('month').value||revision!==settingsRevision)return;
  unavailableCards=new Set(cardOptions.filter(c=>c.state!=='active').map(c=>c.name));
  currentLoans=plans.filter(p=>p.type==='loan');
  financeChoices={'貸款':plans.filter(p=>p.type==='loan'&&p.state==='active').map(p=>p.name),'信用卡':cardOptions.filter(c=>c.state==='active').map(c=>c.name)};
  renderSubcategories();cardPayments();
  const home=$('homeFinance');home.replaceChildren();
  renderNextCardBreakdown(plans,month);
  if(parent()){
    loanHome(home,plans,month);
    const due=plans.filter(p=>p.type==='insurance'&&p.statement?.remaining>0).sort((a,b)=>a.statement.due.localeCompare(b.statement.due));
    if(due.length){home.className='card';line(home,'本月待繳保費 '+fmt(due.reduce((a,p)=>a+p.statement.remaining,0)));for(const p of due)home.append(button(p.statement.due+' '+p.name+' '+fmt(p.statement.remaining),()=>payForm(p,month)))}
  }else{
    const allowance=allowances.find(a=>a.user_id===me.id)?.amount||0;
    const balance=expenses.reduce((n,e)=>n+(e.kind==='income'?e.amount:-e.amount),allowance);
    home.className='card';line(home,'本月可用餘額 '+fmt(balance));line(home,'零用錢 '+fmt(allowance)+' ＋ 其他收入 − 支出');
  }
  const oldPanel=$('planPeriod');
  const el=$('extraSettings'),items=[...el.children];
  const previousGroups=[...document.querySelectorAll('#settings > details')];
  const groups=['🗂️ 記帳與分類','👛 家庭財務','🎨 外觀與角色','🔐 帳號與 PIN','☁️ 備份與同步'].map((label,i)=>{
    let d=previousGroups[i];
    if(!d){d=document.createElement('details');const title=document.createElement('summary');title.textContent=label;d.append(title);el.before(d)}
    for(const child of [...d.children])if(child.classList.contains('groupItems'))child.remove();
    const body=document.createElement('div');body.className='groupItems';d.append(body);return body
  });
  groups[1].before($('budget').closest('label'),$('saveBudget'));
  groups[3].before($('logout'));
  for(const item of items){const t=item.textContent;const index=/PIN/.test(t)?3:/下載|備份|匯出/.test(t)?4:/主題|等級|成就|活躍|回顧/.test(t)?2:/分類/.test(t)&&!t.includes('預算')?0:1;groups[index].append(item)}
  if(parent()){
    const panel=oldPanel||document.createElement('div');
    panel.id='planPeriod';
    groups[1].append(panel);
    const period=financeMonth||month;
    try{await loadFinance(period,period===month?plans:null)}
    catch(error){panel.replaceChildren(monthPicker('financeMonth','帳單',period,loadFinance));line(panel,error.message)}
  }
  groups[4].append(button('匯出明細頁所選月份 CSV',()=>$('export').click()));line(groups[4],$('syncState').textContent||'已同步');

};

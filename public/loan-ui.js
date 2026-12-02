'use strict';
let currentLoans=[];
const numberBox=v=>{const n=input('number',v??'');n.min=0;n.max=100000000;n.step=1;return n};
function loanForm(p){
  const d=modal(p?'編輯貸款':'新增貸款'),s=p?.statement,t=s?.terms;
  const name=field(d,'貸款名稱',input('text',p?.name||''));name.maxLength=50;
  const list=document.createElement('datalist');list.id='loanNames';for(const n of categoryConfig('貸款').children)list.append(new Option(n));d.append(list);name.setAttribute('list',list.id);
  const amount=field(d,'原始本金',numberBox(p?.amount)),start=field(d,'貸款起日',input('date',p?.start||today())),end=field(d,'貸款到期日',input('date',p?.end||''));
  const first=field(d,'首期繳款期限（設定後開啟提醒）',input('date',t?.first_due||'')),inst=field(d,'每期應繳金額（含利息）',numberBox(t?.instalment)),cycle=field(d,'繳款週期',select([['monthly','每月'],['yearly','每年']]));cycle.value=t?.cadence||'monthly';
  const preview=document.createElement('p');d.append(preview);
  function update(){if(s)preview.textContent='儲存後剩餘本金 '+fmt(s.remaining+Number(amount.value)-p.amount)+'。已連結的還款會保留；繳款設定依首期日期推算。'}
  amount.oninput=start.oninput=end.oninput=update;update();
  d.append(button('儲存貸款',async()=>{
    const terms=first.value||inst.value?{first_due:first.value,instalment:Number(inst.value),cadence:cycle.value}:null;
    await api(p?'/api/loans/'+p.id+'/edit':'/api/finance',{method:'POST',body:JSON.stringify({type:'loan',name:name.value,amount:Number(amount.value),start:start.value,end:end.value,due_day:Number((first.value||start.value).slice(-2)),terms,expected:s?.remaining,original:p?{name:p.name,amount:p.amount,start:p.start,end:p.end,terms:t}:undefined})});
    d.close();await refresh()
  }),button('取消',()=>d.close()));
}
function adjustLoan(p){
  const d=modal('校正 '+p.name+' 剩餘本金'),old=p.statement.remaining;
  line(d,'帳面剩餘本金 '+fmt(old));
  if(p.statement.payments.some(x=>x.principal==null))line(d,'有尚未拆分本金的還款。請先補填，再與銀行餘額對帳，以免重複調減。');
  const target=field(d,'銀行剩餘本金',numberBox(old)),note=field(d,'校正備註',input('text')),preview=document.createElement('p');d.append(preview);
  target.oninput=()=>preview.textContent='本金差額 '+fmt(Number(target.value)-old);target.oninput();
  d.append(button('確認校正',async()=>{if(!target.value)return msg('請輸入銀行剩餘本金');await api('/api/loans/'+p.id+'/adjust',{method:'POST',body:JSON.stringify({expected:old,target:Number(target.value),note:note.value})});d.close();await refresh()}),button('取消',()=>d.close()));
}
function payLoan(p,due,linked){
  const d=modal(p.name+' · 登記還款'),s=p.statement;
  const months=s.dues.map(x=>[x.month,x.month+' · 尚欠 '+fmt(x.remaining)]);
  if(linked&&!months.some(([m])=>m===linked.period))months.push([linked.period,linked.period]);
  const period=field(d,'沖銷期別',select(months));period.value=linked?.period||due.month;
  const existing=field(d,'支出紀錄',select([['','新增本次還款支出']]));
  const date=field(d,'付款日期',input('date',today())),amount=field(d,'實繳金額',numberBox(linked?.amount??due?.remaining)),principal=field(d,'其中本金',numberBox(linked?.principal));
  const info=document.createElement('p');d.append(info);
  function show(){info.textContent=principal.value?'利息／其他 '+fmt(Number(amount.value)-Number(principal.value)):'請依銀行明細填寫本金'}
  principal.oninput=amount.oninput=show;show();
  function fill(row){amount.value=row.amount;amount.disabled=date.disabled=true;date.value=row.spent_on;show()}
  if(linked){existing.add(new Option(linked.title,linked.expense_id));existing.value=linked.expense_id;existing.disabled=true;fill(linked)}
  else api('/api/expenses').then(rows=>{
    const eligible=rows.filter(x=>x.user_id===me?.id&&x.kind==='expense');
    for(const x of eligible)existing.add(new Option(x.spent_on+' '+x.title+' '+fmt(x.amount),x.id));
    existing.onchange=()=>{const x=eligible.find(x=>x.id===Number(existing.value));if(x)fill(x);else{amount.disabled=date.disabled=false;date.value=today();amount.value=due.remaining;show()}}
  }).catch(e=>msg(e.message));
  d.append(button('確認還款',async()=>{
    if(principal.value==='')return msg('請填寫本金；全額利息可填 0');
    await api('/api/loans/'+p.id+'/pay',{method:'POST',body:JSON.stringify({month:period.value,expenseId:Number(existing.value),date:date.value,amount:Number(amount.value),principal:Number(principal.value),expected:s.dues.find(x=>x.month===period.value)?.remaining})});
    d.close();await refresh()
  }),button('取消',()=>d.close()));
}
function loanActions(box,p){
  const s=p.statement,active=p.state==='active';
  if(active){
    box.append(button('編輯貸款',()=>loanForm(p)),button('校正剩餘本金',()=>adjustLoan(p)));
    const used=!!(s.payments.length||s.adjustments.length);
    box.append(button(used?'封存貸款':'刪除貸款',async()=>{
      if(!confirm((used?'封存':'刪除')+'「'+p.name+'」？'))return;
      await api('/api/loans/'+p.id+'/state',{method:'POST',body:JSON.stringify({action:used?'archive':'delete'})});await refresh()
    }));
  }else line(box,'已封存');
  if(s.payments.length||s.adjustments.length){
    const history=document.createElement('details'),label=document.createElement('summary');label.textContent='還款與校正紀錄';history.append(label);
    for(const x of s.payments){line(history,x.spent_on+' '+x.title+' · '+fmt(x.amount)+' · 沖銷 '+x.period+' · '+(x.principal==null?'待補本金':'本金 '+fmt(x.principal)));
      if(active&&x.user_id===me.id)history.append(button('調整本金或期別',()=>payLoan(p,null,x)))}
    for(const x of s.adjustments)line(history,x.date+' 校正 '+fmt(x.delta)+' '+x.note);box.append(history)
  }
}
function loanHome(home,plans,month){
  const bills=plans.filter(p=>p.type==='loan'&&p.state==='active').flatMap(p=>p.statement.dues.filter(x=>x.remaining>0&&(x.month===month||x.overdue)).map(due=>({p,due}))).sort((a,b)=>a.due.due.localeCompare(b.due.due));
  if(!bills.length)return;
  const block=document.createElement('section');block.className='loanBills';home.className='card';home.append(block);
  line(block,'本月待繳貸款 '+fmt(bills.filter(x=>x.due.month===month).reduce((s,x)=>s+x.due.remaining,0)));
  for(const {p,due} of bills)block.append(button((due.overdue?'逾期 · ':'')+due.due+' '+p.name+' '+fmt(due.remaining),()=>payLoan(p,due)));
}
const entryLoan=document.createElement('div');$('save').before(entryLoan);
function entryLoanFields(){
  entryLoan.replaceChildren();
  if(!parent()||form.kind.value==='income')return;
  const x=currentLoans.find(p=>p.state==='active'&&form.spent_on.value>=p.start&&(form.spent_on.value<=p.end||p.statement.terms)&&((form.category.value==='貸款'&&form.subcategory.value===p.name)||(!currentLoans.some(q=>q.name===form.subcategory.value&&form.category.value==='貸款')&&form.title.value.trim()===p.name)));
  if(!x?.statement.terms)return;
  const s=x.statement,month=form.spent_on.value.slice(0,7),prior=s.payments.find(e=>e.expense_id===editing);
  const currentPeriod=month>=s.terms.first_due.slice(0,7)&&month<=x.end.slice(0,7)&&(s.terms.cadence==='monthly'||s.terms.first_due.slice(5,7)===month.slice(5));
  const periods=new Set([...(currentPeriod?[month]:[]),...s.dues.filter(d=>d.month<month&&d.remaining>0).map(d=>d.month)]);
  if(prior)periods.add(prior.period);
  if(!periods.size)periods.add(month);
  line(entryLoan,'連結貸款 · '+x.name);
  const selector=field(entryLoan,'沖銷月份',select([...periods].map(m=>[m,m===month?m+' 本期':m+' 補繳'])));selector.id='loanEntryPeriod';selector.value=prior?.period||(periods.has(month)?month:[...periods].at(-1));
  const principal=field(entryLoan,'本次本金（可稍後補填）',numberBox(prior?.principal));principal.id='loanEntryPrincipal';
  entryLoan.dataset.loan=x.id;
}
for(const control of [form.title,form.spent_on,form.kind,form.category,$('subList')])control.addEventListener('input',entryLoanFields);
$('expenseform').addEventListener('change',e=>{if([form.title,form.spent_on,form.kind,form.category,$('subList')].includes(e.target))entryLoanFields()});
function entryAllocation(){
  const field=$('loanEntryPrincipal');
  if(!field)return undefined;
  return {id:Number(entryLoan.dataset.loan),month:$('loanEntryPeriod').value,principal:field.value===''?null:Number(field.value)};
}

'use strict';
const assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const path=require('node:path');
const bcrypt=require('bcryptjs');
const Database=require('../database');

const temp=mkdtempSync(path.join(tmpdir(),'ledger-test-'));
const original=path.join(temp,'legacy.sqlite');
const restored=path.join(temp,'restore.sqlite');
const db=new Database(original);
db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL,pin_hash TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),expires_at INTEGER NOT NULL);
CREATE TABLE expenses(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),title TEXT NOT NULL,category TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),spent_on TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
INSERT INTO users(id,name) VALUES (4,'爸'||'爸'),(9,'媽媽'),(11,'Eason'),(12,'Kyle');
INSERT INTO expenses(id,user_id,title,category,amount,spent_on) VALUES(81,11,'Legacy','餐飲',70,'2025-01-31');`);
const originalHash=bcrypt.hashSync('4521',4);
db.prepare('UPDATE users SET pin_hash=?').run(originalHash);
db.close();

const port=3782;
let child;
async function stop(){
  if(!child||child.exitCode!==null)return;
  const done=new Promise(resolve=>child.once('exit',resolve));
  child.kill();
  await done;
}
async function start(file,extra={}){
  child=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:String(port),DB_PATH:file,...extra},stdio:['ignore','pipe','inherit']});
  await new Promise((resolve,reject)=>{
    child.stdout.once('data',resolve);
    child.once('exit',code=>reject(Error('Server exited '+code)));
  });
}
async function api(route,{method='GET',body,cookie,status=200,headers={}}={}){
  const response=await fetch('http://localhost:'+port+'/api/'+route,{
    method,headers:{'content-type':'application/json',...(cookie?{cookie}:{}),...headers},
    ...(body===undefined?{}:{body:JSON.stringify(body)})
  });
  const raw=await response.text();
  assert.equal(response.status,status,method+' '+route+' '+raw.slice(0,300));
  return {body:raw.startsWith('{')||raw.startsWith('[')?JSON.parse(raw):raw,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
const uuid='fd52828a-7d17-4835-88bb-e1312883c736';
const sample={title:'測試收據',category:'餐飲',amount:90,spent_on:'2025-01-31',need:'必要',
  receipt:'data:image/jpeg;base64,/9j/'+('A'.repeat(85000))+'2Q==',operation:uuid};
async function main(){
  await start(original);
  await api('expenses',{status:401});
  const members=(await api('users')).body;
  assert.deepEqual(members.map(x=>x.id),[4,9,11,12]);
  const cookies=[];
  for(const user of members){
    const result=await api('auth',{method:'POST',body:{userId:user.id,pin:'4521'}});
    cookies.push(result.cookie);
  }
  console.log('PASS 舊版 SQLite 升級、成員 ID 與原 PIN');
  const [dad,mom,eason,kyle]=cookies;
  const created=[];
  for(const cookie of cookies)created.push((await api('expenses',{method:'POST',body:sample,cookie,status:201})).body.id);
  for(const [i,cookie] of cookies.entries()){
    const rows=(await api('expenses',{cookie})).body;
    assert.equal(rows.length,[5,5,2,1][i]);
    assert.equal(rows.find(x=>x.id===created[i]).receipt,sample.receipt);
    for(const [index,id] of created.entries()){
      if(index===i)continue;
      await api('expenses/'+id,{cookie,method:'DELETE',status:404});
      await api('expenses/'+id,{cookie,method:'PUT',body:sample,status:404});
    }
  }
  await api('expenses/'+created[3],{cookie:kyle,method:'PUT',body:{...sample,amount:99}});
  await api('expenses/'+created[3],{cookie:kyle,method:'DELETE'});
  console.log('PASS 四個帳號可見權限及僅本人可寫');
  const retries=await Promise.all([1,2].map(()=>api('expenses',{method:'POST',body:sample,cookie:dad,status:201})));
  assert(retries.every(x=>x.body.id===created[0]));
  await api('expenses',{cookie:dad,method:'POST',body:{...sample,spent_on:'2025-02-31'},status:400});
  await api('expenses',{cookie:dad,method:'POST',body:{...sample,receipt:'data:image/svg+xml;base64,QQ=='},status:400});
  await api('expenses',{cookie:dad,method:'POST',body:sample,headers:{origin:'https://cross.example'},status:403});
  console.log('PASS 同步重試去重、日期及收據檢查、跨來源寫入拒絕');
  await api('budget',{cookie:dad,method:'PUT',body:{month:'2025-01',amount:900}});
  await api('budget',{cookie:dad,method:'PUT',body:{month:'2025-01',amount:500,scope:'personal'}});
  assert.equal((await api('budget?month=2025-01',{cookie:mom})).body.amount,900);
  assert.equal((await api('budget?month=2025-01&scope=personal',{cookie:dad})).body.amount,500);
  assert.equal((await api('budget?month=2025-01',{cookie:eason})).body.amount,0);
  await api('allowances',{cookie:mom,method:'PUT',body:{userId:11,month:'2025-01',amount:500}});
  assert.equal((await api('allowances?month=2025-01',{cookie:eason})).body[0].amount,500);
  assert.deepEqual((await api('allowances?month=2025-01',{cookie:kyle})).body,[]);
  console.log('PASS 個人及家庭預算、零用錢隔離');
  const recurring=(await api('recurrences',{cookie:dad,method:'POST',body:{...sample,title:'月底帳單',cadence:'monthly'},status:201})).body.id;
  assert((await api('expenses?month=2025-02',{cookie:dad})).body.some(x=>x.spent_on==='2025-02-28'));
  assert((await api('expenses?month=2025-03',{cookie:dad})).body.some(x=>x.spent_on==='2025-03-31'));
  await api('recurrences/'+recurring,{cookie:mom,method:'DELETE',status:404});
  console.log('PASS 週期入帳月底校正及所有權');
  const requestPlan=(type,settings)=>api('finance',{cookie:dad,method:'POST',status:201,body:{type,cadence:'monthly',...settings}});
  const statements=async(month)=>(await api('finance?month='+month,{cookie:mom})).body;
  const policy=(await requestPlan('insurance',{name:'年度車險',amount:12000,cadence:'yearly',start:'2024-02-29',due_day:29})).body.id;
  const monthly=(await requestPlan('insurance',{name:'月繳保單',amount:600,start:'2025-01-31',due_day:31})).body.id;
  assert.equal((await statements('2025-02')).find(p=>p.id===monthly).statement.due,'2025-02-28');
  assert.equal((await statements('2025-03')).find(p=>p.id===monthly).statement.due,'2025-03-31');
  const card=(await requestPlan('card',{name:'新光媽咪',start:'2025-01-11',end:'2025-02-10',due_day:26})).body.id;
  const loan=(await requestPlan('loan',{name:'安泰信貸',amount:10000,start:'2025-01-01',end:'2026-01-01',due_day:1})).body.id;
  for(const cookie of [eason,kyle])await api('finance?month=2025-02',{cookie,status:403});
  const statement=async(id)=>(await statements('2025-02')).find(p=>p.id===id).statement;
  assert.equal((await statement(policy)).due,'2025-02-28');
  assert.equal((await statements('2025-03')).find(p=>p.id===policy).statement,null);
  const pay=(id,body,status=200,cookie=dad)=>api('finance/'+id+'/pay',{cookie,method:'POST',status,body:{month:'2025-02',...body}});
  const part={expected:12000,amount:5000,date:'2025-01-31'};
  await pay(policy,part);await pay(policy,part,409);assert.equal((await statement(policy)).remaining,7000);
  const record={title:'已有車險',category:'交通',amount:7000,spent_on:'2025-02-03'};
  const eid=(await api('expenses',{cookie:mom,method:'POST',status:201,body:record})).body.id;
  await pay(policy,{expected:7000,expenseId:eid},409);
  await pay(policy,{expected:7000,expenseId:eid},200,mom);
  assert.equal((await statement(policy)).remaining,0);
  await api('expenses/'+eid,{cookie:mom,method:'PUT',body:{...record,amount:8000},status:409});
  await api('expenses/'+eid,{cookie:mom,method:'DELETE'});assert.equal((await statement(policy)).remaining,7000);
  const payment={...record,category:'貸款',subcategory:'安泰信貸',amount:2300};
  const lid=(await api('expenses',{cookie:mom,method:'POST',body:payment,status:201})).body.id;
  assert.equal((await statement(loan)).remaining,7700);
  await api('expenses/'+lid,{cookie:mom,method:'PUT',body:{...payment,amount:1400}});assert.equal((await statement(loan)).remaining,8600);
  await api('expenses/'+lid,{cookie:mom,method:'DELETE'});assert.equal((await statement(loan)).remaining,10000);
  const purchase={...record,category:'餐飲',payment:'新光媽咪',amount:130};
  for(const spent_on of ['2025-01-10','2025-01-11','2025-02-10','2025-02-11'])await api('expenses',{cookie:mom,method:'POST',body:{...purchase,spent_on},status:201});
  const state=(id,expected,state,status=200,cookie=dad)=>api('finance/'+id+'/card-state',{method:'PATCH',cookie,status,body:{expected,state}});
  await state(card,'active','deleted',409);
  await state(card,'active','inactive',403,kyle);
  await state(card,'active','inactive');
  assert.equal((await api('card-options',{cookie:kyle})).body.find(c=>c.name==='新光媽咪').state,'inactive');
  assert.equal((await statement(card)).total,260);await pay(card,{expected:260});assert.equal((await statement(card)).remaining,0);
  assert.equal((await statements('2025-03')).find(p=>p.id===card).statement.total,130);
  await state(card,'inactive','deleted',409);
  await state(card,'inactive','active',200,mom);
  const febCard=(await statements('2025-02')).find(p=>p.id===card);
  assert.deepEqual(febCard.nextStatement,{from:'2025-02-11',until:'2025-03-10',due:'2025-03-26',total:130,currentMonthTotal:130});
  const paidCard=await statement(card);
  assert.equal(paidCard.paid,260);
  assert.deepEqual(paidCard.items.map(x=>[x.spent_on,x.amount,x.owner]),[['2025-02-10',130,'媽媽'],['2025-01-11',130,'媽媽']]);
  assert.equal(paidCard.items.reduce((sum,x)=>sum+x.amount,0),paidCard.total);
  assert.deepEqual((await statements('2025-03')).find(p=>p.id===card).statement.items.map(x=>x.spent_on),['2025-02-11']);
  const secondCard=(await requestPlan('card',{name:'中信石油',start:'2025-01-21',end:'2025-02-20',due_day:5})).body.id;
  for(const [payment,spent_on,amount] of [
    ['中信石油','2025-02-20',200], // 結帳日當天：3/5 繳款，屬 3 月期
    ['中信石油','2025-02-21',300], // 結帳日後：4/5 繳款，屬 4 月期
    ['中信石油','2025-03-05',400], // 同屬 4 月期，但不屬於 2 月支出
    ['現金','2025-02-25',500] // 非信用卡：不計入
  ])await api('expenses',{cookie:mom,method:'POST',body:{...purchase,payment,spent_on,amount},status:201});
  // Periods follow the payment due date: 中信石油 closes on the 20th, due on the 5th next month.
  const febPlans=await statements('2025-02');
  const febSecond=febPlans.find(p=>p.id===secondCard);
  assert.equal(febSecond.statement,null); // nothing due in February yet
  assert.deepEqual(febSecond.nextStatement,{from:'2025-01-21',until:'2025-02-20',due:'2025-03-05',total:200,currentMonthTotal:200});
  assert.equal(febPlans.filter(p=>p.type==='card').reduce((sum,p)=>sum+(p.nextStatement?.currentMonthTotal||0),0),330);
  // February card spending splits by due month: due Feb 130, due Mar 330, due Apr 300.
  assert.deepEqual(febSecond.laterStatement,{from:'2025-02-21',until:'2025-03-20',due:'2025-04-05',total:700,currentMonthTotal:300});
  assert.equal(febPlans.find(p=>p.id===card).statement.items.filter(x=>x.spent_on.startsWith('2025-02')).reduce((sum,x)=>sum+x.amount,0),130);
  const marPlans=await statements('2025-03');
  assert.equal(marPlans.find(p=>p.id===card).nextStatement.currentMonthTotal,0);
  const marSecond=marPlans.find(p=>p.id===secondCard);
  assert.equal(marSecond.statement.due,'2025-03-05');
  assert.equal(marSecond.statement.total,200);
  assert.deepEqual(marSecond.nextStatement,{from:'2025-02-21',until:'2025-03-20',due:'2025-04-05',total:700,currentMonthTotal:400});
  assert.equal((await statements('2025-01')).find(p=>p.id===card).nextStatement.currentMonthTotal,130);
  // Paying the March-due statement keeps the paid record on its closing month.
  await api('finance/'+secondCard+'/pay',{cookie:dad,method:'POST',body:{month:'2025-03',expected:200}});
  assert.equal((await statements('2025-03')).find(p=>p.id===secondCard).statement.remaining,0);
  console.log('PASS 信用卡依繳款日分期：本期／下期、首頁下期子集、已繳紀錄保留及月份切換');
  const blank={name:'測試卡',start:'2025-01-01',end:'2025-01-31',due_day:16};
  const empty=(await requestPlan('card',blank)).body.id;
  await state(empty,'active','deleted');
  assert(!(await statements('2025-02')).some(p=>p.id===empty));
  assert.equal((await requestPlan('card',blank)).body.id,empty);
  console.log('PASS 信用卡無紀錄刪除、歷史保護、停用繳款、重新啟用及成員權限');
  console.log('PASS 保費年繳閏日、提前部分繳、重送、既有帳款沖銷及刪改，貸款餘額，跨月卡費與權限');
  const t={first_due:'2025-01-31',instalment:8000,cadence:'monthly'};
  const lid2=(await requestPlan('loan',{name:'測試房貸',amount:90000,start:'2025-01-01',end:'2027-12-31',due_day:31,terms:t})).body.id;
  const snap=async()=>(await statements('2025-02')).find(p=>p.id===lid2).statement;
  const loanOp=(name,body,status=200,cookie=dad)=>api('loans/'+lid2+'/'+name,{method:'POST',cookie,body,status});
  assert.equal((await snap()).dues[1].due,'2025-02-28');
  assert((await snap()).dues[0].overdue);
  const auto={...record,title:'測試房貸',category:'其他',amount:3000,operation:'85bf874e-5dfc-4bb5-930b-06c304929155'};
  const aid=(await api('expenses',{method:'POST',body:auto,cookie:dad,status:201})).body.id;
  await api('expenses',{method:'POST',body:auto,cookie:dad,status:201});
  assert.equal((await snap()).dues[1].remaining,5000);
  assert.equal((await snap()).remaining,90000);
  await loanOp('pay',{month:'2025-01',expenseId:aid,principal:2500},409,mom);
  await loanOp('pay',{month:'2025-01',expenseId:aid,principal:2500});
  assert.equal((await snap()).dues[0].remaining,5000);
  assert.equal((await snap()).dues[1].remaining,8000);
  assert.equal((await snap()).remaining,87500);
  const entry={...auto,operation:undefined,loan:{id:lid2,month:'2025-02',principal:2600}};
  const bid=(await api('expenses',{method:'POST',body:entry,cookie:dad,status:201})).body.id;
  assert.equal((await snap()).remaining,84900);
  await api('expenses/'+bid,{method:'PUT',body:{...entry,amount:1000},cookie:dad,status:409});
  assert.equal((await snap()).remaining,84900);
  await loanOp('adjust',{target:83000,expected:84900,note:'銀行對帳'},403,kyle);
  await loanOp('adjust',{target:83000,expected:84900,note:'銀行對帳'});
  await loanOp('edit',{name:'房貸已改名',amount:91000,start:'2025-01-01',end:'2027-12-31',terms:t,expected:83000});
  assert.equal((await snap()).remaining,84000);
  assert.equal((await snap()).payments.length,2);
  await api('expenses/'+bid,{method:'DELETE',cookie:dad});
  assert.equal((await snap()).remaining,86600);
  assert.equal((await snap()).dues[1].remaining,8000);
  await loanOp('state',{action:'delete'},409);await loanOp('state',{action:'archive'});
  assert.equal((await statements('2025-02')).find(p=>p.id===lid2).state,'inactive');
  const unused=(await requestPlan('loan',{name:'未使用貸款',amount:1000,start:'2025-01-01',end:'2025-12-31',due_day:1})).body.id;
  await api('loans/'+unused+'/state',{method:'POST',body:{action:'delete'},cookie:dad});
  const childGroups=(await api('category-period?from=2025-01&to=2025-12',{cookie:kyle})).body;
  const childExpenses=(await api('expenses',{cookie:kyle})).body.filter(x=>x.spent_on.startsWith('2025')&&x.kind!=='income');
  assert.equal(childGroups.reduce((a,x)=>a+x.amount,0),childExpenses.reduce((a,x)=>a+x.amount,0));
  console.log('PASS 同名沖銷、離線重送、跨期補繳、本息拆分、過期與月底、改名、校正、刪除回沖、封存及年度分類權限');
  const code=(await api('recovery-code',{cookie:eason,method:'POST',body:{pin:'4521'}})).body.code;
  await api('reset-pin',{method:'POST',body:{userId:11,code,pin:'7723'}});
  await api('reset-pin',{method:'POST',body:{userId:11,code,pin:'1234'},status:401});
  await api('me',{cookie:eason,status:401});
  const renewed=(await api('auth',{method:'POST',body:{userId:11,pin:'7723'}})).cookie;
  await api('pin',{cookie:renewed,method:'POST',body:{oldPin:'7723',newPin:'9931'}});
  await api('me',{cookie:renewed,status:401});
  console.log('PASS 一次性 PIN 復原與舊登入撤銷');
  await api('backup',{cookie:kyle,status:403});
  await api('expenses',{cookie:kyle,method:'POST',body:{...sample,user_id:11},status:409});
  await api('expenses',{cookie:kyle,headers:{'X-Ledger-Member':'11'},status:409});
  const report=(await api('backup',{cookie:dad})).body;
  assert.equal(report.allowances.length,1);
  assert.equal(report.recurrences.length,1);
  assert(!JSON.stringify(report).includes('pin_hash'));
  execFileSync(process.execPath,['scripts/backup.js',original,restored],{stdio:'inherit'});
  const sql=path.join(temp,'d1-data.sql');
  execFileSync('python3',['scripts/export-d1.py',restored,sql]);
  const imported=new Database(':memory:');
  imported.exec(require('node:fs').readFileSync(sql,'utf8'));
  assert.equal(imported.prepare('SELECT count(*) AS n FROM expenses').get().n,report.expenses.length);
  assert.equal(imported.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
  assert.equal(imported.prepare('SELECT pin_hash FROM users WHERE id=4').get().pin_hash,originalHash);
  assert.equal(imported.prepare('SELECT receipt FROM expenses WHERE id=?').get(created[0]).receipt,sample.receipt);
  imported.close();
  console.log('PASS D1 匯入用 SQL 本地 SQLite 回讀，PIN 雜湊與收據保留、舊登入排除');
  await stop();
  await start(restored);
  const recoveredDad=(await api('auth',{method:'POST',body:{userId:4,pin:'4521'}})).cookie;
  const copy=(await api('backup',{cookie:recoveredDad})).body;
  assert.deepEqual(copy,report);
  await api('auth',{method:'POST',body:{userId:11,pin:'9931'}});
  console.log('PASS 線上完整 SQLite 快照、獨立 DB_PATH 還原、PIN／歷史／設定相符');
  for(let i=0;i<13;i++)await api('auth',{method:'POST',body:{userId:4,pin:'9999'},status:401});
  await api('auth',{method:'POST',body:{userId:4,pin:'4521'},status:429});
  console.log('PASS 暴力登入限流');
  await stop();
  const prod=path.join(temp,'production-profile.sqlite');
  await start(prod,{NODE_ENV:'production',LEDGER_ALLOW_INIT:'yes',LEDGER_SETUP_CODE:'test-isolated-setup-code-3198'});
  await api('auth',{method:'POST',body:{userId:1,pin:'9283'},status:403});
  const host='localhost:'+port;
  const response=await fetch('http://localhost:'+port+'/api/auth',{
    method:'POST',headers:{'content-type':'application/json','x-forwarded-proto':'https',
      'host':host,'origin':'https://'+host},
    body:JSON.stringify({userId:1,pin:'9283',setupCode:'test-isolated-setup-code-3198'})
  });
  assert.equal(response.status,200,await response.text());
  const token=response.headers.get('set-cookie');
  for(const attribute of ['HttpOnly','Secure','SameSite=Lax'])assert(token.includes(attribute));
  console.log('PASS 正式模式初始設定碼與安全 Cookie');
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(async()=>{await stop();rmSync(temp,{recursive:true,force:true})});

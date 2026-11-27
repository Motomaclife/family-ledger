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

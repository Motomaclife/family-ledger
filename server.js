'use strict';
const express=require('express'),Database=require('./database'),bcrypt=require('bcryptjs'),crypto=require('crypto'),cookieParser=require('cookie-parser'),helmet=require('helmet'),rateLimit=require('express-rate-limit'),path=require('path');
const app=express();
const fs=require('node:fs');
const dbPath=process.env.DB_PATH||path.join(__dirname,'ledger.sqlite');
if(process.env.NODE_ENV==='production' && (!process.env.DB_PATH || !path.isAbsolute(dbPath) ||
    (!fs.existsSync(dbPath) && process.env.LEDGER_ALLOW_INIT!=='yes'))) {
  throw Error('Production DB_PATH must point to the existing absolute database path. For a new isolated database only, set LEDGER_ALLOW_INIT=yes.');
}
const db=new Database(dbPath);
db.pragma('journal_mode = WAL');db.pragma('foreign_keys = ON');db.pragma('busy_timeout = 5000');
db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL,pin_hash TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),expires_at INTEGER NOT NULL);CREATE TABLE IF NOT EXISTS expenses(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),title TEXT NOT NULL,category TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),spent_on TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);`);
for(const name of ['爸爸','媽媽','Eason','Kyle'])db.prepare('INSERT OR IGNORE INTO users(name) VALUES (?)').run(name);
app.use('/api',(req,res,next)=>{
  res.set('Cache-Control','no-store');
  if (!['GET','HEAD'].includes(req.method) && (req.get('Sec-Fetch-Site') === 'cross-site' ||
      (req.get('Origin') && req.get('Origin') !== req.protocol+'://'+req.get('Host'))))
    return res.status(403).json({error:'跨網站操作已拒絕'});
  next();
});app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'"],connectSrc:["'self'"],imgSrc:["'self'","data:","blob:"]}}}));app.use(express.json({limit:'850kb'}));app.use(cookieParser());app.use(express.static(path.join(__dirname,'public')));
app.set('trust proxy',process.env.NODE_ENV==='production'?1:false);
const authLimit=rateLimit({windowMs:15*60*1000,limit:15,standardHeaders:'draft-7',legacyHeaders:false,message:{error:'嘗試次數過多，請稍後再試'}});
function hash(t){return crypto.createHash('sha256').update(t).digest('hex')};function validPin(pin){return typeof pin==='string'&&/^\d{4,8}$/.test(pin)};
function session(req,res,next){const token=req.cookies.ledger_session;if(!token)return res.status(401).json({error:'請先登入'});const s=db.prepare('SELECT u.id,u.name FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').get(hash(token),Date.now());if(!s)return res.status(401).json({error:'登入已過期'});const member=req.get('X-Ledger-Member');if(member && member!==String(s.id))return res.status(409).json({error:'登入身分已切換，請重新整理'});req.user=s;next()}
function setSession(res,id){const token=crypto.randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hash(token),id,Date.now()+30*86400000);res.cookie('ledger_session',token,{httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production',maxAge:30*86400000,path:'/'});}
app.get('/api/users',(req,res)=>res.json(db.prepare('SELECT id,name,pin_hash IS NOT NULL AS registered FROM users ORDER BY id').all()));
app.post('/api/auth',authLimit,(req,res)=>{const {userId,pin}=req.body||{};if(!Number.isInteger(userId)||!validPin(pin))return res.status(400).json({error:'請輸入 4 至 8 位數 PIN'});const u=db.prepare('SELECT * FROM users WHERE id=?').get(userId);if(!u)return res.status(404).json({error:'找不到成員'});if(u.pin_hash){if(!bcrypt.compareSync(pin,u.pin_hash))return res.status(401).json({error:'PIN 錯誤'});}else{if(process.env.NODE_ENV==='production' && !secretMatches(req.body.setupCode,process.env.LEDGER_SETUP_CODE))return res.status(403).json({error:'首次設定需要管理者提供的設定碼'});const result=db.prepare('UPDATE users SET pin_hash=? WHERE id=? AND pin_hash IS NULL').run(bcrypt.hashSync(pin,12),userId);if(!result.changes)return res.status(409).json({error:'此帳號已設定 PIN，請重新登入'});}setSession(res,u.id);res.json({id:u.id,name:u.name})});
app.get('/api/me',session,(req,res)=>res.json(req.user));app.post('/api/logout',session,(req,res)=>{db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(req.cookies.ledger_session));res.clearCookie('ledger_session',{path:'/'});res.json({ok:true})});
function isParent(u){return ['爸爸','媽媽'].includes(u.name)}
app.get('/api/category-period',session,(req,res)=>{
  const {from,to}=req.query;
  if(!validMonth(from)||!validMonth(to)||to<from||to.slice(0,4)!==from.slice(0,4))return res.status(400).json({error:'期間錯誤'});
  const args=[from+'-01',to+'-31'],scope=isParent(req.user)?'':'AND user_id=?';
  if(scope)args.push(req.user.id);
  res.json(db.prepare(`SELECT substr(spent_on,1,7) period,category,SUM(amount) amount FROM expenses
    WHERE spent_on BETWEEN ? AND ? AND kind='expense' ${scope} GROUP BY period,category`).all(...args));
});
app.get('/api/report-year',session,(req,res)=>{
  const year=req.query.year;
  if(typeof year!=='string'||!/^\d{4}$/.test(year))return res.status(400).json({error:'年份錯誤'});
  const args=[year+'-01-01',year+'-12-31'];
  const scope=isParent(req.user)?'':' AND user_id=?';
  if(scope)args.push(req.user.id);
  res.json(db.prepare(`SELECT substr(spent_on,1,7) AS period,kind,SUM(amount) AS amount
    FROM expenses WHERE spent_on BETWEEN ? AND ? ${scope} GROUP BY period,kind`).all(...args));
});
app.get('/api/expenses',session,(req,res)=>{const month=req.query.month;if(month&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return res.status(400).json({error:'月份格式錯誤'});const clauses=[],args=[];if(month){clauses.push('spent_on>=? AND spent_on<=?');args.push(month+'-01',month+'-31')}if(!isParent(req.user)){clauses.push('e.user_id=?');args.push(req.user.id)}res.json(db.prepare('SELECT e.id,e.user_id,e.title,e.category,e.amount,e.spent_on,e.note,e.created_at,e.updated_at,e.kind,e.subcategory,e.payment,e.beneficiary,e.receipt,u.name AS owner FROM expenses e JOIN users u ON e.user_id=u.id '+(clauses.length?'WHERE '+clauses.join(' AND '):'')+' ORDER BY spent_on DESC,e.id DESC').all(...args))});
function clean(body){const {title,category,amount,spent_on,note=''}=body||{};if(typeof title!=='string'||!title.trim()||title.length>100||typeof category!=='string'||!category.trim()||category.length>50||!Number.isSafeInteger(amount)||amount<1||amount>100000000||typeof spent_on!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(spent_on)||!validDate(spent_on)||typeof note!=='string'||note.length>500)return null;return {title:title.trim(),category:category.trim(),amount,spent_on,note:note.trim(),kind:body.kind==='income'?'income':'expense',...Object.fromEntries(['subcategory','payment','beneficiary'].map(k=>[k,String(body[k]||'').slice(0,50)]))}}
function applyLoanInput(id,req,x){
  const a=req.body.loan;if(a==null)return;
  const fail=()=>{throw Object.assign(Error('請核對貸款期別與本金'),{status:409})};
  if(!isParent(req.user)||!Number.isSafeInteger(a.id)||!validMonth(a.month)||x.kind!=='expense'||
    (a.principal!==null&&(!Number.isInteger(a.principal)||a.principal<0||a.principal>x.amount)))fail();
  const p=db.prepare("SELECT p.*,t.first_due,t.cadence AS cycle FROM plans p JOIN loan_terms t ON t.plan_id=p.id WHERE p.type='loan' AND p.id=?").get(a.id);
  const linked=db.prepare('SELECT plan_id FROM loan_payments WHERE expense_id=?').get(id);
  if(!p||p.state!=='active'||(linked&&linked.plan_id!==p.id)||db.prepare('SELECT 1 FROM policy_payments WHERE expense_id=?').get(id))fail();
  if(a.month!==x.spent_on.slice(0,7)&&(a.month<p.first_due.slice(0,7)||a.month>p.end.slice(0,7)||(p.cycle==='yearly'&&a.month.slice(5)!==p.first_due.slice(5,7))))fail();
  db.prepare('INSERT OR REPLACE INTO loan_payments(expense_id,plan_id,period,principal,manual) VALUES(?,?,?,?,?)').run(id,p.id,a.month,a.principal,Number(a.month!==x.spent_on.slice(0,7)));
}
app.post('/api/expenses',session,(req,res)=>{const x=clean(req.body);if(!x)return res.status(400).json({error:'資料格式不正確'});const operation=req.body.operation;
if(req.body.user_id!=null && req.body.user_id!==req.user.id)return res.status(409).json({error:'請切回原成員再同步'});
if(operation!=null && !/^[a-f0-9-]{36}$/.test(operation))return res.status(400).json({error:'操作識別碼錯誤'});
if(!validReceipt(req.body.receipt))return res.status(400).json({error:'收據格式錯誤或超過大小限制'});
const id=db.transaction(()=>{
  const previous=operation&&db.prepare('SELECT expense_id FROM operations WHERE user_id=? AND operation=?').get(req.user.id,operation);
  if(previous)return previous.expense_id;
  const id=insertExpense(req.user.id,x,req.body.receipt||null);
  applyLoanInput(id,req,x);
  if(operation)db.prepare('INSERT INTO operations VALUES(?,?,?)').run(req.user.id,operation,id);
  return id;
})();
res.status(201).json({id})});
app.put('/api/expenses/:id',session,(req,res)=>{const x=clean(req.body);if(!x)return res.status(400).json({error:'資料格式不正確'});if(!validReceipt(req.body.receipt))return res.status(400).json({error:'收據格式錯誤'});
const r=db.transaction(()=>{const updated=db.prepare('UPDATE expenses SET receipt=CASE WHEN ? THEN ? ELSE receipt END,title=?,category=?,amount=?,spent_on=?,note=?,kind=?,subcategory=?,payment=?,beneficiary=COALESCE(?,beneficiary),updated_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=?').run(Number(Object.hasOwn(req.body,'receipt')),req.body.receipt||null,x.title,x.category,x.amount,x.spent_on,x.note,x.kind,x.subcategory,x.payment,req.body.beneficiary==null?null:x.beneficiary,req.params.id,req.user.id);if(updated.changes)applyLoanInput(req.params.id,req,x);return updated})();if(!r.changes)return res.status(404).json({error:'找不到自己的紀錄'});res.json({ok:true})});
app.delete('/api/expenses/:id',session,(req,res)=>{const r=db.prepare('DELETE FROM expenses WHERE id=? AND user_id=?').run(req.params.id,req.user.id);if(!r.changes)return res.status(404).json({error:'找不到自己的紀錄'});res.json({ok:true})});
app.get('/api/categories',session,(req,res)=>res.json((isParent(req.user)?db.prepare('SELECT DISTINCT category FROM expenses ORDER BY category').all():db.prepare('SELECT DISTINCT category FROM expenses WHERE user_id=? ORDER BY category').all(req.user.id)).map(x=>x.category)));
db.exec('CREATE TABLE IF NOT EXISTS budgets(scope TEXT NOT NULL,month TEXT NOT NULL,amount INTEGER NOT NULL,PRIMARY KEY(scope,month))');
function budgetScope(u,scope){return isParent(u)&&scope!=='personal'?'family':'user:'+u.id}function validMonth(m){return typeof m==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(m)}
app.get('/api/budget',session,(req,res)=>{if(!validMonth(req.query.month))return res.status(400).json({error:'月份錯誤'});res.json(db.prepare('SELECT amount FROM budgets WHERE scope=? AND month=?').get(budgetScope(req.user,req.query.scope),req.query.month)||{amount:0})});
app.put('/api/budget',session,(req,res)=>{let {month,amount}=req.body||{};if(!validMonth(month)||!Number.isSafeInteger(amount)||amount<0||amount>100000000)return res.status(400).json({error:'預算格式錯誤'});db.prepare('INSERT INTO budgets(scope,month,amount) VALUES(?,?,?) ON CONFLICT(scope,month) DO UPDATE SET amount=excluded.amount').run(budgetScope(req.user,req.body.scope),month,amount);res.json({ok:true})});
// Additive migration; existing PINs, sessions and expense rows remain intact.
for(const [name,def] of Object.entries({kind:"TEXT NOT NULL DEFAULT 'expense'",subcategory:"TEXT NOT NULL DEFAULT ''",payment:"TEXT NOT NULL DEFAULT '現金'",beneficiary:"TEXT NOT NULL DEFAULT '個人'",need:"TEXT NOT NULL DEFAULT ''",receipt:'TEXT'}))if(!db.prepare('PRAGMA table_info(expenses)').all().some(c=>c.name===name))db.exec(`ALTER TABLE expenses ADD COLUMN ${name} ${def}`);
db.exec(`CREATE TABLE IF NOT EXISTS preferences(user_id INTEGER NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(user_id,key));`);
app.get('/api/preferences',session,(req,res)=>res.json(Object.fromEntries(db.prepare('SELECT key,value FROM preferences WHERE user_id=?').all(req.user.id).map(x=>[x.key,x.key==='favorites'?JSON.parse(x.value).map(withoutNeed):JSON.parse(x.value)]))));
app.put('/api/preferences/:key',session,(req,res)=>{const key=req.params.key;if(!['categoryEdits','categories','favorites','goals','noSpend','rules','categoryBudgets','reminders','customCategories','pinnedCategories','theme'].includes(key))return res.status(400).json({error:'不支援設定'});const value=JSON.stringify(req.body.value);if(!value||value.length>(key==='categoryEdits'?450000:15000)||!validPreference(key,req.body.value))return res.status(400).json({error:'設定過大'});db.prepare('INSERT INTO preferences VALUES(?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value').run(req.user.id,key,value);res.json({ok:true})});
app.post('/api/pin',session,authLimit,(req,res)=>{const {oldPin,newPin}=req.body||{};if(!validPin(oldPin)||!validPin(newPin))return res.status(400).json({error:'PIN 格式錯誤'});const u=db.prepare('SELECT pin_hash FROM users WHERE id=?').get(req.user.id);if(!bcrypt.compareSync(oldPin,u.pin_hash))return res.status(401).json({error:'原 PIN 錯誤'});db.transaction(()=>{db.prepare('UPDATE users SET pin_hash=? WHERE id=?').run(bcrypt.hashSync(newPin,12),req.user.id);db.prepare('DELETE FROM sessions WHERE user_id=?').run(req.user.id)})();setSession(res,req.user.id);res.json({ok:true})});
app.get('/api/backup',session,(req,res)=>{if(!isParent(req.user))return res.sendStatus(403);res.json({version:7,loanTerms:db.prepare('SELECT * FROM loan_terms').all(),loanPayments:db.prepare('SELECT * FROM loan_payments').all(),loanAdjustments:db.prepare('SELECT * FROM loan_adjustments').all(),plans:db.prepare('SELECT * FROM plans').all(),policyPayments:db.prepare('SELECT * FROM policy_payments').all(),cardStatements:db.prepare('SELECT * FROM card_statements').all(),members:db.prepare('SELECT id,name FROM users ORDER BY id').all(),allowances:db.prepare('SELECT * FROM allowances').all(),recurrences:db.prepare('SELECT * FROM recurrences').all().map(r=>({...r,entry:JSON.stringify(withoutNeed(JSON.parse(r.entry)))})),expenses:db.prepare('SELECT * FROM expenses').all().map(withoutNeed),budgets:db.prepare('SELECT * FROM budgets').all(),preferences:db.prepare('SELECT * FROM preferences').all().map(r=>r.key==='favorites'?{...r,value:JSON.stringify(JSON.parse(r.value).map(withoutNeed))}:r)})});
// Parent-managed allowance, scoped by child and month.
db.exec(`CREATE TABLE IF NOT EXISTS allowances(user_id INTEGER NOT NULL REFERENCES users(id),month TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>=0),PRIMARY KEY(user_id,month));`);
app.get('/api/allowances',session,(req,res)=>{if(!validMonth(req.query.month))return res.status(400).json({error:'月份錯誤'});res.json(isParent(req.user)?db.prepare('SELECT a.*,u.name FROM allowances a JOIN users u ON u.id=a.user_id WHERE month=?').all(req.query.month):db.prepare('SELECT * FROM allowances WHERE month=? AND user_id=?').all(req.query.month,req.user.id))});
app.put('/api/allowances',session,(req,res)=>{if(!isParent(req.user))return res.status(403).json({error:'僅父母可設定'});const {userId,month,amount}=req.body||{};if(!validMonth(month)||!Number.isSafeInteger(amount)||amount<0||amount>100000000||!db.prepare("SELECT id FROM users WHERE id=? AND name IN ('Eason','Kyle')").get(userId))return res.status(400).json({error:'資料錯誤'});db.prepare('INSERT INTO allowances VALUES(?,?,?) ON CONFLICT(user_id,month) DO UPDATE SET amount=excluded.amount').run(userId,month,amount);res.json({ok:true})});
function withoutNeed(row){const {need,...rest}=row;return rest}
function validPreference(key,value){
  const shortText=x=>typeof x==='string'&&x.trim().length>0&&x.length<=100;
  const money=x=>Number.isSafeInteger(x)&&x>=0&&x<=100000000;
  const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  if(key==='categoryEdits')return object(value)&&Object.keys(value).length<=150&&Object.entries(value).every(([name,c])=>shortText(name)&&name.length<=50&&!['__proto__','constructor','prototype'].includes(name)&&object(c)&&typeof c.hidden==='boolean'&&typeof c.icon==='string'&&(c.icon.length<=12||(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(c.icon)&&c.icon.length<=25000))&&Array.isArray(c.children)&&c.children.length<=100&&c.children.every(x=>shortText(x)&&x.length<=50));
  if(key==='rules')return false;
  if(key==='categories'||key==='pinnedCategories')return Array.isArray(value)&&value.every(shortText);
  if(key==='noSpend')return Array.isArray(value)&&value.every(validDate);
  if(key==='reminders')return Array.isArray(value)&&value.every(x=>object(x)&&shortText(x.title)&&validDate(x.date));
  if(key==='goals')return object(value)&&shortText(value.title)&&money(value.target)&&value.target>0&&money(value.saved);
  if(key==='categoryBudgets')return object(value)&&Object.entries(value).every(([name,amount])=>
    shortText(name)&&(money(amount)||(validMonth(name)&&object(amount)&&Object.entries(amount).every(([category,limit])=>shortText(category)&&money(limit)))));
  if(key==='customCategories')return object(value)&&Object.entries(value).every(([name,config])=>
    shortText(name)&&object(config)&&shortText(config.icon)&&Array.isArray(config.children)&&config.children.every(shortText));
  if(key==='favorites')return Array.isArray(value)&&value.length<=30&&value.every(x=>object(x)&&
    !!clean({...x,amount:Number(x.amount),spent_on:'2000-01-01'}));
  if(key==='theme')return object(value)&&['蜜桃','灰灰','金幣'].includes(value.selected)&&
    Array.isArray(value.unlocked)&&value.unlocked.every(x=>['蜜桃','灰灰','金幣'].includes(x));
  return false;
}
function validDate(date){
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||date.startsWith('0000'))return false;
  const timestamp=Date.parse(date);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0,10)===date;
}
function secretMatches(a,b){
  return typeof a==='string' && typeof b==='string' && b.length>=20 &&
    crypto.timingSafeEqual(Buffer.from(hash(a)),Buffer.from(hash(b)));
}
function validReceipt(data){
  return data==null || (typeof data==='string' && data.length<=800000 &&
    /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(data));
}
function insertExpense(user,x,receipt=null){
  return db.prepare(`INSERT INTO expenses(user_id,title,category,amount,spent_on,note,kind,
    subcategory,payment,beneficiary,need,receipt) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    user,x.title,x.category,x.amount,x.spent_on,x.note,x.kind,x.subcategory,
    x.payment,x.beneficiary,'',receipt).lastInsertRowid;
}
db.exec(`CREATE INDEX IF NOT EXISTS expenses_date ON expenses(spent_on);
CREATE INDEX IF NOT EXISTS expenses_owner_date ON expenses(user_id,spent_on);
CREATE TABLE IF NOT EXISTS operations(user_id INTEGER NOT NULL REFERENCES users(id),
  operation TEXT NOT NULL, expense_id INTEGER NOT NULL, PRIMARY KEY(user_id,operation));
CREATE TABLE IF NOT EXISTS recurrences(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),
  next_date TEXT NOT NULL, cadence TEXT NOT NULL, anchor_day INTEGER NOT NULL, entry TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS recovery(user_id INTEGER PRIMARY KEY REFERENCES users(id), code_hash TEXT NOT NULL);`);
app.post('/api/recovery-code',session,authLimit,(req,res)=>{
  const {pin}=req.body||{};
  const user=db.prepare('SELECT pin_hash FROM users WHERE id=?').get(req.user.id);
  if(!validPin(pin)||!bcrypt.compareSync(pin,user.pin_hash))return res.status(401).json({error:'PIN 錯誤'});
  const code=crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT OR REPLACE INTO recovery VALUES(?,?)').run(req.user.id,hash(code));
  res.json({code});
});
app.post('/api/reset-pin',authLimit,(req,res)=>{
  const {userId,code,pin}=req.body||{};
  if(!Number.isInteger(userId)||!validPin(pin)||typeof code!=='string'||!/^[a-f0-9]{48}$/.test(code))
    return res.status(400).json({error:'重設資料格式錯誤'});
  const result=db.transaction(()=>{
    if(!db.prepare('DELETE FROM recovery WHERE user_id=? AND code_hash=?').run(userId,hash(code)).changes)return false;
    db.prepare('UPDATE users SET pin_hash=? WHERE id=?').run(bcrypt.hashSync(pin,12),userId);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
    return true;
  })();
  if(!result)return res.status(401).json({error:'復原碼無效'});
  res.json({ok:true});
});
app.get('/api/recurrences',session,(req,res)=>res.json(
  db.prepare('SELECT * FROM recurrences WHERE user_id=? ORDER BY next_date,id').all(req.user.id)
    .map(x=>({...x,entry:withoutNeed(JSON.parse(x.entry))}))));
app.post('/api/recurrences',session,(req,res)=>{
  const x=clean(req.body);
  const cadence=req.body?.cadence;
  if(!x||!['weekly','monthly'].includes(cadence))return res.status(400).json({error:'週期資料錯誤'});
  if(db.prepare('SELECT count(*) AS n FROM recurrences WHERE user_id=?').get(req.user.id).n>=50)
    return res.status(409).json({error:'每位成員最多 50 個週期項目'});
  const id=db.prepare('INSERT INTO recurrences(user_id,next_date,cadence,anchor_day,entry) VALUES(?,?,?,?,?)')
    .run(req.user.id,x.spent_on,cadence,Number(x.spent_on.slice(-2)),JSON.stringify(x)).lastInsertRowid;
  processRecurrences();
  res.status(201).json({id});
});
app.delete('/api/recurrences/:id',session,(req,res)=>{
  const removed=db.prepare('DELETE FROM recurrences WHERE id=? AND user_id=?').run(req.params.id,req.user.id);
  res.status(removed.changes?200:404).json(removed.changes?{ok:true}:{error:'找不到自己的週期項目'});
});
function nextOccurrence(date,cadence,anchor){
  const d=new Date(date+'T00:00:00Z');
  if(cadence==='weekly')d.setUTCDate(d.getUTCDate()+7);
  else {
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth()+1);
    const last=new Date(d);
    last.setUTCMonth(last.getUTCMonth()+1,0);
    d.setUTCDate(Math.min(anchor,last.getUTCDate()));
  }
  return d.toISOString().slice(0,10);
}
const processRecurrences=db.transaction(()=>{
  const now=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  for(const rule of db.prepare('SELECT * FROM recurrences WHERE next_date<=?').all(now)){
    let date=rule.next_date;
    const entry=JSON.parse(rule.entry);
    for(let count=0;date<=now && count<120;count++){
      insertExpense(rule.user_id,{...entry,spent_on:date});
      date=nextOccurrence(date,rule.cadence,rule.anchor_day);
    }
    db.prepare('UPDATE recurrences SET next_date=? WHERE id=?').run(date,rule.id);
  }
});
require('./finance')(app,db,session,isParent,validDate,validMonth,insertExpense);
processRecurrences();
setInterval(()=>{try{processRecurrences()}catch(error){console.error('Recurring entries:',error.message)}},60000).unref();
app.use((err,req,res,next)=>{if(err.status===409)return res.status(409).json({error:err.message});if(err.message.includes('policy_allocation'))return res.status(409).json({error:'金額超過保費餘額或分類不符'});if(err.status===413||err.status===400)return res.status(err.status).json({error:'請檢查輸入格式或縮小收據照片'});console.error(err.message);res.status(500).json({error:'伺服器錯誤'})});const port=Number(process.env.PORT||3000);app.listen(port,()=>console.log(`Family ledger running on http://localhost:${port}`));

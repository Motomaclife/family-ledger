'use strict';

module.exports = function installFinance(app, db, session, isParent, validDate, validMonth, insertExpense) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS plans(
      id INTEGER PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, start TEXT NOT NULL,
      end TEXT NOT NULL, amount INTEGER NOT NULL, cadence TEXT NOT NULL, due_day INTEGER NOT NULL,
      UNIQUE(type,name)
    );
    CREATE TABLE IF NOT EXISTS policy_payments(
      expense_id INTEGER PRIMARY KEY REFERENCES expenses(id) ON DELETE CASCADE,
      plan_id INTEGER NOT NULL REFERENCES plans(id), period TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS card_statements(
      plan_id INTEGER NOT NULL REFERENCES plans(id), period TEXT NOT NULL, paid INTEGER NOT NULL,
      PRIMARY KEY(plan_id,period)
    );
  `);
  if(!db.prepare('PRAGMA table_info(plans)').all().some(c=>c.name==='state')){
    db.exec("ALTER TABLE plans ADD COLUMN state TEXT NOT NULL DEFAULT 'active'");
  }
  const guard = (req,res,next) => isParent(req.user) ? next() : res.status(403).json({error:'限家長管理'});
  const loans=require('./loans')(app,db,session,guard,validDate,validMonth,insertExpense);
  function monthDate(month, day, offset=0) {
    const [y,m]=month.split('-').map(Number);
    const last=new Date(Date.UTC(y,m+offset,0));
    last.setUTCDate(Math.min(day,last.getUTCDate()));
    return last.toISOString().slice(0,10);
  }
  function statement(p,month) {
    const anniversary=p.cadence==='yearly';
    const due=monthDate(month,p.due_day);
    if(p.type==='insurance'){
      if(due<p.start || (p.end && due>p.end) || (anniversary && month.slice(5)!==p.start.slice(5,7)))return null;
      const paid=db.prepare('SELECT COALESCE(SUM(e.amount),0) n FROM policy_payments a JOIN expenses e ON e.id=a.expense_id WHERE plan_id=? AND period=?').get(p.id,month).n;
      return {due,total:p.amount,paid,remaining:p.amount-paid};
    }
    if(p.type==='loan')return loans.summary(p,month);
    // A statement belongs to the month its payment due date falls in;
    // the closing date only decides which purchases it contains.
    const close=Number(p.end.slice(-2));
    let closingMonth=null,until=null,dueDate=null;
    for(const offset of [-1,0]){
      const candidate=monthDate(month,1,offset).slice(0,7);
      const candidateUntil=monthDate(candidate,close);
      let candidateDue=monthDate(candidate,p.due_day);
      if(candidateDue<candidateUntil)candidateDue=monthDate(candidate,p.due_day,1);
      if(candidateDue.slice(0,7)===month){closingMonth=candidate;until=candidateUntil;dueDate=candidateDue;break}
    }
    if(!closingMonth||until<p.end)return null;
    const previous=monthDate(closingMonth,close,-1);
    const since=new Date(previous+'T00:00:00Z');since.setUTCDate(since.getUTCDate()+1);
    const from=closingMonth===p.end.slice(0,7)?p.start:since.toISOString().slice(0,10);
    const items=db.prepare(`
      SELECT e.id,e.spent_on,e.title,e.amount,e.category,e.subcategory,u.name AS owner
      FROM expenses e JOIN users u ON u.id=e.user_id
      WHERE e.spent_on BETWEEN ? AND ? AND e.kind='expense'
        AND ((e.category='信用卡' AND e.subcategory=?)
          OR ((e.category!='信用卡' OR e.subcategory='') AND e.payment=?))
      ORDER BY e.spent_on DESC,e.id DESC
    `).all(from,until,p.name,p.name);
    const total=items.reduce((sum,item)=>sum+item.amount,0);
    // Paid records stay keyed by closing month so history survives regrouping.
    const paid=db.prepare('SELECT paid FROM card_statements WHERE plan_id=? AND period=?').get(p.id,closingMonth)?.paid||0;
    return {from,until,items,period:closingMonth,due:dueDate,total,paid,remaining:total-paid};
  }
  app.get('/api/card-options',session,(req,res)=>{
    res.json(db.prepare("SELECT name,state FROM plans WHERE type='card' ORDER BY id").all());
  });
  function hasHistory(p){
    return !!(db.prepare('SELECT 1 FROM card_statements WHERE plan_id=? LIMIT 1').get(p.id) ||
      db.prepare("SELECT 1 FROM expenses WHERE payment=? OR (category='信用卡' AND subcategory=?) LIMIT 1").get(p.name,p.name));
  }
  app.patch('/api/finance/:id/card-state',session,guard,(req,res)=>{
    const {state,expected}=req.body;
    if(!['active','inactive','deleted'].includes(state)||!['active','inactive'].includes(expected))
      return res.status(400).json({error:'卡片狀態錯誤'});
    const error=db.transaction(()=>{
      const p=db.prepare("SELECT * FROM plans WHERE id=? AND type='card'").get(req.params.id);
      if(!p||p.state!==expected)return '卡片狀態已變更，請重新整理';
      if(state==='deleted'&&hasHistory(p))return '這張卡已有消費或繳款紀錄，可使用停用功能';
      db.prepare('UPDATE plans SET state=? WHERE id=?').run(state,p.id);
    })();
    res.status(error?409:200).json(error?{error}:{ok:true});
  });
  app.get('/api/finance',session,guard,(req,res)=>{
    if(!validMonth(req.query.month))return res.status(400).json({error:'月份錯誤'});
    const month=req.query.month;
    const nextMonth=monthDate(month,1,1).slice(0,7);
    const plans=db.prepare("SELECT * FROM plans WHERE state!='deleted' ORDER BY type,id").all();
    res.json(plans.map(p=>{
      const result={...p,statement:statement(p,month),canDelete:p.type==='card'&&!hasHistory(p)};
      if(p.type==='card'){
        const summarize=s=>s && {from:s.from,until:s.until,due:s.due,total:s.total,currentMonthTotal:s.items.filter(item=>item.spent_on.startsWith(month)).reduce((sum,item)=>sum+item.amount,0)};
        result.nextStatement=summarize(statement(p,nextMonth));
        result.laterStatement=summarize(statement(p,monthDate(month,1,2).slice(0,7)));
      }
      return result;
    }));
  });
  app.post('/api/finance',session,guard,(req,res)=>{
    const {type,name,start,end='',amount=0,cadence='monthly',due_day}=req.body;
    if(!['loan','card','insurance'].includes(type)||typeof name!=='string'||!name.trim()||name.length>50||
      !validDate(start)||((end||type!=='insurance')&&(!validDate(end)||end<start))||
      !Number.isSafeInteger(amount)||amount<(type==='card'?0:1)||amount>100000000||
      !['monthly','yearly'].includes(cadence)||!Number.isInteger(due_day)||due_day<1||due_day>31||
      (type==='insurance'&&due_day!==Number(start.slice(-2)))||
      (type==='card'&&end>monthDate(start.slice(0,7),31,1)))return res.status(400).json({error:'請檢查金額與起訖日期'});
    if(type==='loan'&&!loans.validTerms(req.body.terms,start,end))return res.status(400).json({error:'期款設定錯誤'});
    const row=db.transaction(()=>{const result=db.prepare("INSERT INTO plans(type,name,start,end,amount,cadence,due_day) VALUES(?,?,?,?,?,?,?) ON CONFLICT(type,name) DO UPDATE SET start=excluded.start,end=excluded.end,due_day=excluded.due_day,state='active' WHERE plans.state='deleted'").run(type,name.trim(),start,end,amount,cadence,due_day);
    if(result.changes&&type==='loan'){
      loans.saveTerms(result.lastInsertRowid,req.body.terms);
      loans.attachExisting({id:result.lastInsertRowid,name:name.trim(),start,end},req.body.terms);
    }
    return result})();
    if(!row.changes)return res.status(409).json({error:'同名項目已存在'});
    res.status(201).json(db.prepare('SELECT id FROM plans WHERE type=? AND name=?').get(type,name.trim()));
  });
  app.post('/api/finance/:id/pay',session,guard,(req,res)=>{
    const {month,amount,date,expenseId,expected}=req.body;
    const p=db.prepare('SELECT * FROM plans WHERE id=?').get(req.params.id);
    if(!p||p.state==='deleted'||!validMonth(month)||p.type==='loan')return res.status(400).json({error:'期別錯誤'});
    const result=db.transaction(()=>{
      const s=statement(p,month);
      if(!s||expected!==s.remaining||s.remaining<=0)return '本期金額已更新，請重新整理';
      if(p.type==='card'){
        db.prepare('INSERT OR REPLACE INTO card_statements VALUES(?,?,?)').run(p.id,s.period||month,s.total);
        return;
      }
      let id=expenseId;
      if(expenseId){
        const e=db.prepare("SELECT amount FROM expenses WHERE id=? AND user_id=? AND kind='expense' AND category IN ('保險','交通')").get(id,req.user.id);
        if(!e||e.amount>s.remaining||db.prepare('SELECT 1 FROM loan_payments WHERE expense_id=?').get(id)||db.prepare('SELECT 1 FROM policy_payments WHERE expense_id=?').get(id))return '紀錄無法沖銷';
      }else{
        if(!validDate(date)||!Number.isSafeInteger(amount)||amount<1||amount>s.remaining)return '付款日期或金額錯誤';
        id=insertExpense(req.user.id,{title:p.name,category:'保險',subcategory:p.name,spent_on:date,amount,kind:'expense',payment:'轉帳',note:'',need:'',beneficiary:''});
      }
      db.prepare('INSERT INTO policy_payments VALUES(?,?,?)').run(id,p.id,month);
    })();
    res.status(result?409:200).json(result?{error:result}:{ok:true});
  });
  // Linked receipts follow expense edits and deletions. Reject edits that invalidate an allocation.
  db.exec(`CREATE TRIGGER IF NOT EXISTS validate_policy_edit BEFORE UPDATE OF amount,category,kind ON expenses
    WHEN EXISTS(SELECT 1 FROM policy_payments WHERE expense_id=OLD.id) AND
    (NEW.kind!='expense' OR NEW.category NOT IN ('保險','交通') OR NEW.amount>(
      SELECT p.amount-COALESCE((SELECT SUM(e.amount) FROM policy_payments a JOIN expenses e ON e.id=a.expense_id
        WHERE a.plan_id=p.id AND a.period=link.period AND e.id!=OLD.id),0)
      FROM policy_payments link JOIN plans p ON p.id=link.plan_id WHERE link.expense_id=OLD.id))
    BEGIN SELECT RAISE(ABORT,'policy_allocation'); END;`);
};

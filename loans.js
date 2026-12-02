'use strict';

module.exports=function installLoans(app,db,session,guard,validDate,validMonth,insertExpense){
  const firstInstall=!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='loan_payments'").get();
  const match="p.type='loan' AND p.state='active' AND NEW.kind='expense' AND NEW.spent_on>=p.start AND (NEW.spent_on<=p.end OR EXISTS(SELECT 1 FROM loan_terms WHERE plan_id=p.id)) AND (p.name=NEW.title OR (NEW.category='貸款' AND p.name=NEW.subcategory))";
  const associate=`INSERT OR IGNORE INTO loan_payments(expense_id,plan_id,period,principal)
    SELECT NEW.id,p.id,substr(NEW.spent_on,1,7),CASE WHEN NEW.category='貸款' AND NEW.subcategory=p.name AND NOT EXISTS(SELECT 1 FROM loan_terms t WHERE t.plan_id=p.id) THEN NEW.amount END
    FROM plans p WHERE ${match} AND NOT EXISTS(SELECT 1 FROM policy_payments WHERE expense_id=NEW.id)
    ORDER BY (p.name=NEW.subcategory AND NEW.category='貸款') DESC LIMIT 1;`;
  db.transaction(()=>{
    db.exec(`
      CREATE TABLE IF NOT EXISTS loan_terms(plan_id INTEGER PRIMARY KEY REFERENCES plans(id),first_due TEXT NOT NULL,instalment INTEGER NOT NULL,cadence TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS loan_payments(expense_id INTEGER PRIMARY KEY REFERENCES expenses(id) ON DELETE CASCADE,plan_id INTEGER NOT NULL REFERENCES plans(id),period TEXT NOT NULL,principal INTEGER,manual INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS loan_period ON loan_payments(plan_id,period);
      CREATE TABLE IF NOT EXISTS loan_adjustments(id INTEGER PRIMARY KEY,plan_id INTEGER NOT NULL REFERENCES plans(id),user_id INTEGER NOT NULL REFERENCES users(id),date TEXT NOT NULL,delta INTEGER NOT NULL,note TEXT NOT NULL);
      CREATE TRIGGER IF NOT EXISTS loan_insert AFTER INSERT ON expenses BEGIN ${associate} END;
      CREATE TRIGGER IF NOT EXISTS loan_update AFTER UPDATE ON expenses BEGIN
        DELETE FROM loan_payments WHERE expense_id=NEW.id AND (NEW.kind!='expense' OR (manual=0 AND (NEW.title!=OLD.title OR NEW.category!=OLD.category OR NEW.subcategory!=OLD.subcategory)
          AND NOT EXISTS(SELECT 1 FROM plans p WHERE p.id=loan_payments.plan_id AND (p.name=NEW.title OR (NEW.category='貸款' AND p.name=NEW.subcategory)))));
        UPDATE loan_payments SET
          period=CASE WHEN manual=0 AND NEW.spent_on!=OLD.spent_on THEN substr(NEW.spent_on,1,7) ELSE period END,
          principal=CASE WHEN NEW.amount=OLD.amount THEN principal WHEN manual=0 AND principal=OLD.amount AND NOT EXISTS(SELECT 1 FROM loan_terms WHERE plan_id=loan_payments.plan_id) THEN NEW.amount ELSE NULL END
          WHERE expense_id=NEW.id;
        ${associate}
      END;
      CREATE TRIGGER IF NOT EXISTS policy_excludes_loan AFTER INSERT ON policy_payments BEGIN DELETE FROM loan_payments WHERE expense_id=NEW.expense_id; END;
    `);
    if(firstInstall)db.exec(`INSERT INTO loan_payments(expense_id,plan_id,period,principal)
      SELECT e.id,p.id,substr(e.spent_on,1,7),e.amount FROM expenses e JOIN plans p ON p.type='loan' AND p.name=e.subcategory AND e.spent_on BETWEEN p.start AND p.end
      WHERE e.kind='expense' AND e.category='貸款' AND NOT EXISTS(SELECT 1 FROM policy_payments WHERE expense_id=e.id)`);
  })();
  const money=(n,min=0)=>Number.isSafeInteger(n)&&n>=min&&n<=100000000;
  const termsFor=id=>db.prepare('SELECT * FROM loan_terms WHERE plan_id=?').get(id)||null;
  const rowsFor=id=>db.prepare('SELECT l.*,e.amount,e.spent_on,e.title,e.user_id FROM loan_payments l JOIN expenses e ON e.id=l.expense_id WHERE l.plan_id=? ORDER BY e.spent_on DESC,e.id DESC').all(id);
  const taipei=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  function validTerms(t,start,end){
    return t==null||(validDate(t.first_due)&&t.first_due>=start&&t.first_due<=end&&money(t.instalment,1)&&['monthly','yearly'].includes(t.cadence));
  }
  function saveTerms(id,t){
    if(t)db.prepare('INSERT OR REPLACE INTO loan_terms VALUES(?,?,?,?)').run(id,t.first_due,t.instalment,t.cadence);
  }
  function periods(p,t,through){
    if(!t)return [];
    const list=[],d=new Date(t.first_due+'T00:00:00Z'),day=d.getUTCDate();d.setUTCDate(1);
    while(d.toISOString().slice(0,7)<=through){
      const last=new Date(d);last.setUTCMonth(last.getUTCMonth()+1,0);
      const month=d.toISOString().slice(0,7),due=month+'-'+String(Math.min(day,last.getUTCDate())).padStart(2,'0');
      if(due>p.end)break;
      list.push({month,due,total:t.instalment});
      d.setUTCMonth(d.getUTCMonth()+(t.cadence==='monthly'?1:12));
    }return list;
  }
  function summary(p,month){
    const terms=termsFor(p.id),payments=rowsFor(p.id);
    const adjustments=db.prepare('SELECT * FROM loan_adjustments WHERE plan_id=? ORDER BY id DESC').all(p.id);
    const paid=payments.reduce((s,x)=>s+(x.principal||0),0);
    const grouped=new Map();
    for(const x of payments)grouped.set(x.period,(grouped.get(x.period)||0)+x.amount);
    const dues=periods(p,terms,month).map(period=>{
      const paid=grouped.get(period.month)||0;return {...period,paid,remaining:Math.max(0,period.total-paid),overdue:paid<period.total&&period.due<taipei()};
    });
    return {total:p.amount,paid,remaining:p.amount-paid+adjustments.reduce((s,x)=>s+x.delta,0),terms,dues,payments,adjustments};
  }
  function route(path,handler){
    app.post('/api/loans/:id/'+path,session,guard,(req,res)=>{
      const result=db.transaction(()=>{
        const plan=db.prepare("SELECT * FROM plans WHERE id=? AND type='loan'").get(req.params.id);
        if(!plan)return '找不到貸款';
        return handler(plan,req.body,req.user.id);
      })();res.status(result?409:200).json(result?{error:result}:{ok:true});
    });
  }
  route('edit',(p,b)=>{
    const t=b.terms,old=termsFor(p.id);
    if(b.original&&(p.name!==b.original.name||p.amount!==b.original.amount||p.start!==b.original.start||p.end!==b.original.end||JSON.stringify(old)!==JSON.stringify(b.original.terms)))return '其他成員已修改這筆貸款，請重新整理';
    if(p.state!=='active'||typeof b.name!=='string'||!b.name.trim()||b.name.length>50||!money(b.amount,1)||!validDate(b.start)||!validDate(b.end)||b.end<b.start||!validTerms(t,b.start,b.end)||(old&&!t))return '請檢查貸款金額、日期及繳款設定';
    if(db.prepare("SELECT 1 FROM plans WHERE type='loan' AND name=? AND id!=?").get(b.name.trim(),p.id))return '貸款名稱重複';
    if(b.expected!==summary(p,b.start.slice(0,7)).remaining)return '餘額已變更，請重新整理';
    db.prepare('UPDATE plans SET name=?,amount=?,start=?,end=? WHERE id=?').run(b.name.trim(),b.amount,b.start,b.end,p.id);
    saveTerms(p.id,t);
  });
  route('adjust',(p,b,owner)=>{
    const actual=summary(p,taipei().slice(0,7)).remaining;
    if(p.state!=='active'||actual!==b.expected||!money(b.target)||typeof b.note!=='string'||b.note.length>500)return '請檢查金額或重新整理';
    if(actual!==b.target)db.prepare('INSERT INTO loan_adjustments(plan_id,user_id,date,delta,note) VALUES(?,?,?,?,?)').run(p.id,owner,taipei(),b.target-actual,b.note.trim());
  });
  route('state',(p,b)=>{
    if(!['archive','delete'].includes(b.action))return '操作錯誤';
    if(b.action==='archive'){db.prepare("UPDATE plans SET state='inactive' WHERE id=?").run(p.id);return}
    if(rowsFor(p.id).length||db.prepare('SELECT 1 FROM loan_adjustments WHERE plan_id=?').get(p.id))return '已有還款或校正紀錄，請封存';
    db.prepare('DELETE FROM loan_terms WHERE plan_id=?').run(p.id);db.prepare('DELETE FROM plans WHERE id=?').run(p.id);
  });
  route('pay',(p,b,owner)=>{
    if(!validMonth(b.month)||!money(b.principal)||p.state!=='active')return '請檢查期別與本金';
    const endpoint=periods(p,termsFor(p.id),b.month).at(-1);
    const current=b.expenseId&&db.prepare('SELECT * FROM loan_payments WHERE expense_id=? AND plan_id=?').get(b.expenseId,p.id);
    if((!endpoint||endpoint.month!==b.month)&&current?.period!==b.month)return '所選月份沒有應繳期款';
    let id=b.expenseId,amount=b.amount;
    if(id){
      const e=db.prepare("SELECT * FROM expenses WHERE id=? AND user_id=? AND kind='expense'").get(id,owner);
      const linked=db.prepare('SELECT plan_id FROM loan_payments WHERE expense_id=?').get(id);
      if(!e||(b.amount!=null&&b.amount!==e.amount)||(linked&&linked.plan_id!==p.id)||db.prepare('SELECT 1 FROM policy_payments WHERE expense_id=?').get(id))return '無法連結此筆支出';
      amount=e.amount;
    }else{
      const due=summary(p,b.month).dues.at(-1);
      if(!validDate(b.date)||!money(amount,1)||amount>due.remaining||b.expected!==due.remaining)return '本期待繳金額已更新或付款資料錯誤';
    }
    if(!money(amount,1)||b.principal>amount)return '本金不可超過實繳金額';
    if(!id)id=insertExpense(owner,{title:p.name,category:'貸款',subcategory:p.name,spent_on:b.date,amount,kind:'expense',payment:'轉帳',note:'',need:'',beneficiary:''});
    db.prepare('INSERT OR REPLACE INTO loan_payments(expense_id,plan_id,period,principal,manual) VALUES(?,?,?,?,1)').run(id,p.id,b.month,b.principal);
  });
  function attachExisting(p,t){
    db.prepare(`INSERT OR IGNORE INTO loan_payments(expense_id,plan_id,period,principal)
      SELECT e.id,?,substr(e.spent_on,1,7),CASE WHEN ?=0 THEN e.amount END
      FROM expenses e WHERE kind='expense' AND category='貸款' AND subcategory=? AND spent_on BETWEEN ? AND ?
      AND NOT EXISTS(SELECT 1 FROM policy_payments WHERE expense_id=e.id)`).run(p.id,t?1:0,p.name,p.start,p.end);
  }
  return {summary,validTerms,saveTerms,attachExisting};
};

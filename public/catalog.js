'use strict';
const defaults={
  餐飲:['早餐','午餐','晚餐','宵夜','聚餐','外送'],
  飲料點心:['咖啡','手搖飲','茶飲','點心','零食','甜點'],
  日常採買:['生鮮食材','超市','日用品','清潔用品','個人護理','網購'],
  交通:['停車費','停車費其他','過路費','月租費','任意險','強制險','加油','充電','捷運','公車','台鐵高鐵','計程車','保養維修'],
  居家:['房租','房貸','管理費','家具','家電','修繕'],
  生活帳單:['水費','電費','瓦斯費','網路費','手機費'],
  教育:['書籍','補習','才藝','班費','學雜費','文具','校外教學'],
  醫療:['掛號','藥品','牙科','健檢','復健','眼鏡'],
  娛樂:['電影','遊戲','影音訂閱','展演','運動'],
  服飾:['衣服','鞋子','配件','洗衣'],
  旅遊:['住宿','機票','門票','旅行團','旅遊交通'],
  保險:['車險','強制險','任意險','壽險','醫療險','意外險','住宅險','旅平險'],
  人情:['紅包','禮金','禮品','捐款'],
  寵物:['飼料','用品','美容','獸醫'],
  其他:['臨時支出','手續費','遺失補辦'],
  零用錢:['每週零用錢','每月零用錢','獎勵金'],
  薪資:['本薪','加班費','獎金','津貼'],
  貸款:['房貸','新光信貸','安泰信貸','車貸'],
  信用卡:['新光媽咪','新光爸爸','中信石油','好市多卡','遠東商銀','台新銀行'],
  稅費:['牌照稅','燃料費','房屋稅','地價稅','所得稅']
};
const categoryAliases={飲食:'餐飲',日用品:'日常採買',水電瓦斯:'生活帳單'};
function renderSubcategories(){
  const category=form.category.value.trim();
  const catalog=categoryConfig(category).children;
  const stored=form.subcategory.value;
  const sub=stored;
  const other=category==='其他'?'未分類其他':category+'其他';
  const options=new Set([...catalog,...(financeChoices[category]||[])]);
  if(category==='信用卡'){
    for(const name of unavailableCards)options.delete(name);
    if(unavailableCards.has(sub)&&!(editing&&historyRows.some(x=>x.id===editing&&x.category===category&&x.subcategory===sub)))form.subcategory.value='';
  }
  if(form.subcategory.value)options.add(form.subcategory.value);
  options.delete(other);
  $('subList').replaceChildren(new Option(category?'請選擇小類':'請先選擇大類',''),
    ...(category?[...options,other].map(x=>new Option(subLabel(x),x)):[]));
  $('subList').value=form.subcategory.value;
  $('subList').disabled=!category;

}
function openCategoryBudgets(month){
  const dialog=document.createElement('dialog');
  const label=document.createElement('label');
  label.textContent=month+' 分類預算';
  const category=document.createElement('select');
  const budgets=monthCategoryBudgets(month);
  const names=new Set([...categoryNames().filter(x=>x!=='薪資'),...Object.keys(budgets)]);
  for(const name of names)category.add(new Option(categoryLabel(name),name));
  const amount=document.createElement('input');
  amount.type='number';amount.min='0';amount.max='100000000';amount.step='1';amount.required=true;
  category.onchange=()=>{amount.value=budgets[category.value]??''};
  category.onchange();
  const money=document.createElement('label');
  money.append('每月金額（NT$，0 取消）',amount);
  label.append(category);
  dialog.append(label,money,button('儲存分類預算',async()=>{
    if(!amount.reportValidity())return;
    await pref('categoryBudgets',{...prefs.categoryBudgets,[month]:{...monthCategoryBudgets(month),[category.value]:Number(amount.value)}});
    dialog.close();
    await plusRefresh();
  }),button('取消',()=>dialog.close()));
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

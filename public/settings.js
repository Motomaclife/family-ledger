'use strict';
const categoryIcons={餐飲:'🍽️',飲料點心:'🍪',日常採買:'🛒',交通:'🚗',居家:'🏠',生活帳單:'💡',教育:'🎓',醫療:'🏥',娛樂:'🎮',服飾:'👕',旅遊:'✈️',保險:'🛡️',人情:'🎁',寵物:'🐱',其他:'🏷️',零用錢:'🪙',薪資:'💵',稅費:'🧾',貸款:'🏦',信用卡:'💳'};
const subIcons={
  早餐:'🍳',午餐:'🍱',晚餐:'🍲',宵夜:'🌙',聚餐:'🥂',外送:'🛵',
  咖啡:'☕',手搖飲:'🧋',茶飲:'🍵',點心:'🍪',零食:'🍿',甜點:'🍰',
  生鮮食材:'🥬',超市:'🛒',日用品:'🧻',清潔用品:'🧼',個人護理:'🪥',網購:'📦',
  停車費:'🅿️',停車費其他:'🏷️',過路費:'🛣️',月租費:'🗓️',任意險:'🛡️',強制險:'📋',加油:'⛽',充電:'🔌',捷運:'🚇',公車:'🚌',台鐵高鐵:'🚆',計程車:'🚕',保養維修:'🔧',
  房租:'🔑',房貸:'🏠',管理費:'🏢',家具:'🛋️',家電:'🔌',修繕:'🛠️',
  水費:'🚰',電費:'⚡',瓦斯費:'🔥',網路費:'🌐',手機費:'📱',
  書籍:'📚',補習:'📝',才藝:'🎨',班費:'🏫',學雜費:'🎓',文具:'✏️',校外教學:'🎒',
  掛號:'🏥',藥品:'💊',牙科:'🦷',健檢:'🩺',復健:'🩼',眼鏡:'👓',
  電影:'🎬',遊戲:'🎮',影音訂閱:'📺',展演:'🎭',運動:'⚽',
  衣服:'👕',鞋子:'👟',配件:'👜',洗衣:'🧺',
  住宿:'🏨',機票:'✈️',門票:'🎟️',旅行團:'🧳',旅遊交通:'🚍',
  車險:'🚘',壽險:'☂️',醫療險:'🏥',意外險:'🩹',住宅險:'🏡',旅平險:'🧳',
  紅包:'🧧',禮金:'💌',禮品:'🎁',捐款:'🤲',
  飼料:'🦴',用品:'🐾',美容:'✂️',獸醫:'🩺',
  臨時支出:'🧾',手續費:'💱',遺失補辦:'🪪',
  每週零用錢:'🪙',每月零用錢:'👛',獎勵金:'🏅',本薪:'💵',加班費:'⏱️',獎金:'🏆',津貼:'💰',
  新光信貸:'☀️',安泰信貸:'🏛️',車貸:'🚘',新光媽咪:'🌷',新光爸爸:'👔',中信石油:'⛽',好市多卡:'🛒',遠東商銀:'🏢',台新銀行:'💳',
  牌照稅:'🚘',燃料費:'⛽',房屋稅:'🏠',地價稅:'🗺️',所得稅:'🧾'
};
function subLabel(n){return (Object.hasOwn(subIcons,n)?subIcons[n]:'🏷️')+' '+n}
function categoryConfig(n){
  if(Object.hasOwn(prefs.categoryEdits||{},n))return prefs.categoryEdits[n];
  const old=Object.hasOwn(prefs.customCategories||{},n)?prefs.customCategories[n]:null;
  return {hidden:false,icon:old?.icon||categoryIcons[n]||'🏷️',children:[...new Set([...(Object.hasOwn(defaults,n)?defaults[n]:defaults[categoryAliases[n]]||[]),...(old?.children||[])])]};
}
function categoryNames(){return [...new Set([...(prefs.pinnedCategories||[]),...Object.keys(defaults),...Object.keys(prefs.customCategories||{}),...(prefs.categories||[]),...Object.keys(prefs.categoryEdits||{})])].filter(n=>!categoryConfig(n).hidden)}
function categoryLabel(n){const icon=categoryConfig(n).icon;return (icon.startsWith('data:')?'':icon+' ')+n}
function ensureCategory(n){if(n&&![...form.category.options].some(o=>o.value===n))form.category.add(new Option(categoryLabel(n),n))}
function grid(){
  cardPayments();
  const selected=form.category.value,names=categoryNames();
  form.category.replaceChildren(new Option('選擇大類',''),...names.map(n=>new Option(categoryLabel(n),n)));ensureCategory(selected);form.category.value=selected;
  const box=$('categoryGrid');box.replaceChildren();
  for(const n of names){const b=button(categoryLabel(n),()=>{if(form.category.value!==n)form.subcategory.value='';form.category.value=n;grid()});
    const icon=categoryConfig(n).icon;if(icon.startsWith('data:')){const img=new Image();img.src=icon;img.className='catIcon';b.prepend(img)}
    b.addEventListener('click',entryLoanFields);b.classList.toggle('chosen',selected===n);box.append(b)}
  renderSubcategories();const filter=$('catFilter'),old=filter.value;
  filter.replaceChildren(new Option('全部',''),...[...new Set([...names,...historyRows.map(e=>e.category),...(old?[old]:[])])].map(n=>new Option(n,n)));filter.value=old;
}
function field(root,label,control){control.setAttribute('aria-label',label);const l=document.createElement('label');l.append(label,control);root.append(l);return control}
function input(type,value=''){const e=document.createElement('input');e.type=type;e.value=value;return e}
function select(entries){const e=document.createElement('select');for(const [v,label] of entries)e.add(new Option(label,v));return e}
function modal(title){const d=document.createElement('dialog'),heading=document.createElement('h3');heading.textContent=title;d.append(heading);document.body.append(d);d.onclose=()=>d.remove();d.showModal();return d}
function categoryEditor(){
  const d=modal('管理分類'),pick=field(d,'大類',select([['','＋ 新增大類'],...categoryNames().map(n=>[n,categoryLabel(n)])]));
  const name=field(d,'名稱',input('text'));name.maxLength=50;
  const icon=field(d,'預選圖示',select([...new Set([...Object.values(categoryIcons),'🧋'])].map(i=>[i,i])));
  let image='',children=[];
  const preview=new Image();preview.className='catIcon';preview.alt='分類圖片';d.append(preview);
  function previewIcon(){preview.hidden=!image;if(image)preview.src=image;else preview.removeAttribute('src')}
  for(const camera of [false,true]){
    const file=field(d,camera?'拍照作為圖示':'上傳圖示',input('file'));file.accept='image/*';if(camera)file.setAttribute('capture','environment');
    file.onchange=async()=>{if(!file.files[0])return;saveButton.disabled=true;const url=URL.createObjectURL(file.files[0]);try{const img=new Image();img.src=url;await img.decode();const canvas=document.createElement('canvas');canvas.width=canvas.height=80;const ctx=canvas.getContext('2d');ctx.fillStyle='#fff6f1';ctx.fillRect(0,0,80,80);const r=Math.min(80/img.width,80/img.height);ctx.drawImage(img,(80-img.width*r)/2,(80-img.height*r)/2,img.width*r,img.height*r);image=canvas.toDataURL('image/jpeg',0.75);previewIcon()}catch{msg('圖片無法讀取')}finally{URL.revokeObjectURL(url);saveButton.disabled=false}};
  }
  icon.onchange=()=>{image='';previewIcon()};
  const sub=field(d,'子分類',select([])),subName=field(d,'子分類名稱',input('text'));subName.maxLength=50;
  function reload(){sub.replaceChildren(new Option('＋ 新增子分類',''),...children.map(c=>new Option(subLabel(c),c)));subName.value=''}
  sub.onchange=()=>subName.value=sub.value;
  function changeSub(){const n=subName.value.trim();if(!n||n===sub.value)return;if(children.includes(n))throw Error('子分類名稱重複');if(sub.value)children[children.indexOf(sub.value)]=n;else children.push(n);reload()}
  d.append(button('加入或修改子分類',changeSub),button('移除子分類',()=>{children=children.filter(n=>n!==sub.value);reload()}));
  pick.onchange=()=>{const c=categoryConfig(pick.value);name.value=pick.value;image=c.icon.startsWith('data:')?c.icon:'';if(!image&&![...icon.options].some(o=>o.value===c.icon))icon.add(new Option(c.icon,c.icon));icon.value=image?'🏷️':c.icon;previewIcon();children=[...c.children];reload()};pick.onchange();
  async function finish(remove){
    const old=pick.value,n=name.value.trim(),edits={...prefs.categoryEdits};
    if(remove){if(!old||!confirm('停用此分類？歷史紀錄會保留。'))return}
    else{if(!n||n.length>50||['__proto__','constructor','prototype'].includes(n)||(n!==old&&categoryNames().includes(n)))throw Error('請輸入可用的分類名稱');changeSub()}
    if(old&&(remove||old!==n))edits[old]={hidden:true,icon:'🏷️',children:[]};
    if(!remove)edits[n]={hidden:false,icon:image||icon.value||'🏷️',children};
    await pref('categoryEdits',edits);grid();d.close();
  }
  const saveButton=button('儲存分類',()=>finish(false));
  d.append(saveButton,button('刪除大類',()=>finish(true)),button('取消',()=>d.close()));
}

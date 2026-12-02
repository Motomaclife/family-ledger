'use strict';

const offline = (() => {
  const sessionKey = 'ledger-last-scope';
  const database = new Promise((resolve,reject) => {
    const request = indexedDB.open('family-ledger-device-v1',1);
    request.onupgradeneeded = () => request.result.createObjectStore('items');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  async function store(mode,action) {
    const db=await database;
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('items',mode);
      const request=action(tx.objectStore('items'));
      tx.oncomplete=()=>resolve(request.result);
      tx.onabort=()=>reject(tx.error);
    });
  }
  const get=key=>store('readonly',s=>s.get(key));
  const put=(key,value)=>store('readwrite',s=>s.put(value,key));
  const getScope=()=>JSON.parse(localStorage.getItem(sessionKey)||'null');
  const cacheable=url=>/^\/api\/(users|me|expenses|preferences|budget|allowances|recurrences|finance|card-options|category-period|report-year)(?:\?|$)/.test(url);
  let syncing;
  async function request(url,opts,network){
    const method=opts.method||'GET';
    const scope=getScope();
    try {
      if(!navigator.onLine)throw new TypeError('offline');
      const data=await network(url,opts);
      if(url==='/api/me'){
        if(scope && scope.id!==data.id)await clear();
        localStorage.setItem(sessionKey,JSON.stringify({id:data.id,until:Date.now()+86400000}));
      }
      const current=getScope();
      if(method==='GET' && current && (url==='/api/me'||scope?.id===current.id) && cacheable(url))
        await put(current.id+':'+url,data).catch(()=>{});
      if(url==='/api/logout')await clear();
      return data;
    } catch(error) {
      if(error.status===401 && url==='/api/me') {
        localStorage.removeItem(sessionKey);
        throw error;
      }
      if(!(error instanceof TypeError))throw error;
      if(method==='GET' && cacheable(url) && scope?.until>Date.now()){
        const cached=await get(scope.id+':'+url);
        if(cached!==undefined)return cached;
        if(url==='/api/card-options')return [];
        if(url.startsWith('/api/expenses?'))return [];
        if(url.startsWith('/api/budget?'))return {amount:0};
        if(url.startsWith('/api/allowances?'))return [];
      }
      if(method==='POST' && url==='/api/expenses' && scope?.until>Date.now() && scope.id===me?.id){
        const body=JSON.parse(opts.body);
        await put('pending:'+scope.id+':'+body.operation,{...body,user_id:scope.id});
        return {queued:true};
      }
      throw Error('目前離線，請重新連線後再操作');
    }
  }
  async function clear(){
    localStorage.removeItem(sessionKey);
    await store('readwrite',s=>s.clear()).catch(()=>{});
  }
  async function pending(id){
    return (await store('readonly',s=>s.getAll())).filter(x=>x?.operation && x.user_id===id);
  }
  function sync(network){
    if(syncing)return syncing;
    syncing=(async()=>{
      const scope=getScope();
      if(!scope || !navigator.onLine || me?.id!==scope.id)return;
      const onlineUser=await network('/api/me');
      if(onlineUser.id!==scope.id)throw Error('請切回原成員再同步');
      for(const body of await pending(scope.id)){
        await network('/api/expenses',{method:'POST',body:JSON.stringify(body)});
        await store('readwrite',s=>s.delete('pending:'+scope.id+':'+body.operation));
      }
    })().finally(()=>{syncing=null});
    return syncing;
  }
  return {request,pending,sync};
})();

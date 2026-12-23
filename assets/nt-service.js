(function(root){
  'use strict';
  const D=NTDomain;
  let state,user,token,demo=false,config,KEY,APIKEY,TOKENKEY;
  const endpoint=()=>localStorage.getItem(APIKEY)||'';
  async function call(action,payload) {
    const ctrl=new AbortController(), t=setTimeout(()=>ctrl.abort(),25000);
    try {const res=await fetch(endpoint(),{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'ntV2',payload:{action,payload,token}}),signal:ctrl.signal});const r=await res.json();if(!r.ok)throw new Error(r.error||'เชื่อมต่อไม่สำเร็จ');return r;} catch(e){if(e.name==='AbortError')throw new Error('หมดเวลารอ กรุณาโหลดข้อมูลล่าสุดก่อนลองซ้ำ');throw e;}finally{clearTimeout(t);}
  }
  function localLegacy(){try{return JSON.parse(localStorage.getItem('yy.'+config.brand.id+'.records')||'[]');}catch{return [];}}
  function mergeLegacy(){if(user.role!=='owner')return;const map=new Map(localLegacy().map(r=>[r.orderId,{...r,legacySource:'browser'}]));(state.legacyRecords||[]).forEach(r=>map.set(r.orderId,{...map.get(r.orderId),...r,items:r.items?.length?r.items:map.get(r.orderId)?.items||[],legacySource:map.has(r.orderId)?'sheet + browser':'sheet'}));state.legacyRecords=[...map.values()];}
  async function init(){const r=await fetch('data/nmtun.json');if(!r.ok)throw new Error('โหลดชุดข้อมูลร้านไม่ได้');config=await r.json();KEY=config.brand.namespace+'.demo';APIKEY=config.brand.namespace+'.api';TOKENKEY=config.brand.namespace+'.token';token=sessionStorage.getItem(TOKENKEY);document.title=config.brand.name+' • POS สาขา';document.documentElement.style.setProperty('--ink',config.brand.accent||'#143c3c');}
  async function login(values){demo=!!values.demo;if(demo){user={id:'demo',name:'ผู้ทดสอบ',role:values.role||'staff',branches:[values.branchId||config.branches[0]?.id]};state=JSON.parse(localStorage.getItem(KEY)||'null')||D.initial(config);state.legacyRecords=localLegacy();}else{if(!/^https:\/\/script\.google\.com\//.test(values.url))throw new Error('ใช้ URL Apps Script HTTPS');localStorage.setItem(APIKEY,values.url);const r=await call('login',{id:values.id,pin:values.pin});token=r.token;sessionStorage.setItem(TOKENKEY,token);user=r.user;state=r.state;mergeLegacy();}return snapshot();}
  async function resume(){if(!token||!endpoint())return null;const r=await call('snapshot',{});user=r.user;state=r.state;demo=false;mergeLegacy();return snapshot();}
  function snapshot(){return {state:D.scoped(state,user),user,demo,endpoint:endpoint()};}
  async function refresh(){if(demo){state=JSON.parse(localStorage.getItem(KEY)||'null')||state;state.legacyRecords=localLegacy();}else {const r=await call('snapshot',{});state=r.state;user=r.user;mergeLegacy();}return snapshot();}
  async function mutate(action,payload){let result;if(demo){state=JSON.parse(localStorage.getItem(KEY)||'null')||state;result=D.apply(state,user,action,payload);localStorage.setItem(KEY,JSON.stringify(state));}else{const r=await call(action,payload);state=r.state;result=r.result;mergeLegacy();}return {result,...snapshot()};}
  function logout(){token=null;user=null;state=null;sessionStorage.removeItem(TOKENKEY);}
  root.NTService={init,login,resume,refresh,mutate,logout,endpoint,brand:()=>config.brand,catalog:()=>config};
})(window);

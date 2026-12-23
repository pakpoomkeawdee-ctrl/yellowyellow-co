/* Add alongside Code.gs, NmtunDomain.gs and NmtunCatalog.gs. Never reset legacy tabs. */
function ntV2_(p) {
  try {
    const cache=CacheService.getScriptCache();
    if(p.action==='login') {
      const rateKey='nt-login-rate', attempts=Number(cache.get(rateKey)||0);
      if(attempts>=25)throw new Error('ลองเข้าสู่ระบบมากเกินไป รอ 1 นาที');
      cache.put(rateKey,String(attempts+1),60);
      const users=JSON.parse(PropertiesService.getScriptProperties().getProperty('NT_USERS_JSON')||'[]');
      const input=p.payload||{}, match=users.find(u=>u.id===input.id && String(u.pin)===String(input.pin));
      if(!match || !match.pin || String(match.pin).length<6)throw new Error('ชื่อผู้ใช้หรือ PIN ไม่ถูกต้อง (ตั้ง PIN อย่างน้อย 6 หลัก)');
      if(!['owner','staff'].includes(match.role))throw new Error('บทบาทไม่ถูกต้อง');
      const user={id:match.id,name:match.name,role:match.role,branches:match.branches||[]};
      const token=Utilities.getUuid()+Utilities.getUuid();cache.put('nt-session-'+token,JSON.stringify(user),21600);
      return {ok:true,token,user,state:ntSnapshot_(user)};
    }
    const stored=p.token&&cache.get('nt-session-'+p.token);if(!stored)throw new Error('กรุณาเข้าสู่ระบบใหม่');
    const user=JSON.parse(stored);
    // Recheck current server grants so revoking a branch also revokes existing sessions.
    const users=JSON.parse(PropertiesService.getScriptProperties().getProperty('NT_USERS_JSON')||'[]');
    const grant=users.find(u=>u.id===user.id);if(!grant)throw new Error('ผู้ใช้ถูกปิดใช้งาน');
    user.role=grant.role;user.branches=grant.branches||[];
    if(p.action==='snapshot')return {ok:true,user,state:ntSnapshot_(user)};
    const lock=LockService.getScriptLock();lock.waitLock(25000);
    try {
      const state=ntLoad_(), result=NTDomain.apply(state,user,p.action,p.payload);
      ntPersist_(state);
      return {ok:true,result,state:ntWithLegacy_(NTDomain.scoped(state,user),user)};
    } finally {lock.releaseLock();}
  }catch(e){return {ok:false,error:String(e.message||e)};}
}
var NT_TABLES_={orders:'NT2_Orders',closes:'NT2_Closes',documents:'NT2_Documents',settlements:'NT2_Settlements',reconciliations:'NT2_Reconciliations'};
function ntTable_(name) {
  const ss=ss_();let sheet=ss.getSheetByName(name);
  if(!sheet){sheet=ss.insertSheet(name);sheet.appendRow(['id','json']);sheet.setFrozenRows(1);}
  return sheet;
}
function ntRows_(name){const values=ntTable_(name).getDataRange().getValues();return values.slice(1).filter(r=>r[0]&&r[1]).map(r=>JSON.parse(r[1]));}
function ntLoad_(){
  const state=NTDomain.initial(NT_CATALOG);
  const config=ntRows_('NT2_Config');if(config.length)Object.assign(state,config[0]);
  Object.keys(NT_TABLES_).forEach(k=>state[k]=ntRows_(NT_TABLES_[k]));return state;
}
function ntStoreRows_(name,rows,key){
  const sheet=ntTable_(name),data=sheet.getDataRange().getValues(),map={};
  data.slice(1).forEach((r,i)=>map[String(r[0])]={row:i+2,json:r[1]});
  rows.forEach((value,i)=>{const id=String(key(value,i)),json=JSON.stringify(value);if(json.length>48000)throw new Error('ข้อมูลต่อรายการเกินขนาดเซลล์');if(map[id]){if(map[id].json!==json)sheet.getRange(map[id].row,2).setValue(json);}else sheet.appendRow([id,json]);});
}
function ntPersist_(state){
  // Idempotent upserts. Each order is one JSON cell with immutable branch/date/line snapshots.
  ntStoreRows_('NT2_Config',[{version:2,config:state.config,assignments:state.assignments,assignmentAudit:state.assignmentAudit||[]}],()=> 'brand');
  const key={orders:o=>o.orderId,closes:o=>o.branchId+'|'+o.dateISO,documents:o=>o.reference,settlements:o=>o.branchId+'|'+o.platform+'|'+o.batchNo,reconciliations:(o,i)=>String(o.at)+'|'+i};
  Object.keys(NT_TABLES_).forEach(k=>ntStoreRows_(NT_TABLES_[k],state[k],key[k]));
}
function ntWithLegacy_(state,user){
  if(user.role==='owner') {
    const ss=ss_();
    const records=(ss.getSheetByName(thSheet_('Orders'))||ss.getSheetByName('Orders')?readSheet_('Orders').rows:[]).filter(o=>o.store===state.config.brand.id);
    const lines=ss.getSheetByName(thSheet_('OrderLines'))||ss.getSheetByName('OrderLines')?readSheet_('OrderLines').rows:[];
    state.legacyRecords=records.map(o=>({...o,items:lines.filter(l=>l.orderId===o.orderId&&l.store===state.config.brand.id)}));
  }else state.legacyRecords=[];
  return state;
}
function ntSnapshot_(user){const lock=LockService.getScriptLock();lock.waitLock(25000);try{return ntWithLegacy_(NTDomain.scoped(ntLoad_(),user),user);}finally{lock.releaseLock();}}
function setupNmtunV2(){
  const lock=LockService.getScriptLock();lock.waitLock(25000);try{const state=ntLoad_();ntPersist_(state);return {ok:true,branches:state.config.branches.map(b=>b.id)};}finally{lock.releaseLock();}
}

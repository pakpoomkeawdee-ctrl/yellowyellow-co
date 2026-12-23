const fs=require('node:fs');
for(const name of ['index.html','start.html','pos.html','menu.html','yellowyellow.html']){
  // Original pages remain archived with a base URL so their existing asset references still resolve.
  const archived='legacy/'+name,source=fs.readFileSync(archived,'utf8');
  if(!source.includes('<base href="../">'))fs.writeFileSync(archived,source.replace(/<head>/i,'<head>\n<base href="../">'));
  const view=name==='yellowyellow.html'?'accounting':'pos';
  fs.writeFileSync(name,`<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>นมตุ๋น POS</title><script>const p=new URLSearchParams(location.search);if(!p.has('view'))p.set('view','${view}');location.replace('./nmtun.html?'+p.toString());</script></head><body><p>กำลังเปิด POS ร้านนมตุ๋น… <a href="nmtun.html">เปิดระบบ</a></p></body></html>\n`);
}
console.log('Entry pages now route to Nmtun; originals are in legacy/.');

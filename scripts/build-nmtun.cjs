/* Keeps the deployed Apps Script rules/catalog byte-for-byte aligned with frontend data. */
const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'..');
const rules=fs.readFileSync(path.join(root,'assets/nt-domain.js'),'utf8');
const data=JSON.parse(fs.readFileSync(path.join(root,'data/nmtun.json'),'utf8'));
fs.writeFileSync(path.join(root,'backend/NmtunDomain.gs'),rules);
fs.writeFileSync(path.join(root,'backend/NmtunCatalog.gs'),'// Generated from data/nmtun.json. Run node scripts/build-nmtun.cjs after editing.\nvar NT_CATALOG = '+JSON.stringify(data,null,2)+';\n');
console.log('Generated Apps Script domain and catalogue.');

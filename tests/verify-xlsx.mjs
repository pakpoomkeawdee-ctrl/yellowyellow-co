import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {FileBlob,SpreadsheetFile} from '@oai/artifact-tool';
const wb=await SpreadsheetFile.importXlsx(await FileBlob.load('test-results/NT02-20261224-DRAFT.xlsx'));
const sales=wb.worksheets.getItem('Sales draft').getRange('A1:J4').values;
assert.equal(sales[0][1],'อ้างอิงจากเอกสาร');
assert.equal(sales.slice(1).reduce((n,r)=>n+r[4],0),355);
assert.equal(wb.worksheets.getItem('Source orders').getRange('A1:H4').values.length,4);
for(const r of sales.slice(1)){assert(!r[7]);assert(!r[8]);assert(r[1].startsWith('NT02-20261224-'));}
for(const [sheetName,range] of [['Sales draft','A1:G4'],['Source orders','A1:G4'],['Mapping checklist','A1:B11'],['Payouts','A1:F2']]){
  const image=await wb.render({sheetName,range,scale:1,format:'png'});
  await fs.writeFile('test-results/'+sheetName.replaceAll(' ','-')+'.png',new Uint8Array(await image.arrayBuffer()));
}
console.log('Reopened all 4 worksheets; sales 355.00; payment cells blank; rendered worksheet previews.');

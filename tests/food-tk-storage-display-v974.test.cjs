'use strict';
const fs=require('node:fs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const code=fs.readFileSync(require('node:path').join(__dirname,'..','food-v544.js'),'utf8');
const range=code.slice(code.indexOf('  const frozenStorageLocation'),code.indexOf('  // Each physical poultry'));
const {stockLotDisplayIsFrozen,inventoryStorageSlices}=new Function('num',range+';return {stockLotDisplayIsFrozen,inventoryStorageSlices};')(x=>x==null||x===''?null:Number(x));
const item={id:'paprika',quantity:1064,unit:'g'};
const p={id:'p',category:'Tiefkühlgemüse',variant:'geschnittene Streifen · TK'};
const closed={inventory_id:'paprika',product_id:'p',unopened_packages:1,package_quantity:1000,package_unit:'g'};
const opened={inventory_id:'paprika',product_id:'p',storage_location:'freezer',opened_remaining_quantity:64,opened_remaining_unit:'g'};
test('sealed TK peppers with a missing location do not appear as fresh',()=>{
  assert.equal(stockLotDisplayIsFrozen(closed,p),true);
  assert.deepEqual(inventoryStorageSlices(item,{lots:[closed,opened],products:[p]}),[{kind:'frozen',quantity:1064,label:'eingefroren'}]);
});
test('explicit fridge storage, thaw history and open stock are not overridden',()=>{
  assert.equal(stockLotDisplayIsFrozen({...closed,storage_location:'Kühlschrank'},p),false);
  assert.equal(stockLotDisplayIsFrozen({...closed,batch_data:{thaw_started_at:'then'}},p),false);
  assert.equal(stockLotDisplayIsFrozen({...closed,opened_remaining_quantity:64},p),false);
  assert.equal(stockLotDisplayIsFrozen(closed,{category:'Frisches Gemüse',variant:'Streifen'}),false);
});

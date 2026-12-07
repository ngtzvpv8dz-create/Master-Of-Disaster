'use strict';
// Run: node --test tests/food-drained-can-display.test.cjs
// Synthetic read-only fixtures. No Supabase access.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

function load(){
  const source=fs.readFileSync(path.join(__dirname,'..','food-v544.js'),'utf8');
  const start=source.indexOf('  function familyAllocationConvertQuantity(');
  const end=source.indexOf('  function familyAllocationLotDate(',start);
  assert.ok(start>=0&&end>start,'allocation module boundaries');
  const fixture=`
    const fmtQty=(n,u)=>String(Math.round(n*10000)/10000)+' '+u;
    const fmtDate=s=>s;
    const familyFrozenFirstFor=()=>false;
    const frozenStorageLocation=()=>false;
    const inventoryQuantityInUnit=(stock,unit)=>({available:stock.quantity});
    const familyAllocationProductText=()=> 'Nixe';
    const familyAllocationProductLabel=()=> 'Nixe';
    const stock={id:'fish',name:'Thunfisch',unit:'g',quantity:750};
    const lot=(id,date,n)=>({id,inventory_id:'fish',product_id:'p',purchased_on:date,package_quantity:150,package_unit:'g',unopened_packages:n,batch_data:{quantity_basis:'drained_weight',drained_weight_g:150}});
    const state={lots:[lot('old','2026-11-25',1),lot('new','2026-12-05',4)],products:[],freezer:[]};`;
  return vm.runInNewContext(fixture+source.slice(start,end)+';({parts:familyAllocationStockParts, hint:familyAllocationDrainedPackHint, size:familyAllocationDrainedPackSize, stock,state})');
}

test('364 g spans three cans without changing the two purchase-lot allocations',()=>{
  const {parts,stock}=load();
  const result=parts(stock,'g',364,0);
  assert.equal(result.length,2);
  assert.equal(result[0].quantity,150);
  assert.equal(result[0].lotId,'old');
  assert.match(result[0].label,/1 Dose vollständig \(150 g\)/);
  assert.equal(result[1].quantity,214);
  assert.equal(result[1].lotId,'new');
  assert.match(result[1].label,/1 Dose vollständig \(150 g\) \+ 64 g aus weiterer Dose \(86 g Rest\)/);
});
test('later 86 g is a projected opened remainder, not another new can',()=>{
  const {parts,stock}=load();
  const result=parts(stock,'g',86,364);
  assert.equal(result.length,1);
  assert.equal(result[0].quantity,86);
  assert.equal(result[0].lotId,'new');
  assert.match(result[0].label,/86 g aus voraussichtlich angebrochener Dose/);
  assert.doesNotMatch(result[0].label,/neue Packung|neuen Dose/);
});
test('whole and partial cans are explained only with consistent drained-weight evidence',()=>{
  const {hint,size,state,parts,stock}=load();
  assert.equal(hint(300,0,150,'g'),'2 Dosen vollständig (je 150 g)');
  assert.equal(hint(64,0,150,'g'),'64 g aus einer neuen Dose (86 g Rest)');
  assert.equal(size({...state.lots[0],package_quantity:195},'g'),null);
  state.lots[0].batch_data={};
  assert.match(parts(stock,'g',150,0)[0].label,/neue Packung/);
});
test('physically opened can stays distinct from a projected new opening',()=>{
  const {parts,state,stock}=load();
  state.lots[0].unopened_packages=0;
  state.lots[0].opened_remaining_quantity=86;
  state.lots[0].opened_remaining_unit='g';
  stock.quantity=686;
  const result=parts(stock,'g',100,0);
  assert.equal(result[0].quantity,86);
  assert.match(result[0].label,/angebrochene Dose/);
  assert.doesNotMatch(result[0].label,/voraussichtlich/);
  assert.equal(result[1].quantity,14);
  assert.match(result[1].label,/14 g aus einer neuen Dose \(136 g Rest\)/);
});

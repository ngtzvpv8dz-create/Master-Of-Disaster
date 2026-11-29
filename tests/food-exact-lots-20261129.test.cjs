const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const s=fs.readFileSync('food-v544.js','utf8');
test('manual allocation preserves both physical identities and dates',()=>{
  const start=s.indexOf('function manualAllocationForItem(');
  const end=s.indexOf('function mealIngredientContext(',start);
  const state={inventory:[{id:'i',name:'Zucchini'}],lots:[{id:'old',inventory_id:'i',product_id:'p',purchased_on:'2026-11-14',opened_remaining_quantity:52,package_quantity:101,package_unit:'g'},{id:'new',inventory_id:'i',product_id:'p',purchased_on:'2026-11-28',package_quantity:260,package_unit:'g'}],products:[{id:'p'}]};
  const f=new Function('state','frozenStorageLocation','familyRowMode','fmtDate','fmtQty','familyAllocationProductText','familyAllocationProductLabel',s.slice(start,end)+';return manualAllocationForItem;')(state,()=>false,()=>'',x=>x,(q,u)=>q+' '+u,()=> 'Zucchini',()=> 'Zucchini');
  const result=f({allocation_override:[{inventory_id:'i',lot_id:'old',product_id:'p',quantity:52,unit:'g'},{inventory_id:'i',lot_id:'new',product_id:'p',quantity:208,unit:'g'}]});
  assert.deepEqual(result.allocations.map(x=>[x.lotId,x.productId,x.quantity]),[['old','p',52],['new','p',208]]);
  assert.match(result.allocations[0].label,/2026-11-14/);
  assert.match(result.allocations[1].label,/2026-11-28/);
});
test('direct saves preserve exact lot and check per-lot totals',()=>{
  const body=s.slice(s.indexOf('function saveMealIngredientAllocationDirect('));
  assert.match(body,/lot_id:String\(part.lot_id\)/);
  assert.match(body,/byLot/);
});
test('only frozen meat portions are indivisible',()=>assert.match(s,/indivisible:entry.frozen&&!entry.thaw&&familyFrozenFirstFor\(stock\)/));
test('nutrition accepts plural bread slice units',()=>{
  const n=fs.readFileSync('food-nutrition-v711.js','utf8');
  assert.match(n,/'scheibe','scheiben'/);
});

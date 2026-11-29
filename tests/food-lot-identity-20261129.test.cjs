'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const src=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const win={},doc={readyState:'loading',addEventListener(){},documentElement:{}};
new Function('window',src('food-stock-resolver-v746.js'))(win);
new Function('window',src('food-freshness-v913.js'))(win);
const food=src('food-v544.js').replace('  window.__modFoodV544=api;','  api.__test={setData:d=>{state=d;sourceState=Object.fromEntries(SOURCE_KEYS.map(k=>[k,"cloud"]));},manualAllocationForItem,familyAllocationStockParts,sameAllocationOverride};\n  window.__modFoodV544=api;');
new Function('window','document','MutationObserver',food)(win,doc,class{observe(){}});
const nut=src('food-nutrition-v711.js').replace('  schedule(450);\n})();','  window.__modFoodNutritionV711.__test={purchasedLaterBreadPlan,referenceFor};\n  schedule(450);\n})();');
new Function('window','document','MutationObserver','setTimeout','clearTimeout',nut)(win,doc,class{observe(){}},()=>0,()=>0);
const foodApi=win.__modFoodV544.__test,nutApi=win.__modFoodNutritionV711.__test;
test('manual zucchini allocation retains each physical lot and clear purchase dates',()=>{
 const stock={id:'z',name:'Zucchini',unit:'g',quantity:552,family_name:'Zucchini',is_active:true};
 const product={id:'p',product_name:'Zucchini',inventory_id:'z',variant:'frisch',active:true};
 const lots=[{id:'old',inventory_id:'z',product_id:'p',purchased_on:'2026-11-14',package_quantity:514,package_unit:'g',opened_remaining_quantity:52,opened_remaining_unit:'g'},{id:'new',inventory_id:'z',product_id:'p',purchased_on:'2026-11-28',package_quantity:260,package_unit:'g',unopened_packages:1}];
 foodApi.setData({inventory:[stock],lots,products:[product],meals:[],freezer:[]});
 const parts=foodApi.manualAllocationForItem({quantity:260,unit:'g',allocation_override:[{inventory_id:'z',lot_id:'old',quantity:52,unit:'g'},{inventory_id:'z',lot_id:'new',quantity:208,unit:'g'}]}).allocations;
 assert.equal(parts[0].lotId,'old');assert.equal(parts[1].lotId,'new');assert.equal(parts[0].productId,'p');
 assert.match(parts[0].label,/Altbestand.*14\.11\.2026/);assert.match(parts[1].label,/Neue Packung.*28\.11\.2026/);
 assert.equal(parts.reduce((sum,p)=>sum+p.quantity,0),260);
 assert.equal(foodApi.sameAllocationOverride([{inventory_id:'z',lot_id:'old',quantity:52,unit:'g'}],[{inventory_id:'z',lot_id:'new',quantity:52,unit:'g'}]),false);
});
test('frozen vegetables can be portioned without claiming the entire bag is indivisible',()=>{
 const veg={id:'v',name:'Brokkoli TK',unit:'g',quantity:500,family_name:'Brokkoli',is_active:true};
 foodApi.setData({inventory:[veg],lots:[{id:'v1',inventory_id:'v',package_unit:'g',package_quantity:500,unopened_packages:1,storage_location:'Tiefkühler'}],products:[],freezer:[],meals:[]});
 assert.equal(foodApi.familyAllocationStockParts(veg,'g',94,0)[0].quantity,94);
});
test('future bread uses explicit reference but existing physical slices never do',()=>{
 const item={name:'Vollkornbrot',quantity:2,unit:'Scheiben'};
 const result=nutApi.purchasedLaterBreadPlan(item,{isPlanningForecast:true,inventory:[],products:[]});
 assert.equal(result.kcal,210);assert.equal(result.estimated,true);
 assert.equal(nutApi.purchasedLaterBreadPlan(item,{isPlanningForecast:true,inventory:[{name:'Harry Vital+fit Brot',quantity:1}],products:[]}),null);
 assert.equal(nutApi.purchasedLaterBreadPlan(item,{historicalCalculation:true,isPlanningForecast:true,inventory:[],products:[]}),null);
});
test('vegetables receive seven-day planning horizon; fruit unchanged',()=>{
 assert.equal(win.ModFoodFreshnessV913.deadline('2026-11-28','vegetable'),'2026-12-05');
 assert.equal(win.ModFoodFreshnessV913.deadline('2026-11-28','fruit'),'2026-11-30');
 assert.equal(win.ModFoodFreshnessV913.deadline('2026-11-28','vegetable',{mhd:'2026-12-02'}),'2026-12-02');
});
test('future-purchase nutrition is a planning-only reference',()=>{
 const item={name:'Baked Beans',quantity:150,unit:'g'};
 const ref=nutApi.referenceFor(item,{inventory:[],products:[]});
 assert.equal(ref.nutrition.kcal,81);assert.equal(ref.planOnly,true);
 assert.equal(nutApi.referenceFor(item,{historicalCalculation:true}),null);
});

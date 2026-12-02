const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
test('mixed frozen spinach aliases use actual FIFO lots without false missing-nutrition warning',()=>{
 const w={}; const source=read('food-nutrition-v711.js').replace('  const observer=new MutationObserver(mutations=>{','  window.__test={nutritionProblem,mixedLotNutrition,familyMatch};\n  const observer=new MutationObserver(mutations=>{');
 vm.runInNewContext(source,{window:w,document:{documentElement:{},addEventListener(){}},MutationObserver:class{observe(){}},setTimeout(){},clearTimeout(){},Intl,console});
 const data={"inventory":[{"id":"s","name":"Blattspinat TK","family_name":"Spinat","quantity":675,"unit":"g","is_active":true}],"products":[{"id":"a","inventory_id":"s","nutrition_per_100":{"energy_kcal":18,"protein_g":1.9,"fat_g":0.5,"carbohydrates_g":0.7},"active":true},{"id":"b","inventory_id":"s","nutrition_per_100":{"energy_kcal":17,"protein_g":2.5,"fat_g_lt":0.5,"carbohydrates_g":0.6},"active":true}],"lots":[{"id":"l1","inventory_id":"s","product_id":"a","opened_remaining_quantity":75,"opened_remaining_unit":"g","unopened_packages":0,"package_unit":"g","package_quantity":1000,"storage_location":"Tiefkühler","purchased_on":"2026-11-21"},{"id":"l2","inventory_id":"s","product_id":"b","unopened_packages":1,"package_quantity":600,"package_unit":"g","storage_location":"Tiefkühlfach","purchased_on":"2026-12-02"}]};
 for(const name of ['Spinat TK','Blattspinat, tiefgefroren','TK-Blattspinat','Blattspinat, tiefgekühlt']){
  const item={name,quantity:160,unit:'g'};
  assert.equal(w.__test.nutritionProblem(item,data),null);
  const mix=w.__test.mixedLotNutrition(item,data);
  assert.equal(mix.complete,true);
  assert.ok(Math.abs(mix.kcal-27.95)<1e-8);
  assert.ok(Math.abs(mix.protein-3.55)<1e-8);
 }
 assert.notEqual(w.__test.familyMatch('Blattspinat, frisch','Spinat'),'frozen');
});
test('fully prebooked split remains visible and does not reserve remaining stock a second time',()=>{
 const w={}; const source=read('food-v544.js').replace('window.__modFoodV544=api;','window.__test={fullyPrebookedIngredient,manualAllocationForItem,reserveFamilyAllocation,canonicalIngredientName,setState:s=>{state=s;}};window.__modFoodV544=api;');
 vm.runInNewContext(source,{window:w,document:{readyState:'loading',addEventListener(){}},MutationObserver:class{},Date,Intl,console});
 w.__test.setState({inventory:[{id:'m',name:'Rinderhackfleisch Light',family_name:'Rinderhackfleisch Light',quantity:184,unit:'g'}],lots:[],products:[],meals:[]});
 const meat={"id":"meat-ing","name":"Rinderhackfleisch Light","quantity":320,"unit":"g","allocation_override":[{"inventory_id":"m","quantity":100,"unit":"g","prebooked":true,"label":"Altcharge · aufgetaut · bereits verwendet","frozen":true},{"inventory_id":"m","quantity":220,"unit":"g","prebooked":true,"label":"Neue Charge · bereits verwendet","frozen":false}]};
 const allocation=w.__test.manualAllocationForItem(meat);
 assert.equal(allocation.prebooked,true);
 assert.equal(allocation.allocations[0].quantity,100);
 assert.equal(allocation.allocations[1].quantity,220);
 const quantities=new Map([['m',184]]);
 w.__test.reserveFamilyAllocation(allocation,quantities);
 assert.equal(quantities.get('m'),184);
 assert.equal(w.__test.fullyPrebookedIngredient({...meat,quantity:321}),false);
 assert.equal(w.__test.canonicalIngredientName({name:'Spinat TK'}),'Blattspinat, tiefgefroren');
});

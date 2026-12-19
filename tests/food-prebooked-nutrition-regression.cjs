// Regression: measured prebooked fruit must not use a remaining fruit's weight.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'..','food-nutrition-v711.js'),'utf8');
const anchor='  schedule(450);\n})();';
assert.ok(src.includes(anchor));
const w={};
new Function('window','document','MutationObserver','setTimeout','clearTimeout',
  src.replace(anchor,'  window.test={calculate,withPreparedNutrition,nutritionProblem};\n})();'))(
  w,{documentElement:{},addEventListener(){}},class{observe(){}},()=>0,()=>{});
const {calculate,withPreparedNutrition,nutritionProblem}=w.test;
const i={id:'fruit',name:'Avocados Hass',quantity:2,unit:'Stück',inventory_id:'stock'};
const source={ingredient_id:'fruit',inventory_id:'stock',product_id:'product',lot_id:'lot',
  prebooked:true,quantity:2,unit:'Stück',basis_amount:274,basis_unit:'g',
  nutrition_per_100:{energy_kcal:160,protein_g:2,fat_g:14.66,carbohydrates_g:1.83}};
const m={status:'planned',prebooked_nutrition_sources:[source]};
const data={inventory:[],products:[],lots:[]};
const [item]=withPreparedNutrition([i],m);
const n=calculate([item],1,data);
assert.equal(n.complete,true);
assert.ok(Math.abs(n.kcal-438.4)<1e-8);
assert.ok(Math.abs(n.protein-5.48)<1e-8);
assert.equal(nutritionProblem(item,data),null);
for(const invalid of [{...i,quantity:3},{...i,inventory_id:'different'},{...i,id:'different'}]){
  assert.equal(withPreparedNutrition([invalid],m)[0].prebooked_basis_amount,undefined);
}
assert.equal(withPreparedNutrition([i],{...m,prebooked_nutrition_sources:[source,source]})[0].prebooked_basis_amount,undefined);
const syrup={...source,quantity:30,unit:'g',basis_amount:22.5,basis_unit:'ml',nutrition_per_100:{basis:'per_100_ml',energy_kcal:356,protein_g:0,carbohydrates_g:89,fat_g:0}};
const [liquid]=withPreparedNutrition([{...i,quantity:30,unit:'g'}],{...m,prebooked_nutrition_sources:[syrup]});
assert.ok(Math.abs(calculate([liquid],1,data).kcal-80.1)<1e-8);
console.log('PASS: prebooked fruit/volume basis, changed source and duplicates');

'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const nutrition=read('food-nutrition-v711.js');
const anchor='  schedule(450);\n})();';
assert.equal(nutrition.split(anchor).length,2);
const instrumented=nutrition.replace(anchor,
  '  window.__modFoodNutritionV711.__test={dayCaloriesWithProposedMeal,mealNutritionForDay,recordDailyNutrition,addConsumedExtrasToDays,basisAmount,nutritionForMeal};\n'+anchor);
const win={},doc={documentElement:{},addEventListener(){}};
new Function('window','document','MutationObserver','setTimeout','clearTimeout',instrumented)(
  win,doc,class{observe(){}},()=>0,()=>0);
const {dayCaloriesWithProposedMeal}=win.__modFoodNutritionV711.__test;
const ui=read('food-v544.js');
const helpers=ui.slice(ui.indexOf('  function dailyCalorieLimit('),ui.indexOf('  async function confirmDailyKcalChange('));
const {dailyCalorieLimit,onlyNonIncreasingIngredientEdit,needsDailyKcalConfirmation}=new Function('num','ingredientName',
  helpers+'\nreturn {dailyCalorieLimit,onlyNonIncreasingIngredientEdit,needsDailyKcalConfirmation};')(
  x=>x===null||x===undefined||x===''?null:Number(x),x=>x.name);
const date='2099-01-03';
const stock=(id,name)=>({id,name,quantity:1000,unit:'g',is_active:true,sort_order:100});
const product=(id,kcal)=>({id:'p'+id,inventory_id:id,active:true,nutrition_per_100:{energy_kcal:kcal,protein_g:10,fat_g:5,carbohydrates_g:20}});
const item=(id,name,quantity)=>({id:'i'+id,name,quantity,unit:'g',inventory_id:id,explicit_stock_selection:true});
function fixture(override=596){
  const shake=item('s','Testshake',30),mango=item('m','Testmango',100),beans=item('b','Testbeans',100),water={id:'w',name:'Wasser',quantity:500,unit:'ml'};
  const target={id:'snack',meal_date:date,status:'planned',prepared_servings:1,eaten_servings:1,calories_kcal_per_serving_override:override,food_meal_ingredients:[shake,mango,beans,water]};
  const data={recipes:[],meals:[target,
    {id:'base',meal_date:date,status:'completed',prepared_servings:1,eaten_servings:1,calories_kcal_per_serving_override:1800,note:'Nährwerte geschätzt. 20 g Eiweiß',food_meal_ingredients:[]},
    {id:'skip',meal_date:date,status:'skipped',food_meal_ingredients:[{name:'Unknown'}]}],
    inventory:[stock('s','Testshake'),stock('m','Testmango'),stock('b','Testbeans')],
    products:[product('s',347),product('m',50),product('b',100)],lots:[],
    extras:[{consumption_date:date,calories_kcal:20,protein_g:0}]};
  return {data,target,shake,mango,beans,water};
}
test('removing ingredients recalculates both sides; a stale high or low override cannot create phantom calories',()=>{
  for(const override of [596,50]){
    const {data,target,shake,water}=fixture(override);
    const before=dayCaloriesWithProposedMeal(data,'snack',target.food_meal_ingredients);
    const after=dayCaloriesWithProposedMeal(data,'snack',[shake,water]);
    assert.deepEqual(before,{complete:true,kcal:2074,missing:[],date});
    assert.deepEqual(after,{complete:true,kcal:1924,missing:[],date});
    assert.equal(target.calories_kcal_per_serving_override,override,'preview must be read-only');
  }
});
test('new ingredient rows without persisted IDs still receive separate preview identities',()=>{
  const {data,shake,water}=fixture();
  const freeRows=[shake,water].map(({id,...row})=>row);
  assert.equal(dayCaloriesWithProposedMeal(data,'snack',freeRows).kcal,1924);
});
test('prepared batch is counted only in proportion to servings eaten today',()=>{
  const {data,target,shake,water}=fixture();
  target.prepared_servings=2;
  target.eaten_servings=1.4;
  assert.equal(dayCaloriesWithProposedMeal(data,'snack',[shake,water]).kcal,1893);
});
test('missing extra nutrition leaves the same day incomplete rather than treating missing values as zero',()=>{
  const {data,shake,water}=fixture();
  data.extras.push({consumption_date:date,calories_kcal:null,protein_g:0});
  assert.equal(dayCaloriesWithProposedMeal(data,'snack',[shake,water]).complete,false);
});
test('weekday and weekend warnings use their own ceilings and require an increase',()=>{
  const complete=(kcal,date)=>({complete:true,kcal,date});
  assert.equal(dailyCalorieLimit('2026-11-29'),2200);
  assert.equal(dailyCalorieLimit('2026-11-28'),2200);
  assert.equal(dailyCalorieLimit('2026-11-30'),1800);
  assert.equal(needsDailyKcalConfirmation(complete(1700),complete(2000,'2026-11-29'),false),false);
  assert.equal(needsDailyKcalConfirmation(complete(1700),complete(2000,'2026-11-30'),false),true);
  assert.equal(needsDailyKcalConfirmation(complete(2700),complete(2236,'2026-11-29'),true),false);
  assert.equal(needsDailyKcalConfirmation({complete:false},complete(2236,'2026-11-29'),true),false);
  assert.equal(needsDailyKcalConfirmation({complete:false},complete(2236,'2026-11-29'),false),true);
  assert.equal(needsDailyKcalConfirmation(complete(2100),complete(2236,'2026-11-29'),false),true);
});
test('pure reductions are detected without assuming unknown amounts or new stock are reductions',()=>{
  const {shake,mango,water}=fixture();
  assert.equal(onlyNonIncreasingIngredientEdit([shake,mango,water],[shake,water]),true);
  assert.equal(onlyNonIncreasingIngredientEdit([shake,mango,water],[{...shake,quantity:25},water]),true);
  assert.equal(onlyNonIncreasingIngredientEdit([shake,mango,water],[{...shake,quantity:35},water]),false);
  assert.equal(onlyNonIncreasingIngredientEdit([shake,mango,water],[{...shake,inventory_id:'other'},water]),false);
});
test('live totals iterate data meals on displayed dates, not only mounted cards; persisted save clears override',()=>{
  assert.match(nutrition,/for\(const meal of data\.meals\)\{[\s\S]*?displayDates\.has[\s\S]*?recordDailyNutrition\(dailyTotals,meal,n\)/);
  assert.match(nutrition,/dayCaloriesWithProposedMeal[\s\S]*?calories_kcal_per_serving_override:null/);
  const migration=read('supabase/migrations/20261129181916_food_free_meal_invalidate_calories.sql');
  assert.match(migration,/update public\.food_meals\s+set calories_kcal_per_serving_override = null,\s+updated_at = now\(\)/i);
  assert.match(migration,/v_meal\.status = 'completed' or v_meal\.inventory_booked_at is not null/);
});

test('nominal egg sizes take precedence over obsolete shell deductions',()=>{
 const {basisAmount}=win.__modFoodNutritionV711.__test;
 for(const [size,nom,old] of [['M',60,54],['L',70,63]]){
  const product={product_name:'Eier',product_data:{egg_size:size,nominal_egg_weight_g:nom,edible_weight_per_piece_estimated_g:old}};
  assert.equal(basisAmount({name:'Eier',quantity:2,unit:'Stück'},{product}),2*nom);
 }
});
test('planned calculable meals ignore stale calorie overrides',()=>{
 const {nutritionForMeal}=win.__modFoodNutritionV711.__test;
 for(const override of [596,50]){
  const {data,target}=fixture(override);
  const n=nutritionForMeal(target,new Map(),new Map(),data,data,null);
  assert.equal(n.complete,true);assert.ok(Math.abs(n.kcal-254.1)<.001);
 }
});

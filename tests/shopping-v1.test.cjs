'use strict';
// Run: node --test tests/shopping-v1.test.cjs
// Synthetic fixtures only. Never writes to Supabase or checkout records.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const fixtureClock='2026-11-18T12:00:00Z';
class FixedDate extends Date{
  constructor(...args){super(...(args.length?args:[fixtureClock]));}
  static now(){return Date.parse(fixtureClock);}
}
function loadSource(file,endToken,exports,extra='',context={}){
  const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
  const start=source.indexOf('(function(){');
  const end=source.indexOf(endToken,start);
  assert.ok(start>=0&&end>start,file+' module boundary');
  const fragment=source.slice(start,end)+extra+'return '+exports+';})();';
  return vm.runInNewContext(fragment,{window:{},document:{},Date:FixedDate,Intl,console,...context},{timeout:20000});
}
function food(){return loadSource('food-v544.js','function shoppingView(data)','{deriveShopping,regularShoppingDate}');}
function shop(){return loadSource('shopping-v678.js','// V866: These badges describe','{buildRows,shoppingCompactDescription,effectiveShoppingDate,state}',"function shoppingPackageSummary(){return ''; }");}
function fixtures(){
  return {
    meals:[
      {meal_date:'2026-11-18',meal_type:'snack',status:'planned',ingredients:[
        {name:'Mandelmus',label:'20 g Mandelmus',quantity:20,unit:'g',inventory_id:null}]},
      {meal_date:'2026-11-19',meal_type:'breakfast',status:'planned',ingredients:[
        {name:'Buchweizen',label:'Buchweizenmehl aus Körnern',quantity:65,unit:'g',inventory_id:null}]},
      {meal_date:'2026-11-21',meal_type:'breakfast',status:'planned',ingredients:[
        {name:'Körniger Frischkäse',label:'150 g körniger Frischkäse leicht',quantity:150,unit:'g',inventory_id:null}]}
    ],
    inventory:[
      {id:'almond',name:'REWE Bio Mandelmus weiß',family_name:'Mandelmus weiß',quantity:250,unit:'g',is_active:true},
      {id:'cottage',name:'Körniger Frischkäse',family_name:'Körniger Frischkäse',quantity:300,unit:'g',is_active:true},
      {id:'buckwheat',name:'Buchweizenkörner (Menge noch prüfen)',family_name:'Buchweizen',quantity:0,unit:'g',is_active:true,shopping_excluded:true,pending_weighing:true}
    ],
    products:[{id:'cottage-light',inventory_id:'cottage',active:true,variant:'leicht · 0,4 % Fett'}]
  };
}
function connect(sh,d,gaps){
  sh.state.food={gaps,inventory:d.inventory,manualFood:[],cartKeys:[],plannedShoppingUses:[],inventoryLots:[]};
  sh.state.products=d.products;
  return sh;
}
test('known almond butter and verified light cottage cheese are not repurchased',()=>{
  const gaps=food().deriveShopping(fixtures());
  assert.equal(gaps.filter(g=>/mandelmus|frischkäse/i.test(g.label)).length,0);
});
test('light cottage cheese is never matched to an unverified regular variant',()=>{
  const d=fixtures();
  d.products[0].variant='normal';
  const gaps=food().deriveShopping(d);
  assert.ok(gaps.some(g=>/frischkäse/i.test(g.label)&&g.missing===150));
});
test('unweighed buckwheat remains visible and explicitly unverified',()=>{
  const d=fixtures(),gaps=food().deriveShopping(d);
  const g=gaps.find(g=>/buchweizen/i.test(g.label));
  assert.ok(g);
  assert.equal(g.missing,65);
  assert.equal(g.stockUnverified,true);
  const sh=connect(shop(),d,gaps);
  const row=sh.buildRows().find(r=>/buchweizen/i.test(r.label));
  assert.ok(row);
  assert.match(row.primary,/Bestand prüfen/);
  assert.match(sh.shoppingCompactDescription(row),/nicht gewogen/);
});
test('Wednesday evening and Saturday morning shopping windows survive holidays',()=>{
  const f=food(),s=shop();
  assert.equal(f.regularShoppingDate('2026-11-18','dinner'),'2026-11-18');
  assert.equal(f.regularShoppingDate('2026-11-21','breakfast'),'2026-11-18');
  assert.equal(f.regularShoppingDate('2026-11-21','lunch'),'2026-11-21');
  assert.equal(f.regularShoppingDate('2026-10-31','lunch'),'2026-10-30');
  assert.equal(s.effectiveShoppingDate('2026-10-31'),'2026-10-30');
});
test('old automated 500g yoghurt request cannot override verified 590g stock',()=>{
  const d={meals:[],inventory:[{id:'y',name:'Naturjoghurt mild (1,5 % Fett)',family_name:'Naturjoghurt mild (1,5 % Fett)',quantity:590,unit:'g',is_active:true}],products:[]};
  const sh=connect(shop(),d,[]);
  sh.state.general=[
    {id:'stale',label:'Naturjoghurt mild (1,5 % Fett)',quantity:500,unit:'g',category:'Lebensmittel',source:'food-plan',status:'now',needed_by:'2026-11-18'},
    {id:'manual',label:'Scheibenenteiser',quantity:1,unit:'Stück',category:'Non-Food',source:'manual',status:'now',needed_by:'2026-11-11'}
  ];
  const rows=sh.buildRows();
  assert.equal(rows.length,1);
  assert.equal(rows[0].label,'Scheibenenteiser');
  sh.state.general[0].status='cart';
  assert.equal(sh.buildRows().length,2,'explicit user cart selections remain available');
});
test('chicken stock is chronologically allocated, not double counted',()=>{
  const d={
    meals:[
      {meal_date:'2026-11-18',meal_type:'dinner',status:'planned',ingredients:[{name:'Hähnchenbrustfilet',quantity:1080,unit:'g',inventory_id:'chicken'}]},
      {meal_date:'2026-11-22',meal_type:'dinner',status:'planned',ingredients:[{name:'Hähnchenbrustfilet',quantity:1010,unit:'g',inventory_id:'chicken'}]}
    ],
    inventory:[{id:'chicken',name:'Hähnchenbrustfilet',family_name:'Hähnchenbrustfilet',quantity:281,unit:'g',is_active:true}],
    products:[]
  };
  const gaps=food().deriveShopping(d);
  const wed=gaps.find(g=>g.buyFrom==='2026-11-18');
  const sat=gaps.find(g=>g.buyFrom==='2026-11-21');
  assert.ok(wed&&sat);
  assert.equal(wed.missing,799);
  assert.equal(sat.missing,1010);
});
test('planner handles 520 distinct items without losing entries',()=>{
  const d={meals:[],inventory:[],products:[]};
  for(let i=0;i<520;i++){
    const name='RegressionArtikel'+i;
    d.inventory.push({id:'stock'+i,name,family_name:name,quantity:0,unit:'g',is_active:true});
    d.meals.push({meal_date:'2026-11-19',meal_type:'dinner',status:'planned',ingredients:[
      {name,quantity:i+1,unit:'g',inventory_id:'stock'+i}]});
  }
  assert.equal(food().deriveShopping(d).length,520);
});

test('monthly freezer and durable food-stockup cover later gaps once; fresh meat stays local',()=>{
  const sh=shop(), names=['Hähnchenbrustfilet','Rinderhackfleisch Light','Putenbrustfilet','ESN Isoclear Fresh Cherry','Zarte Haferflocken','Hokkaido-Kürbis TK'];
  const gaps=names.flatMap(label=>['2026-12-02','2026-12-19'].map(date=>({label,unit:'g',missing:100,required:100,available:0,buyFrom:date,shortageDate:date,uses:[{date,quantity:100}]})));
  sh.state.food={gaps,inventory:[],manualFood:[],cartKeys:[],plannedShoppingUses:names.map(name=>({name,date:'2026-12-02'})),inventoryLots:[]};
  sh.state.general=names.map((label,i)=>({id:'stockup'+i,label,quantity:250,unit:'g',category:'Lebensmittel',source:'food-stockup',status:'cart',needed_by:'2026-11-18',notes:i<3?'Sofort portionieren und einfrieren.':''}));
  assert.equal(sh.buildRows().filter(r=>r.source==='food-gap').length,0);
  assert.equal(sh.buildRows().length,names.length);
  sh.state.general[0].notes='Frisch verwenden';
  assert.equal(sh.buildRows().filter(r=>r.source==='food-gap'&&r.label==='Hähnchenbrustfilet').length,2);
  sh.state.general.push({id:'obsolete',label:'Mandu TK',quantity:120,unit:'g',category:'Lebensmittel',source:'food-stockup',status:'cart',needed_by:'2026-11-18'});
  assert.equal(sh.buildRows().find(r=>r.id==='general:obsolete').unmatchedPlannedPurchase,true);
});

class ShoppingDec5Date extends Date{
  constructor(...args){super(...(args.length?args:['2026-12-05T07:30:00+01:00']));}
  static now(){return Date.parse('2026-12-05T07:30:00+01:00');}
}
function decemberModules(){
  const resolver=require('../food-stock-resolver-v746.js');
  const freshness=require('../food-freshness-v913.js');
  const browser={__modFoodStockResolverV746:resolver,ModFoodFreshnessV913:freshness};
  const context={window:browser,Date:ShoppingDec5Date};
  const f=loadSource('food-v544.js','function shoppingView(data)','{deriveShopping,seasoningByTaste}', '',context);
  browser.__modFoodV544={
    seasoningByTaste:f.seasoningByTaste,
    resolveIngredientStock:d=>resolver.resolve({item:{name:d.name,unit:d.unit},inventoryRows:d.inventoryRows,inventoryAliases:d.inventoryAliases})
  };
  const sh=loadSource('shopping-v678.js','function productLabel(product)','{buildRows,shoppingCompactDescription,shoppingFamilyLabel,purchasedMarkup,freezerTypeForItem,state}',"function shoppingPackageSummary(){return ''; }",context);
  return {resolver,f,sh};
}
function decemberFixtures(){
  const inventory=[
    {id:'tofu',name:'EDEKA Bio Tofu natur',family_name:'Tofu',variant_label:'Tofu natur',quantity:200,unit:'g',is_active:true},
    {id:'smoke',name:'Räuchertofu',family_name:'Tofu',variant_label:'geräuchert',quantity:400,unit:'g',is_active:true},
    {id:'onion',name:'ELO Frost Zwiebelwürfel TK',family_name:'Zwiebeln TK gewürfelt',catalog_family_name:'Zwiebel',catalog_variant_label:'Zwiebelwürfel TK',quantity:1080,unit:'g',is_active:true},
    {id:'chili',name:'Chiliflocken',family_name:'Chiliflocken',quantity:40,unit:'g',is_active:true},
    {id:'carrot',name:'EDEKA Regional Bio Speisemöhren',family_name:'Karotten / Möhren',quantity:0,unit:'g',is_active:true}
  ];
  let id=0;
  const ing=(name,quantity,unit='g')=>({id:'i'+(++id),name,label:name,quantity,unit,inventory_id:null});
  const meal=(meal_date,meal_type,ingredients)=>({meal_date,meal_type,status:'planned',ingredients});
  return {inventory,products:[{id:'tofu-p',inventory_id:'tofu',product_name:'Tofu natur',package_quantity:200,package_unit:'g',active:true}],aliases:[],lots:[
    {id:'tofu-lot',inventory_id:'tofu',package_quantity:200,package_unit:'g',unopened_packages:1,opened_packages:0,purchased_on:'2026-11-28',best_before_date:'2027-01-19',storage_location:'Kühlschrank'}
  ],cart:[],meals:[
    meal('2026-12-05','breakfast',[ing('Karotten / Möhren',100)]),
    meal('2026-12-05','dinner',[ing('Tofu natur',350),ing('Chiliflocken',null,'nach Belieben'),ing('Safran',null,'nach Belieben')]),
    meal('2026-12-06','breakfast',[ing('Karotten / Möhren',80)]),
    meal('2026-12-06','dinner',[ing('Tofu natur',200),ing('Karotten / Möhren',410)]),
    meal('2026-12-07','breakfast',[ing('Karotten / Möhren',50)]),
    meal('2026-12-07','dinner',[ing('Zwiebel',60)]),
    meal('2026-12-08','dinner',[ing('Karotten / Möhren',150)])
  ]};
}
test('December 5 shopping: natural tofu, fresh/TK separation, overdue carrots, spice presence and pack sizes',()=>{
  const {resolver,f,sh}=decemberModules(),d=decemberFixtures();
  const gaps=f.deriveShopping(d);
  const tofu=gaps.find(g=>g.label==='Tofu natur');
  assert.equal(tofu.currentAvailable,200);
  assert.equal(tofu.missing,350);
  const carrots=gaps.filter(g=>/möhren|karotten/i.test(g.label));
  assert.equal(carrots.length,1);
  assert.equal(carrots[0].missing,790);
  assert.equal(carrots[0].buyFrom,'2026-12-05');
  assert.ok(!gaps.some(g=>/chiliflocken|zwiebel/i.test(g.label)));
  assert.equal(gaps.find(g=>g.label==='Safran').presenceOnly,true);
  assert.equal(resolver.resolve({item:{name:'Zwiebeln, frisch',unit:'g'},inventoryRows:d.inventory}).available,0);
  assert.equal(resolver.resolve({item:{name:'Zwiebeln, tiefgefroren',unit:'g'},inventoryRows:d.inventory}).available,1080);
  connect(sh,d,gaps);
  sh.state.food.manualFood=[{id:'old-chili',label:'Chiliflocken',quantity:1,unit:'Packung'}];
  const rows=sh.buildRows();
  assert.ok(!rows.some(r=>/chiliflocken/i.test(r.label)));
  const row=rows.find(r=>r.label==='Tofu, Natur');
  assert.match(row.currentStock,/200 g/);
  assert.match(row.primary,/350 g/);
  assert.match(row.packHint,/2 × 200 g/);
  assert.match(sh.shoppingCompactDescription(row),/05\.12\. · 350 g/);
});
test('overdue shopping does not orphan existing cart or checkout keys',()=>{
  const {f}=decemberModules(),d=decemberFixtures();
  d.pendingShoppingKeys=['free:karotten / möhren:g:2026-12-02'];
  const carrots=f.deriveShopping(d).filter(g=>/möhren|karotten/i.test(g.label));
  assert.equal(carrots.length,2);
  assert.equal(carrots.reduce((sum,g)=>sum+g.missing,0),790);
  d.pendingShoppingKeys=[];
  d.cart=[{shopping_key:'free:karotten / möhren:g:2026-12-05'}];
  assert.equal(f.deriveShopping(d).filter(g=>/möhren|karotten/i.test(g.label)).length,1);
});
test('next recipe date includes grams, not the monthly stockup amount',()=>{
  const {sh}=decemberModules();
  sh.state.food={gaps:[{label:'Hähnchenbrustfilet',unit:'g',missing:408,required:504,available:96,buyFrom:'2026-12-12',shortageDate:'2026-12-14',uses:[{date:'2026-12-14',quantity:504}]}],manualFood:[],cartKeys:[],inventory:[],mealPlanVerified:true,plannedShoppingUses:[
    {name:'Hähnchenbrustfilet',date:'2026-12-08',mealType:'dinner',quantity:165,unit:'g'},
    {name:'Hähnchenbrustfilet',date:'2026-12-09',mealType:'dinner',quantity:365,unit:'g'}
  ]};
  sh.state.general=[{id:'h',label:'Hähnchenbrustfilet',quantity:1280,unit:'g',category:'Lebensmittel',source:'food-stockup',status:'later',needed_by:'2026-12-03',notes:'Sofort portionsweise einfrieren.'}];
  const row=sh.buildRows().find(r=>r.id==='general:h');
  assert.equal(row.section,'later');
  assert.match(sh.shoppingCompactDescription(row),/08\.12\. · 165 g/);
});
test('Phase 3 has only receipt state; legacy and new receipt links counted once',()=>{
  const {sh}=decemberModules();
  sh.state.checkouts=[{id:'c',finance_transaction_id:'old',retailer:'Test',total_amount:9,completed_at:'2026-12-05T08:00:00+01:00'}];
  sh.state.checkoutReceipts=[{checkout_id:'c',finance_transaction_id:'old'},{checkout_id:'c',finance_transaction_id:'new'}];
  sh.state.checkoutItems=[{checkout_id:'c',label:'Hähnchenbrustfilet',inventory_id:'h',quantity:100,unit:'g'}];
  const markup=sh.purchasedMarkup();
  assert.match(markup,/2 Bons verknüpft/);
  assert.doesNotMatch(markup,/Einfrierplanung|Noch kein Bon zugeordnet/);
  assert.equal(sh.freezerTypeForItem({label:'Vollkornbrot'},{product_data:{freezer_suitable:true}}),'');
  assert.equal(sh.freezerTypeForItem({label:'Paprika'},null),'');
  assert.equal(sh.freezerTypeForItem({label:'Hähnchenbrustfilet'},null),'fleisch');
});

test('confirmed Saturday breakfast shopping override prevents a false checkout block',()=>{
  const {f,sh}=decemberModules(),d=decemberFixtures();
  const freshness=require('../food-freshness-v913.js');
  assert.equal(freshness.purchaseAllowed('2026-12-05','2026-12-05','breakfast'),false);
  d.extraShoppingDays=[{shopping_date:'2026-12-05',first_meal:'breakfast'}];
  const gaps=f.deriveShopping(d);
  const gap=gaps.find(g=>/möhren|karotten/i.test(g.label));
  assert.equal(gap.missing,790);
  assert.equal(freshness.purchaseAllowed('2026-12-05','2026-12-05','breakfast',d.extraShoppingDays),true);
  assert.equal(freshness.gapIssues(gap,d.products,d.extraShoppingDays).some(x=>x.block),false);
  connect(sh,d,gaps);
  sh.state.food.extraShoppingDays=d.extraShoppingDays;
  assert.equal(!!sh.buildRows().find(r=>r.label==='Möhren, frisch').blockPurchase,false);
  assert.equal(freshness.purchaseAllowed('2026-12-12','2026-12-12','breakfast',d.extraShoppingDays),false);
});


test('V957 FOOD allocation uses the shared variant resolver and presents tofu as a family with exact source',()=>{
  const resolver=require('../food-stock-resolver-v746.js');
  const f=loadSource('food-v544.js','function shoppingView(data)','{familyAllocationCandidates,ingredientFamilyHeading,ingredientQuantityForDisplay,setFixture:data=>{state=data;}}','',{window:{__modFoodStockResolverV746:resolver},Date:ShoppingDec5Date});
  const inventory=[
    {id:'tofu-n',name:'EDEKA Bio Tofu natur',family_name:'Tofu',catalog_family_name:'Tofu',variant_label:'Tofu natur',quantity:250,unit:'g',is_active:true},
    {id:'tofu-s',name:'Räuchertofu',family_name:'Tofu',catalog_family_name:'Tofu',variant_label:'geräuchert',quantity:400,unit:'g',is_active:true},
    {id:'toast',name:'Toastbrot, Vollkorn',family_name:'Toastbrot, Vollkorn',catalog_family_name:'Toastbrot',quantity:375,unit:'g',is_active:true},
    {id:'bread',name:'Vollkornbrot',family_name:'Vollkornbrot',quantity:500,unit:'g',is_active:true},
    {id:'sushi',name:'Sushireis',family_name:'Sushireis',catalog_family_name:'Reis',quantity:400,unit:'g',is_active:true},
    {id:'rice',name:'Parboiled Spitzenreis',family_name:'Reis',catalog_family_name:'Reis',quantity:756,unit:'g',is_active:true}
  ];
  f.setFixture({inventory,aliases:[],lots:[],meals:[],ingredientIdentities:[]});
  const tofu={name:'Tofu natur',label:'200 g Tofu natur',quantity:200,unit:'g'};
  const toast={name:'Toastbrot, Vollkorn',label:'4 Scheiben Toastbrot, Vollkorn · 150,0 g',quantity:150,unit:'g'};
  const ids=item=>Array.from(f.familyAllocationCandidates(item,inventory),x=>x.stock.id);
  assert.deepEqual(ids(tofu),['tofu-n']);
  assert.deepEqual(ids(toast),['toast']);
  assert.deepEqual(ids({name:'Sushireis',quantity:100,unit:'g'}),['sushi']);
  assert.deepEqual(ids({name:'Reis',quantity:85,unit:'g'}),['rice']);
  assert.equal(f.ingredientQuantityForDisplay(toast),'4 Scheiben');
  assert.equal(f.ingredientFamilyHeading(tofu,{allocations:[{inventoryId:'tofu-n',label:'EDEKA Bio Tofu natur',quantity:200}]}),'Tofu');
  assert.equal(f.ingredientFamilyHeading(tofu,null),'Tofu natur');
  assert.equal(f.ingredientFamilyHeading({name:'Rapsöl'},null),'Rapsöl');
});

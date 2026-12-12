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
  const sh=loadSource('shopping-v678.js','  const api={','{buildRows,shoppingCompactDescription,shoppingFamilyLabel,purchasedMarkup,freezerTypeForItem,shoppingPackSuggestion,stockReviewMarkup,articleChoices,articleSelectionPayload,articleChoiceMarkup,newArticleQueueMarkup,articleTestMarkup,checkoutSnapshot,rowMarkup,ARTICLE_TEST_ROWS_V961,isNewArticlePending,state}', '',context);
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
  assert.equal(row.section,'stockup');
  assert.match(row.primary,/408 g/);
  assert.match(sh.shoppingCompactDescription(row),/14\.12\./);
  assert.equal(sh.buildRows().find(r=>r.source==='food-gap').section,'later');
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

test('optional reserve does not hide current deficit and recalculates stale amount',()=>{
  const {sh}=decemberModules();
  const gap=(date,q)=>({label:'Hähnchenbrustfilet',unit:'g',missing:q,required:q,available:0,buyFrom:date,shortageDate:date,uses:[{date,quantity:q}]});
  sh.state.food={gaps:[gap('2026-12-05',100),gap('2026-12-09',408)],inventory:[],manualFood:[],cartKeys:[],mealPlanVerified:true,plannedShoppingUses:[{name:'Hähnchenbrustfilet',date:'2026-12-09',quantity:408,unit:'g'}]};
  sh.state.general=[{id:'h',label:'Hähnchenbrustfilet',quantity:1280,unit:'g',category:'Lebensmittel',source:'food-stockup',status:'now',needed_by:'2026-12-05'}];
  let rows=sh.buildRows();
  assert.equal(rows.find(r=>r.section==='now').foodAction.stockQuantity,100);
  assert.equal(rows.find(r=>r.section==='later').foodAction.stockQuantity,408);
  assert.equal(rows.find(r=>r.section==='stockup').checkoutOverrideQuantity,408);
  sh.state.food.gaps=[gap('2026-12-09',408)];
  rows=sh.buildRows();
  assert.equal(rows.filter(r=>r.section==='now').length,0);
  assert.equal(rows.find(r=>r.section==='stockup').checkoutOverrideQuantity,408);
  sh.state.food.gaps=[];
  assert.equal(sh.buildRows().filter(r=>r.section==='stockup').length,0);
});

// #542: existing stock, conditional freshness and physical bookings are distinct.
function reviewFixture(){
  const inventory=[
    {id:'cabbage',name:'Weißkohl',family_name:'Weißkohl',quantity:2024,unit:'g',is_active:true},
    {id:'tomato',name:'Tomate Mix · Mini Roma / Cherry gelb',family_name:'Tomaten',quantity:299,unit:'g',is_active:true},
    {id:'lemon',name:'Zitrone',family_name:'Zitrone',quantity:139,unit:'g',is_active:true},
    {id:'coriander',name:'Koriandersaat gemahlen',family_name:'Koriandersaat gemahlen',quantity:25,unit:'g',is_active:true},
    {id:'nutmeg',name:'Muskatnuss gemahlen',family_name:'Muskat',quantity:null,unit:'g',pending_weighing:true,note:'Nutzer bestätigt vorhanden; keine Mengenangabe.',is_active:true},
    {id:'corn',name:'Sonnenmais Konserve',family_name:'Mais',quantity:0,unit:'g',is_active:true}
  ];
  const aliases=[{inventory_id:'coriander',alias:'Koriander gemahlen'},{inventory_id:'nutmeg',alias:'Muskatnuss'}];
  const lots=[
    {id:'cabbage-lot',inventory_id:'cabbage',purchased_on:'2026-11-25',opened_remaining_quantity:2024,opened_remaining_unit:'g'},
    {id:'tomato-lot',inventory_id:'tomato',purchased_on:'2026-11-24',opened_remaining_quantity:299,opened_remaining_unit:'g'},
    {id:'lemon-lot',inventory_id:'lemon',purchased_on:'2026-11-18',unopened_packages:1,package_quantity:139,package_unit:'g',batch_data:{gross_piece_weight_g:139}}
  ];
  const products=[
    {id:'corn-small',inventory_id:'corn',product_name:'Sonnenmais',variant:'natursüß · 235 g Abtropfgewicht',package_quantity:300,package_unit:'g',product_data:{drained_weight_g:235},active:true},
    {id:'corn-big',inventory_id:'corn',product_name:'Sonnenmais',variant:'natursüß · 285 g Abtropfgewicht',package_quantity:340,package_unit:'g',product_data:{drained_weight_g:285},active:true}
  ];
  const ing=(id,name,quantity,unit='g')=>({id,name,label:name,quantity,unit,inventory_id:null});
  const meal=(meal_date,meal_type,ingredients)=>({meal_date,meal_type,status:'planned',ingredients});
  return {inventory,aliases,lots,products,cart:[],meals:[
    meal('2026-12-05','dinner',[ing('t1','Tomaten',299)]),
    meal('2026-12-06','dinner',[ing('w1','Weißkohl',2024),ing('c1','Koriander gemahlen',null,'nach Belieben')]),
    meal('2026-12-07','breakfast',[ing('t2','Tomaten',150),ing('m1','Sonnenmais Konserve',60)]),
    meal('2026-12-07','dinner',[ing('m2','Sonnenmais Konserve',225)]),
    meal('2026-12-08','dinner',[ing('l1','Zitrone',1,'Stück'),ing('n1','Muskatnuss',null,'nach Belieben')])
  ]};
}
test('old physical produce remains in stock; conditional review is separate from required purchase',()=>{
  const {f,sh}=decemberModules(),d=reviewFixture(),reviews=[];
  const before=JSON.stringify(d);
  const gaps=f.deriveShopping(d,reviews);
  assert.equal(JSON.stringify(d),before,'projection must never mutate physical stock');
  assert.ok(!gaps.some(g=>/weißkohl|zitrone/i.test(g.label)));
  assert.ok(reviews.some(r=>r.label==='Weißkohl'&&r.quantity===2024));
  assert.ok(reviews.some(r=>r.label==='Zitrone'&&r.quantity===1&&r.currentStock.includes('139 g')));
  const t=gaps.find(g=>/tomat/i.test(g.label));
  assert.equal(t.currentAvailable,299);
  assert.equal(t.missing,150);
  connect(sh,d,gaps);sh.state.food.stockReviews=reviews;
  assert.match(sh.buildRows().find(r=>/tomat/i.test(r.label)).currentStock,/299 g/);
  const markup=sh.stockReviewMarkup();
  assert.match(markup,/VORHANDENEN VORRAT PRÜFEN/);
  assert.match(markup,/2024|2\.024/);
  assert.doesNotMatch(markup,/data-shopping-cart/);
});
test('completed tomato meal changes current stock only after actual booking, not planning',()=>{
  const {f}=decemberModules(),d=reviewFixture();
  const prior=f.deriveShopping(d).find(g=>/tomat/i.test(g.label));
  assert.equal(prior.currentAvailable,299);
  assert.equal(prior.missing,150);
  d.meals[0].status='completed';
  d.meals[0].inventory_booked_at='2026-12-05T17:00:00Z';
  d.inventory.find(x=>x.id==='tomato').quantity=0;
  d.lots.find(x=>x.id==='tomato-lot').opened_remaining_quantity=0;
  const after=f.deriveShopping(d).find(g=>/tomat/i.test(g.label));
  assert.equal(after.currentAvailable,0);
  assert.equal(after.missing,150,'completed use must not be reserved again');
});
test('hard consumption date still blocks coverage without falsifying physical stock',()=>{
  const {f}=decemberModules(),d=reviewFixture(),reviews=[];
  const lot=d.lots.find(x=>x.id==='cabbage-lot');
  lot.best_before_date='2026-12-04';lot.batch_data={date_type:'use_by'};
  const g=f.deriveShopping(d,reviews).find(g=>/weißkohl/i.test(g.label));
  assert.equal(g.missing,2024);
  assert.equal(g.currentAvailable,2024);
  assert.ok(!reviews.some(r=>r.label==='Weißkohl'));
});
test('spice aliases resolve known positive and confirmed unweighed stock without fictitious grams',()=>{
  const {f}=decemberModules(),d=reviewFixture(),reviews=[];
  const gaps=f.deriveShopping(d,reviews);
  assert.ok(!gaps.some(g=>/koriander|muskat/i.test(g.label)));
  assert.ok(!reviews.some(r=>/muskat/i.test(r.label)));
  const nutmeg=d.inventory.find(x=>x.id==='nutmeg');
  assert.equal(nutmeg.quantity,null);
  nutmeg.note='Menge und Vorhandensein ungeklärt';
  const review2=[];
  assert.ok(!f.deriveShopping(d,review2).some(g=>/muskat/i.test(g.label)));
  assert.ok(review2.some(r=>/muskat/i.test(r.label)));
  nutmeg.quantity=0;nutmeg.pending_weighing=false;
  assert.ok(f.deriveShopping(d).some(g=>/muskat/i.test(g.label)&&g.presenceOnly&&g.missing===1));
});
test('actual corn package suggestion covers 285 g drained, not 300 g nominal',()=>{
  const {f,sh}=decemberModules(),d=reviewFixture();
  const gaps=f.deriveShopping(d);
  connect(sh,d,gaps);
  const corn=gaps.find(g=>/mais/i.test(g.label));
  assert.equal(corn.missing,285);
  assert.match(sh.shoppingPackSuggestion(corn),/1 × 340 g.*285 g Abtropfgewicht/);
  sh.state.products=d.products.filter(p=>p.id==='corn-small');
  assert.match(sh.shoppingPackSuggestion(corn),/2 × 300 g.*235 g Abtropfgewicht/);
});


test('V960 review buttons are lot-specific, and checking good leaves physical demand unchanged',()=>{
  const {f,sh}=decemberModules(),d=reviewFixture(),reviews=[];
  d.lots.forEach(l=>{l.updated_at='2026-12-05T05:30:00+00:00'});
  const before=f.deriveShopping(d,reviews);
  assert.ok(reviews.some(r=>r.lotIds.includes('cabbage-lot')));
  connect(sh,d,before);sh.state.food.inventoryLots=d.lots;sh.state.food.stockReviews=reviews;
  const markup=sh.stockReviewMarkup();
  assert.match(markup,/data-stock-review-lot="cabbage-lot"[^>]+data-stock-review-action="good"/);
  assert.match(markup,/data-stock-review-lot="tomato-lot"[^>]+data-stock-review-action="discard"/);
  assert.match(markup,/Noch gut/);
  assert.match(markup,/Hat ein Eigenleben entwickelt/);
  assert.doesNotMatch(markup,/data-shopping-cart/);
  const lot=d.lots.find(l=>l.id==='cabbage-lot');
  lot.batch_data={shopping_review_v960:{status:'good',checked_on:'2026-12-05',checked_at:lot.updated_at}};
  const afterReviews=[];
  assert.deepEqual(f.deriveShopping(d,afterReviews),before);
  assert.ok(!afterReviews.some(r=>r.label==='Weißkohl'));
  assert.ok(afterReviews.some(r=>/tomat/i.test(r.label)));
  assert.equal(d.inventory.find(i=>i.id==='cabbage').quantity,2024);
  lot.updated_at='2026-12-05T06:00:00+00:00';
  const changed=[];f.deriveShopping(d,changed);
  assert.ok(changed.some(r=>r.label==='Weißkohl'),'stock version change invalidates check');
  lot.updated_at=lot.batch_data.shopping_review_v960.checked_at;
  lot.batch_data.shopping_review_v960.checked_on='2026-12-04';
  const expired=[];f.deriveShopping(d,expired);
  assert.ok(expired.some(r=>r.label==='Weißkohl'),'yesterday is not today');
});
test('V960 confirmed spoiled lot recomputes only the uncovered purchase requirement',()=>{
  const {f}=decemberModules(),d=reviewFixture();
  const lot=d.lots.find(l=>l.id==='tomato-lot');
  lot.opened_remaining_quantity=199;
  d.inventory.find(i=>i.id==='tomato').quantity=199;
  const g=f.deriveShopping(d).filter(g=>/tomaten/i.test(g.label));
  assert.equal(g.reduce((n,x)=>n+x.missing,0),250);
  assert.ok(g.every(x=>x.currentAvailable===199));
  lot.opened_remaining_quantity=0;
  d.inventory.find(i=>i.id==='tomato').quantity=0;
  assert.equal(f.deriveShopping(d).filter(g=>/tomaten/i.test(g.label)).reduce((n,x)=>n+x.missing,0),449);
});
test('V960 a recorded good check does not override a real use-by date',()=>{
  const {f}=decemberModules(),d=reviewFixture();
  const lot=d.lots.find(l=>l.id==='cabbage-lot');
  lot.best_before_date='2026-12-04';
  lot.updated_at='2026-12-05T05:30:00+00:00';
  lot.batch_data={date_type:'use_by',shopping_review_v960:{status:'good',checked_on:'2026-12-05',checked_at:lot.updated_at}};
  assert.equal(f.deriveShopping(d).find(g=>g.label==='Weißkohl').missing,2024);
});


test('V961 concrete corn proposal and alternative preserve drained stock quantity and physical pack count',()=>{
  const {f,sh}=decemberModules(),d=reviewFixture();
  const gaps=f.deriveShopping(d);
  connect(sh,d,gaps);
  const corn=sh.buildRows().find(r=>/mais/i.test(r.label));
  assert.ok(corn);
  const choices=sh.articleChoices(corn);
  assert.equal(choices[0].product.id,'corn-big');
  const a=sh.articleSelectionPayload(corn,'corn-big');
  assert.equal(a.productId,'corn-big');assert.equal(a.quantity,285);assert.equal(a.unit,'g');
  assert.equal(a.purchaseData.outer_package_count,1);assert.equal(a.purchaseData.nominal_package_g,340);
  const b=sh.articleSelectionPayload(corn,'corn-small');
  assert.equal(b.quantity,470);assert.equal(b.purchaseData.outer_package_count,2);
  assert.equal(b.purchaseData.nominal_package_g,300);
  assert.match(sh.articleChoiceMarkup({...corn,section:'now'}),/Vorschlag übernehmen/);
  assert.match(sh.articleChoiceMarkup({...corn,section:'now'}),/Anderen bekannten Artikel wählen/);
  assert.match(sh.articleChoiceMarkup({...corn,section:'now'}),/Neuer Artikel/);
  assert.equal(d.inventory.find(i=>i.id==='corn').quantity,0);
});
test('V961 new article has no invented product, inventory or actual quantity and enters the pending list',()=>{
  const {f,sh}=decemberModules(),d=reviewFixture();
  const gaps=f.deriveShopping(d);connect(sh,d,gaps);
  const corn=sh.buildRows().find(r=>/mais/i.test(r.label));
  const p=sh.articleSelectionPayload(corn,'new');
  assert.equal(p.productId,null);assert.equal(p.inventoryId,null);assert.equal(p.quantity,null);assert.equal(p.unit,null);
  assert.equal(p.purchaseData.new_article_pending,true);
  sh.state.food.cartKeys=[corn.key];
  sh.state.substitutions=[{id:'choice-test',shopping_key:corn.key,status:'cart',original_label:corn.label,original_quantity:285,original_unit:'g',replacement_label:p.label,replacement_quantity:p.quantity,replacement_unit:p.unit,replacement_product_id:p.productId,replacement_inventory_id:p.inventoryId,purchase_data:p.purchaseData}];
  sh.buildRows();
  const saved=sh.checkoutSnapshot().find(i=>i.key===corn.key);
  assert.equal(saved.plannedQuantity,285);assert.equal(saved.productId,null);assert.equal(saved.inventoryId,null);
  assert.equal(sh.isNewArticlePending(saved),true);
  assert.match(sh.newArticleQueueMarkup(),/PRODUKTSTAMM ERWEITERN/);
  sh.state.food.cartKeys=[];sh.state.substitutions=[];sh.buildRows();
  assert.equal(sh.newArticleQueueMarkup(),'');
  assert.equal(d.inventory.find(i=>i.id==='corn').quantity,0);
});
test('V961 isolated test ingredients are never part of real checkout rows',()=>{
  const {f,sh}=decemberModules(),d=reviewFixture();
  connect(sh,d,f.deriveShopping(d));sh.buildRows();
  assert.equal(sh.ARTICLE_TEST_ROWS_V961.length,3);
  assert.match(sh.articleTestMarkup(),/TESTBEREICH/);
  assert.equal(sh.checkoutSnapshot().length,0);
  const corn={...sh.ARTICLE_TEST_ROWS_V961[1],articleTest:true};
  assert.equal(sh.articleSelectionPayload(corn,'test-corn-a').quantity,285);
  assert.equal(sh.articleSelectionPayload(corn,'test-corn-b').quantity,470);
  assert.equal(sh.articleSelectionPayload(corn,'new').quantity,null);
});


test('V963 product selection is compact and exclusively Phase 1, while cart preserves selected product',()=>{
  const {f,sh}=decemberModules(),d=reviewFixture();
  connect(sh,d,f.deriveShopping(d));
  const corn=sh.buildRows().find(r=>/mais/i.test(r.label));
  assert.ok(corn);
  const phase1={...corn,section:'now',inCart:false};
  const markup=sh.rowMarkup(phase1);
  assert.match(markup,/shopping-proposal-label-v963/);
  assert.match(markup,/natursüß · 285 g Abtropfgewicht/);
  assert.match(markup,/data-article-choice="corn-big"/);
  assert.match(markup,/data-article-choice="known"/);
  assert.match(markup,/data-article-choice="new"/);
  assert.doesNotMatch(markup,/shopping-add-entry-v683|data-shopping-substitute=/);
  const selected={...phase1,section:'cart',inCart:true,substitution:{replacement_label:'Sonnenmais · natursüß · 285 g Abtropfgewicht',replacement_quantity:285,replacement_unit:'g',purchase_data:{article_choice:'known'}}};
  assert.equal(sh.articleChoiceMarkup(selected),'');
  const cartMarkup=sh.rowMarkup(selected);
  assert.match(cartMarkup,/PRODUKT GEWÄHLT/);
  assert.match(cartMarkup,/data-shopping-cart=/);
  assert.doesNotMatch(cartMarkup,/data-article-choice=|data-shopping-substitute=/);
  assert.equal(sh.articleChoiceMarkup({...phase1,section:'later'}),'');
  assert.equal(sh.articleChoiceMarkup({...phase1,blockPurchase:true}),'');
  assert.equal(sh.articleChoiceMarkup({...phase1,section:'now',inCart:true}),'');
});

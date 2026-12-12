'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const p=require('../food-freshness-v913.js');
const read=filename=>fs.readFileSync(path.join(__dirname,'..',filename),'utf8');

test('fruit, vegetables, dairy, bread and long-storable exceptions',()=>{
  assert.equal(p.classify({name:'Avocado Hass'}),'fruit');
  assert.equal(p.classify({name:'Frische rote Blockpaprika'}),'vegetable');
  assert.equal(p.classify({name:'Körniger Frischkäse'}),'dairy');
  assert.equal(p.classify({name:'Magerquark'}),'dairy');
  assert.equal(p.classify({name:'Vollkornbrot'}),'bread');
  assert.equal(p.classify({name:'Vollkornwraps'}),'wrap');
  assert.equal(p.classify({name:'Kartoffeln'}),'durable');
  assert.equal(p.classify({name:'Zwiebeln'}),'durable');
  assert.equal(p.classify({name:'Knoblauch'}),'durable');
  assert.equal(p.classify({name:'TK-Erbsen'}),null);
});

test('Saturday shopping after breakfast and Wednesday after snack',()=>{
  assert.equal(p.purchaseAllowed('2026-11-21','2026-11-21','breakfast'),false);
  assert.equal(p.purchaseAllowed('2026-11-21','2026-11-21','lunch'),true);
  assert.equal(p.purchaseAllowed('2026-11-25','2026-11-25','snack'),false);
  assert.equal(p.purchaseAllowed('2026-11-25','2026-11-25','dinner'),true);
});

test('Closed dairy follows MHD; opening starts the separate clock (#525)',()=>{
  assert.equal(p.deadline('2026-11-21','dairy'),null);
  assert.equal(p.afterDeadline('2026-11-21','dairy','2026-12-01','lunch',{mhd:'2026-12-10'}),false);
  assert.equal(p.deadline('2026-11-21','dairy',{openedOn:'2026-11-25'}),'2026-12-02');
  assert.equal(p.deadline('2026-11-21','dairy',{openedOn:'2026-11-25',item:{name:'Feta / Hirtenkäse'}}),'2026-11-28');
  assert.equal(p.deadline('2026-11-21','dairy',{openedOn:'2026-11-25',item:{name:'Mozzarella Light'}}),'2026-11-28');
});

test('MHD overrides week and bread ideal week has up to 14 days max',()=>{
  assert.equal(p.deadline('2026-11-21','dairy',{mhd:'2026-11-24'}),'2026-11-24');
  assert.equal(p.afterDeadline('2026-11-21','dairy','2026-11-25','dinner',{mhd:'2026-11-24'}),true);
  assert.equal(p.deadline('2026-11-21','bread'),'2026-12-05');
  assert.equal(p.deadline('2026-11-21','wrap'),null);
  assert.equal(p.deadline('2026-11-21','durable'),null);
});

test('Opened canned item is due within seven days, unknown opening not invented',()=>{
  assert.equal(p.deadline('2026-11-21','canned',{openedOn:'2026-11-23'}),'2026-11-30');
  assert.equal(p.deadline('2026-11-21','canned'),null);
  assert.equal(p.deadline(null,'dairy',{mhd:'2026-11-25'}),'2026-11-25');
});

test('fruit grocery gaps get timely-use and pack-size warnings',()=>{
  const item={label:'Avocado Hass',inventory_id:'a',buyFrom:'2026-11-21',
    missing:1,unit:'Stück',uses:[{date:'2026-11-23',mealType:'dinner',quantity:1}]};
  const products=[{inventory_id:'a',package_unit:'Stück',package_quantity:5,active:true}];
  assert(p.gapIssues(item,products).some(i=>i.type==='pack'));
  assert.equal(p.gapIssues(item,[...products,{inventory_id:'a',package_unit:'Stück',package_quantity:1,active:true}]).length,0);
  assert(p.gapIssues({...item,uses:[{date:'2026-11-30',mealType:'dinner',quantity:1}]},[]).some(i=>i.type==='window'));
});

test('wrong shopping-slot cannot be silently bought for a prior meal',()=>{
  const gap={label:'Magerquark',buyFrom:'2026-11-25',missing:200,unit:'g',
    uses:[{date:'2026-11-25',mealType:'snack',quantity:200}]};
  assert(p.gapIssues(gap,[]).some(i=>i.type==='slot'&&i.block));
});

test('MHD-limited lot audit has no phantom certainty when unknown',()=>{
  const data={
    today:'2026-11-22',
    inventory:[{id:'q',name:'Magerquark',quantity:300,unit:'g'}],
    meals:[{meal_date:'2026-11-24',meal_type:'dinner',status:'planned',
      ingredients:[{inventory_id:'q',name:'Magerquark',quantity:100,unit:'g'}]}],
    lots:[{inventory_id:'q',unopened_packages:1,purchased_on:'2026-10-24',
      best_before_date:'2026-11-02',opened_remaining_quantity:0}]
  };
  assert(p.planIssues(data).some(i=>i.type==='lot'&&i.block));
  assert(p.planIssues({...data,lots:[{inventory_id:'q',unopened_packages:1,best_before_date:null,purchased_on:null}]}).some(i=>i.type==='unknown'&&i.block));
});

test('automatic reserve without proven consumption is blocked, matching consumption allowed',()=>{
  const row={label:'Avocado Hass',general:{source:'food-stockup',needed_by:'2026-11-25'}};
  assert.equal(p.stockupIssues(row,[])[0].block,true);
  assert.equal(p.stockupIssues(row,[{name:'Avocado Hass',date:'2026-11-27'}]).length,0);
  assert.equal(p.stockupIssues({...row,general:{source:'manual'}},[]).length,0);
});

test('V1 uses one policy in both area loaders and displays actionable warnings',()=>{
  const loader=read('area-runtime-v609.js');
  const food=read('food-v544.js');
  const shopping=read('shopping-v678.js');
  assert.match(loader,/food-freshness-v913\.js/);
  assert.match(food,/ModFoodFreshnessV913\?\.auditPlan/);
  assert.match(food,/ModFoodFreshnessV913\?\.classify/);
  assert.match(shopping,/freshness\.stockupIssues/);
  assert.match(shopping,/row\.blockPurchase/);
  assert.match(shopping,/Einkauf gestoppt/);
});

test('V1 opening date is shown or explicitly unknown and editable without guessed dates',()=>{
  const food=read('food-v544.js');
  assert.match(food,/Öffnungsdatum unbekannt/);
  assert.match(food,/data-food-opened-date-lot/);
  assert.match(food,/openedDateInventoryLotModal/);
  assert.match(food,/batch_data:metadata/);
  assert.match(food,/\.eq\('updated_at',lot\.updated_at\)/);
  assert.match(food,/openedOn>todayIso\(\)/);
});

test('refrigerated meat only up to two days, frozen meat is handled separately',()=>{
  assert.equal(p.classify({name:'Hähnchenbrustfilet'}),'meat');
  assert.equal(p.deadline('2026-11-21','meat'),'2026-11-23');
  const gap={label:'Hähnchenbrustfilet',buyFrom:'2026-11-21',missing:300,unit:'g',
    uses:[{date:'2026-11-25',mealType:'dinner',quantity:300}]};
  assert(p.gapIssues(gap,[]).some(i=>i.type==='freeze'&&!i.block));
});

test('shelf-stable automatic buffer is not mistaken for unused fresh food',()=>{
  assert.equal(p.stockupIssues({label:'Langkornreis trocken',general:{source:'food-stockup',needed_by:'2026-11-25'}},[]).length,0);
  assert.equal(p.stockupIssues({label:'Avocado Hass',general:{source:'food-stockup',needed_by:'2026-11-25'}},[])[0].block,true);
});

test('Fruit retains shopping windows, vegetables use one week; MHD may shorten',()=>{
  assert.equal(p.deadline('2026-11-25','fruit'),'2026-11-28');
  assert.equal(p.deadline('2026-11-25','vegetable',{mhd:'2026-12-02'}),'2026-12-02');
  assert.equal(p.deadline('2026-11-25','fruit',{mhd:'2026-11-26'}),'2026-11-26');
  assert.equal(p.afterDeadline('2026-11-25','vegetable','2026-11-28','breakfast'),false);
  assert.equal(p.classify({name:'Glasnudeln'}),null);
  assert.equal(p.classify({name:'Passierte Tomaten'}),'canned');
  assert.equal(p.classify({name:'H-Milch 1,5 %'}),'shelf_milk');
  assert.equal(p.deadline('2026-11-25','shelf_milk',{mhd:'2027-02-01'}),'2027-02-01');
  assert.equal(p.deadline('2026-11-25','shelf_milk',{openedOn:'2026-11-25'}),'2026-12-09');
});

test('Flavoured drinks are not fresh fruit',()=>{assert.equal(p.classify({name:'HOLY Hydration Orange'}),null);});

test('actual stockup display names match original recipe identities without disabling the guard',()=>{
 const today='2026-11-25';
 const beef={label:'Mageres Rinderhack (ca. 5 % Fett)',general:{label:'Rinderhackfleisch Light',source:'food-stockup',needed_by:today}};
 const corn={label:'Mais (Dose)',general:{label:'Mais',source:'food-stockup',needed_by:today}};
 const uses=[{name:'Rinderhackfleisch Light',date:today,quantity:310,unit:'g'},{name:'Mais',date:today,quantity:100,unit:'g'}];
 assert.equal(p.stockupIssues(beef,uses).length,0);
 assert.equal(p.stockupIssues(corn,uses).length,0);
 const family=name=>({ 'Rinderhackfleisch Light':'lean_beef','Mageres Rinderhack (ca. 5 % Fett)':'lean_beef','Mais':'canned_corn','Mais (Dose)':'canned_corn','Sonnenmais Konserve':'canned_corn','Hackfleisch gemischt':'mixed_mince','Maismehl':'corn_flour' }[name]||name);
 assert.equal(p.stockupIssues(corn,[{name:'Sonnenmais Konserve',date:today}],family).length,0);
 assert.equal(p.stockupIssues(beef,[{name:'Hackfleisch gemischt',date:today}],family)[0].block,true);
 assert.equal(p.stockupIssues(corn,[{name:'Maismehl',date:today}],family)[0].block,true);
 assert.equal(p.stockupIssues(beef,[],family)[0].block,true);
 assert.equal(p.stockupIssues(corn,[{name:'Mais',date:'2026-11-24'}],family)[0].block,true);
});


test('unused dairy and opened cans are detected even when no recipe uses them',()=>{
  const inventory=[{id:'q',name:'Skyr Natur',unit:'g',quantity:500},{id:'a',name:'Freshona Ananasstücke im eigenen Saft',unit:'g',quantity:159},{id:'m',name:'Sonnenmais Konserve',unit:'g',quantity:185}];
  const lots=[{id:'q1',inventory_id:'q',package_quantity:500,package_unit:'g',unopened_packages:1,purchased_on:'2026-11-06',best_before_date:'2026-11-22'},
    {id:'a1',inventory_id:'a',opened_packages:1,opened_remaining_quantity:159,opened_remaining_unit:'g',package_quantity:340,package_unit:'g'},
    {id:'m1',inventory_id:'m',opened_packages:1,opened_remaining_quantity:185,opened_remaining_unit:'g',package_quantity:285,package_unit:'g',batch_data:{opened_on:'2026-11-25'},best_before_date:'2030-07-23'}];
  const snapshot=JSON.stringify({inventory,lots});
  const result=p.projectRestUsage({inventory,lots,today:'2026-12-01'});
  assert.equal(p.classify(inventory[1]),'canned');assert.equal(p.classify(inventory[2]),'canned');
  assert(result.issues.some(i=>i.subject==='Skyr Natur'&&i.type==='rest'&&i.block));
  assert(result.issues.some(i=>i.subject===inventory[1].name&&i.type==='unknown'));
  assert(result.issues.some(i=>i.subject===inventory[2].name&&i.type==='rest'&&i.message.includes('185 g')));
  assert.equal(result.ready,false);
  assert.equal(JSON.stringify({inventory,lots}),snapshot,'forecast cannot change physical stock');
});
const use=(id,date,quantity,inventory_id='c',name='Kichererbsen abgetropft')=>({meal_date:date,meal_type:'dinner',status:'planned',ingredients:[{id,inventory_id,name,quantity,unit:'g'}]});
test('mixed open and sealed cans have distinct clocks and quantity is never counted twice',()=>{
  const inventory=[{id:'c',name:'Kichererbsen abgetropft',unit:'g',quantity:380}];
  const lots=[{id:'c1',inventory_id:'c',product_id:'p',unopened_packages:1,opened_packages:1,opened_remaining_quantity:115,opened_remaining_unit:'g',package_quantity:265,package_unit:'g',best_before_date:'2029-10-06',batch_data:{opened_on:'2026-11-18'}}];
  const products=[{id:'p',product_data:{max_calendar_days_from_open_including_opening_day:3}}];
  const result=p.projectRestUsage({today:'2026-12-01',inventory,lots,products,meals:[use('a','2026-12-01',135),use('b','2026-12-03',130),use('c','2026-12-04',10)]});
  assert.deepEqual(result.coverage.map(r=>r.supplied),[135,130,0]);
  assert(result.issues.some(i=>i.type==='rest'&&i.message.includes('115 g')&&i.message.includes('2026-11-20')));
  assert(result.shortages.some(i=>i.ingredientId==='c'&&i.quantity===10));
});
test('sealed dairy may be opened later, but projected partial pack must be used within seven days',()=>{
  const inventory=[{id:'q',name:'Magerquark',unit:'g',quantity:500}];
  const lots=[{id:'q1',inventory_id:'q',unopened_packages:1,package_quantity:500,package_unit:'g',purchased_on:'2026-11-20',best_before_date:'2026-12-18'}];
  const result=p.projectRestUsage({today:'2026-12-01',inventory,lots,meals:[use('a','2026-12-01',180,'q','Magerquark'),use('b','2026-12-10',200,'q','Magerquark')]});
  assert.deepEqual(result.coverage.map(r=>r.supplied),[180,0]);
  assert(result.issues.some(i=>i.type==='rest'&&i.message.includes('320 g')&&i.message.includes('2026-12-08')));
});
test('milk planning exception does not falsely certify food safety',()=>{
  const inventory=[{id:'m',name:'H-Milch 1,5 %',unit:'ml',quantity:168}];
  const lots=[{id:'m1',inventory_id:'m',opened_packages:1,opened_remaining_quantity:168,opened_remaining_unit:'ml',package_quantity:1000,package_unit:'ml',batch_data:{opened_on:'2026-11-22'},best_before_date:'2027-03-28'}];
  const result=p.projectRestUsage({today:'2026-12-01',inventory,lots,meals:[{meal_date:'2026-12-01',meal_type:'snack',status:'planned',ingredients:[{id:'m-use',inventory_id:'m',name:'H-Milch 1,5 %',quantity:168,unit:'ml'}]}]});
  assert.equal(result.coverage[0].supplied,168);
  assert(result.issues.some(i=>i.type==='milk-review'&&!i.block));
  assert(!result.issues.some(i=>i.block));
});
test('leftover meals do not consume the source ingredients a second time',()=>{
 const meal=use('a','2026-12-01',100);
 const prep={...use('b','2026-12-02',100),source_meal_id:'source'};
 assert.equal(p.plannedUses([meal,prep],'2026-12-01').length,1);
});


test('rest day policy protects deadlines and reserves Saturday and Monday regular uses',()=>{
 const gap=(name,buy,uses,id)=>({label:name,inventory_id:id,unit:'g',buyFrom:buy,missing:uses.reduce((s,u)=>s+u.quantity,0),required:uses.reduce((s,u)=>s+u.quantity,0),uses});
 const meal=(date,quantity,mealType='dinner')=>({date,quantity,mealType});
 const products=[{id:'p1',inventory_id:'carrot',package_quantity:1000,package_unit:'g'},{id:'p2',inventory_id:'berries',package_quantity:250,package_unit:'g'}];
 const forecast=(gaps)=>p.projectPurchaseRests({gaps,products,today:'2026-12-01',horizon:'2026-12-23'}).suggestions;
 const wed=forecast([gap('Möhren','2026-12-02',[meal('2026-12-03',500)],'carrot')]);
 assert.deepEqual(wed.map(x=>[x.date,x.quantity]),[['2026-12-04',500]]);
 const sat=forecast([gap('Möhren','2026-12-05',[meal('2026-12-08',500)],'carrot')]);
 assert.deepEqual(sat.map(x=>[x.date,x.quantity]),[['2026-12-11',500]]);
 const fruit=forecast([gap('Himbeeren','2026-12-02',[meal('2026-12-03',100),meal('2026-12-05',50,'breakfast')],'berries')]);
 assert.deepEqual(fruit.map(x=>[x.date,x.quantity]),[['2026-12-04',100]]);
 const weekend=forecast([gap('Himbeeren','2026-12-05',[meal('2026-12-07',50,'snack')],'berries')]);
 assert.deepEqual(weekend.map(x=>[x.date,x.quantity]),[['2026-12-06',200]]);
 assert.equal(p.restTarget({kind:'canned',bought:'2026-12-05',availableFrom:'2026-12-05',until:'2026-12-07',today:'2026-12-05'}),'2026-12-05');
 assert.equal(p.restTarget({kind:'fruit',bought:'2026-12-05',until:'2026-12-07',today:'2026-12-07'}),'2026-12-07');
 assert.equal(p.restTarget({kind:'fruit',bought:'2026-12-05',until:'2026-12-07',today:'2026-12-08'}),null);
 assert.equal(p.deadline('2026-12-02','fruit',{product:{product_data:{fresh_use_within_days:2}}}),'2026-12-04');
});
test('existing carrot pack reserves later scheduled Saturday breakfast, without mutating stock',()=>{
 const inventory=[{id:'m',name:'Möhren',quantity:800,unit:'g'}];
 const lots=[{id:'l',inventory_id:'m',purchased_on:'2026-11-28',package_quantity:1000,package_unit:'g',opened_packages:1,opened_remaining_quantity:800,opened_remaining_unit:'g',batch_data:{opened_on:'2026-11-30'}}];
 const meals=[use('a','2026-12-02',100,'m','Möhren'),use('b','2026-12-03',100,'m','Möhren'),use('c','2026-12-04',50,'m','Möhren'),{...use('d','2026-12-05',100,'m','Möhren'),meal_type:'breakfast'}];
 const data={inventory,lots,meals,today:'2026-12-01'};
 assert.deepEqual(p.projectProduceRests(data).suggestions.map(x=>[x.date,x.quantity]),[['2026-12-04',450]]);
 assert.equal(p.projectProduceRests({...data,meals:[...meals,use('extra','2026-12-04',450,'m','Möhren')]}).suggestions.length,0);
 assert.equal(inventory[0].quantity,800);
});
test('projected pack reserve can serve later purchase-window demand before rest-day allocation',()=>{
 const gap=(date,quantity,buy)=>({label:'Möhren',inventory_id:'m',unit:'g',buyFrom:buy,missing:quantity,required:quantity,uses:[{date,quantity,mealType:'dinner'}]});
 const result=p.projectPurchaseRests({today:'2026-12-01',horizon:'2026-12-23',products:[{id:'p',inventory_id:'m',package_quantity:1000,package_unit:'g'}],gaps:[gap('2026-12-03',300,'2026-12-02'),gap('2026-12-06',200,'2026-12-05')]});
 assert.deepEqual(result.suggestions.map(x=>[x.date,x.quantity]),[['2026-12-04',500]]);
});

test('live pantry flavor names, dry ingredients, living herbs and frozen lots are exempt',()=>{
 const names=['Cola Zero Mango','Kürbiskerne','Paprikapulver edelsüß','Kräuter der Provence','nimm2 Sommer Hit Wassermelone-Mango','Salatkernmix','GUT&GÜNSTIG Lungo Kaffeekapseln (orange)','REWE Regional Schnittlauch im Topf'];
 for(const name of names)assert.equal(p.classify({name}),null,name);
 const inventory=[{id:'b',name:'Wild-Heidelbeeren',unit:'g',quantity:410}];
 const lots=[{id:'l',inventory_id:'b',product_id:'p',purchased_on:'2026-09-30',package_quantity:750,package_unit:'g',opened_remaining_quantity:410,opened_remaining_unit:'g',storage_location:'Tiefkühler'}];
 const products=[{id:'p',variant:'tiefgefroren',product_data:{storage:'tiefgekühlt'}}];
 assert.deepEqual(p.projectProduceRests({inventory,lots,products,today:'2026-12-01'}),{suggestions:[],issues:[]});
});

test('285 g corn need chooses the evidenced 285 g can, not two 235 g cans',()=>{
 const gap={label:'Sonnenmais Konserve',inventory_id:'corn',unit:'g',buyFrom:'2026-12-12',missing:285,required:285,uses:[{date:'2026-12-14',mealType:'breakfast',quantity:60},{date:'2026-12-14',mealType:'dinner',quantity:225}]};
 const products=[{id:'p1',inventory_id:'corn',package_quantity:300,package_unit:'g',product_data:{drained_weight_g:235}},{id:'p2',inventory_id:'corn',package_quantity:340,package_unit:'g',product_data:{drained_weight_g:285}}];
 assert.deepEqual(p.projectPurchaseRests({gaps:[gap],products,today:'2026-12-01',horizon:'2026-12-23'}).suggestions,[]);
});


test('shopping conditionally reserves old actual MHD stock without relaxing the strict plan audit',()=>{
  const data={today:'2026-12-01',
    inventory:[{id:'y',name:'Naturjoghurt',quantity:300,unit:'g'}],
    lots:[{id:'yl',inventory_id:'y',unopened_packages:1,package_quantity:300,package_unit:'g',best_before_date:'2026-11-29',batch_data:{date_type:'MHD'}}],
    meals:[
      {meal_date:'2026-12-01',meal_type:'breakfast',status:'planned',ingredients:[{id:'a',inventory_id:'y',name:'Naturjoghurt',quantity:100,unit:'g'}]},
      {meal_date:'2026-12-02',meal_type:'breakfast',status:'planned',ingredients:[{id:'b',inventory_id:'y',name:'Naturjoghurt',quantity:100,unit:'g'}]},
      {meal_date:'2026-12-10',meal_type:'breakfast',status:'planned',ingredients:[{id:'c',inventory_id:'y',name:'Naturjoghurt',quantity:100,unit:'g'}]}
    ]};
  const snapshot=JSON.stringify(data);
  assert.equal(p.projectRestUsage(data).coverage[0].supplied,0);
  const review=p.projectRestUsage({...data,conditionalExisting:true});
  assert.equal(review.coverage[0].supplied,100);
  assert.equal(review.coverage[0].reviewQuantity,100);
  assert.equal(review.coverage[1].reviewQuantity,100);
  assert.equal(review.coverage[2].supplied,0,'new projected opening window is still binding');
  assert.equal(JSON.stringify(data),snapshot);
  data.lots[0].batch_data.date_type='use_by';
  assert.equal(p.projectRestUsage({...data,conditionalExisting:true}).coverage[0].supplied,0);
});
test('confirmed opening safety limit is not converted into a soft planning warning',()=>{
  const data={today:'2026-12-01',
    inventory:[{id:'m',name:'H-Milch 1,5 %',quantity:500,unit:'ml'}],
    lots:[{id:'ml',inventory_id:'m',product_id:'mp',opened_remaining_quantity:500,opened_remaining_unit:'ml',opened_packages:1,package_quantity:1000,package_unit:'ml',best_before_date:'2027-01-01',batch_data:{opened_on:'2026-11-10'}}],
    products:[{id:'mp',product_data:{after_open_use_within_days:3}}],
    meals:[{meal_date:'2026-12-01',meal_type:'breakfast',status:'planned',ingredients:[{id:'a',inventory_id:'m',name:'H-Milch 1,5 %',quantity:200,unit:'ml'}]}]};
  assert.equal(p.projectRestUsage({...data,conditionalExisting:true}).coverage[0].supplied,0);
  data.products[0].product_data={};
  const result=p.projectRestUsage({...data,conditionalExisting:true});
  assert.equal(result.coverage[0].supplied,200);
  assert.equal(result.coverage[0].reviewQuantity,200);
});

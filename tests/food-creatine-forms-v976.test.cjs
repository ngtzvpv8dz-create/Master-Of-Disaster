'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const food=fs.readFileSync(path.join(__dirname,'..','food-v544.js'),'utf8');
const nutrition=fs.readFileSync(path.join(__dirname,'..','food-nutrition-v711.js'),'utf8');
function extract(src,start,end){
  const a=src.indexOf(start),b=src.indexOf(end,a+start.length);
  assert(a>=0&&b>a); return src.slice(a,b);
}
function ui(){
  const state={inventory:[
    {id:'g',name:'Creatine Gummies Mango',quantity:120,unit:'g',is_active:true,opened:true},
    {id:'p',name:'Ultrapure Creatine Fresh Cherry Pulver',quantity:250,unit:'g',is_active:true},
    {id:'s',name:'ESN Ultrapure Creatine Sticks Fresh Cherry',quantity:0,unit:'g',is_active:true}
  ],products:[{inventory_id:'g',active:true,product_data:{gummies_per_serving:4},nutrition_per_100:{energy_kcal:331,protein_g:5.3}}],intakes:[]};
  const sourceState={intakes:'cloud',inventory:'cloud',products:'cloud'};
  const context={state,sourceState,todayIso:()=> '2026-12-25',
    plusDays:(date,n)=>new Date(Date.parse(date+'T00:00:00Z')+n*86400000).toISOString().slice(0,10),
    esc:s=>String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;')};
  vm.createContext(context);
  vm.runInContext(extract(food,'  const CREATINE_ALTERNATION_START=','  async function confirmCreatineIntake(')+
    '\nthis.render=dailyCreatineReminderMarkup;this.fallback=creatineFallbackMarkup;this.choices=creatineStockChoices;this.preferred=creatinePreferredStock;',context);
  return context;
}
test('new creatine forms alternate from Christmas; both doses are explicit',()=>{
  const x=ui(),html=x.render({meal_date:'2026-12-25',meal_type:'breakfast'});
  assert.match(html,/4 Gummies · Gummies Mango/);
  assert.match(html,/66,2 kcal · 1,06 g Protein/);
  assert.match(html,/data-food-creatine-inventory="g"/);
  assert.match(html,/2 Messlöffel \(4 g\) · Pulver Fresh Cherry · 62 Portionen/);
  assert.doesNotMatch(html,/1 Stick/);
  const next=x.render({meal_date:'2026-12-26',meal_type:'breakfast'});
  assert.match(next,/2 Messlöffel \(4 g\) · Pulver Fresh Cherry/);
  assert.doesNotMatch(next,/data-food-creatine-confirm=/);
  assert.equal(x.state.inventory[0].quantity,120);
});
test('future recommendation is based on available whole daily portions',()=>{
  const x=ui();
  x.state.inventory[0].quantity=20;
  const future=x.preferred('2026-12-27',x.choices('2026-12-27'));
  assert.equal(future.id,'p');
  x.state.inventory[1].quantity=2;
  assert.equal(x.preferred('2026-12-27',x.choices('2026-12-27')),null);
});
test('confirmed gummy never shows a second confirmation; no skipped-breakfast blocker',()=>{
  const x=ui();
  assert.match(x.fallback('2026-12-25',[{meal_type:'dinner'}]),/Einnehmen/);
  assert.equal(x.fallback('2026-12-25',[{meal_type:'breakfast'}]),'');
  x.state.intakes=[{intake_date:'2026-12-25',confirmed_at:'now',supplement_code:'esn_creatine_gummies',
    inventory_name:'Gummies Mango',quantity_g:20,nutrition_snapshot:{energy_kcal:331,protein_g:5.3}}];
  const html=x.render({meal_date:'2026-12-25',meal_type:'breakfast'});
  assert.match(html,/4 Gummies · Gummies Mango · 20 g gebucht/);
  assert.match(html,/Eingenommen/);
  assert.doesNotMatch(html,/data-food-creatine-confirm/);
  x.state.intakes=[{intake_date:'2026-12-20',confirmed_at:'then',supplement_code:'esn_creatine_stick',variant_label:'Fresh Cherry',quantity_g:4}];
  assert.match(x.render({meal_date:'2026-12-20',meal_type:'breakfast'}),/1 Stick · Fresh Cherry · 4 g gebucht/);
});
test('gummies add declared nutrition once, powder does not invent calories',()=>{
  const ctx={number:x=>x==null||x===''?null:Number(x)};
  vm.createContext(ctx);
  vm.runInContext(extract(nutrition,'  function addConfirmedCreatineToDays(','  function dailySummary(')+'\nthis.add=addConfirmedCreatineToDays;',ctx);
  const gummy={intake_date:'2026-12-25',confirmed_at:'now',supplement_code:'esn_creatine_gummies',quantity_g:20,
    nutrition_snapshot:{energy_kcal:331,protein_g:5.3}};
  const totals=ctx.add(new Map(),[gummy,gummy,{intake_date:'2026-12-26',confirmed_at:'now',supplement_code:'esn_creatine_powder',quantity_g:4}]);
  assert.equal(totals.get('2026-12-25').kcal,66.2);
  assert.equal(totals.get('2026-12-25').protein,1.06);
  assert.equal(totals.has('2026-12-26'),false);
});

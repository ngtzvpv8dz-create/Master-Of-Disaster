const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../food-nutrition-v711.js'),'utf8');
const wait=(ms=0)=>new Promise(resolve=>setTimeout(resolve,ms));
function fixture({audit=false,onFetch}={}){
  const events=[],listeners={},counters={reads:0,patches:0,calculations:0,audits:0}; 
  let serial='1';
  const day={querySelectorAll:()=>[localCard]};
  const panel={};
  const todayCard={dataset:{foodMealCard:'first'}},localCard={dataset:{foodMealCard:'local'}};
  const root={
    id:'modFoodV544', hasAttribute:n=>n==='data-food-load-render', contains:n=>n===day,
    getAttribute:n=>n==='data-food-load-render'?serial:null,
    querySelector:n=>n==='[data-food-nutrition-audit]'&&audit?panel:null,
    querySelectorAll:n=>n==='[data-food-meal-card]'?[todayCard]:[],
    dispatchEvent:e=>events.push(e)
  };
  const document={documentElement:{},getElementById:()=>root,addEventListener:(name,fn)=>listeners[name]=fn};
  let observer;
  const context={window:{},document,setTimeout,clearTimeout,performance,structuredClone,console,
    requestAnimationFrame:cb=>setTimeout(cb,1),cancelAnimationFrame:clearTimeout,
    MutationObserver:class{constructor(cb){observer=cb;}observe(){}},
    CustomEvent:class{constructor(type,options){Object.assign(this,{type},options);}},counters,onFetch
  };
  const anchor='  schedule(450);\n})();';
  assert.ok(src.includes(anchor));
  const code=src.replace(anchor,`
    todayIso=()=> '2099-12-20';
    fetchData=async()=>{
      counters.reads++;
      if(onFetch)await onFetch();
      return {recipes:[],extras:[],inventory:[],products:[],lots:[],meals:[
        {id:'first',meal_date:'2099-12-20',status:'completed',eaten_servings:1.33},
        {id:'local',meal_date:'2099-12-21',status:'planned'}
      ]};
    };
    mealNutritionForDay=()=>{counters.calculations++;return {n:{complete:true,kcal:1268,protein:24},items:[],issues:[]};};
    patchIngredientAllocations=()=>0;
    patchMealNutritionProblems=()=>{};
    patchNutritionAlarm=()=>{};
    patchMeta=(card,n)=>{counters.patches++;card.kcal=n.kcal;return true;};
    ensureDailyTotalStyle=()=>{};
    patchDailyTotals=()=>{};
    nutritionAuditSteps=function*(){counters.audits++;yield;return {total:0};};
    patchNutritionAudit=()=>{};
    window.test={refresh,openAuditTarget};
  })();`);
  vm.runInNewContext(code,context);
  return {root,day,todayCard,localCard,events,counters,listeners,observer,api:context.window.test,nav:next=>serial=next};
}
test('critical nutrients get painted and reported ready before optional catalogue audit',async()=>{
  const f=fixture({audit:true});
  await f.api.refresh(false);
  assert.equal(f.todayCard.kcal,1268*1.33);
  assert.equal(f.counters.audits,0);
  assert.equal(f.events.length,1);
  assert.equal(f.events[0].detail.serial,'1');
  assert.equal(f.events[0].detail.ok,true);
  await wait(35);
  assert.equal(f.counters.audits,1);
});
test('lazy day updates only that day; tab render reuses the loaded snapshot without fetching',async()=>{
  const f=fixture();
  await f.api.refresh(false);
  f.listeners['mod-food-nutrition-local-mount-v973']({target:f.day});
  assert.equal(f.localCard.kcal,1268);
  assert.equal(f.counters.patches,2);
  assert.equal(f.counters.reads,1);
  assert.equal(f.counters.calculations,2);
  f.nav('2');
  await f.api.refresh(false);
  assert.equal(f.counters.reads,1);
  assert.equal(f.counters.calculations,2);
  f.listeners['mod-food-nutrition-invalidate-v973']();
  await f.api.refresh(false);
  assert.equal(f.counters.reads,2);
});
test('readiness never notifies a superseded tab serial',async()=>{
  let end;
  const f=fixture({onFetch:()=>new Promise(resolve=>{end=resolve;})});
  const oldRender=f.api.refresh(false);
  f.nav('2');
  end();
  await oldRender;
  assert.equal(f.events.length,0);
  await f.api.refresh(false);
  assert.equal(f.counters.reads,1);
  assert.equal(f.events[0].detail.serial,'2');
});
test('audit jump waits for native lazy mount before focusing the card',async()=>{
  const f=fixture();
  let active=false,canRead=false,mounted=false,scrolled=false;
  const card={dataset:{foodMealCard:'jump'},querySelector:()=>null,scrollIntoView:()=>{scrolled=true;}};
  const group={dataset:{foodPlanDay:'2099-12-21'},querySelectorAll:()=>mounted?[card]:[]};
  Object.defineProperty(group,'open',{get:()=>mounted,set:()=>setTimeout(()=>{mounted=true;},5)});
  const tab={classList:{contains:()=>active},click:()=>{active=true;setTimeout(()=>{canRead=true;},15);}};
  const progress={hasAttribute:()=>!canRead};
  f.root.querySelector=n=>n.includes('-progress')?progress:n.includes('-tab')?tab:null;
  f.root.querySelectorAll=n=>n==='[data-food-plan-day]'&&canRead?[group]:[];
  await f.api.openAuditTarget('meal','jump','2099-12-21');
  assert.equal(scrolled,true);
  assert.equal(f.counters.reads,0);
});

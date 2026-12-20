'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const vm=require('node:vm');

const source=fs.readFileSync(path.join(__dirname,'..','food-nutrition-v711.js'),'utf8');
const slice=(a,b)=>{
  const start=source.indexOf(a),end=source.indexOf(b,start);
  assert.ok(start>=0&&end>start,'missing test anchors: '+a+' / '+b);
  return source.slice(start,end);
};
const number=x=>x===null||x===undefined||x===''||!Number.isFinite(Number(x))?null:Number(x);
const text=x=>String(x||'').trim().toLowerCase();
const fakeEm=(initial)=>{
  const attrs=new Map();
  return {textContent:initial,hasAttribute:k=>attrs.has(k),setAttribute:(k,v)=>attrs.set(k,v),getAttribute:k=>attrs.get(k),removeAttribute:k=>attrs.delete(k)};
};

test('meal header and Tagesbilanz agree for the larger 1.33 portion, without changing the recipe basis',()=>{
  const util=slice('  function nutritionText(', '  // Eindeutige Tages-Addition.');
  const {nutritionForDisplayedMeal,recordDailyNutrition,patchMeta}=vm.runInNewContext(util+'\n({nutritionForDisplayedMeal,recordDailyNutrition,patchMeta})',{
    number,text,formatMacro:x=>String(Math.round(x*100)/100),
  });
  const meal={meal_date:'2026-12-20',status:'planned',eaten_servings:'1.33'};
  const ref={complete:true,kcal:1268.2,protein:60,fat:35,carbs:null,proteinBound:true};
  const scaled=nutritionForDisplayedMeal(meal,ref);
  assert.equal(scaled.carbs,null);
  assert.equal(scaled.proteinBound,true);
  assert.equal(scaled.protein,60*1.33);
  assert.equal(scaled.fat,35*1.33);
  const summed=new Map();
  recordDailyNutrition(summed,meal,ref);
  assert.equal(summed.get(meal.meal_date).kcal,scaled.kcal);
  assert.equal(Math.round(scaled.kcal),1687);
  const em=fakeEm('1,33 Portionen · Geplant');
  const card={querySelector:()=>em,dataset:{}};
  assert.equal(patchMeta(card,scaled),true);
  assert.match(em.textContent,/1687 kcal/);
  const original=em.textContent;
  patchMeta(card,nutritionForDisplayedMeal(meal,ref));
  assert.equal(em.textContent,original,'no compounding or duplicate fields after another render');
  const recipe=fakeEm('Rezept');
  patchMeta({querySelector:()=>recipe,dataset:{}},ref);
  assert.match(recipe.textContent,/1268 kcal/);
  assert.equal(ref.kcal,1268.2);
  assert.equal(nutritionForDisplayedMeal(meal,{complete:false}).complete,false);
});

test('catalogue batches overlap only up to the cap and a failed batch never confirms a row',async()=>{
  const fetchSrc=slice('  async function fetchData(){','  // V802:');
  const ids=Array.from({length:280},(_,i)=>'i'+i);
  const planned={status:'planned',food_meal_ingredients:ids.map(id=>({id}))};
  let active=0,finished=0,maxActive=0;
  const calls=[];
  const from=table=>{
    const q={select:()=>q,eq:()=>q,gte:()=>q,lte:()=>q,limit:()=>q,then(resolve){return Promise.resolve({data:table==='food_meals'?[planned]:[]}).then(resolve);},
      in(_column,batch){
        calls.push(batch);
        active++;maxActive=Math.max(maxActive,active);
        return new Promise(resolve=>setTimeout(()=>{
          active--;finished++;
          if(batch.includes('i80'))resolve({error:new Error('fixture missing')});
          else resolve({data:batch.map((ingredient_id,i)=>({ingredient_id,resolution:i===0?'matched':'unknown'}))});
        },5));
      }};
    return q;
  };
  const getSupabaseClient=()=>({auth:{getSession:async()=>({data:{session:{user:{id:'fixture'}}}})},from,rpc:async()=>({data:{}})});
  const run=vm.runInNewContext(fetchSrc+'\nfetchData',{window:{getSupabaseClient},todayIso:()=> '2026-12-20',plusDays:x=>x});
  const result=await run();
  assert.equal(maxActive,3);
  assert.equal(finished,4);
  assert.deepEqual(calls.map(x=>x.length),[80,80,80,40]);
  assert.deepEqual([...result.purchaseExpectedIds].sort(),['i0','i160','i240']);
});

test('TODAY gets its numbers before the global catalogue audit and never patches a replaced panel',async()=>{
  const coded=slice('  async function refresh(){','  function schedule(');
  const audit={}, nextPanel={};
  let current=audit, yielded;
  const seen=[];
  const mockRoot={getAttribute:()=>null,querySelector:()=>current,querySelectorAll:()=>[]};
  const context={
    document:{getElementById:()=>mockRoot},ROOT_ID:'fake',console,
    todayIso:()=> '2026-12-20',
    fetchData:async()=>({recipes:[],meals:[],extras:[]}),
    plannedMealAllocationState:()=>({fetchMarker:true}),
    ensureDailyTotalStyle:()=>{},patchNutritionAlarm:()=>{},addConsumedExtrasToDays:()=>{},
    patchDailyTotals:()=>seen.push('Today'),
    patchNutritionAudit:()=>seen.push('paint audit'),
    collectNutritionAudit:(_data,_today,plan)=>{assert.equal(plan.fetchMarker,true);seen.push('compute audit');return {total:0};},
    setTimeout:cb=>{yielded=cb;},
  };
  const run=vm.runInNewContext('let running=false,rerun=false,lastStatus={};\n'+coded+'\nrefresh',context);
  const pending=run();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(seen,['Today']);
  assert.ok(yielded);
  current=nextPanel;
  yielded();
  await pending;
  assert.deepEqual(seen,['Today','compute audit']);
});

'use strict';
// Synthetic Supabase fixture only: no production credentials or writes.
const assert=require('node:assert/strict');
const path=require('node:path');
const browsers=require('playwright');
const browserName=process.argv[2]||'chromium';
const bin=process.env.FOOD_BROWSER_EXECUTABLE;
const root=path.join(__dirname,'..');
(async()=>{
  const browser=await browsers[browserName].launch({headless:true,...(bin?{executablePath:bin}:{})});
  try{
    const ctx=await browser.newContext({viewport:{width:390,height:490},timezoneId:'Europe/Berlin',serviceWorkers:'block'});
    await ctx.route('**/*',route=>route.abort());
    const page=await ctx.newPage();
    await page.clock.setFixedTime(new Date('2026-12-27T18:00:00Z'));
    const errors=[];page.on('pageerror',err=>errors.push(err.message));
    await page.setContent('<html lang="de"><body><main class="app"><button data-mod-hub-open="food">Food öffnen</button></main></body></html>');
    await page.addStyleTag({path:path.join(root,'food-v544.css')});
    await page.evaluate(()=>{
      const date='2026-12-27',owner='fixture-owner',stamp=date+'T18:00:00Z';
      const meal=(id,type,extra={})=>({id,meal_type:type,meal_date:date,title:id,status:'planned',user_id:owner,sort_order:type==='breakfast'?1:type==='lunch'?2:3,prepared_servings:1,eaten_servings:1,food_meal_ingredients:[],...extra});
      const gummyNutrition={energy_kcal:331,protein_g:5.3,carbohydrates_g:75,fat_g:0};
      const stock={id:'g',name:'Creatine Gummies Mango',quantity:120,unit:'g',is_active:true,opened:true};
      const powder={id:'p',name:'Ultrapure Creatine Fresh Cherry Pulver',quantity:250,unit:'g',is_active:true};
      const potatoes={id:'pot',name:'Kartoffeln',quantity:200,unit:'g',is_active:true};
      const db={food_meals:[meal('Frühstück','breakfast',{status:'completed',prepared_at:stamp,prepared_sources_snapshot:{nutrition_consumed:{kcal:100,protein_g:10,carbs_g:10,fat_g:2}}}),meal('Mittag','lunch',{status:'completed',prepared_at:stamp,prepared_sources_snapshot:{nutrition_consumed:{kcal:100,protein_g:10,carbs_g:10,fat_g:2}}}),meal('Abend','dinner',{food_meal_ingredients:[{id:'p1',name:'Kartoffeln',inventory_id:'pot',quantity:100,unit:'g',sort_order:1}]}),meal('Morgen','lunch',{id:'next',meal_date:'2026-12-28',source_meal_id:'Abend'})],
        food_inventory_overview:[stock,powder,potatoes],food_inventory_lots:[{id:'lot-g',inventory_id:'g',opened_remaining_quantity:120,opened_remaining_unit:'g'},{id:'pot-lot',inventory_id:'pot',opened_remaining_quantity:200,opened_remaining_unit:'g'}],
        shopping_products:[{id:'g-prod',inventory_id:'g',active:true,product_data:{gummies_per_serving:4},nutrition_per_100:gummyNutrition},{id:'pot-prod',inventory_id:'pot',active:true,nutrition_per_100:{energy_kcal:80,protein_g:2,carbohydrates_g:18,fat_g:0}}],food_creatine_intakes:[],food_meal_ingredient_prep_checks:[]};
      const calls=[],reads=[];const fixture=window.__bookingFixture={db,calls,reads,failMealRead:false,hold:false};
      window.getSupabaseClient=()=>({auth:{getSession:async()=>({data:{session:{user:{id:owner}}},error:null})},from(table){
        const filters=[];
        const read=async()=>{
          reads.push(table);
          if(fixture.hold&&['food_inventory_overview','food_creatine_intakes','food_meals'].includes(table))await new Promise(r=>setTimeout(r,350));
          if(fixture.failMealRead&&table==='food_meals')return {data:null,error:{message:'fixture transient read failure'}};
          const rows=structuredClone(db[table]||[]).filter(row=>filters.every(([op,k,v])=>op==='eq'?row[k]===v:op==='lt'?String(row[k])<String(v):op==='lte'?String(row[k])<=String(v):true));
          return {data:rows,error:null};
        };
        const q={select(){return q;},eq(k,v){filters.push(['eq',k,v]);return q;},lt(k,v){filters.push(['lt',k,v]);return q;},lte(k,v){filters.push(['lte',k,v]);return q;},gte(){return q;},gt(){return q;},neq(){return q;},in(){return q;},is(){return q;},order(){return q;},limit(){return q;},range(){return read();},then(resolve,reject){return read().then(resolve,reject);}};
        return q;
      },async rpc(name,payload){
        if(name==='confirm_daily_creatine_intake'){
          calls.push(name);assertDate(payload.p_intake_date);if(db.food_creatine_intakes.length)throw Error('double creatine write');
          stock.quantity-=20;db.food_inventory_lots[0].opened_remaining_quantity-=20;
          const intake={id:'intake',intake_date:date,supplement_code:'esn_creatine_gummies',inventory_id:'g',inventory_name:'Gummies',quantity_g:20,nutrition_snapshot:gummyNutrition,confirmed_at:stamp};db.food_creatine_intakes.push(intake);return {data:{confirmed_at:stamp},error:null};
        }
        if(name==='complete_food_meal'){
          calls.push(name);const x=db.food_meals.find(m=>m.id===payload.p_meal_id);if(x.status!=='planned')throw Error('double meal write');
          Object.assign(x,{status:'completed',prepared_at:stamp,inventory_booked_at:stamp,prepared_sources_snapshot:{nutrition_consumed:{kcal:80,protein_g:2,carbs_g:18,fat_g:0}}});potatoes.quantity-=100;db.food_inventory_lots[1].opened_remaining_quantity-=100;return {data:structuredClone(x),error:null};
        }
        return {data:name==='food_catalog_identity_snapshot_v1'?{identities:[],positions:[]}:{pieces:[],projections:{}},error:null};
      }});
      function assertDate(actual){if(actual!==date)throw Error('wrong date');}
    });
    await page.addScriptTag({path:path.join(root,'food-v544.js')});
    await page.addScriptTag({path:path.join(root,'food-nutrition-v711.js')});
    await page.getByRole('button',{name:'Food öffnen'}).click();
    await page.waitForFunction(()=>document.querySelector('[data-food-tab-progress="today"]')?.textContent.trim()==='100 %',null,{timeout:15000});
    await page.locator('[data-food-meal-toggle="Mittag"]').click();
    await page.locator('[data-food-meal-toggle="Abend"]').click();
    await page.evaluate(()=>{
      const root=document.querySelector('#modFoodV544');
      window.__keep={nav:root.querySelector('nav'),content:root.querySelector('.food-content-v544'),peer:root.querySelector('[data-food-meal-card="Mittag"]'),peerSlot:root.querySelector('[data-food-meal-card="Mittag"] [data-food-meal-details-slot]'),breakfast:root.querySelector('[data-food-meal-card="Frühstück"]'),sawReload:false};
      new MutationObserver(()=>{if(root.querySelector('.food-loading-v544')||root.querySelector('nav')!==window.__keep.nav)window.__keep.sawReload=true;}).observe(root,{subtree:true,childList:true});
      window.__bookingFixture.hold=true;
    });
    await page.locator('[data-food-creatine-confirm="2026-12-27"]').click();
    await page.locator('.food-creatine-done-v773').waitFor({timeout:15000});
    await page.waitForFunction(()=>window.__modFoodNutritionV711.getStatus()?.dayTotals?.some(d=>d.date==='2026-12-27'&&Math.abs(d.kcal-266.2)<0.001),null,{timeout:15000});
    assert.equal(await page.evaluate(()=>window.__keep.breakfast===document.querySelector('[data-food-meal-card="Frühstück"]')),true,'only creatine reminder replaced');
    assert.equal(await page.locator('[data-food-creatine-confirm]').count(),0);
    assert.equal(await page.evaluate(()=>window.__bookingFixture.db.food_inventory_overview[0].quantity),100);
    await page.evaluate(()=>{window.__bookingFixture.failMealRead=true;});
    await page.locator('[data-food-complete="Abend"]').click();
    await page.locator('[data-food-booking-read-warning]').waitFor({timeout:15000});
    assert.equal(await page.locator('[data-food-complete="Abend"]').isDisabled(),true,'confirmed write may not be repeated after read failure');
    await page.evaluate(()=>{window.__bookingFixture.failMealRead=false;});
    await page.locator('[data-food-booking-read-retry]').click();
    await page.waitForFunction(()=>!document.querySelector('[data-food-booking-read-warning]')&&!document.querySelector('[data-food-complete="Abend"]'),null,{timeout:15000});
    await page.waitForFunction(()=>window.__modFoodNutritionV711.getStatus()?.dayTotals?.some(d=>d.date==='2026-12-27'&&Math.abs(d.kcal-346.2)<0.001),null,{timeout:15000});
    assert.equal(await page.evaluate(()=>window.__bookingFixture.db.food_inventory_overview[2].quantity),100);
    assert.deepEqual(await page.evaluate(()=>window.__bookingFixture.calls),['confirm_daily_creatine_intake','complete_food_meal']);
    assert.equal(await page.evaluate(()=>{const root=document.querySelector('#modFoodV544'),k=window.__keep;return !k.sawReload&&k.nav===root.querySelector('nav')&&k.content===root.querySelector('.food-content-v544')&&k.peer===root.querySelector('[data-food-meal-card="Mittag"]')&&k.peerSlot===root.querySelector('[data-food-meal-card="Mittag"] [data-food-meal-details-slot]');}),true,'keep navigation, content, unaffected expanded card and details');
    assert.equal(await page.locator('[data-food-meal-toggle="Abend"]').getAttribute('aria-expanded'),'true');
    assert.equal(await page.locator('[data-food-tab-progress="today"]').innerText(),'100 %');
    await page.locator('[data-food-tab="plan"]').click();
    await page.locator('[data-food-plan-day="2026-12-28"] summary').click();
    assert.match(await page.locator('[data-food-meal-card="next"]').innerText(),/bereits vorbereitet/);
    assert.deepEqual(errors,[]);
    console.log(browserName+': booking mutations, failed read retry, DOM preservation, nutrition and linked plan PASS');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

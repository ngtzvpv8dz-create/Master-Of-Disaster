'use strict';
// Executable against the Food module with synthetic in-browser data only.
const assert=require('node:assert/strict');
const path=require('node:path');
const browsers=require('playwright');
const browserName=process.argv[2]||'chromium';
const bin=process.env.FOOD_BROWSER_EXECUTABLE;
const root=path.join(__dirname,'..');
const sel='#modFoodV544';

(async()=>{
  const browser=await browsers[browserName].launch({headless:true,...(bin?{executablePath:bin}:{})});
  try {
    const ctx=await browser.newContext({viewport:{width:390,height:490},timezoneId:'Europe/Berlin',serviceWorkers:'block'});
    await ctx.route('**/*',route=>route.abort());
    const page=await ctx.newPage();
    await page.clock.setFixedTime(new Date('2026-12-20T15:00:00Z'));
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.setContent('<!doctype html><html lang="de"><body><main class="app"><button data-mod-hub-open="food">Food öffnen</button></main></body></html>');
    await page.addStyleTag({path:path.join(root,'food-v544.css')});
    await page.evaluate(()=>{
      const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin'}).format(new Date());
      const next=new Date(Date.now()+86400000).toISOString().slice(0,10);
      const own='fixture-owner';
      const meal=(n,extra={})=>({id:'m'+n,user_id:own,meal_date:today,meal_type:['breakfast','snack','lunch','dinner'][n%4],title:'Fixture meal '+n,status:'planned',prepared_servings:1,sort_order:n,food_meal_ingredients:[{id:'i'+n,name:'Kartoffeln',quantity:100,unit:'g',sort_order:1}],...extra});
      const meals=[...Array.from({length:7},(_,i)=>meal(i+1)),meal(9,{meal_date:next}),meal(10,{user_id:'other-user'}),meal(11,{meal_date:'2026-12-31',title:'Silvester-Test'}),meal(12,{meal_date:'2027-01-01',title:'Januar-Test'})];
      for(let i=0;i<354;i++){
        const d=new Date(today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-1-(i%92));
        meals.push(meal(1000+i,{meal_date:d.toISOString().slice(0,10),status:'completed'}));
      }
      meals[3].recipe_id='fixture-recipe';
      meals[2].food_meal_ingredients[0]={id:'i3',name:'Rinderhack',inventory_id:'stock',quantity:100,unit:'g',sort_order:1};
      const stock={id:'stock',name:'Rinderhack',quantity:100,unit:'g',is_active:true};
      const lot={id:'lot',inventory_id:'stock',storage_location:'Tiefkühler',opened_remaining_quantity:100,opened_remaining_unit:'g'};
      meals[5].food_meal_ingredients[0]={id:'i6',name:'Grüne Bohnen TK',inventory_id:'beans',quantity:350,unit:'g',sort_order:1,thaw_started_at:'2026-12-20T14:46:42.088378+00:00'};
      const beans={id:'beans',name:'Grüne Bohnen TK',quantity:500,unit:'g',is_active:true};
      const beansLot={id:'lot-beans',inventory_id:'beans',storage_location:'Tiefkühler',opened_remaining_quantity:500,opened_remaining_unit:'g'};
      const pepper={id:'pepper',name:'Paprikastreifen TK bunt',quantity:1064,unit:'g',is_active:true};
      const pepperProduct={id:'pepper-product',inventory_id:'pepper',brand:'Herzstücke',product_name:'Paprika',category:'Tiefkühlgemüse',variant:'geschnittene Streifen · TK'};
      const pepperLots=[{id:'p-open',inventory_id:'pepper',product_id:'pepper-product',storage_location:'freezer',opened_remaining_quantity:64,opened_remaining_unit:'g'},
        {id:'p-closed',inventory_id:'pepper',product_id:'pepper-product',storage_location:null,unopened_packages:1,package_quantity:1000,package_unit:'g'}];
      const otherStocks=Array.from({length:65},(_,i)=>({id:'extra-stock-'+i,name:'Testbestand '+i,quantity:100,unit:'g',is_active:true}));
      const portion={id:'portion',meal_ingredient_id:'i3',frozen_lot_id:'lot',inventory_id:'stock',quantity:100,unit:'g',status:'frozen'};
      meals[4].source_meal_id='m3';
      Object.assign(meals[2],{prepared_servings:2,eaten_servings:1.33});
      Object.assign(meals[4],{prepared_servings:2,eaten_servings:.67});
      Object.assign(meals[6],{status:'completed',eaten_servings:1.33,prepared_sources_snapshot:{nutrition_consumed:{kcal:1687,protein_g:80,fat_g:40,carbs_g:100}}});
      const recipe={id:'fixture-recipe',title:'Fixture recipe',meal_type:'dinner',instructions:'Kartoffeln kochen.',active:true,servings:1,food_recipe_ingredients:[]};
      const events=[];
      let release, releaseNutrition;
      const blocked=new Promise(done=>{release=done;});
      const nutritionBlocked=new Promise(done=>{releaseNutrition=done;});
      window.__perfFixture={events,release,releaseNutrition,thawCalls:[]};
      window.getSupabaseClient=()=>({
        auth:{getSession:async()=>({data:{session:{user:{id:own}}},error:null})},
        from(table){
          const filters=[];
          const read=async()=>{
            events.push({table,filters:[...filters]});
            if(table==='food_inventory_overview'||table==='food_extra_consumptions')await blocked;
            if(table==='food_extra_consumptions'&&!filters.some(f=>f[0]==='lt'))await nutritionBlocked;
            const rows=table==='food_meals'?meals.filter(x=>x.user_id===own):table==='food_recipes'?[recipe]:table==='food_inventory_overview'?[stock,beans,pepper,...otherStocks]:table==='food_inventory_lots'?[lot,beansLot,...pepperLots]:table==='shopping_products'?[pepperProduct]:table==='food_freezer_portions'?[portion]:[];
            return {data:rows.filter(row=>filters.every(([op,k,v])=>op==='eq'?row[k]===v:op==='lte'?row[k]<=v:op==='lt'?row[k]<v:true)),error:null};
          };
          const query={select(){return query;},eq(k,v){filters.push(['eq',k,v]);return query;},order(){return query;},limit(){return query;},gte(){return query;},gt(){return query;},lt(k,v){filters.push(['lt',k,v]);return query;},lte(k,v){filters.push(['lte',k,v]);return query;},neq(){return query;},in(){return query;},is(){return query;},range(){return read();},then(resolve,reject){return read().then(resolve,reject);}};
          return query;
        },
        async rpc(name,args){
          if(name==='set_food_today_thaw'){
            const calls=window.__perfFixture.thawCalls;
            calls.push(args);
            if(args.p_meal_ingredient_id==='i6')return {data:{ingredient_thaw_started_at:null,thaw_started_at:null},error:null};
            if(calls.length===1)return {data:null,error:{message:'Fixture writes unavailable'}};
            if(calls.length===3)return {data:null,error:{message:'Fixture undo temporarily unavailable'}};
            const undo=Boolean(args.p_undo_started_at), stamp=undo?null:'2026-12-20T20:01:00+00:00';
            return {data:{...portion,status:undo?'frozen':'thawing',thaw_started_at:stamp,ingredient_thaw_started_at:stamp,
              storage_location:undo?'Tiefkühler':'Kühlschrank',batch_data:undo?{}:{today_thaw_undo_v971:{location:'Tiefkühler'}}},error:null};
          }
          return {data:name==='food_catalog_identity_snapshot_v1'?{identities:[],positions:[]}:{pieces:[],projections:{}},error:null};
        }
      });
    });
    await page.addScriptTag({path:path.join(root,'food-v544.js')});
    await page.addScriptTag({path:path.join(root,'food-nutrition-v711.js')});
    await page.getByRole('button',{name:'Food öffnen'}).click();
    await page.getByRole('heading',{name:'Fixture meal 1',exact:true}).waitFor({timeout:3500});
    assert.notEqual(await page.locator('[data-food-tab-progress="today"]').innerText(),'100 %');
    const provisional=await page.locator(sel).innerText();
    assert.match(provisional,/Details und Vorrat werden noch geladen/);
    assert.doesNotMatch(provisional,/Fixture meal (9|10)\b/);
    assert.equal(await page.locator('[data-food-meal-toggle],[data-food-complete],[data-food-skip]').count(),0,'no updating on partial data');
    const preview=await page.evaluate(()=>window.__perfFixture.events.find(e=>e.table==='food_meals'&&e.filters.some(x=>x[1]==='meal_date'&&x[0]==='eq')));
    assert.ok(preview.filters.some(x=>x[1]==='user_id'&&x[2]==='fixture-owner'));
    await page.evaluate(()=>window.__perfFixture.release());
    await page.locator('[data-food-meal-toggle="m3"]').waitFor();
    const todayMealMeta=await page.locator('[data-food-meal-toggle="m3"] em').innerText();
    const linkedMealMeta=await page.locator('[data-food-meal-toggle="m5"] em').innerText();
    assert.match(todayMealMeta,/1 große Portion · 1 kleinere Portion Meal Prep/);
    assert.match(linkedMealMeta,/1 kleinere Portion/);
    assert.doesNotMatch(todayMealMeta+' '+linkedMealMeta,/1[.,]33|0[.,]67/);
    assert.notEqual(await page.locator('[data-food-tab-progress="today"]').innerText(),'100 %','visible cards are not the same as ready nutrition');
    await page.evaluate(()=>window.__perfFixture.releaseNutrition());
    await page.waitForFunction(()=>document.querySelector('[data-food-tab-progress="today"]').textContent.trim()==='100 %',null,{timeout:12000});
    assert.equal(await page.locator(sel).getAttribute('aria-busy'),'false');
    assert.match(await page.locator('[data-food-meal-toggle="m7"] em').innerText(),/1[.\s]?687 kcal/);
    assert.match(await page.locator('[data-food-day-kcal]').innerText(),/1[.\s]?687 kcal/);
    const requestCount=await page.evaluate(()=>window.__perfFixture.events.length);
    const toggle=page.locator('[data-food-meal-toggle="m3"]');
    await toggle.focus();
    await page.evaluate(()=>{
      const root=document.querySelector('#modFoodV544');
      const card=root.querySelector('[data-food-meal-card="m3"]');
      window.__before={content:root.querySelector('.food-content-v544'),card,peer:root.querySelector('[data-food-meal-card="m4"]'),focus:document.activeElement};
    });
    await toggle.press('Enter');
    await page.locator('[data-food-ingredient-id="i3"]').waitFor({state:'visible'});
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    assert.equal(await page.locator('[data-food-meal-card="m3"] [data-food-edit-free-meal]').count(),1);
    const identity=await page.evaluate(()=>{
      const b=window.__before,root=document.querySelector('#modFoodV544');
      return [b.content===root.querySelector('.food-content-v544'),b.card===root.querySelector('[data-food-meal-card="m3"]'),b.peer===root.querySelector('[data-food-meal-card="m4"]'),b.focus===document.activeElement];
    });
    assert.deepEqual(identity,[true,true,true,true],'same DOM and focus while expanding');
    await page.locator('[data-food-meal-toggle="m7"]').scrollIntoViewIfNeeded();
    assert.equal(await page.locator('[data-food-meal-toggle="m7"]').isVisible(),true);
    await toggle.focus();
    await toggle.press('Enter');
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    assert.equal(await page.locator('[data-food-ingredient-id="i3"]').count(),0);
    for (const id of ['m4','m5']) {
      const card=page.locator(`[data-food-meal-card="${id}"]`);
      await card.locator('[data-food-meal-toggle]').press('Enter');
      await card.locator('[data-food-meal-details-slot] > *').first().waitFor({state:'visible'});
      await card.locator('[data-food-meal-toggle]').press('Enter');
      assert.equal(await card.locator('[data-food-meal-details-slot] > *').count(),0);
    }
    // Longer than the nutrition observer's debounce so an accidental refetch is visible.
    await new Promise(resolve=>setTimeout(resolve,300));
    assert.equal(await page.evaluate(()=>window.__perfFixture.events.length),requestCount,'detail toggles do not reload backend data');
    const thaw=page.locator('[data-food-thaw-start="i3"]');
    const modal=page.locator('.food-modal-v544');
    await thaw.waitFor();
    await page.evaluate(()=>{window.__thawButton=document.querySelector('[data-food-thaw-start="i3"]');});
    await thaw.click();
    const confirm=page.getByRole('button',{name:/Auftauen dieser Portion starten/});
    const rejected=page.waitForEvent('dialog').then(async alert=>{assert.equal(alert.message(),'Fixture writes unavailable');await alert.accept();});
    await confirm.click();
    await rejected;
    await modal.locator('[data-food-modal-close]').click();
    assert.equal(await thaw.isEnabled(),true,'closing a failed selection leaves the thermometer usable');
    await thaw.click();
    await confirm.click();
    await page.waitForFunction(()=>window.__thawButton.dataset.foodThawAction==='undo');
    assert.equal(await thaw.isEnabled(),true);
    assert.equal(await thaw.getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('[data-food-thaw-undo]').count(),0);
    const alerts=[],confirmations=[];
    page.on('dialog',async dialog=>{if(dialog.type()==='alert')alerts.push(dialog.message());else confirmations.push(dialog.type());await dialog.accept();});
    await thaw.press('Enter');
    await page.waitForFunction(()=>window.__thawButton.getAttribute('aria-busy')!=='true');
    assert.deepEqual(alerts,['Fixture undo temporarily unavailable']);
    await thaw.press('Enter');
    await page.waitForFunction(()=>window.__thawButton.dataset.foodThawAction==='start');
    assert.deepEqual(confirmations,[]);
    assert.equal(await thaw.isEnabled(),true);
    assert.equal(await thaw.getAttribute('aria-pressed'),'false');
    assert.equal(await page.evaluate(()=>document.activeElement===window.__thawButton),true);
    assert.deepEqual(await page.evaluate(()=>window.__perfFixture.thawCalls),[
      {p_meal_ingredient_id:'i3',p_portion_id:'portion',p_undo_started_at:null},{p_meal_ingredient_id:'i3',p_portion_id:'portion',p_undo_started_at:null},
      {p_meal_ingredient_id:'i3',p_portion_id:'portion',p_undo_started_at:'2026-12-20T20:01:00+00:00'},{p_meal_ingredient_id:'i3',p_portion_id:'portion',p_undo_started_at:'2026-12-20T20:01:00+00:00'}]);
    const beansThaw=page.locator('[data-food-thaw-start="i6"]');
    assert.equal(await beansThaw.getAttribute('data-food-thaw-action'),'undo','an old date-only reminder is reversible after reload');
    await beansThaw.press('Enter');
    await page.waitForFunction(()=>document.querySelector('[data-food-thaw-start="i6"]').dataset.foodThawAction==='start');
    assert.deepEqual(await page.evaluate(()=>window.__perfFixture.thawCalls.at(-1)),{p_meal_ingredient_id:'i6',p_portion_id:null,p_undo_started_at:'2026-12-20T14:46:42.088378+00:00'});
    assert.equal(await page.evaluate(()=>window.__before.content===document.querySelector('.food-content-v544')&&window.__before.card===document.querySelector('[data-food-meal-card="m3"]')&&window.__thawButton===document.querySelector('[data-food-thaw-start="i3"]')),true);
    await new Promise(resolve=>setTimeout(resolve,300));
    assert.equal(await page.evaluate(()=>window.__perfFixture.events.length),requestCount,'successful thaw does not reload backend data');
    assert.equal(await page.locator('[data-food-tab-progress="today"]').innerText(),'100 %');
    assert.equal(await page.locator('[data-food-tab-progress="history"]').innerText(),'0 %');
    assert.equal(await page.evaluate(()=>window.__perfFixture.events.some(row=>row.table==='food_extra_consumptions'&&row.filters.some(f=>f[0]==='lt'))),false);
    await page.locator('[data-food-tab="history"]').click();
    await page.getByRole('heading',{name:'Vergangene Tage'}).waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-food-tab-progress="history"]').textContent.trim()==='100 %');
    assert.equal(await page.locator('[data-food-tab-progress="today"]').innerText(),'100 %');
    assert.equal(await page.locator('[data-food-history-day]').count(),92);
    assert.equal(await page.locator('[data-food-meal-card]').count(),0,'closed historical days do not create hundreds of cards');
    const beforeHistoryFold=await page.evaluate(()=>window.__perfFixture.events.length);
    await page.locator('[data-food-history-day]>summary').first().click();
    const historyMeal=page.locator('[data-food-history-day][open] [data-food-meal-toggle]').first();
    await historyMeal.click();
    await page.locator('[data-food-history-day][open] [data-food-meal-details-slot] > *').first().waitFor();
    await page.locator('[data-food-history-day]>summary').last().scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(()=>window.__perfFixture.events.length),beforeHistoryFold);
    assert.equal(await page.evaluate(()=>window.__perfFixture.events.filter(row=>row.table==='food_extra_consumptions'&&row.filters.some(f=>f[0]==='lt')).length),1);
    await page.locator('[data-food-tab="plan"]').click();
    await page.waitForFunction(()=>document.querySelector('[data-food-tab-progress="plan"]').textContent.trim()==='100 %');
    const silvester=page.locator('[data-food-plan-day="2026-12-31"]');
    assert.equal(await silvester.count(),1);
    assert.equal(await page.locator('[data-food-plan-day="2027-01-01"]').count(),0);
    await silvester.locator('summary').click();
    await silvester.getByRole('button',{name:/Silvester-Test/}).waitFor();
    const planDay=page.locator('[data-food-plan-day]').first();
    assert.equal(await planDay.locator('[data-food-meal-card]').count(),0);
    const beforePlanFold=await page.evaluate(()=>window.__perfFixture.events.length);
    await planDay.locator('summary').click();
    await planDay.locator('[data-food-meal-toggle]').first().click();
    assert.equal(await page.evaluate(()=>window.__perfFixture.events.length),beforePlanFold);
    await page.locator('[data-food-tab="today"]').click();
    await page.waitForFunction(()=>document.querySelector('[data-food-tab-progress="today"]').textContent.trim()==='100 %');
    assert.equal(await page.evaluate(()=>window.__perfFixture.events.filter(row=>row.table==='food_extra_consumptions'&&row.filters.some(f=>f[0]==='lt')).length),1);
    await page.locator('[data-food-tab="inventory"]').click();
    await page.waitForFunction(()=>document.querySelector('[data-food-tab-progress="inventory"]').textContent.trim()==='100 %');
    const search=page.locator('[data-food-inventory-search]'), pepperCard=page.locator('[data-food-stock-card="pepper"]');
    const beforeSearch=await page.evaluate(()=>{
      window.__bar=document.querySelector('[data-food-inventory-search]');
      window.__top=document.querySelector('.food-content-v544');
      window.__replacements=0;
      const list=document.querySelector('[data-food-inventory-results]');
      new MutationObserver(()=>window.__replacements++).observe(list,{childList:true});
      return window.__perfFixture.events.length;
    });
    await search.pressSequentially('Paprika');
    await page.waitForFunction(()=>document.querySelectorAll('[data-food-inventory-results] [data-food-stock-card]').length===1);
    assert.match(await pepperCard.locator('.food-stock-slices-v664').innerText(),/eingefroren/i);
    assert.equal(await pepperCard.locator('.food-stock-slices-v664 .is-fresh').count(),0);
    assert.equal(await page.evaluate(()=>window.__bar===document.activeElement&&window.__top===document.querySelector('.food-content-v544')),true);
    assert.equal(await page.evaluate(()=>window.__replacements),1,'a burst of typing replaces just the results once');
    assert.equal(await page.evaluate(()=>window.__perfFixture.events.length),beforeSearch);
    await search.evaluate(el=>{
      el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
      el.value='Boh';
      el.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,data:'Boh'}));
    });
    await new Promise(resolve=>setTimeout(resolve,150));
    assert.equal(await pepperCard.count(),1,'IME composition must not filter before commit');
    await search.evaluate(el=>el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'Boh'})));
    await page.locator('[data-food-stock-card="beans"]').waitFor();
    assert.equal(await page.evaluate(()=>window.__bar===document.activeElement),true);
    assert.deepEqual(errors,[]);
    console.log(`PASS ${browserName}: real Food entry, authenticated preview before History, no premature writes, stable card/focus, scroll, collapse and local thaw including error/retry.`);
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});

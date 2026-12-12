'use strict';
// Browser smoke test of the ACTUAL V1 index.html, Food and Shopping modules.
// Starts a local HTTP server and injects fictitious datasets; no account login,
// Supabase write or real purchase happens. Supports SHOPPING_TEST_BASE_URL.
const {chromium,webkit}=require('playwright');
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const port=8897;
const base=String(process.env.SHOPPING_TEST_BASE_URL||('http://127.0.0.1:'+port)).replace(/[/]$/,'');
const server=process.env.SHOPPING_TEST_BASE_URL?null:
  spawn('python3',['-m','http.server',String(port)],{stdio:'ignore'});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const foodSource=fs.readFileSync(path.join(__dirname,'..','food-v544.js'),'utf8');
const fragment=foodSource.slice(foodSource.indexOf('(function(){'),foodSource.indexOf('function shoppingView(data)'));
assert(/function deriveShopping\(data(?:,stockReviews=\[\])?\)/.test(fragment),'real Food shopping algorithm must be included');
const fixture={
  meals:[
    {meal_date:'2026-11-18',meal_type:'snack',status:'planned',ingredients:[
      {name:'Mandelmus',label:'20 g Mandelmus',quantity:20,unit:'g',inventory_id:null}]},
    {meal_date:'2026-11-18',meal_type:'dinner',status:'planned',ingredients:[
      {name:'Hähnchenbrustfilet',quantity:1080,unit:'g',inventory_id:null}]},
    {meal_date:'2026-11-19',meal_type:'breakfast',status:'planned',ingredients:[
      {name:'Buchweizen',label:'Buchweizenmehl aus Körnern',quantity:65,unit:'g',inventory_id:null}]},
    {meal_date:'2026-11-21',meal_type:'breakfast',status:'planned',ingredients:[
      {name:'Körniger Frischkäse',label:'150 g körniger Frischkäse leicht',quantity:150,unit:'g',inventory_id:null}]},
    {meal_date:'2026-11-22',meal_type:'dinner',status:'planned',ingredients:[
      {name:'Hähnchenbrustfilet',quantity:1010,unit:'g',inventory_id:null}]}
  ],
  inventory:[
    {id:'almond',name:'REWE Bio Mandelmus weiß',family_name:'Mandelmus weiß',quantity:250,unit:'g',is_active:true},
    {id:'cottage',name:'Körniger Frischkäse',family_name:'Körniger Frischkäse',quantity:300,unit:'g',is_active:true},
    {id:'buckwheat',name:'Buchweizenkörner (Menge noch prüfen)',family_name:'Buchweizen',quantity:0,unit:'g',is_active:true,shopping_excluded:true,pending_weighing:true},
    {id:'chicken',name:'Hähnchenbrustfilet',family_name:'Hähnchenbrustfilet',quantity:281,unit:'g',is_active:true},
    {id:'milka-stock',name:'Milka Danke Pralinen',family_name:'Schokolade',quantity:68.4,unit:'g',is_active:true},
    {id:'salty-stock',name:'Lidl Salzstangen',family_name:'Salzstangen',quantity:250,unit:'g',is_active:true}
  ],
  products:[
    {id:'cottage-light',inventory_id:'cottage',active:true,brand:'Milbona',product_name:'Körniger Frischkäse',variant:'leicht · 0,4 % Fett',
      category:'Milchprodukte',package_unit:'g',package_quantity:300,product_data:{}},
    {id:'milka',inventory_id:'milka-stock',active:true,brand:'Milka',product_name:'Danke Pralinen',category:'Süßigkeiten',package_unit:'g',package_quantity:114,nutrition_per_100:{energy_kcal:503}},
    {id:'salty',inventory_id:'salty-stock',active:true,brand:'Snack Day',product_name:'Salzstangen',category:'Salzige Snacks',package_unit:'g',package_quantity:250,nutrition_per_100:{energy_kcal:395},retailer:'Lidl'},
    {id:'monster',active:true,brand:'Monster Energy',product_name:'Monster Energy Zero Sugar Original 500 ml',category:'Getränke',package_unit:'ml',package_quantity:500,nutrition_per_100:{energy_kcal:3.4},retailer:'ALDI Nord'}
  ],
  general:[
    {id:'stockup',label:'Hähnchenbrustfilet',quantity:1280,unit:'g',source:'food-stockup',status:'now',category:'Lebensmittel',needed_by:'2026-11-18',notes:'Portionsweise einfrieren.',purchase_data:{}},
    {id:'obsolete',label:'Naturjoghurt mild (1,5 % Fett)',quantity:500,unit:'g',
      source:'food-plan',status:'now',category:'Lebensmittel',needed_by:'2026-11-18',
      notes:'Stale automated forecast, not a purchase',purchase_data:{}},
    {id:'manual',label:'Scheibenenteiser',quantity:1,unit:'Stück',source:'manual',
      status:'now',category:'Non-Food',needed_by:'2026-11-11',notes:'Manual wish',purchase_data:{}}
  ]
};

async function check(browser,label,width,height){
  const ctx=await browser.newContext({viewport:{width,height},timezoneId:'Europe/Berlin',serviceWorkers:'block'});
  let page,failures=[];
  try{
    page=await ctx.newPage();
    page.on('pageerror',e=>failures.push(e.message));
    page.on('dialog',async dialog=>{console.error('Browser dialog:',dialog.message());await dialog.dismiss();});
    await page.goto(base+'/?shopping-browser-smoke='+label,
      {waitUntil:'domcontentloaded',timeout:60000});
    await page.locator('main.app').waitFor({timeout:20000});
    // Load the same production modules and styles the actual app uses.
    // Area-runtime loads them lazily; explicit loading isolates the shopping
    // behavior from unrelated account widgets.
    await page.addScriptTag({url:base+'/food-v544.js?shopping-smoke=1'});
    await page.addScriptTag({url:base+'/shopping-v678.js?shopping-smoke=1'});
    await page.evaluate(async({fragment,fixture})=>{
      const OriginalDate=window.Date;
      const fixed='2026-11-18T13:00:00Z';
      window.Date=class extends OriginalDate {
        constructor(...args){super(...(args.length?args:[fixed]));}
        static now(){return OriginalDate.parse(fixed);}
      };
      const fakeDb={
        shopping_items:[...fixture.general,{id:'deferred-real-test',label:'TEST Gewürz unbekannt',quantity:1,unit:'Packung',source:'manual',category:'Lebensmittel',status:'now',purchase_data:{}}],
        shopping_products:fixture.products,
        shopping_receipt_reviews:[],
        shopping_receipt_aliases:[],
        shopping_substitutions:[],
        shopping_checkout_items:[],
        shopping_day_skips:[],
        shopping_optional_treat_decisions:[],
        shopping_checkouts:[],
        finance_transactions:[]
      };
      window.__treatShoppingFakeDb=fakeDb;
      window.getSupabaseClient=()=>({
        auth:{getSession:async()=>({data:{session:{user:{id:'test-user'}}},error:null})},
        async rpc(name,params){
          const key=String(params.p_idea_key||'');
          if(!['add_optional_treat_to_shopping_v1','dismiss_optional_treat_shopping_v1'].includes(name))
            return {data:null,error:{message:'Unexpected RPC '+name}};
          const week='2026-11-16';
          const found=fakeDb.shopping_optional_treat_decisions.find(x=>x.idea_key===key&&x.week_start===week);
          if(name==='add_optional_treat_to_shopping_v1'){
            const sourceKey='optional-treat:'+week+':'+key;
            let entry=fakeDb.shopping_items.find(x=>x.source_key===sourceKey);
            if(!entry){
              entry={id:'test-'+key,label:key==='chips'?'Kartoffelchips · Sorte auswählen':'Monster Energy Zero Sugar Original 500 ml',
                quantity:1,unit:key==='energy'?'Dose':'Packung',category:key==='energy'?'Getränke':'Lebensmittel',
                status:'now',source:'manual',source_key:sourceKey,product_id:params.p_product_id||null,notes:'Optionale Genussidee'};
              fakeDb.shopping_items.push(entry);
            }
            if(found){found.status='added';found.shopping_item_id=entry.id;}
            else fakeDb.shopping_optional_treat_decisions.push({week_start:week,idea_key:key,status:'added',shopping_item_id:entry.id});
            return {data:{added:true,shopping_item_id:entry.id},error:null};
          }
          if(found){if(found.status!=='added')found.status='dismissed';}
          else fakeDb.shopping_optional_treat_decisions.push({week_start:week,idea_key:key,status:'dismissed'});
          return {data:{dismissed:true},error:null};
        },
        from(table){
          let q,operation=null,patch=null,filters=[],single=false;
          const execute=()=>{
            const rows=fakeDb[table]||[];
            if(operation==='upsert'){
              if(table!=='shopping_substitutions')throw new Error('Unexpected upsert '+table);
              let item=rows.find(x=>x.shopping_key===patch.shopping_key);
              if(item)Object.assign(item,patch);else{item={id:'deferred-substitution',...patch};rows.push(item);}
              return {data:single?item:[item],error:null};
            }
            if(operation==='update'||operation==='delete'){
              if(!['shopping_items','shopping_substitutions'].includes(table))throw new Error('Unexpected mutation '+table);
              const matching=rows.filter(x=>filters.every(([k,v])=>x[k]===v));
              if(operation==='update')matching.forEach(x=>Object.assign(x,patch));
              else fakeDb[table]=rows.filter(x=>!matching.includes(x));
              return {data:matching,error:null};
            }
            return {data:rows,error:null};
          };
          q=new Proxy({}, {get(_target,method){
            if(method==='then')return (done,fail)=>Promise.resolve().then(execute).then(done,fail);
            if(method==='upsert'||method==='update')return value=>{operation=method;patch=value;return q;};
            if(method==='delete')return ()=>{operation=method;return q;};
            if(method==='eq')return (k,v)=>{filters.push([k,v]);return q;};
            if(method==='single')return ()=>{single=true;return q;};
            return ()=>q;
          }});
          return q;
        }
      });
      // Exercise the production Food calculation, then feed its result to
      // the actual Shopping module through its normal API boundary.
      const partial=new Function('window','document','return '+fragment+
        'return {deriveShopping,regularShoppingDate};})();')({},{});
      const gaps=partial.deriveShopping(fixture);
      window.__shoppingSmokeGaps=gaps;
      const reviewStock={id:'review-tomato',name:'Tomaten',family_name:'Tomaten',quantity:299,unit:'g',is_active:true};
      const reviewLot={id:'review-lot',inventory_id:reviewStock.id,opened_remaining_quantity:299,opened_remaining_unit:'g',package_unit:'g',package_quantity:500,unopened_packages:0,purchased_on:'2026-11-10',updated_at:'2026-11-18T10:00:00+00:00'};
      const reviewItems=[{label:'Tomaten',currentStock:'299 g',date:'2026-11-18',message:'Zustand prüfen',lotIds:[reviewLot.id]}];
      window.__stockReviewCalls=[];
      // Browser test exercises the real Shopping event handler and refresh,
      // while the actual transactional RPC is tested separately in rollback.
      window.__modFoodV544.reviewShoppingStockLot=async(id,version,action)=>{
        window.__stockReviewCalls.push({id,version,action});
        reviewItems.splice(0,1);
        return {action:'good',quantity:299};
      };
      window.__modFoodV544.openShoppingReviewDiscard=(id,version)=>{
        window.__stockReviewCalls.push({id,version,action:'open-discard'});
        const modal=document.createElement('div');modal.id='test-stock-discard-modal';
        modal.style.cssText='position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:rgba(0,0,0,.4)';
        modal.innerHTML='<button type="button" style="min-width:100px;min-height:44px">Abbrechen</button>';
        modal.querySelector('button').onclick=()=>modal.remove();
        document.body.appendChild(modal);return modal;
      };
      window.__modFoodV544.getShoppingSnapshot=async()=>({
        gaps,inventory:[...fixture.inventory,reviewStock],products:fixture.products,
        plannedShoppingUses:fixture.meals.flatMap(m=>
          m.ingredients.map(i=>({name:i.name,date:m.meal_date,unit:i.unit}))),
        manualFood:[],cartKeys:[],inventoryLots:[reviewLot],inventoryAliases:[],stockReviews:reviewItems,
        overdueMeals:[],mealPlanVerified:true
      });
      window.__modShoppingV678.open();
    },{fragment,fixture});
    const root=page.locator('#modShoppingV643');
    await root.waitFor({state:'visible',timeout:15000});
    await page.waitForFunction(()=>{
      const x=window.__modShoppingV678?.getState?.();
      return Array.isArray(x?.food?.gaps)&&x.food.gaps.length>=3;
    },{timeout:20000});
    // V964: the actual production UI must never show either demonstration.
    assert.equal(await root.locator('.is-stock-review-test-v962,.is-article-test-v961').count(),0);
    // Explicit, in-memory opt-in exclusively in this isolated browser harness.
    await page.evaluate(()=>{window.__MOD_SHOPPING_TEST_FIXTURES__=true;window.__modShoppingV678.render();});
    const review=root.locator('.is-stock-review');
    await review.waitFor({state:'visible'});
    assert.match(await review.innerText(),/299 g/);
    await review.locator('[data-stock-review-action="discard"]').click();
    await page.locator('#test-stock-discard-modal').waitFor({state:'visible'});
    await page.locator('#test-stock-discard-modal button').click();
    await page.locator('#test-stock-discard-modal').waitFor({state:'detached'});
    assert.equal((await page.evaluate(()=>window.__stockReviewCalls)).length,1,'cancel must not trigger a second review action');
    await review.locator('[data-stock-review-action="good"]').click();
    try{
      await page.waitForFunction(()=>window.__stockReviewCalls.length===2,{},{timeout:5000});
      await review.waitFor({state:'hidden',timeout:10000});
    }catch(error){
      console.error('Stock review diagnostics',await page.evaluate(()=>({
        calls:window.__stockReviewCalls,
        reviews:window.__modShoppingV678.getState().food?.stockReviews,
        good:document.querySelector('[data-stock-review-action="good"]')?.outerHTML,
        snapshot:typeof window.__modFoodV544.getShoppingSnapshot,
        reviewApi:typeof window.__modFoodV544.reviewShoppingStockLot
      })));
      throw error;
    }
    const calls=await page.evaluate(()=>window.__stockReviewCalls);
    assert.deepEqual(calls,[
      {id:'review-lot',version:'2026-11-18T10:00:00+00:00',action:'open-discard'},
      {id:'review-lot',version:'2026-11-18T10:00:00+00:00',action:'good'}
    ]);
    // V962: exactly the same state-review buttons and discard dialog,
    // but no real stock RPC / checkout writes for the demonstration lot.
    const demoStock=root.locator('.is-stock-review-test-v962');
    await demoStock.waitFor({state:'visible'});
    assert.match(await demoStock.innerText(),/300 g/);
    // V963: assert geometry, not only that clicks are possible.
    // The old layout put the review buttons into the 36px cart column.
    const geometry=await demoStock.locator('.shopping-stock-review-card-v963').evaluate(card=>{
      const a=card.querySelector('.shopping-stock-review-actions-v960');
      const rect=el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom};};
      return {card:rect(card),actions:rect(a),meta:rect(card.querySelector('.shopping-item-meta-v643')),buttons:[...a.querySelectorAll('button')].map(rect)};
    });
    assert.ok(geometry.actions.w>=geometry.card.w-28,'review actions must span card width');
    assert.ok(geometry.actions.y>=geometry.meta.bottom-1,'review actions must be below details');
    assert.ok(geometry.buttons.every(b=>b.w>=80&&b.h>=30&&b.h<=75),'no vertical letter columns');
    assert.ok(Math.abs(geometry.buttons[0].y-geometry.buttons[1].y)<=1,'review buttons must align horizontally');
    await demoStock.locator('[data-stock-review-action="good"]').click();
    assert.match(await demoStock.innerText(),/Noch gut bestätigt/);
    assert.match(await demoStock.innerText(),/Testbestand: 300 g/);
    await demoStock.locator('[data-stock-review-test-reset]').click();
    await demoStock.locator('[data-stock-review-action="discard"]').click();
    const stockModal=page.locator('.food-modal-v544').filter({hasText:'TEST · Testgemüse'});
    await stockModal.waitFor({state:'visible'});
    await stockModal.locator('[data-food-modal-close]').click();
    await stockModal.waitFor({state:'detached'});
    assert.match(await demoStock.innerText(),/300 g/);
    await demoStock.locator('[data-stock-review-action="discard"]').click();
    await stockModal.waitFor({state:'visible'});
    await stockModal.locator('input[name="remaining"]').fill('120');
    await stockModal.locator('button[type="submit"]').click();
    await stockModal.waitFor({state:'detached'});
    assert.match(await demoStock.innerText(),/Testbestand: 120 g/);
    assert.match(await demoStock.innerText(),/Simulierter Einkaufsbedarf: 180 g/);
    await demoStock.locator('[data-stock-review-test-reset]').click();
    await demoStock.locator('[data-stock-review-action="discard"]').click();
    await stockModal.waitFor({state:'visible'});
    await stockModal.locator('button[type="submit"]').click();
    await stockModal.waitFor({state:'detached'});
    assert.match(await demoStock.innerText(),/Testbestand: 0 g/);
    assert.match(await demoStock.innerText(),/Simulierter Einkaufsbedarf: 300 g/);
    await demoStock.locator('[data-stock-review-test-reset]').click();
    assert.equal(await page.evaluate(()=>window.__stockReviewCalls.length),2,'test fixture must never reach actual stock RPC');
    assert.equal(await page.evaluate(()=>window.__treatShoppingFakeDb.shopping_substitutions.length),0);
    // Three isolated user-test ingredients must run the same choice UI
    // without modifying the fake database or actual cart.
    const demo=root.locator('.is-article-test-v961');
    await demo.locator('summary').click();
    const choiceGeometry=await demo.locator('.shopping-article-choice-v961').first().evaluate(group=>{
      const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right};};
      return {group:rect(group),buttons:[...group.querySelectorAll('button')].map(rect),label:group.querySelector('.shopping-proposal-label-v963')?.textContent};
    });
    assert.match(choiceGeometry.label,/TEST Roggenvollkornbrot/);
    assert.ok(choiceGeometry.buttons.every(b=>b.h<=44&&b.w<choiceGeometry.group.w),'compact intrinsic-width buttons');
    assert.ok(Math.abs(choiceGeometry.buttons[0].y-choiceGeometry.buttons[1].y)<=1,'choices must share a row');
    await demo.locator('[data-article-row="test-v961-bread"][data-article-choice="test-bread-a"]').click();
    assert.match(await demo.innerText(),/TEST · gewählt: TEST Roggenvollkornbrot/);
    await demo.locator('[data-article-row="test-v961-corn"][data-article-choice="known"]').click();
    await page.locator('#shoppingArticlePickerV961 [data-article-pick="test-corn-b"]').click();
    assert.match(await demo.innerText(),/TEST · gewählt: TEST Sonnenmais 300 g/);
    await demo.locator('[data-article-row="test-v961-tofu"][data-article-choice="new"]').click();
    assert.match(await demo.locator('[data-test-new-article-queue]').innerText(),/TEST · Tofu, Natur · Daten offen/);
    assert.equal(await page.evaluate(()=>window.__treatShoppingFakeDb.shopping_substitutions.length),0);
    await demo.locator('[data-article-test-reset]').click();
    assert.doesNotMatch(await demo.locator('[data-test-new-article-queue]').innerText(),/Tofu/);

    await page.evaluate(()=>{delete window.__MOD_SHOPPING_TEST_FIXTURES__;window.__modShoppingV678.render();});
    assert.equal(await root.locator('.is-stock-review-test-v962,.is-article-test-v961').count(),0);
    // Actual handler against the mock database: no form opens, no product
    // or quantity is invented, and cancelling from cart removes the queue.
    const real=root.locator('[data-article-row="general:deferred-real-test"][data-article-choice="new"]');
    await real.click();
    const queue=root.locator('.is-new-article-queue-v961');
    await queue.waitFor({state:'visible',timeout:15000});
    assert.match(await queue.innerText(),/TEST Gewürz unbekannt/);
    const saved=await page.evaluate(()=>window.__treatShoppingFakeDb.shopping_substitutions[0]);
    assert.equal(saved.replacement_product_id,null);assert.equal(saved.replacement_inventory_id,null);
    assert.equal(saved.replacement_quantity,null);assert.equal(saved.purchase_data.new_article_pending,true);
    assert.equal(await page.evaluate(()=>window.__treatShoppingFakeDb.shopping_items.find(i=>i.id==='deferred-real-test').status),'cart');
    const cartSection=root.locator('.shopping-section-v643.is-cart');
    assert.equal(await cartSection.locator('[data-article-choice],[data-shopping-substitute]').count(),0,'no choice or replacement edit in Phase 2');
    assert.match(await cartSection.innerText(),/NEUER ARTIKEL · DATEN OFFEN/);
    await root.locator('[data-shopping-checkout]').click();
    const purchase=page.locator('#shoppingCheckoutV645 [data-shopping-key="general:deferred-real-test"]');
    await purchase.waitFor({state:'visible'});
    assert.equal(await purchase.locator('[data-checkout-qty]').inputValue(),'');
    assert.equal(await purchase.locator('[data-checkout-unit]').inputValue(),'');
    assert.equal(await purchase.locator('[data-checkout-product]').inputValue(),'');
    await page.locator('#shoppingCheckoutV645 [data-checkout-close]').click();
    await root.locator('[data-shopping-cart="general:deferred-real-test"]').click();
    await queue.waitFor({state:'hidden',timeout:15000});
    assert.equal(await page.evaluate(()=>window.__treatShoppingFakeDb.shopping_substitutions.length),0);
    await real.waitFor({state:'visible'});
    // Later shopping dates are collapsed by default. Open the actual
    // date group as a user would, then verify its visible purchase amounts.
    const later=page.locator('#modShoppingV643 details.shopping-date-group-v678');
    if(await later.count())await later.first().locator('summary').click();
    const text=await root.innerText();
    assert.match(text,/EINKAUFSLISTE/);
    assert.match(text,/Hähnchenbrustfilet/);
    assert.match(text,/799 g/,'281 g chicken must reduce the 1080 g Wednesday need');
    assert.match(text,/1[.]010 g/,'Saturday chicken needs 1010 g, not duplicate Wednesday stock');
    assert.match(text,/Buchweizen/);
    assert.match(text,/65 g/);
    assert.match(text,/Bestand prüfen/);
    assert.match(text,/nicht gewogen/);
    assert.doesNotMatch(text,/Mandelmus/i,'confirmed almond butter must not be rebought');
    assert.doesNotMatch(text,/Körniger Frischkäse/i,'confirmed light cottage cheese must not be rebought');
    assert.doesNotMatch(text,/Naturjoghurt mild/i,'old automatic yoghurt entry must disappear');
    assert.match(text,/Scheibenenteiser/i,'manual shopping wish must remain');
    const api=await page.evaluate(()=>{
      const d=window.__modShoppingV678.getState();
      return {version:window.__modShoppingV678.version,
        gaps:d.food.gaps.map(g=>({name:g.label,missing:g.missing,buyFrom:g.buyFrom,unverified:g.stockUnverified}))};
    });
    assert.equal(api.version,'V957','real merged shopping JS must be loaded');
    const reserve=root.locator('.shopping-section-v643.is-stockup');
    await reserve.waitFor({state:'visible'});
    assert.match(await reserve.innerText(),/ZUSÄTZLICHE VORRATSKÄUFE/);
    assert.match(await reserve.innerText(),/Optional 1[.]010 g/);
    const mandatory=root.locator('.shopping-section-v643.is-now');
    assert.match(await mandatory.innerText(),/799 g/);
    assert.doesNotMatch(await mandatory.innerText(),/1[.]280 g|Optional 1[.]010 g/);
    const actual=api.gaps.find(g=>g.name==='Buchweizen');
    assert(actual?.unverified===true,'unweighed stock warning must survive browser rendering');
    // V919: Real shopping page, mock DB writes: deliberate optional snacks only.
    const treatPanel=root.locator('.shopping-optional-treats-v919');
    await treatPanel.waitFor({state:'visible',timeout:10000});
    assert.match(await treatPanel.innerText(),/Chips für den Filmabend/);
    assert.match(await treatPanel.innerText(),/Energy-Drink/);
    assert.match(await treatPanel.innerText(),/17 kcal/,'actual catalog nutrition 500 ml × 3.4 kcal per 100ml');
    assert.match(await treatPanel.innerText(),/68[,.]4 g/,'existing Milka stock must be visible');
    assert.equal(await treatPanel.locator('[data-treat-add="chocolate"]').count(),0,'do not rebuy stocked Milka automatically');
    assert.equal(await treatPanel.locator('[data-treat-add="salty"]').count(),0,'do not rebuy stocked Salzstangen automatically');
    await treatPanel.locator('[data-treat-add="chips"]').click();
    await page.waitForFunction(()=>window.__treatShoppingFakeDb.shopping_items.some(x=>x.source_key==='optional-treat:2026-11-16:chips'));
    await treatPanel.locator('[data-treat-add="energy"]').click();
    await page.waitForFunction(()=>window.__treatShoppingFakeDb.shopping_items.some(x=>x.source_key==='optional-treat:2026-11-16:energy'));
    await treatPanel.locator('[data-treat-dismiss="ice"]').click();
    await page.waitForFunction(()=>window.__treatShoppingFakeDb.shopping_optional_treat_decisions.some(x=>x.idea_key==='ice'&&x.status==='dismissed'));
    const snap=await page.evaluate(()=>({
      added:window.__treatShoppingFakeDb.shopping_items.filter(x=>x.source_key?.startsWith('optional-treat:')),
      dismissed:window.__treatShoppingFakeDb.shopping_optional_treat_decisions.filter(x=>x.status==='dismissed'),
      inventory:window.__modShoppingV678.getState().food.inventory,
      foodExtras:window.__treatShoppingFakeDb.food_extra_consumptions||[]
    }));
    assert.equal(snap.added.length,2,'exactly 2 selected wishlist requests');
    assert.equal(snap.dismissed.length,1);
    assert.equal(snap.added.find(x=>x.source_key?.endsWith(':energy')).product_id,'monster');
    assert.equal(snap.added.find(x=>x.source_key?.endsWith(':chips')).product_id,null);
    assert.equal(snap.inventory.find(x=>x.id==='milka-stock').quantity,68.4,'no stock debit without buying');
    assert.equal(snap.foodExtras.length,0,'shopping suggestion must not become consumed snack');
    assert.equal(await treatPanel.locator('[data-treat-add="chips"]').count(),0,'accepted suggestion cannot be re-added');
    assert.equal(await treatPanel.locator('[data-treat-add="energy"]').count(),0,'accepted suggestion cannot be re-added');
    assert.equal(await treatPanel.locator('[data-treat-dismiss="ice"]').count(),0,'dismissed suggestion stays hidden');
    console.log('PASS '+label+' optional treats wishlist: chip + Monster selected, ice dismissed, no inventory/consumption mutation.');
    const dir=path.join(process.cwd(),'test-results');
    fs.mkdirSync(dir,{recursive:true});
    await page.screenshot({path:path.join(dir,'shopping-v1-'+label+'.png'),fullPage:true});
    console.log('PASS '+label+' '+width+'×'+height+' rendered shopping UI. '+
      'Wednesday chicken 799 g, Saturday chicken 1010 g, Buchweizen 65 g check; '+
      'verified products and stale yoghurt excluded.');
    if(failures.length)console.warn('Unrelated page JS errors:',failures.slice(0,5));
  }catch(error){
    try{
      fs.mkdirSync(path.join(process.cwd(),'test-results'),{recursive:true});
      if(page)await page.screenshot({path:path.join(process.cwd(),'test-results','shopping-failed-'+label+'.png'),fullPage:true});
    }catch(_){}
    throw error;
  }finally{await ctx.close();}
}
async function main(){
  try{
    if(server)for(let i=0;i<50;i++){
      try{const r=await fetch(base);if(r.ok)break;}catch(_){}
      await wait(150);
    }
    // GitHub's Ubuntu runner includes stable Chrome, which is Chromium-based.
    // Prefer it in CI to avoid red tests from unrelated browser downloads.
    const chrome=await chromium.launch({
      headless:true,
      ...(process.env.SHOPPING_USE_SYSTEM_CHROME==='1'?{channel:'chrome'}:{})
    });
    try{
      await check(chrome,'chromium-mobile',390,844);
      await check(chrome,'chromium-desktop',1440,900);
    }finally{await chrome.close();}
    if(process.env.SHOPPING_SKIP_WEBKIT!=='1'){
      const wk=await webkit.launch({headless:true});
      try{await check(wk,'webkit-iphone',390,844);await check(wk,'webkit-narrow',320,700);}
      finally{await wk.close();}
    }
  }finally{if(server)server.kill('SIGTERM');}
}
main().catch(error=>{console.error('SHOPPING BROWSER FAILURE',error);process.exitCode=1;});

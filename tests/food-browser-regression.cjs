'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const playwright=require('playwright');
const browserName=process.argv[2];
assert.ok(['chromium','webkit','firefox'].includes(browserName));
let source=fs.readFileSync(path.join(__dirname,'..','food-v544.js'),'utf8');
const anchor='    checkShopping\n  };';
assert.equal(source.split(anchor).length,2,'FOOD test hook changed');
source=source.replace(anchor,'    checkShopping,__test:{recipeInstructionAmounts,mealCookingPlan,displayRecipeTitle,canonicalIngredientName,recipePresentation,mealCard,expandedMeals}\n  };');
(async()=>{
  const browser=await playwright[browserName].launch();
  try{
    const page=await browser.newPage({viewport:{width:390,height:844}});
    await page.route('**/*',route=>route.abort());
    await page.setContent('<html lang="de"><body><main id="result"></main></body></html>');
    await page.addScriptTag({content:source});
    const result=await page.evaluate(()=>{
      const t=window.__modFoodV544.__test;
      const tomato={name:'Tomaten',quantity:100,unit:'g'};
      const egg={name:'Eier',quantity:1,unit:'Stück'};
      const recipe={food_recipe_ingredients:[tomato,egg],instructions:'1. 100 g Tomaten schneiden.\n2. 1 Ei kochen.'};
      const changed=[{...tomato,quantity:108},{...egg,quantity:2}];
      const plan=t.mealCookingPlan(recipe,changed,null);
      const target=document.querySelector('#result');
      const list=document.createElement('ol');
      for(const step of plan.steps){const li=document.createElement('li');li.textContent=step;list.appendChild(li);}
      target.appendChild(list);
      const override={text:'1. 108 g Tomaten schneiden.',ingredients:[changed[0]]};
      const zucchini={id:'veg',name:'Zucchini',quantity:100,unit:'g'};
      const salt={id:'salt',name:'Salz',quantity:null,unit:'nach Belieben'};
      const original={text:'1. 100 g Zucchini würfeln.\n2. Mit Salz würzen.',ingredients:[zucchini,salt]};
      const carrot={...zucchini,name:'Möhren',quantity:120};
      const swap=t.mealCookingPlan(recipe,[salt,carrot],original);
      const rice={id:'rice',name:'Sushi-Reis',quantity:60,unit:'g'};
      const ricePlan=t.mealCookingPlan(recipe,[{...rice,name:'Sushireis',quantity:75}],{text:'60 g Sushi-Reis garen.',ingredients:[rice]});
      const newRow=t.mealCookingPlan(recipe,[{...zucchini,id:'new-id'},salt],original);
      const unitChange=t.mealCookingPlan(recipe,[{...zucchini,unit:'Stück',quantity:1},salt],original);
      const removed=t.mealCookingPlan(recipe,[salt],original);
      const added=t.mealCookingPlan(recipe,[zucchini,salt,{id:'oil',name:'Rapsöl',quantity:5,unit:'g'}],original);
      const preview=t.recipePresentation(recipe,true,[salt,carrot],1,null,null,null,false,null,original).details;
      return {
        stableSwapDraft:swap.pending&&swap.draft[0]==='120 g Möhren würfeln.'&&swap.draft[1]==='Mit Salz würzen.',
        noOrderGuess:newRow.pending&&newRow.draft[0]==='100 g Zucchini würfeln.',
        aliasKeepsSteps:!ricePlan.pending&&ricePlan.steps[0]==='75 g Sushireis garen.',
        unitChangeNeedsReview:unitChange.pending,
        addedNeedsReview:added.pending&&added.draft.length===2,
        removedNeedsReview:removed.pending&&removed.draft.length===2,
        draftVisible:preview.includes('Zubereitungsentwurf prüfen')&&preview.includes('120 g Möhren würfeln.')&&preview.includes('Mit Salz würzen.'),
        quantities:plan.steps[0]==='108 g Tomaten schneiden.'&&plan.steps[1]==='2 Eier kochen.',
        remove:t.mealCookingPlan(recipe,[tomato],null).pending,
        add:t.mealCookingPlan(recipe,[...changed,{name:'Senf',quantity:16,unit:'g'}],null).pending,
        replace:t.mealCookingPlan(recipe,[tomato,{name:'Pita',quantity:1,unit:'Stück'}],null).pending,
        staleHidden:t.mealCookingPlan(recipe,[tomato],null).steps.length===0,
        overrideAccepted:!t.mealCookingPlan(recipe,[changed[0]],override).pending,
        overrideInvalidated:t.mealCookingPlan(recipe,changed,override).pending,
        title:t.displayRecipeTitle('Pita (Monatsplan F26)')==='Pita',
        spinach:t.canonicalIngredientName({name:'TK Blattspinat'})==='Blattspinat, tiefgekühlt'
      };
    });
    for(const [name,ok] of Object.entries(result)){console.log(browserName+': '+name+': '+(ok?'PASS':'FAIL'));assert.equal(ok,true,name);}
    assert.equal(await page.locator('#result li').count(),2);
    assert.equal(await page.locator('#result li').first().innerText(),'108 g Tomaten schneiden.');
    assert.equal(await page.locator('#result li').nth(1).innerText(),'2 Eier kochen.');
    console.log(browserName+': all '+(Object.keys(result).length+3)+' checks passed');
    // #560 – reproduce the history card with a long, unbroken recipe source
    // in the actual common meal renderer, alongside an ordinary skipped meal.
    // The full ingredient amounts, steps and note must fit, not just the title.
    const mobile=await browser.newContext({viewport:{width:390,height:844},
      ...(browserName!=='firefox'?{isMobile:true,hasTouch:true,deviceScaleFactor:3}:{})});
    try{
      await mobile.route('**/*',route=>route.abort());
      const p=await mobile.newPage();
      await p.setContent('<html lang="de"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body class="mod-food-v544"><main id="modFoodV544" class="mod-food-root-v544"><div class="food-plan-day-body-v685"><div class="food-meal-list-v544" id="cards"></div></div></main></body></html>');
      await p.addStyleTag({path:path.join(__dirname,'..','app.css')});
      await p.addStyleTag({path:path.join(__dirname,'..','ui.css')});
      await p.addStyleTag({path:path.join(__dirname,'..','food-v544.css')});
      await p.addScriptTag({content:source});
      const longSource='https://example.invalid/recipe/9283_'+('%E3%83%81%E3%83%A3%E3%83%BC%E3%83%8F%E3%83%B3'.repeat(4))+'.html';
      await p.evaluate(longSource=>{
        const t=window.__modFoodV544.__test;
        const item=(id,name,quantity,unit)=>({id,name,quantity,unit,label:quantity+' '+unit+' '+name});
        const wrap=[item('tuna','Thunfisch im eigenen Saft',150,'g'),item('wrap','Tortilla Wraps Vollkorn',1,'Stück')];
        const rice=[item('rice','Sushireis',75,'g'),item('egg','Eier',1,'Stück'),item('soy','Sojasoße, natürlich gebraut, Original',5,'g')];
        const make=(id,title,items,note,text)=>({id,title,meal_type:'dinner',meal_date:'2026-12-29',status:'skipped',prepared_servings:1,eaten_servings:1,ingredients:items,note,cooking_instructions_override:{text,ingredients:items}});
        const meals=[make('wrap','Knuspriger Thunfisch-Tomaten-Wrap',wrap,'Ersatz für verdorbenes Brot.','Thunfisch abtropfen und den Wrap kurz knusprig braten.'),make('rice','🇯🇵 Tamago Chāhan (卵チャーハン): Eier-Bratreis nach NHK',rice,'Japanische Rezeptquelle: '+longSource+' . Auf eine Portion skaliert.','Den Rundkornreis frisch kochen. Ei und warmen Reis in der Pfanne wenden.')];
        window.__layoutMeals=meals;
        for(const m of meals)t.expandedMeals.add(m.id);
        document.querySelector('#cards').innerHTML=meals.map(m=>t.mealCard(m,true)).join('');
      },longSource);
      for(const width of [320,375,390,560,800]){
        await p.setViewportSize({width,height:844});
        const cards=await p.evaluate(()=>Array.from(document.querySelectorAll('[data-food-meal-card]')).map(card=>{
          const box=card.getBoundingClientRect();
          const nodes=[...card.querySelectorAll('.food-meal-toggle-v573 h4,.food-recipe-details-v572,.food-recipe-detail-block-v572,.food-recipe-detail-block-v572 li,.food-recipe-detail-block-v572 li b,.food-recipe-note-v572,.food-allocation-copy-v741')];
          const overflow=nodes.filter(el=>{const r=el.getBoundingClientRect();return r.left<box.left-1||r.right>box.right+1||el.scrollWidth>el.clientWidth+1;}).map(el=>el.className||el.tagName);
          const amounts=Array.from(card.querySelectorAll('.food-recipe-detail-block-v572 ul li>b')).map(el=>el.textContent);
          const sizes=['h4','.food-recipe-detail-block-v572>strong','.food-recipe-detail-block-v572 li>span','.food-recipe-detail-block-v572 ol li','.food-recipe-note-v572'].map(sel=>getComputedStyle(card.querySelector(sel)).fontSize);
          return {id:card.dataset.foodMealCard,overflow,amounts,sizes,hasReopen:!!card.querySelector('[data-food-reopen-skipped]')};
        }));
        assert.equal(cards.length,2);
        for(const card of cards){assert.deepEqual(card.overflow,[],`${browserName} ${width}px ${card.id}: clipped layout`);assert.ok(card.hasReopen);}
        assert.deepEqual(cards[0].sizes,cards[1].sizes,`${browserName} ${width}px: same typography for both cards`);
        assert.ok(cards[1].amounts.some(x=>x.includes('75')),'rice amount is present and in bounds');
        assert.ok(cards[1].amounts.some(x=>x.includes('5')),'soy amount is present and in bounds');
      }
      assert.ok((await p.locator('[data-food-meal-card="rice"] .food-recipe-note-v572').textContent()).includes(longSource),'retain full source, no truncation or data rewrite');
      console.log(browserName+': #560 both meal cards fit at 320/375/390/560/800px, with equal typography and full quantities PASS');
    }finally{await mobile.close();}

  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

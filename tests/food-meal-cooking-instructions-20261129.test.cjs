'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'..','food-v544.js'),'utf8');
const range=(start,end)=>{
  const a=src.indexOf(start),b=src.indexOf(end,a);
  assert.ok(a>=0&&b>a,'missing source range '+start);
  return src.slice(a,b);
};
const amounts=range('  function recipeInstructionAmounts(','  function canonicalInstructionText(');
const cooking=range('  function cookingNameKey(','  function recipePresentation(');
const recipeInstructionsLine=src.split('\n').find(line=>line.includes('const recipeInstructions='));
assert.ok(recipeInstructionsLine);
const {mealCookingPlan,standaloneCookingMarkup,storedCookingSteps}=new Function(
  'ingredientName','num','spiceInstructionsByTaste','normalizedStatus','canonicalInstructionText','esc',
  recipeInstructionsLine+'\n'+amounts+cooking+'\nreturn {mealCookingPlan,standaloneCookingMarkup,storedCookingSteps};'
)(x=>String(x?.name||x?.label||'Zutat').trim(),x=>x==null||x===''?null:Number(x),x=>x,x=>x,x=>x,
  x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'));
const item=(name,quantity,unit='g')=>({name,quantity,unit});
const base={instructions:'100 g Couscous garen.\n16 g Öl erhitzen.',food_recipe_ingredients:[item('Couscous',100),item('Öl',16)]};
const items=[item('Couscous',145),item('Butter',20),item('Tomaten',121)];
const steps=['145 g Couscous garen.','20 g Butter erhitzen.','121 g Tomaten schneiden.'];
const override={text:steps.join('\n'),ingredients:items};
test('meal-specific snapshot supersedes outdated recipe when composition changes',()=>{
  const result=mealCookingPlan(base,items,override);
  assert.equal(result.pending,false);
  assert.deepEqual(result.steps,steps);
  assert.equal(mealCookingPlan(base,items,null).pending,true);
});
test('existing authored arrays are read rather than silently falling back to the recipe',()=>{
  assert.deepEqual(storedCookingSteps(steps),steps);
  assert.deepEqual(mealCookingPlan(base,items,steps).steps,steps);
});
test('after removing an ingredient a verified snapshot does not display stale instructions',()=>{
  const result=mealCookingPlan(base,items.slice(0,2),override);
  assert.equal(result.pending,true);
  assert.deepEqual(result.steps,[]);
  assert.deepEqual(result.draft,steps);
});
test('simple exact quantity changes follow the meal ingredient amounts',()=>{
  const result=mealCookingPlan(base,[item('Couscous',160),...items.slice(1)],override);
  assert.deepEqual(result.steps,['160 g Couscous garen.',...steps.slice(1)]);
});
test('free snack and leftover portion render their own steps without the recipe template',()=>{
  const snack=[item('IsoClear',30),item('Wasser',500,'ml')];
  const html=standaloneCookingMarkup({status:'planned',ingredients:snack,cooking_instructions_override:{text:'500 ml Wasser einfüllen.\n30 g IsoClear shaken.',ingredients:snack}});
  assert.match(html,/<strong>Zubereitung<\/strong>/);
  assert.match(html,/<li>30 g IsoClear shaken\.<\/li>/);
  const leftover=standaloneCookingMarkup({status:'planned',ingredients:[],cooking_instructions_override:{text:'Portion gekühlt lagern.\nIm Topf vollständig erhitzen.',ingredients:[]}});
  assert.match(leftover,/<li>Im Topf vollständig erhitzen\.<\/li>/);
});
test('standalone stale instructions remain clearly marked as an unapproved draft',()=>{
  const html=standaloneCookingMarkup({status:'planned',ingredients:items.slice(0,1),cooking_instructions_override:override});
  assert.match(html,/Zubereitungsentwurf prüfen/);
  assert.match(html,/nicht als fertige Anleitung verwenden/);
  assert.match(html,/Tomaten schneiden/);
  assert.match(html,/aria-label="Nicht freigegebener Zubereitungsentwurf"/);
});
test('completed meals can display recorded instructions; markup escapes text',()=>{
  const html=standaloneCookingMarkup({status:'completed',ingredients:[],cooking_instructions_override:['<script>test</script>']});
  assert.match(html,/&lt;script&gt;/);
  assert.doesNotMatch(html,/<script>/);
});
test('both standalone meal card paths render cooking steps and recipe history uses saved steps',()=>{
  assert.match(src,/originalPreparedMeta\+sourceIngredients\+referenceIngredients\+standaloneCookingMarkup\(meal\)/);
  assert.match(src,/\+standaloneCookingMarkup\(meal\)\s*\+\(status==='completed'\?'':mealPrepStorageMarkup\(meal\)\)/);
  assert.match(src,/preparedMeal&&savedSteps\.length\?savedSteps:baseSteps/);
});

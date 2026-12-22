'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Exercise the real date calculation from the Food source, not a duplicated
// reimplementation in the test. Only extract the pure date helper declarations.
const code = fs.readFileSync(path.join(__dirname, '..', 'food-v544.js'), 'utf8');
const start = code.indexOf('  const monthlyPlanningCutoff=');
const end = code.indexOf('  const planningHorizonIso=', start);
assert.ok(start > 0 && end > start, 'Food date planning helpers available');
const segment = code.slice(start, end);
const monthlyPlanningCutoff = new Function('todayIso', 'plusDays',
  segment + '\nreturn monthlyPlanningCutoff;'
)(() => '2026-10-24', () => { throw Error('unexpected invalid date fallback'); });

test('cutoff on 24 Oct must open next planning cycle through 25 Nov', () => {
  assert.equal(monthlyPlanningCutoff('2026-10-24'), '2026-11-25');
  assert.equal(monthlyPlanningCutoff('2026-10-25'), '2026-11-25');
});

test('day before current cutoff remains in current cycle', () => {
  assert.equal(monthlyPlanningCutoff('2026-10-23'), '2026-10-24');
});

test('next shopping cutoff itself shows following cycle, never an empty plan', () => {
  assert.equal(monthlyPlanningCutoff('2026-11-25'), '2026-12-23');
  assert.equal(monthlyPlanningCutoff('2026-11-24'), '2026-11-25');
});

test('December menu reaches Silvester without changing the existing shopping window', () => {
  const pure=code.slice(start,code.indexOf('  const fmtDate=',end));
  const helpers=(iso)=>new Function('todayIso','plusDays',pure+';return {planningHorizonIso,planCalendarEndIso,foodMealReadHorizonIso};')(()=>iso,()=>{throw Error('invalid date');});
  const december=helpers('2026-12-20');
  assert.equal(december.planningHorizonIso(),'2026-12-23');
  assert.equal(december.planCalendarEndIso(),'2026-12-31');
  assert.equal(december.foodMealReadHorizonIso(),'2026-12-31');
  const monthEnd=helpers('2026-12-24');
  assert.equal(monthEnd.planCalendarEndIso(),'2026-12-31');
  assert.equal(monthEnd.foodMealReadHorizonIso(),'2027-01-23');
  assert.equal(helpers('2028-02-13').planCalendarEndIso(),'2028-02-29');
});
test('client reads the calendar plans, but the shopping filter keeps its own cutoff', () => {
  assert.match(code, /\.lte\('meal_date',foodMealReadHorizonIso\(\)\)/);
  assert.match(code, /meal\.meal_date<=planningHorizonIso\(\)/);
  assert.match(code, /meal\.meal_date<=horizon/);
  assert.match(code, /<h3>Geplant bis '\+esc\(fmtDate\(horizon\)\)/);
});

test('Christmas opt-in advances all three dinners, but keeps normal dates for other users', () => {
  const seg=code.slice(code.indexOf('  const SHOPPING_DATE_OVERRIDES='),code.indexOf('  // V820:'));
  const r=new Function('todayIso','plusDays',seg+';return {regularShoppingDate,christmasPurchaseDate};')(
    ()=>'2026-12-22',(iso,n)=>new Date(Date.parse(iso)+n*86400000).toISOString().slice(0,10));
  const optIn=[{shopping_date:'2026-12-22',first_meal:'dinner',note:'[weihnachtseinkauf-2026]'}];
  for(const date of ['2026-12-23','2026-12-24','2026-12-25','2026-12-26','2026-12-27'])
    assert.equal(r.regularShoppingDate(date,'dinner',optIn),'2026-12-22');
  assert.equal(r.regularShoppingDate('2026-12-26','dinner',[]),'2026-12-26');
  assert.equal(r.christmasPurchaseDate('2026-12-26','dinner',optIn,2),'2026-12-24');
  assert.equal(r.christmasPurchaseDate('2026-12-30','dinner',optIn),null);
});

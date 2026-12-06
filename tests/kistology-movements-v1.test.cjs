const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','kistology-v603.js'),'utf8');
const anchor='  window.__modKistologyV603=publicApi;';
function setup(){
  assert.ok(source.includes(anchor));
  const window={addEventListener(){}};
  const document={readyState:'loading',addEventListener(){}};
  vm.runInNewContext(source.replace(anchor,'  window.__test={mapSnapshot,allItems,findItem,matchingItems,movementForm,movementDetails,set:(boxes,enabled,q)=>{BOXES=boxes;movementEnabled=enabled;query=q;},groups:()=>GROUPS};\n'+anchor),{window,document,setInterval:()=>0,setTimeout:()=>0,clearInterval(){}});
  const t=window.__test;
  const payload={containers:[{code:'A',name:'Box A'},{code:'B',name:'Box B'}],items:[
    {source_id:'stored',designation:'Schraube',container_code:'A',section:'Fach',status:'eingelagert',verified_at:'2026-01-01',updated_at:'2026-01-01'},
    {source_id:'out',designation:'Chip <script>',status:'entnommen',verified_at:'2026-01-01',updated_at:'2026-01-01',details:{temporary_checkout:{state:'out',home_container:'A',home_section:'Fach',current_location:'Schlüsselbund',purpose:'<script>bad</script>'}}},
    {source_id:'legacy',designation:'Karte',container_code:'A',status:'eingelagert',details:{temporary_checkout:{state:'out',home_container:'A'}}},
    {source_id:'retired',designation:'Alt',status:'ausgebucht',is_active:false},
    {source_id:'unknown',designation:'Unklar',status:'Standort offen'}
  ]};
  for(let i=0;i<520;i++)payload.items.push({source_id:'bulk-'+i,designation:'Objekt '+i,container_code:'B',status:'eingelagert'});
  const boxes=t.mapSnapshot(payload);t.set(boxes,true,'OUT');return {t,boxes};
}
test('physical count ignores checkout, including legacy state; scales beyond 500',()=>{
  const {t,boxes}=setup();
  assert.equal(boxes.find(b=>b.code==='A').items.length,1);
  assert.equal(t.allItems().length,525);
  assert.equal(t.groups().find(g=>g.id==='__out').items.length,2);
  assert.equal(t.findItem('legacy').status,'entnommen');
});
test('outside item remains searchable by ID',()=>{
  const {t}=setup();assert.equal(t.matchingItems().length,1);assert.equal(t.matchingItems()[0].id,'out');
});
test('return form and optional fields; archived items cannot be mutated',()=>{
  const {t}=setup();
  assert.match(t.movementForm(t.findItem('out')),/Wieder einlagern/);
  const html=t.movementForm(t.findItem('stored'));
  for(const label of ['Wofür','Wohin','An wen','Bemerkung','Zielkiste','Entnehmen'])assert.ok(html.includes(label));
  assert.equal(t.movementForm(t.findItem('retired')),'');
});
test('details show current location and escape user strings',()=>{
  const {t}=setup();const html=t.movementDetails(t.findItem('out'));
  assert.ok(html.includes('Schlüsselbund'));assert.ok(html.includes('&lt;script&gt;bad'));assert.ok(!html.includes('<script>'));
});
test('old snapshot fallback stays read only',()=>{
  const {t,boxes}=setup();t.set(boxes,false,'');assert.equal(t.movementForm(t.findItem('stored')),'');
});

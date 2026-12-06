'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const root=path.join(__dirname,'..');
async function run(engine){
  const browser=await engine.launch({headless:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('http://localhost:8787/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div class="app"></div>'}));
    await page.goto('http://localhost:8787/');
    await page.addStyleTag({path:path.join(root,'kistology-v603.css')});
    await page.evaluate(()=>{
      const stamp='2026-01-01T10:00:00Z';
      const fixture={source_id:'TEST-1',designation:'Test-Chip',container_code:'A',section:'Fach 1',status:'eingelagert',verified_at:stamp,updated_at:stamp,is_active:true,details:{}};
      window.testMoves=[];
      window.testFail=false;
      window.__modAppHubV515={show(){},open(){},hide(){}};
      const snapshot=()=>({containers:[{code:'A',name:'Testkiste A'},{code:'B',name:'Testkiste B'}],items:[fixture]});
      window.getSupabaseClient=()=>({
        auth:{getSession:async()=>({data:{session:{user:{id:'fixture-owner'}}}})},
        rpc:async(name,p)=>{
          if(name==='kistology_snapshot_v2')return {data:JSON.parse(JSON.stringify(snapshot()))};
          if(name!=='kistology_move_item_v1')return {error:{message:'Unexpected RPC'}};
          if(window.testFail)return {error:{message:'Testfehler'}};
          if(p.p_expected_updated_at!==fixture.updated_at)return {error:{message:'Stale state'}};
          window.testMoves.push(p);
          if(p.p_action==='checkout'){
            fixture.details.temporary_checkout={state:'out',home_container:fixture.container_code,home_section:fixture.section,current_location:p.p_location,purpose:p.p_purpose,recipient:p.p_recipient,note:p.p_note,confirmed_at:stamp};
            fixture.container_code=null;fixture.section=null;fixture.status='entnommen';
          }else if(p.p_action==='return'){
            fixture.container_code=p.p_container;fixture.section=p.p_section;fixture.status='eingelagert';
            fixture.details.temporary_checkout.state='returned';
          }else return {error:{message:'Unexpected action'}};
          fixture.details.movement_history=[...(fixture.details.movement_history||[]),{to_status:fixture.status,recorded_at:stamp,purpose:p.p_purpose,note:p.p_note}];
          fixture.updated_at='2026-01-01T10:00:0'+window.testMoves.length+'Z';
          return {data:{ok:true,status:fixture.status}};
        }
      });
    });
    await page.addScriptTag({path:path.join(root,'kistology-v603.js')});
    await page.evaluate(()=>window.__modKistologyV603.open());
    await page.locator('[data-kistology-box-v539="A"]').click();
    await page.locator('[data-kistology-item-toggle-v539="TEST-1"]').click();
    let form=page.locator('[data-kistology-movement="TEST-1"]');
    await form.locator('[name=purpose]').fill('Einkauf');
    await form.locator('[name=location]').fill('Schlüsselbund');
    await form.locator('[name=recipient]').fill('Ich');
    await form.locator('[name=note]').fill('Testnotiz');
    await page.evaluate(()=>window.testFail=true);
    await form.locator('button[type=submit]').click();
    await page.locator('[data-kistology-movement-feedback]').filter({hasText:'Testfehler'}).waitFor();
    assert.equal(await form.locator('[name=purpose]').inputValue(),'Einkauf');
    await page.evaluate(()=>window.testFail=false);
    await form.locator('button[type=submit]').click();
    await page.locator('.mod-kistology-movement-notice').filter({hasText:'Bewegung gespeichert: entnommen'}).waitFor();
    await page.locator('[data-kistology-movement="TEST-1"] [name=action]').waitFor();
    assert.equal(await page.locator('[data-kistology-movement="TEST-1"] [name=action]').inputValue(),'return');
    assert.match(await page.locator('[data-kistology-item-v539="TEST-1"]').innerText(),/Schlüsselbund/);
    const sent=await page.evaluate(()=>window.testMoves[0]);
    assert.deepEqual([sent.p_purpose,sent.p_location,sent.p_recipient,sent.p_note],['Einkauf','Schlüsselbund','Ich','Testnotiz']);
    assert.ok(sent.p_request_id);
    assert.equal(await page.evaluate(()=>window.__modKistologyV603.getBoxes().flatMap(b=>b.items).length),0);
    form=page.locator('[data-kistology-movement="TEST-1"]');
    assert.equal(await form.locator('[name=container]').inputValue(),'A');
    assert.equal(await form.locator('[name=section]').inputValue(),'Fach 1');
    await form.locator('button[type=submit]').click();
    await page.locator('.mod-kistology-movement-notice').filter({hasText:'Bewegung gespeichert: eingelagert'}).waitFor();
    assert.equal(await page.evaluate(()=>window.__modKistologyV603.getBoxes().flatMap(b=>b.items).length),1);
    const moves=await page.evaluate(()=>window.testMoves);
    assert.equal(moves.length,2);
    assert.deepEqual([moves[1].p_action,moves[1].p_container,moves[1].p_section],['return','A','Fach 1']);
    assert.equal(errors.length,0,errors.join('\n'));
    console.log(engine.name(),'Kistology movement browser test PASS');
  }finally{await browser.close();}
}
(async()=>{for(const engine of [chromium,webkit])await run(engine);})().catch(err=>{console.error(err);process.exitCode=1;});

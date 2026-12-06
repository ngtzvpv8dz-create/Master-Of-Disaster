/* KIST-011: authenticated movement workflow on the existing lazy Kistology module. */
(function(){
  'use strict';
  if(window.__modKistologyV603)return;

  const VERSION='V603';
  const BODY_CLASS='mod-kistology-v535';
  const ROOT_ID='modKistologyV535';
  const RPC_NAME='kistology_snapshot_v2';
  const MOVE_RPC='kistology_move_item_v1';

  let BOXES=[];
  let GROUPS=[];
  let CONTAINERS=[];
  let movementEnabled=false;
  let saving=false;
  let movementNotice='';
  let activeBoxId=null;
  let expandedItemId=null;
  let query='';
  let observer=null;
  let captureInstalled=false;
  let hubPatched=false;
  let originalHubShow=null;
  let originalHubOpen=null;
  let originalHubHide=null;
  let loadPromise=null;
  let loadState='idle';
  let loadError='';
  let snapshotMeta={containers:0,items:0,loadedAt:null};

  function hubApi(){return window.__modAppHubV515||null;}
  function sportApi(){return window.__modSportModeV510||null;}
  function isOpen(){return document.body.classList.contains(BODY_CLASS);}
  function normalize(value){return String(value||'').toLocaleLowerCase('de-DE').normalize('NFD').replace(/[\u0300-\u036f]/g,'');}
  function esc(value){return String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));}

  function allItems(){
    return [...BOXES,...GROUPS].flatMap(box=>box.items.map(item=>({...item,boxId:box.id,boxCode:box.code,boxName:box.name})));
  }

  function distinctCategories(items){
    return [...new Set(items.map(item=>String(item.category||'').trim()).filter(Boolean))]
      .sort((a,b)=>a.localeCompare(b,'de',{sensitivity:'base'}));
  }

  function mapSnapshot(payload){
    const containers=Array.isArray(payload?.containers)?payload.containers:[];
    const items=Array.isArray(payload?.items)?payload.items:[];
    const grouped=new Map();
    const outside=[], unknown=[], retired=[];
    CONTAINERS=containers.map(row=>({code:String(row.code||''),name:String(row.name||'')})).filter(row=>row.code);

    items.forEach(row=>{
      const code=String(row?.container_code||'').trim();
      const details=row.details&&typeof row.details==='object'?row.details:{};
      const isOut=details.temporary_checkout?.state==='out'||['entnommen','ausgeliehen','mobil / meist im Auto'].includes(row.status);
      const item={
        id:String(row.source_id||''),
        name:String(row.designation||'Unbenannter Gegenstand').trim(),
        category:String(row.category||'').trim(),
        section:String(row.section||'').trim(),
        status:String(row.status||'').trim(),
        details,
        isActive:row.is_active!==false,
        isOut,
        verifiedAt:row.verified_at||null,
        updatedAt:row.updated_at||null
      };
      if(isOut&&item.isActive){if(item.status==='eingelagert')item.status='entnommen';outside.push(item);return;}
      if(!item.isActive){retired.push(item);return;}
      if(!code){unknown.push(item);return;}
      if(!grouped.has(code))grouped.set(code,[]);
      grouped.get(code).push(item);
    });

    const mapped=containers.map(row=>{
      const code=String(row?.code||'').trim();
      const boxItems=(grouped.get(code)||[]).sort((a,b)=>a.name.localeCompare(b.name,'de',{sensitivity:'base'}));
      return {
        id:code,
        code,
        name:String(row?.name||'').trim(),
        containerType:String(row?.container_type||'').trim(),
        dimensions:String(row?.dimensions||'').trim(),
        notes:String(row?.notes||'').trim(),
        categories:distinctCategories(boxItems),
        items:boxItems,
        updatedAt:row?.updated_at||null
      };
    }).filter(box=>box.id&&box.items.length>0);

    const group=(id,name,items)=>({id,code:'',name,virtual:true,categories:distinctCategories(items),items:items.sort((a,b)=>a.name.localeCompare(b.name,'de',{sensitivity:'base'}))});
    GROUPS=[group('__out','Entnommene Gegenstände',outside),group('__unknown','Ohne aktuellen Lagerort',unknown),group('__retired','Dauerhaft ausgebucht',retired)];
    mapped.sort((a,b)=>a.code.localeCompare(b.code,'de',{numeric:true,sensitivity:'base'}));
    return mapped;
  }

  function loadScriptV593(src,key){
    if(key&&window[key])return Promise.resolve(true);
    const abs=(()=>{try{return new URL(src,location.href).href}catch(_){return src}})();
    const existing=[...document.scripts].find(script=>script.src===abs);
    if(existing){
      if(!key||window[key])return Promise.resolve(true);
      return new Promise((resolve,reject)=>{
        const done=()=>resolve(true),fail=()=>reject(new Error('Laden fehlgeschlagen: '+src));
        existing.addEventListener('load',done,{once:true});
        existing.addEventListener('error',fail,{once:true});
        setTimeout(()=>{if(!key||window[key])resolve(true)},0);
      });
    }
    return new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src=src;script.async=false;script.dataset.modKistologySupabaseV593='true';
      script.onload=()=>resolve(true);
      script.onerror=()=>reject(new Error('Laden fehlgeschlagen: '+src));
      document.body.appendChild(script);
    });
  }

  let supabaseStackPromiseV593=null;
  async function ensureSupabaseStackV593(){
    if(typeof window.getSupabaseClient==='function')return true;
    if(supabaseStackPromiseV593)return supabaseStackPromiseV593;
    supabaseStackPromiseV593=(async()=>{
      if(!window.supabase?.createClient)await loadScriptV593('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2','supabase');
      if(!window.SUPABASE_CONFIG)await loadScriptV593('./supabase-config.js?v=525-0912','SUPABASE_CONFIG');
      if(typeof window.getSupabaseClient!=='function')await loadScriptV593('./supabase-client-lite-v593.js?v=593','getSupabaseClient');
      if(typeof window.getSupabaseClient!=='function')throw new Error('Supabase-Client ist nicht verfügbar.');
      return true;
    })().finally(()=>{supabaseStackPromiseV593=null;});
    return supabaseStackPromiseV593;
  }

  async function fetchSnapshot(){
    if(loadPromise)return loadPromise;
    loadState='loading';
    loadError='';
    renderContent();
    loadPromise=(async()=>{
      await ensureSupabaseStackV593();
      const client=typeof getSupabaseClient==='function'?getSupabaseClient():null;
      if(!client)throw new Error('Supabase-Client ist nicht verfügbar.');
      const sessionResult=await client.auth.getSession();
      if(sessionResult?.error)throw sessionResult.error;
      if(!sessionResult?.data?.session?.user?.id)throw new Error('Supabase-Login fehlt.');
      let result=await client.rpc(RPC_NAME);
      movementEnabled=!result?.error;
      if(result?.error?.code==='PGRST202'){result=await client.rpc('kistology_snapshot_v1');movementEnabled=false;}
      if(result?.error)throw result.error;
      const boxes=mapSnapshot(result?.data);
      if(!Array.isArray(result?.data?.containers)||!Array.isArray(result?.data?.items))throw new Error('Ungültiger Kistology-Snapshot.');
      BOXES=boxes;
      snapshotMeta={containers:boxes.length,items:boxes.reduce((sum,box)=>sum+box.items.length,0),loadedAt:new Date().toISOString()};
      loadState='ready';
      loadError='';
      return boxes;
    })().catch(error=>{
      loadState='error';
      loadError=error?.message||String(error||'Unbekannter Fehler');
      throw error;
    }).finally(()=>{
      loadPromise=null;
      if(isOpen())renderShell();
    });
    return loadPromise;
  }

  function ensureRoot(){
    let root=document.getElementById(ROOT_ID);
    if(root)return root;
    const app=document.querySelector('.app');
    if(!app)return null;
    root=document.createElement('section');
    root.id=ROOT_ID;
    root.className='mod-kistology-shell-v535';
    root.hidden=true;
    root.setAttribute('aria-label','Kistology Inventar');
    app.insertBefore(root,document.getElementById('inputPanel')||null);
    renderShell();
    return root;
  }

  function shelfCategoryLabel(box){
    if(box.categories.length===1)return box.categories[0];
    if(box.categories.length>1)return `${box.categories.length} Kategorien`;
    return 'Keine Kategorie';
  }

  function boxCard(box){
    const name=box.name?`<strong class="mod-kistology-box-name-v539">${esc(box.name)}</strong>`:'<span class="mod-kistology-box-name-v539 is-empty" aria-hidden="true"></span>';
    return `<button type="button" class="mod-kistology-box-v535 mod-kistology-box-v539" data-kistology-box-v539="${esc(box.id)}" aria-label="${esc((box.name?box.name+' · ':'')+box.code)} öffnen">
      <span class="mod-kistology-box-handle-v535" aria-hidden="true"></span>
      <span class="mod-kistology-box-head-v539">${name}<span class="mod-kistology-box-code-v539">${esc(box.code)}</span></span>
      <span class="mod-kistology-box-count-v539">${box.items.length} Gegenstände</span>
      <span class="mod-kistology-box-category-v539">${esc(shelfCategoryLabel(box))}</span>
    </button>`;
  }

  function categoryChips(box){
    if(!box.categories.length)return '<span class="mod-kistology-category-chip-v539 is-muted">Keine Kategorie</span>';
    return box.categories.map(category=>`<span class="mod-kistology-category-chip-v539">${esc(category)}</span>`).join('');
  }

  function sectionLabel(item){return item.isOut?'Entnommen':!item.isActive?'Ausgebucht':item.section||'Hauptfach';}

  function inlineDetailRow(label,value){
    return value?`<div class="mod-kistology-inline-detail-row-v539"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`:'';
  }

  function itemCard(item,{expanded=false}={}){
    const status=item.status||'Status offen';
    return `<article class="mod-kistology-item-v535 mod-kistology-item-card-v539${expanded?' is-expanded':''}" data-kistology-item-v539="${esc(item.id)}">
      <button type="button" class="mod-kistology-item-toggle-v539" data-kistology-item-toggle-v539="${esc(item.id)}" aria-expanded="${expanded?'true':'false'}">
        <span class="mod-kistology-item-code-v535 mod-kistology-section-badge-v539">${esc(sectionLabel(item))}</span>
        <span class="mod-kistology-item-main-v535 mod-kistology-item-main-v539">
          <h4>${esc(item.name)}</h4>
          <p class="mod-kistology-item-status-v539">${esc(status)}</p>
        </span>
        <span class="mod-kistology-item-arrow-v535 mod-kistology-item-arrow-v539" aria-hidden="true">›</span>
      </button>
      <div class="mod-kistology-item-details-wrap-v539" aria-hidden="${expanded?'false':'true'}">
        <div class="mod-kistology-item-details-v539">
          ${inlineDetailRow('Kategorie',item.category||'Keine Kategorie')}
          ${inlineDetailRow('Status',status)}
          ${movementDetails(item)}
          ${movementForm(item)}
        </div>
      </div>
    </article>`;
  }


  function dateLabel(value){
    if(!value)return '';
    const d=new Date(value);
    return Number.isNaN(d.getTime())?'':d.toLocaleString('de-DE',{timeZone:'Europe/Berlin'});
  }
  function movementDetails(item){
    const c=item.details.temporary_checkout||{};
    const legacy=item.details.inventory_detail||{};
    const h=Array.isArray(item.details.movement_history)?item.details.movement_history:[];
    const current=item.isOut?[
      inlineDetailRow('Aktueller Ort',c.current_location||legacy.typical_location||'Nicht angegeben'),
      inlineDetailRow('Heimatkiste',[c.home_container||legacy.excluded_from_container,c.home_section].filter(Boolean).join(' / ')),
      inlineDetailRow('Wofür',c.purpose),inlineDetailRow('An wen',c.recipient||legacy.loaned_to),
      inlineDetailRow('Bemerkung',c.note),
      inlineDetailRow('Entnahmezeit',dateLabel(c.actual_checkout_at)||c.date_local||'Nicht bekannt'),
      inlineDetailRow('Erfasst',dateLabel(c.confirmed_at||c.checked_out_at))
    ].join(''):'';
    const history=h.length?`<details class="mod-kistology-movement-history"><summary>Bewegungshistorie (${h.length})</summary>${h.slice().reverse().map(m=>`<div class="mod-kistology-movement-history-entry">${inlineDetailRow('Vorgang',m.to_status)}${inlineDetailRow('Von',[m.from_container,m.from_section].filter(Boolean).join(' / ')||m.from_status)}${inlineDetailRow('Nach',[m.to_container,m.to_section].filter(Boolean).join(' / ')||m.location)}${inlineDetailRow('Wofür',m.purpose)}${inlineDetailRow('An wen',m.recipient)}${inlineDetailRow('Bemerkung',m.note)}${inlineDetailRow('Ereigniszeit',dateLabel(m.event_at)||'Nicht angegeben')}${inlineDetailRow('Erfasst',dateLabel(m.recorded_at))}</div>`).join('')}</details>`:'';
    return current+history;
  }
  function movementForm(item){
    if(!movementEnabled||!item.isActive||!item.verifiedAt||!item.updatedAt)return '';
    const actions=item.isOut?[['return','Wieder einlagern'],['relocate','Umlagern'],['retire','Dauerhaft ausbuchen']]:
      item.status==='eingelagert'?[['checkout','Entnehmen / in Benutzung'],['loan','Ausleihen'],['relocate','Umlagern'],['retire','Dauerhaft ausbuchen']]:
      [['relocate','Einlagern / umlagern'],['retire','Dauerhaft ausbuchen']];
    const c=item.details.temporary_checkout||{};
    const home=c.home_container||item.details.inventory_detail?.excluded_from_container||'';
    const homeSection=c.home_section||'';
    return `<form class="mod-kistology-movement-form" data-kistology-movement="${esc(item.id)}" data-home="${esc(home)}" data-home-section="${esc(homeSection)}">
      <label>Gegenstandsbewegung<select name="action">${actions.map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}</select></label>
      <div data-kistology-destination hidden>
        <label>Zielkiste<select name="container"><option value="">Bitte auswählen</option>${CONTAINERS.map(box=>`<option value="${esc(box.code)}">${esc(box.code+' · '+box.name)}</option>`).join('')}</select></label>
        <label>Fach (optional)<input name="section" maxlength="2000" placeholder="Hauptfach / Einsatz"></label>
      </div>
      <label>Wofür? (optional)<input name="purpose" maxlength="2000" placeholder="Verwendungszweck"></label>
      <label>Wohin? (optional)<input name="location" maxlength="2000" placeholder="Aktueller Aufenthaltsort"></label>
      <label>An wen? (optional)<input name="recipient" maxlength="2000" placeholder="Empfänger"></label>
      <label>Bemerkung (optional)<textarea name="note" maxlength="2000" rows="2"></textarea></label>
      <label>Zeitpunkt der Bewegung (optional)<input type="datetime-local" name="event"></label>
      <button type="submit" class="mod-kistology-back-v535">BEWEGUNG SPEICHERN</button>
      <p role="status" data-kistology-movement-feedback></p>
    </form>`;
  }
  function bindMovementForm(form){
    const action=form.elements.action, container=form.elements.container, section=form.elements.section;
    const dest=form.querySelector('[data-kistology-destination]');
    const feedback=form.querySelector('[data-kistology-movement-feedback]');
    let requestId=null, lastPayload=null;
    function updateAction(){
      const needs=['return','relocate'].includes(action.value);
      dest.hidden=!needs;container.required=needs;
      container.disabled=!needs;section.disabled=!needs;
      container.value=action.value==='return'?form.dataset.home:'';
      section.value=action.value==='return'&&container.value===form.dataset.home?form.dataset.homeSection:'';
    }
    action.addEventListener('change',updateAction);
    container.addEventListener('change',()=>{section.value=action.value==='return'&&container.value===form.dataset.home?form.dataset.homeSection:'';});
    updateAction();
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      if(saving)return;
      const item=findItem(form.dataset.kistologyMovement);
      if(!item||!movementEnabled||!item.isActive)return;
      const val=name=>String(form.elements[name].value||'').trim()||null;
      const eventTime=val('event');
      const parsed=eventTime?new Date(eventTime):null;
      if(parsed&&(Number.isNaN(parsed.getTime())||parsed.getTime()>Date.now())){feedback.textContent='Ungültiger Zeitpunkt.';return;}
      const payload={p_id:item.id,p_action:action.value,p_expected_updated_at:item.updatedAt,
        p_purpose:val('purpose'),p_location:val('location'),p_recipient:val('recipient'),p_note:val('note'),
        p_container:container.disabled?null:val('container'),p_section:section.disabled?null:val('section'),p_event_at:parsed?parsed.toISOString():null};
      const encoded=JSON.stringify(payload);
      if(encoded!==lastPayload){
        if(action.value==='retire'&&!window.confirm('Diesen Gegenstand dauerhaft ausbuchen? Die Historie bleibt erhalten.'))return;
        requestId=crypto.randomUUID();lastPayload=encoded;
      }
      saving=true;const button=form.querySelector('button[type="submit"]');button.disabled=true;
      feedback.textContent='Wird gespeichert …';
      try{
        const client=getSupabaseClient();
        const result=await client.rpc(MOVE_RPC,{...payload,p_request_id:requestId});
        if(result?.error)throw result.error;
        if(!result?.data?.ok)throw new Error('Keine Bestätigung der Datenbank.');
        movementNotice='Bewegung gespeichert. Bestand wird neu geladen.';
        query='';activeBoxId=null;expandedItemId=null;
        try{
          await fetchSnapshot();
          const saved=findItem(item.id);
          movementNotice='Bewegung gespeichert: '+(saved?.status||result.data.status||'bestätigt');
          if(isOpen()){renderShell();if(saved)openDetail(saved.id);}
        }catch(_){
          movementNotice='Bewegung gespeichert, aber Bestand konnte nicht neu geladen werden. Bitte erneut laden.';
          if(isOpen())renderShell();
        }
      }catch(error){feedback.textContent='Speicherung nicht bestätigt: '+(error?.message||String(error));}
      finally{saving=false;button.disabled=false;}
    });
  }

  function matchingItems(){
    const q=normalize(query.trim());
    if(!q)return [];
    return allItems().filter(item=>normalize(item.name).includes(q)||normalize(item.id)===q);
  }

  function findItem(itemId){return allItems().find(item=>item.id===itemId)||null;}
  function findBox(boxId){return [...BOXES,...GROUPS].find(box=>box.id===boxId)||null;}

  function renderLoading(){
    const content=document.querySelector(`#${ROOT_ID} [data-kistology-content-v539]`);
    if(!content)return;
    content.innerHTML=`<section class="mod-kistology-regal-v535" data-kistology-view-v539="loading"><div class="mod-kistology-section-head-v535"><div><span>SUPABASE SNAPSHOT</span><strong>KISTEN WERDEN GELADEN</strong></div><small>SUPABASE</small></div><div class="mod-kistology-empty-v535">Echte Kisten werden geladen …</div></section>`;
  }

  function renderError(){
    const content=document.querySelector(`#${ROOT_ID} [data-kistology-content-v539]`);
    if(!content)return;
    content.innerHTML=`<section class="mod-kistology-regal-v535" data-kistology-view-v539="error"><div class="mod-kistology-section-head-v535"><div><span>SUPABASE SNAPSHOT</span><strong>NICHT VERFÜGBAR</strong></div><small>NICHTS VERÄNDERT</small></div><div class="mod-kistology-empty-v535">${esc(loadError||'Kistology konnte den Snapshot nicht laden.')}</div><button type="button" class="mod-kistology-back-v535" data-kistology-retry-v539>↻ ERNEUT LADEN</button></section>`;
    content.querySelector('[data-kistology-retry-v539]')?.addEventListener('click',()=>{loadState='idle';fetchSnapshot().catch(()=>{});});
  }

  function renderShelf(){
    const content=document.querySelector(`#${ROOT_ID} [data-kistology-content-v539]`);
    if(!content)return;
    expandedItemId=null;
    content.innerHTML=`<section class="mod-kistology-regal-v535" data-kistology-view-v539="regal">
      <div class="mod-kistology-section-head-v535"><div><span>REGALANSICHT</span><strong>${BOXES.length} KISTEN · ${snapshotMeta.items} GEGENSTÄNDE</strong></div><small>ECHTER SNAPSHOT</small></div>
      <div class="mod-kistology-movement-groups">${GROUPS.filter(box=>box.items.length||box.id==='__out').map(box=>`<button type="button" class="mod-kistology-back-v535" data-kistology-box-v539="${esc(box.id)}">${esc(box.name)} · ${box.items.length}</button>`).join('')}</div>
      <div class="mod-kistology-shelf-v535">${BOXES.map(boxCard).join('')}</div>
      <div class="mod-kistology-footnote-v535">GUTE DINGE HABEN IHREN PLATZ.</div>
    </section>`;
    content.querySelectorAll('[data-kistology-box-v539]').forEach(button=>button.addEventListener('click',()=>openBox(button.dataset.kistologyBoxV539)));
  }

  function syncExpandedDom({scroll=false}={}){
    const content=document.querySelector(`#${ROOT_ID} [data-kistology-content-v539]`);
    if(!content)return;
    const cards=[...content.querySelectorAll('[data-kistology-item-v539]')];
    const expandedIndex=expandedItemId?cards.findIndex(card=>card.dataset.kistologyItemV539===expandedItemId):-1;
    const stack=content.querySelector('.mod-kistology-stack-v539');
    stack?.classList.toggle('has-expanded',expandedIndex>=0);
    cards.forEach((card,index)=>{
      const expanded=index===expandedIndex;
      card.classList.toggle('is-expanded',expanded);
      card.classList.toggle('is-above-expanded',expandedIndex>=0&&index<expandedIndex);
      card.classList.toggle('is-below-expanded',expandedIndex>=0&&index>expandedIndex);
      const toggle=card.querySelector('[data-kistology-item-toggle-v539]');
      const details=card.querySelector('.mod-kistology-item-details-wrap-v539');
      toggle?.setAttribute('aria-expanded',expanded?'true':'false');
      details?.setAttribute('aria-hidden',expanded?'false':'true');
      if(details)details.inert=!expanded;
    });
    if(scroll&&expandedIndex>=0){
      const target=cards[expandedIndex];
      setTimeout(()=>target?.scrollIntoView?.({block:'center',behavior:'smooth'}),220);
    }
  }

  function toggleItem(itemId){
    const item=findItem(itemId);
    if(!item||item.boxId!==activeBoxId)return false;
    if(saving)return false;
    expandedItemId=expandedItemId===itemId?null:itemId;
    syncExpandedDom({scroll:!!expandedItemId});
    return true;
  }

  function renderBox(){
    const content=document.querySelector(`#${ROOT_ID} [data-kistology-content-v539]`);
    const box=findBox(activeBoxId);
    if(!content||!box){activeBoxId=null;expandedItemId=null;renderShelf();return;}
    const name=box.name?`<strong class="mod-kistology-openbox-name-v539">${esc(box.name)}</strong>`:'<span class="mod-kistology-openbox-name-v539 is-empty" aria-hidden="true"></span>';
    content.innerHTML=`<section class="mod-kistology-openbox-v535" data-kistology-view-v539="box">
      <button type="button" class="mod-kistology-back-v535 mod-kistology-back-v539" data-kistology-back-v539>‹ REGAL</button>
      <div class="mod-kistology-pulled-box-wrap-v535"><div class="mod-kistology-pulled-box-v535 mod-kistology-pulled-box-v539">
        <span class="mod-kistology-box-handle-v535" aria-hidden="true"></span>
        <div class="mod-kistology-openbox-head-v539">${name}<span class="mod-kistology-openbox-code-v539">${esc(box.code)}</span></div>
        <small class="mod-kistology-openbox-count-v539">${box.items.length} Gegenstände</small>
        <div class="mod-kistology-category-chips-v539">${categoryChips(box)}</div>
      </div></div>
      <div class="mod-kistology-section-head-v535"><div><span>${box.virtual?'GEGENSTÄNDE':'INHALT DER KISTE'}</span><strong>${box.items.length} EINTRÄGE</strong></div><small>DURCHWÜHLEN</small></div>
      <div class="mod-kistology-stack-v535 mod-kistology-stack-v539">${box.items.map(item=>itemCard(item,{expanded:item.id===expandedItemId})).join('')}</div>
    </section>`;
    content.querySelector('[data-kistology-back-v539]')?.addEventListener('click',()=>{activeBoxId=null;expandedItemId=null;renderShelf();});
    content.querySelectorAll('[data-kistology-item-toggle-v539]').forEach(button=>button.addEventListener('click',()=>toggleItem(button.dataset.kistologyItemToggleV539)));
    content.querySelectorAll('[data-kistology-movement]').forEach(form=>bindMovementForm(form));
    syncExpandedDom({scroll:!!expandedItemId});
  }

  function renderSearch(){
    const content=document.querySelector(`#${ROOT_ID} [data-kistology-content-v539]`);
    if(!content)return;
    const results=matchingItems();
    content.innerHTML=`<section class="mod-kistology-search-results-v535" data-kistology-view-v539="search">
      <div class="mod-kistology-section-head-v535"><div><span>SUCHERGEBNISSE</span><strong>${results.length} TREFFER</strong></div><small>„${esc(query)}“</small></div>
      <div class="mod-kistology-results-v535">${results.length?results.map(item=>`<button type="button" class="mod-kistology-result-v535 mod-kistology-result-button-v539" data-kistology-result-v539="${esc(item.id)}"><div class="mod-kistology-result-marker-v535"></div><div class="mod-kistology-result-main-v535"><h4>${esc(item.name)}</h4><small>${esc(item.status)}${item.boxCode?' · '+esc(item.boxCode):''}</small></div><span class="mod-kistology-result-arrow-v539" aria-hidden="true">›</span></button>`).join(''):'<div class="mod-kistology-empty-v535">Nichts gefunden. Selbst das Chaos hat Grenzen.</div>'}</div>
    </section>`;
    content.querySelectorAll('[data-kistology-result-v539]').forEach(button=>button.addEventListener('click',()=>openDetail(button.dataset.kistologyResultV539,'search')));
  }

  function renderContent(){
    if(loadState==='loading'||loadState==='idle')return renderLoading();
    if(loadState==='error')return renderError();
    if(query.trim())return renderSearch();
    if(activeBoxId)return renderBox();
    return renderShelf();
  }

  function renderShell(){
    const root=document.getElementById(ROOT_ID);
    if(!root)return false;
    root.innerHTML=`<div class="mod-kistology-head-v535"><div class="mod-kistology-brand-v535"><div class="mod-kistology-kicker-v535">MASTER OF DISASTER // INVENTAR</div><h2>KISTOLOGY</h2><p>Inventar · Lagerorte · Fundstücke</p></div><span class="mod-kistology-preview-v535">SNAPSHOT</span></div>
      <div class="mod-kistology-searchbar-v535"><span aria-hidden="true"></span><input type="search" data-kistology-search-v539 autocomplete="off" placeholder="Gegenstand oder Inventarnummer suchen" aria-label="Kistology Gegenstände durchsuchen" ${loadState==='ready'?'':'disabled'}><button type="button" data-kistology-clear-v539 aria-label="Suche löschen">×</button></div>
      <div role="status" class="mod-kistology-movement-notice">${esc(movementNotice)}</div>
      <div class="mod-kistology-content-v535" data-kistology-content-v539></div>
      <div class="mod-kistology-data-note-v535">${movementEnabled?'BEWEGUNGSVERWALTUNG · SUPABASE':'SUPABASE-SNAPSHOT · NUR LESEN'} · QUELLE BLEIBT MEGA-SORTIERUNG</div>`;
    const input=root.querySelector('[data-kistology-search-v539]');
    input.value=query;
    input.addEventListener('input',()=>{query=input.value;activeBoxId=null;expandedItemId=null;renderContent();});
    root.querySelector('[data-kistology-clear-v539]')?.addEventListener('click',()=>{query='';input.value='';activeBoxId=null;expandedItemId=null;renderContent();if(!input.disabled)input.focus();});
    renderContent();
    return true;
  }

  function openDetail(itemId){
    const item=findItem(itemId);if(!item)return false;
    return openBox(item.boxId,item.id);
  }

  function openBox(boxId,itemId=null){
    const box=findBox(boxId);if(!box)return false;
    activeBoxId=boxId;
    expandedItemId=itemId&&box.items.some(item=>item.id===itemId)?itemId:null;
    query='';
    const input=document.querySelector(`#${ROOT_ID} [data-kistology-search-v539]`);if(input)input.value='';
    renderBox();
    try{window.__modFixedAppHeaderV475?.updateHeight?.();}catch(_){}
    return true;
  }

  function patchLauncher(){
    const button=document.querySelector('[data-mod-hub-launch-v517="kistology"]');
    if(!button)return false;
    button.removeAttribute('aria-disabled');
    button.setAttribute('aria-label','Kistology öffnen');
    button.dataset.modKistologyActiveV603='true';
    return true;
  }

  function close(){
    if(!isOpen())return false;
    document.body.classList.remove(BODY_CLASS);
    const root=document.getElementById(ROOT_ID);if(root){root.hidden=true;root.setAttribute('aria-hidden','true');}
    activeBoxId=null;expandedItemId=null;query='';
    try{window.__modFixedAppHeaderV475?.updateHeight?.();}catch(_){}
    return true;
  }

  function open(){
    ensureRoot();
    try{window.__modBackstageV531?.close?.({restoreTodo:false});}catch(_){}
    try{originalHubHide?.();}catch(_){try{hubApi()?.hide?.();}catch(__){}}
    try{sportApi()?.setMode?.('todo',{persist:false,animate:false});}catch(_){}
    document.body.classList.add(BODY_CLASS);
    document.body.dataset.modAppSurfaceV515='kistology';
    const root=document.getElementById(ROOT_ID);if(root){root.hidden=false;root.setAttribute('aria-hidden','false');}
    activeBoxId=null;expandedItemId=null;query='';
    renderShell();
    if(!saving)fetchSnapshot().catch(()=>{});
    try{window.__modFixedAppHeaderV475?.updateHeight?.();}catch(_){}
    try{window.scrollTo?.({top:0,left:0,behavior:'instant'});}catch(_){try{window.scrollTo?.(0,0);}catch(__){}}
    return 'kistology';
  }

  function patchHub(){
    const hub=hubApi();if(!hub||hubPatched)return false;
    originalHubShow=hub.show?.bind(hub)||null;originalHubOpen=hub.open?.bind(hub)||null;originalHubHide=hub.hide?.bind(hub)||null;
    if(!originalHubShow||!originalHubOpen||!originalHubHide)return false;
    hub.show=function(){if(isOpen())close();return originalHubShow(...arguments);};
    hub.open=function(target,options){if(target==='kistology')return open();if(isOpen())close();return originalHubOpen(target,options);};
    hub.kistologyActiveV603=true;hubPatched=true;return true;
  }

  function installCapture(){
    if(captureInstalled)return;captureInstalled=true;
    window.addEventListener('click',event=>{
      const launcherButton=event.target?.closest?.('[data-mod-hub-launch-v517="kistology"]');
      if(launcherButton){event.preventDefault();event.stopImmediatePropagation();open();return;}
      if(!isOpen())return;
      const sportButton=event.target?.closest?.('#sportSwitchV510');
      if(sportButton){event.preventDefault();event.stopImmediatePropagation();close();if(originalHubOpen)originalHubOpen('sport',{source:'switch'});}
    },true);
  }

  function observeLauncher(){if(observer)return;observer=new MutationObserver(()=>patchLauncher());observer.observe(document.documentElement,{childList:true,subtree:true});}
  function init(){ensureRoot();patchHub();patchLauncher();installCapture();observeLauncher();return !!hubApi();}

  const publicApi={
    version:VERSION,open,close,openBox,openDetail,toggleItem,patchHub,patchLauncher,render:renderShell,
    reload:()=>{loadState='idle';BOXES=[];GROUPS=[];return fetchSnapshot();},isOpen,
    getSnapshotMeta:()=>({...snapshotMeta}),getBoxes:()=>BOXES.map(box=>({...box,items:box.items.map(item=>({...item}))})),
    get readonlySnapshotV603(){return !movementEnabled;},realSupabaseSnapshotV603:true,sourceInventoryIdsHiddenV603:true,get noInventoryWritesV603(){return !movementEnabled;},
    exactAssignedCategoriesV603:true,frequencyCategoryRankingRemovedV603:true,boxCodeSingleBadgeV603:true,
    containerTypeAndDimensionsHiddenV603:true,objectNameOnlySearchV603:false,inlineItemDetailsV603:true,
    singleExpandedItemV603:true,searchJumpsToExpandedItemV603:true,permanentCardOffsetsRemovedV603:true,
    inventoryPersistenceUntouched:false,todoDataUntouched:true,sportHealthHookPreserved:true,homeNavigationPreserved:true
  };

  window.__modKistologyV603=publicApi;
  /* Temporary API alias for modules that only query availability, not a legacy implementation. */
  window.__modKistologyV539=publicApi;
  window.addEventListener('mod:bootstrap-v603-ready',()=>{try{patchLauncher();}catch(_){}},{once:true});

  let tries=0;const timer=setInterval(()=>{tries++;if(init()||tries>240)clearInterval(timer);},60);
  if(document.readyState!=='loading')setTimeout(init,0);else document.addEventListener('DOMContentLoaded',()=>setTimeout(init,0),{once:true});
  window.addEventListener('load',()=>setTimeout(init,220),{once:true});
})();

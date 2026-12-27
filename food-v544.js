/* V751 · FOOD
   Bedienung: Geplant/Erledigt, belastbare Bestandsbuchung, Monats-Stichtag-Plan,
   editierbarer Vorrat, Einkaufslücken und einplanbare Rezepte.
*/
(function(){
  'use strict';
  if(window.__modFoodV544)return;

  const VERSION='V947';
  const ROOT_ID='modFoodV544';
  const BODY_CLASS='mod-food-v544';
  const SURFACE_CLASS='mod-food-surface-v544';
  const TABS=['today','plan','history','inventory','recipes'];
  const LABELS={today:'Heute',plan:'Plan',history:'History',inventory:'Vorrat',shopping:'Einkauf',recipes:'Rezepte'};
  const MEAL_LABELS={breakfast:'Frühstück',snack:'Snack',lunch:'Mittag',dinner:'Abendessen'};
  const RECIPE_GROUP_LABELS={breakfast:'Frühstück',lunch:'Mittagessen',dinner:'Abendessen',snack:'Snack',allrounder:'Allrounder'};
  const RECIPE_CATEGORY_ORDER=['breakfast','lunch','snack','dinner','allrounder'];
  const MEAL_ICONS={breakfast:'☀',snack:'●',lunch:'◒',dinner:'☾'};
  let activeTab='today';
  let activeRecipeCategory='breakfast';
  let loadEpoch=0;
  let sourceRequests=new Map();
  let sourceOwner=null;
  let tabProgress=new Map();
  let renderSerial=0;
  let state=null;
  let plannedAllocationCacheState=null;
  let plannedAllocationCache=null;
  let plannedThawCacheState=null;
  let plannedThawCache=null;
  let prepDoneSet=new Set();
  let freshnessAuditExpanded=false;
  const REQUEST_TIMEOUT_MS=15000;
  const LONG_REQUEST_TIMEOUT_MS=25000;
  const SESSION_TIMEOUT_MS=5000;
  // The outer deadline must exceed session + longest bounded source deadline.
  const FOOD_LOAD_TIMEOUT_MS=SESSION_TIMEOUT_MS+LONG_REQUEST_TIMEOUT_MS+5000;
  const SOURCE_KEYS=['meals','inventory','aliases','lots','recipes','shopping','cart','leftovers','products','intakes','freezer','mealPrepFreezer','pendingCheckout','extras','prepChecks','preferences','ingredientIdentities','extraShoppingDays','onionPlan'];
  // Shared meal/stock inputs can be reused; History and checkout are not
  // requested as a side effect of opening Today. Each tab owns its paint/status.
  const PREP_SOURCES=SOURCE_KEYS.filter(key=>!['extras','shopping','cart','pendingCheckout','extraShoppingDays'].includes(key));
  const SHOPPING_SOURCES=SOURCE_KEYS.filter(key=>key!=='extras');
  const FOOD_TAB_SOURCES={
    today:PREP_SOURCES,plan:SHOPPING_SOURCES,inventory:PREP_SOURCES,
    recipes:PREP_SOURCES,history:[...PREP_SOURCES,'extras'],shopping:SHOPPING_SOURCES
  };
  let sourceState=Object.fromEntries(SOURCE_KEYS.map(key=>[key,'unknown']));
  let cloudIssues=[];
  const cardArcs=new Map();
  const frostDecor=new Map();
  const expandedRecipes=new Set();
  const expandedMeals=new Set();
  const expandedRatingNotes=new Set();
  const expandedPlanDays=new Set();
  const expandedHistoryDays=new Set();
  const expandedInventory=new Set();
  let unavailableInventoryOpen=false;
  let inventorySearch='';
  let inventorySearchContext=null;
  let inventoryLocationTab='alle';

  function frostSvgMarkup(variant){
    const shapes=[
      '<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false"><g class="food-frost-lines-v668"><path d="M50 7v86M13 29l74 42M13 71l74-42"/><path d="M50 7l-8 12M50 7l8 12M50 93l-8-12M50 93l8-12M13 29l15 1M13 29l7 13M87 71l-15-1M87 71l-7-13M13 71l15-1M13 71l7-13M87 29l-15 1M87 29l-7 13"/></g></svg>',
      '<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false"><g class="food-frost-lines-v668"><path d="M50 5v90M5 50h90M18 18l64 64M18 82l64-64"/><path d="M50 19l-7 9M50 19l7 9M50 81l-7-9M50 81l7-9M19 50l9-7M19 50l9 7M81 50l-9-7M81 50l-9 7M28 28l12 2M28 28l2 12M72 72l-12-2M72 72l-2-12M28 72l12-2M28 72l2-12M72 28l-12 2M72 28l-2 12"/></g></svg>',
      '<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false"><g class="food-frost-lines-v668"><path d="M50 8v84M16 20l68 60M16 80l68-60"/><path d="M50 25l-10 8M50 25l10 8M50 75l-10-8M50 75l10-8M30 33l14 2M30 33l2 14M70 67l-14-2M70 67l-2-14M30 67l14-2M30 67l2-14M70 33l-14 2M70 33l-2 14"/></g></svg>'
    ];
    return shapes[Math.abs(Number(variant)||0)%shapes.length];
  }

  function frostDecorHtml(key,{subtle=false}={}){
    if(!frostDecor.has(key)){
      const count=2+Math.floor(Math.random()*2);
      const html=Array.from({length:count},(_,index)=>{
        const minSize=subtle?80:95;
        const maxSize=subtle?150:180;
        const size=minSize+Math.floor(Math.random()*(maxSize-minSize+1));
        const top=-2+Math.floor(Math.random()*95);
        const right=-58+Math.floor(Math.random()*88);
        const opacity=(subtle?.25:.30)+Math.random()*(subtle?.10:.12);
        const rotate=-38+Math.floor(Math.random()*77);
        const overlap=index&&Math.random()>.42?-24-Math.floor(Math.random()*46):0;
        const variant=Math.floor(Math.random()*3);
        return '<span aria-hidden="true" class="food-frost-shape-v668" style="top:'+top+'%;right:'+right+'px;width:'+size+'px;height:'+size+'px;opacity:'+opacity.toFixed(3)+';transform:translate('+overlap+'px,-50%) rotate('+rotate+'deg)">'+frostSvgMarkup(variant)+'</span>';
      }).join('');
      frostDecor.set(key,html);
    }
    return frostDecor.get(key);
  }

    function decorateCards(root){
    root.querySelectorAll('.food-meal-card-v544,.food-stock-card-v544,.food-recipe-card-v544,.food-empty-card-v544,.food-shopping-list-v544>li').forEach((card,index)=>{
      const key=activeTab+':'+(card.querySelector('h4,strong')?.textContent||index);
      if(!cardArcs.has(key)){
        const count=1+Math.floor(Math.random()*3);
        const edges=['top:left','top:right','bottom:left','bottom:right'].sort(()=>Math.random()-.5);
        cardArcs.set(key,Array.from({length:count},(_,i)=>{
          const [vertical,horizontal]=edges[i].split(':');
          const size=90+Math.floor(Math.random()*100);
          return '<i aria-hidden="true" class="food-arc-v545" style="width:'+size+'px;height:'+Math.round(size*(.7+Math.random()*.5))+'px;'+vertical+':-'+Math.round(size*.6)+'px;'+horizontal+':-'+Math.round(size*.4)+'px;transform:rotate('+Math.floor(Math.random()*180)+'deg)"></i>';
        }).join(''));
      }
      card.insertAdjacentHTML('afterbegin',cardArcs.get(key));
    });

    root.querySelectorAll('.food-stock-card-v544.has-freeze-plan-v664').forEach((card,index)=>{
      const key='freeze-plan:'+(card.querySelector('h4')?.textContent||index);
      card.insertAdjacentHTML('afterbegin',frostDecorHtml(key,{subtle:true}));
    });

    root.querySelectorAll('.food-stock-slice-v664.is-frozen').forEach((slice,index)=>{
      const card=slice.closest('.food-stock-card-v544');
      const key='frozen:'+(card?.querySelector('h4')?.textContent||'stock')+':'+(slice.querySelector('strong')?.textContent||index);
      slice.insertAdjacentHTML('afterbegin',frostDecorHtml(key,{subtle:false}));
    });
  }

  const todayIso=()=>{
    try{return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin'}).format(new Date());}
    catch(_){return new Date().toISOString().slice(0,10);}
  };
  const plusDays=(iso,days)=>{
    const date=new Date(iso+'T12:00:00');
    date.setDate(date.getDate()+days);
    return date.toISOString().slice(0,10);
  };
  const monthlyPlanningCutoff=(baseIso=todayIso())=>{
    const base=new Date(String(baseIso)+'T12:00:00Z');
    if(Number.isNaN(base.getTime()))return plusDays(todayIso(),14);
    const cutoffFor=(year,month)=>{
      const anchor=new Date(Date.UTC(year,month,23,12));
      let offset=0;
      while(offset<7){
        const candidate=new Date(anchor.getTime()+offset*86400000);
        const weekday=candidate.getUTCDay();
        if(weekday===3||weekday===6)return candidate.toISOString().slice(0,10);
        offset+=1;
      }
      return anchor.toISOString().slice(0,10);
    };
    let cutoff=cutoffFor(base.getUTCFullYear(),base.getUTCMonth());
    // The monthly shopping cutoff itself is not the end of a newly started planning cycle.
    // On that day the next cycle must already be visible (24.10.2026 -> 25.11.2026).
    if(cutoff<=String(baseIso)){
      const nextMonth=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth()+1,1,12));
      cutoff=cutoffFor(nextMonth.getUTCFullYear(),nextMonth.getUTCMonth());
    }
    return cutoff;
  };
  const planningHorizonIso=()=>monthlyPlanningCutoff(todayIso());
  // Monthly menu visibility does not change purchase windows or stock demand.
  const planCalendarEndIso=(baseIso=todayIso())=>{
    const base=new Date(String(baseIso)+'T12:00:00Z');
    if(Number.isNaN(base.getTime()))return planningHorizonIso();
    return new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth()+1,0,12)).toISOString().slice(0,10);
  };
  const foodMealReadHorizonIso=()=>[planningHorizonIso(),planCalendarEndIso()].sort().at(-1);
  const fmtDate=iso=>new Intl.DateTimeFormat('de-DE',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Berlin'}).format(new Date(iso+'T12:00:00'));
  const fmtDay=iso=>new Intl.DateTimeFormat('de-DE',{weekday:'long',day:'2-digit',month:'long',timeZone:'Europe/Berlin'}).format(new Date(iso+'T12:00:00'));
  const fmtPreparedAt=value=>{
    if(!value)return 'Zubereitet';
    const date=new Date(value);
    if(Number.isNaN(date.getTime()))return 'Zubereitet';
    return 'Zubereitet am '+new Intl.DateTimeFormat('de-DE',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'}).format(date);
  };
  const esc=value=>String(value??'').replace(/[&<>'"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
  const num=value=>value===null||value===undefined||value===''?null:Number(value);
  const fmtQty=(value,unit)=>{
    const n=num(value);
    if(n===null||Number.isNaN(n))return 'Menge offen';
    const text=new Intl.NumberFormat('de-DE',{maximumFractionDigits:2}).format(n);
    const singular=Math.abs(n-1)<.0001;
    const plurals={
      Zehe:'Zehen',
      Knolle:'Knollen',
      Scheibe:'Scheiben',
      Portion:'Portionen',
      Packung:'Packungen',
      Glas:'Gläser'
    };
    let displayUnit=unit||'';
    if(!singular&&plurals[unit])displayUnit=plurals[unit];
    return displayUnit?text+' '+displayUnit:text;
  };
  const normalizedStatus=status=>status==='consumed'||status==='prepared'?'completed':status==='completed'?'completed':status==='skipped'?'skipped':'planned';
  const portionLabel=value=>{
    const n=num(value);
    if(n===null||Number.isNaN(n))return 'Portion offen';
    const text=new Intl.NumberFormat('de-DE',{maximumFractionDigits:2}).format(n);
    return text+' '+(Math.abs(n-1)<.0001?'Portion':'Portionen');
  };
  const preparedPortionTotal=(recipeId,data=state)=>{
    const id=String(recipeId||'');
    if(!id)return 0;
    return (data?.meals||[]).reduce((total,meal)=>{
      if(String(meal?.recipe_id||'')!==id)return total;
      if(normalizedStatus(meal?.status)!=='completed')return total;
      if(meal?.leftover_id||meal?.source_meal_id)return total;
      const prepared=Number(meal?.prepared_servings);
      return total+(Number.isFinite(prepared)&&prepared>0?prepared:0);
    },0);
  };
  const preparedPortionLabel=value=>{
    const n=Math.max(0,Number(value)||0);
    const text=new Intl.NumberFormat('de-DE',{maximumFractionDigits:2}).format(n);
    return text+' '+(Math.abs(n-1)<.0001?'Portion':'Portionen')+' zubereitet';
  };
  // Original names remain operational keys for allocation and historical booking.
  // Catalogue identity is the shared presentation name, never a stock conversion.
  const ingredientName=item=>String(item?.name||item?.label||'Zutat').trim();
  // The date suffix is an internal uniqueness key for otherwise identical
  // recipe titles. It is never part of the culinary display title.
  const displayRecipeTitle=value=>String(value||'').replace(/\s*\(Monatsplan\s+(?:\d{2}-\d{2}|[A-Z]\d+)\)\s*$/i,'').trim();
  const identityKey=(name,id)=>String(name||'').trim().toLocaleLowerCase('de-DE')+'|'+String(id||'');
  let identityCacheRows=null,identityIndex=new Map(),identityUnique=new Map(),positionIdentityIndex=new Map();
  function canonicalIngredientName(item,source=null){
    const original=ingredientName(item);
    const raw=original.toLocaleLowerCase('de-DE');
    if(source&&/^(?:baby)?(?:blatt)?spinat(?:[ ,].*)?$/i.test(original)){
      const evidence=String(source.name||'')+' '+String(source.label||'');
      if(/spinat/i.test(evidence)){
        if(source.frozen===true||/\b(?:tk|tiefgekühlt|tiefgefroren)\b/i.test(evidence))return 'Blattspinat, tiefgekühlt';
        if(/\b(?:frisch|babyspinat)\b/i.test(evidence))return 'Blattspinat, frisch';
      }
    }
    // The saved historical source takes priority over present-day recipe defaults.
    if(source){
      const evidence=String(source.name||'')+' '+String(source.label||'');
      if(raw==='kartoffeln'&&/kartoffel/i.test(evidence)){
        if(/vorwiegend festkochend/i.test(evidence))return 'Kartoffeln, vorwiegend festkochend';
        if(/mehlig/i.test(evidence))return 'Kartoffeln, mehligkochend';
        if(/festkochend/i.test(evidence))return 'Kartoffeln, festkochend';
      }
      if(raw==='zwiebel'&&/(?:speisezwiebeln|zwiebelwürfel|zwiebeln tk|\bzwiebel\b)/i.test(evidence)){
        if(source.frozen===true||/\b(?:tk|tiefgekühlt|tiefgefroren)\b/i.test(evidence))return 'Zwiebeln, tiefgekühlt';
        if(source.frozen===false)return 'Zwiebeln, frisch, Farbe nicht dokumentiert';
      }
      if(raw==='miso-paste'&&/miso/i.test(evidence)){
        if(/dunkel/i.test(evidence))return 'Misopaste, dunkel';
        if(/hell|weiße/i.test(evidence))return 'Misopaste, hell';
      }
    }
    if(raw==='kartoffeln'&&/vorwiegend festkochend/i.test(String(item?.label||'')))return 'Kartoffeln, vorwiegend festkochend';
    if(source){
      const evidence=String(source.name||'')+' '+String(source.label||'');
      if(raw==='wraps'&&/wrap/i.test(evidence)){
        if(/vollkorn/i.test(evidence))return 'Wraps, Vollkorn';
        if(/karotten/i.test(evidence))return 'Wraps, Karotte';
        if(/rote.bete/i.test(evidence))return 'Wraps, Rote Bete';
      }
      if(raw==='chio dip salsa'&&/salsa/i.test(evidence)){
        if(/mild/i.test(evidence))return 'Salsa, mild';
        if(/hot|scharf/i.test(evidence))return 'Salsa, scharf';
      }
      if(/feta|hirtenkäse/i.test(raw)&&/hirtenkäse/i.test(evidence)){
        if(/leicht|27 %/i.test(evidence))return 'Hirtenkäse, leicht';
        if(/normal|45 %/i.test(evidence))return 'Hirtenkäse, normal';
      }
    }
    if(raw==='hirtenkäse'&&/leicht|light|fettreduziert|27 %/i.test(String(item?.label||'')))return 'Hirtenkäse, leicht';
    if(raw==='hirtenkäse normal')return 'Hirtenkäse, normal';
    if(raw==='käseaufschnitt leicht')return 'Schnittkäse, fettreduziert';
    const rows=state?.ingredientIdentities;
    if(rows!==identityCacheRows){
      identityCacheRows=rows;identityIndex=new Map();identityUnique=new Map();positionIdentityIndex=new Map();
      for(const row of rows||[]){
        if(row.ingredient_id){positionIdentityIndex.set(String(row.ingredient_id),row);continue;}
        const name=String(row.source_name||'').trim().toLocaleLowerCase('de-DE');
        identityIndex.set(identityKey(name,row.inventory_id),row);
        const prior=identityUnique.get(name);
        if(!prior)identityUnique.set(name,row);
        else if(prior.canonical_name!==row.canonical_name)identityUnique.set(name,{canonical_name:null});
      }
    }
    const specific=positionIdentityIndex.get(String(item?.id||''));
    // An explicit state must stay explicit even for legacy rows whose
    // catalogue snapshot used an older spelling.
    const spinachEvidence=original+' '+String(item?.label||'');
    if(/^(?:(?:tk[- ]?)?(?:baby)?(?:blatt)?spinat|spinat)(?:[ ,].*)?$/i.test(original)){
      if(/\b(?:tk|tiefgekühlt|tiefgefroren)\b/i.test(spinachEvidence)||/^tk[- ]?blattspinat/i.test(original))return 'Blattspinat, tiefgekühlt';
      if(/\bfrisch\b|babyspinat/i.test(spinachEvidence))return 'Blattspinat, frisch';
    }
    if(specific?.canonical_name)return String(specific.canonical_name);
    if(raw==='miso-paste'||raw==='miso-paste hell'||raw==='miso-paste dunkel'){
      const evidence=original+' '+String(item?.label||'');
      if(/dunkl/i.test(evidence))return 'Misopaste, dunkel';
      if(/hell/i.test(evidence))return 'Misopaste, hell';
    }
    const found=identityIndex.get(identityKey(original,item?.inventory_id))||identityUnique.get(raw);
    let canonical=String(found?.canonical_name||original);
    if(/^eier größe [ml]$/i.test(original))return 'Hühnereier, '+original.slice(5);
    if(/^mango \(essbar\)$/i.test(original))return 'Mango, frisch';
    if(/^(?:tk[- ](?:blatt)?spinat|(?:blatt)?spinat[, ]+(?:tk|tiefgekühlt|tiefgefroren))$/i.test(original))return 'Blattspinat, tiefgekühlt';
    if(/^(?:babyspinat frisch|(?:blatt)?spinat[, ]+frisch)$/i.test(original))return 'Blattspinat, frisch';
    if(/^(?:spinat|blattspinat)$/i.test(original))return 'Blattspinat, Zustand offen';
    if(found?.resolution==='family_only'){
      canonical=canonical.replace(/^TK[- ](.+)$/i,'$1, tiefgekühlt').replace(/ (?:TK|tiefgefroren)$/i,', tiefgekühlt');
    }
    return canonical;
  }
  function recipeInstructionAmounts(steps,recipeItems,mealItems){
    if(!Array.isArray(mealItems))return steps;
    const escaped=value=>Array.from(String(value)).map(ch=>'\\^$.*+?()[]{}|'.includes(ch)?'\\'+ch:ch).join('');
    const rules=[];
    const pieceForms={
      'eier':['Ei','Eier'],'hühnereier':['Hühnerei','Hühnereier'],
      'pita':['Pitabrot','Pitabrote'],'tortilla wraps vollkorn':['Vollkornwrap','Vollkornwraps']
    };
    for(const original of recipeItems||[]){
      const matches=mealItems.filter(item=>ingredientName(item)===ingredientName(original)&&String(item.unit||'').toLowerCase()===String(original.unit||'').toLowerCase());
      if(matches.length!==1)continue;
      const from=num(original.quantity),to=num(matches[0].quantity);
      if(from===null||to===null||Math.abs(from-to)<.000001)continue;
      const unit=String(original.unit||''),raw=ingredientName(original);
      const amount=escaped(String(from)).replace(/\\\./g,'[.,]');
      const boundary='(?![\\p{L}\\p{N},-])';
      const prefix='(?<![0-9.,])'+amount+'\\s*';
      const quantity=String(to).replace('.',',');
      if(/^(g|kg|ml|l)$/i.test(unit)){
        rules.push({re:new RegExp(prefix+escaped(unit)+'\\s+'+escaped(raw)+boundary,'giu'),replacement:quantity+' '+unit+' '+raw});
      }else if(/^(stück|scheibe|scheiben|päckchen|packung)$/i.test(unit)){
        const forms=pieceForms[raw.toLocaleLowerCase('de-DE')];
        if(forms&&/^stück$/i.test(unit)){
          rules.push({re:new RegExp(prefix+'(?:'+forms.map(escaped).join('|')+')'+boundary,'giu'),replacement:quantity+' '+forms[to===1?0:1]});
        }
        const slice=/^scheiben?$/i.test(unit);
        const unitPattern=slice?'Scheiben?':escaped(unit);
        const unitOut=slice?(to===1?'Scheibe':'Scheiben'):unit;
        rules.push({re:new RegExp(prefix+unitPattern+'\\s+'+escaped(raw)+boundary,'giu'),replacement:quantity+' '+unitOut+' '+raw});
      }
    }
    return steps.map(step=>rules.reduce((value,rule)=>value.replace(rule.re,()=>rule.replacement),String(step)));
  }
  function canonicalInstructionText(steps,items){
    const aliases=new Map();
    for(const item of items||[]){
      const old=ingredientName(item),next=canonicalIngredientName(item);
      if(old!==next&&old.length>2&&!/Zustand offen|Farbe offen|Kochtyp offen/.test(next))aliases.set(old,next);
    }
    const entries=[...aliases].sort((a,b)=>b[0].length-a[0].length);
    return steps.map(step=>{
      let value=String(step);
      for(const [old,next] of entries){
        const escaped=Array.from(old).map(ch=>'\\^$.*+?()[]{}|'.includes(ch)?'\\'+ch:ch).join('');
        value=value.replace(new RegExp('(?<![\\p{L}\\p{N},-])'+escaped+'(?![\\p{L}\\p{N},-])','giu'),()=>next);
      }
      return value;
    });
  }
  // Physical bread slices remain whole in the kitchen. Grams stay in the
  // database for nutrition, lot quantities and consumption calculations.
  // Only show the piece quantity if the saved label explicitly confirms it.
  // V839: Sojasauce wird in neuen Rezepten und im Vorrat in g gefuehrt.
  // Historische abgeschlossene Mahlzeiten enthalten teilweise noch ml;
  // diese erhalten nur eine grammbasierte Kuechenanzeige (1,08 g/ml).
  // Original-Kikkoman-Etikettwerte bleiben pro 100 ml, nie als pro 100 g lesen.
  const soySauceScaleGrams=item=>{
    const name=String(item?.name||item?.label||'').trim();
    if(!/(?:sojasauce|sojasoße|sojasosse)/i.test(name))return null;
    if(String(item?.unit||'').trim().toLowerCase()!=='ml')return null;
    const volume=num(item?.quantity);
    return volume!==null&&Number.isFinite(volume)&&volume>=0
      ?Math.round(volume*1.08):null;
  };
  // V916: Spices are suggestions, not weighable 1-g prescriptions.
  // Keep existing source quantities untouched for historical nutrition/bookings;
  // the full recipe-stem review has its own task (#478).
  const seasoningByTaste=item=>{
    const n=String(item?.name||item?.label||'').trim().toLocaleLowerCase('de-DE');
    if(/^(?:salz|meersalz|steinsalz|pfeffer(?:\s|$)|chiliflocken|chilipulver|cayenne(?:pfeffer)?|paprikapulver|paprika edelsüß|paprika rosenscharf|oregano|thymian|rosmarin|basilikum|getrocknete minze|zimt|kreuzkümmel|kumin|cumin|kurkuma|garam masala|ras el hanout|sumach|za.atar|koriander gemahlen|muskat(?:nuss)?|muskatblüte|fenchelsamen|piment|nelken|curry(?:pulver)?|gewürzmischung|italienische kräuter|provence kräuter)(?:\b|$)/i.test(n))return true;
    if((item?.quantity==null||String(item?.unit||'').toLowerCase()==='nach belieben')&&/^(?:bunter pfeffer|chiliflocken|chilipulver|ingwer gemahlen|knoblauchgranulat|knoblauchpulver|kräuter der provence|minze|minze getrocknet|getrocknete minze|muskatnuss|petersilie|petersilie frisch|dill|safran|schnittlauch)$/i.test(n))return true;
    return false;
  };
  const spiceInstructionsByTaste=steps=>steps.map(step=>String(step)
    .replace(/\b\d+(?:[.,]\d+)?\s*g\s+(Salz|Meersalz|Pfeffer schwarz|Paprikapulver edelsüß|Paprikapulver|Oregano gerebelt|Oregano|Kreuzkümmel gemahlen|Kreuzkümmel|Currypulver|Chiliflocken|Chilipulver|Cayennepfeffer|Zimt gemahlen|Zimt|Kurkuma|Muskatnuss|Thymian|Rosmarin|Basilikum)\b/gi,'$1'));
  const ingredientQuantityForDisplay=item=>{
    if(seasoningByTaste(item)||String(item?.unit||'').toLocaleLowerCase('de-DE')==='nach belieben')return '';
    const stored=fmtQty(item?.quantity,item?.unit);
    const soyGrams=soySauceScaleGrams(item);
    if(soyGrams!==null)return fmtQty(soyGrams,'g');
    if(String(item?.unit||'').trim().toLowerCase()!=='g')return stored;
    const name=String(item?.name||'').trim();
    if(!/(brot|toast|pita|fladen)/i.test(name))return stored;
    const label=String(item?.label||'').trim();
    const pieces=label.match(/^(\d+)\s+(Scheibe|Scheiben|Stück)\b/i);
    const grams=label.match(/(?:ca\.\s*)?(\d+(?:[.,]\d+)?)\s*g\b/i);
    if(!pieces||!grams)return stored;
    const count=Number(pieces[1]);
    const weight=Number(grams[1].replace(',','.'));
    const actual=Number(item?.quantity);
    if(!Number.isInteger(count)||count<1||!Number.isFinite(actual)
      ||Math.abs(actual-weight)>Math.max(1,actual*.02))return stored;
    return count+' '+(pieces[2].toLowerCase().startsWith('scheib')
      ?(count===1?'Scheibe':'Scheiben'):'Stück');
  };
  const ingredientDisplay=item=>{
    const q=num(item?.quantity);
    if(q===null||Number.isNaN(q))return canonicalIngredientName(item);
    return (ingredientQuantityForDisplay(item)+' '+canonicalIngredientName(item)).trim();
  };
  const normalizedIngredient=(name,unit='')=>{
    const normalized=String(name||'').trim().toLocaleLowerCase('de-DE');
    if(String(unit||'').trim()==='Zehe'&&(normalized==='knoblauch'||normalized==='knoblauchzehen'))return 'knoblauchzehen';
    if(normalized==='pfeffer'||normalized==='pfeffer schwarz')return 'pfeffer schwarz';
    return normalized;
  };
  const shoppingGapKey=item=>{
    const unit=String(item?.unit||'').trim();
    const window=':'+(item?.buyFrom||'any');
    if(item?.inventory_id)return 'stock:'+String(item.inventory_id)+':'+unit.toLocaleLowerCase('de-DE')+window;
    return 'free:'+normalizedIngredient(item?.label||item?.name,unit)+':'+unit.toLocaleLowerCase('de-DE')+window;
  };
  const manualShoppingKey=item=>'manual:'+String(item?.id||'');
  const shoppingCartIcon=()=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.1 9.2a2 2 0 0 0 2 1.6h7.9a2 2 0 0 0 1.9-1.4L21 7H7"/><circle cx="10" cy="19" r="1.4"/><circle cx="18" cy="19" r="1.4"/></svg>';
  const shoppingCartButton=(key,inCart)=>'<button type="button" class="food-cart-toggle-v639 '+(inCart?'is-in-cart':'')+'" data-food-cart-toggle="'+esc(key)+'" aria-pressed="'+inCart+'" aria-label="'+(inCart?'Aus dem Einkaufswagen zurück auf die Liste':'In den Einkaufswagen legen')+'" title="'+(inCart?'Zurück auf die Liste':'In den Einkaufswagen')+'">'+shoppingCartIcon()+'</button>';

  const NON_SHOPPING_INGREDIENTS=new Set(['wasser','leitungswasser']);
  const isNonShoppingIngredient=name=>NON_SHOPPING_INGREDIENTS.has(String(name||'').trim().toLocaleLowerCase('de-DE'));
  const SHOPPING_DATE_OVERRIDES={'2026-10-03':'2026-10-02','2026-10-17':'2026-10-16','2026-10-31':'2026-10-30','2026-11-07':'2026-11-06'};
  const SHOPPING_OVERDUE_LOOKBACK_DAYS=7;
  const recentPlanningStartIso=()=>plusDays(todayIso(),-SHOPPING_OVERDUE_LOOKBACK_DAYS);
  // V975: user-selected, one-time holiday shopping window; no recurring rule changes.
  const christmasShopping2026=extraDays=>todayIso()>='2026-12-22'&&todayIso()<='2026-12-28'
    &&(extraDays||[]).some(row=>row.shopping_date==='2026-12-22'&&String(row.note||'').includes('[weihnachtseinkauf-2026]'));
  const christmasPurchaseDate=(date,mealType,extraDays,freshWindow=null)=>{
    if(!christmasShopping2026(extraDays)||date<'2026-12-22'||date>'2026-12-28'
      ||(date==='2026-12-22'&&mealType!=='dinner')||(date==='2026-12-28'&&mealType==='dinner'))return null;
    return freshWindow&&date>='2026-12-24'&&plusDays(date,-freshWindow)>'2026-12-22'
      ?'2026-12-24':'2026-12-22';
  };
  const regularShoppingDate=(iso,mealType='',extraDays=[])=>{
    const special=christmasPurchaseDate(iso,mealType,extraDays);
    if(special)return special;
    // Holiday advance: Friday breakfast precedes the Friday morning trip; later meals follow it.
    if(iso==='2026-10-30'&&mealType!=='breakfast')return '2026-10-30';
    // A specifically rescheduled shopping day must win over the normal
    // Wednesday/Saturday window, including Saturday breakfast.
    if(SHOPPING_DATE_OVERRIDES[iso])return SHOPPING_DATE_OVERRIDES[iso];
    const day=new Date(String(iso)+'T12:00:00Z').getUTCDay();
    let offset=0;
    if(day===0)offset=-1;
    else if(day===1)offset=-2;
    else if(day===2)offset=-3;
    else if(day===3)offset=mealType==='dinner'?0:-4;
    else if(day===4)offset=-1;
    else if(day===5)offset=-2;
    else if(day===6)offset=mealType==='breakfast'?-3:0;
    const normal=plusDays(iso,offset);
    const regular=SHOPPING_DATE_OVERRIDES[normal]||normal;
    // Additional trips are dated, user-specific and start at the selected meal.
    const order=['breakfast','lunch','snack','dinner'];
    const mealIndex=order.indexOf(mealType);
    return (extraDays||[]).filter(row=>{
      const date=String(row.shopping_date||'');
      const first=order.indexOf(row.first_meal);
      return /^\d{4}-\d{2}-\d{2}$/.test(date)&&first>=0&&date>=regular&&
        (date<iso||(date===iso&&mealIndex>=first));
    }).map(row=>String(row.shopping_date)).sort().pop()||regular;
  };
  // V820: Fragile fresh berries and products with an explicit short fresh
  // consumption window must be purchased near their planned use, not several
  // days early at the normal Wednesday/Saturday grocery run.
  // A missing purchase date is never fabricated; buyFrom is the earliest
  // acceptable FUTURE grocery date, not an actual purchase booking.
  const freshConsumptionWindowDays=(need,stock,products=[])=>{
    const name=String(stock?.name||need?.label||'').trim().toLocaleLowerCase('de-DE');
    if(/(?:^|[\s-])(tk|tiefkühl|tiefgekühlt|gefroren|tiefgefroren)(?:$|[\s-])/.test(name))return null;
    const linked=products.filter(p=>stock?.id&&String(p.inventory_id||'')===String(stock.id));
    const frozenProduct=p=>{
      const data=p.product_data||{};
      return /tiefkühl|tiefgekühlt|gefroren|frozen/.test(String([p.category,p.variant,data.state,data.storage].filter(Boolean).join(' ')).toLocaleLowerCase('de-DE'));
    };
    if(linked.length&&linked.every(frozenProduct))return null;
    const explicit=linked.map(p=>Number(p.product_data?.fresh_use_within_days))
      .find(n=>Number.isInteger(n)&&n>0&&n<=14);
    const kind=window.ModFoodFreshnessV913?.classify?.({name:need?.label||stock?.name||''});
    if(kind==='fruit')return Math.min(2,explicit||2);
    if(kind==='vegetable')return Math.min(7,explicit||7);
    if(kind==='shelf_milk')return null;
    if(explicit)return explicit;
    if(kind==='dairy')return 7;
    return null;
  };
  const fmtShortDate=iso=>iso?new Intl.DateTimeFormat('de-DE',{day:'2-digit',month:'2-digit',timeZone:'Europe/Berlin'}).format(new Date(iso+'T12:00:00')):'';
  const inventoryQuantityInUnit=(stock,targetUnit)=>{
    if(!stock)return {available:0,unitMismatch:false,converted:false};
    const quantity=Math.max(0,num(stock.quantity)||0);
    const sourceUnit=String(stock.unit||'').trim();
    const target=String(targetUnit||'').trim();
    if(sourceUnit===target)return {available:quantity,unitMismatch:false,converted:false};
    if(sourceUnit==='kg'&&target==='g')return {available:quantity*1000,unitMismatch:false,converted:true};
    if(sourceUnit==='g'&&target==='kg')return {available:quantity/1000,unitMismatch:false,converted:true};
    if(sourceUnit==='l'&&target==='ml')return {available:quantity*1000,unitMismatch:false,converted:true};
    // Shopping-only mass equivalence: a counted sample of 8 dry lasagne sheets weighs 139 g.
    // This is NOT used for nutrition or actual recipe consumption.
    if(sourceUnit==='Stück'&&target==='g'&&/lasagneplatten/i.test(String(stock.name||''))){
      const sample=String(stock.note||'').match(/8\s+(?:gezaehlte|gezählte)?\s*(?:Platten|Lasagneplatten)[^\n]{0,120}?139\s*g/i)
        || String(stock.note||'').match(/8\s+Platten\s*\/\s*139\s*g/i);
      if(sample)return {available:quantity*(139/8),unitMismatch:false,converted:true};
    }
    if(sourceUnit==='ml'&&target==='l')return {available:quantity/1000,unitMismatch:false,converted:true};
    if(target==='g'&&/^(Päckchen|Packung)$/i.test(sourceUnit)){
      const match=String(stock.note||'').match(/([0-9]+(?:[.,][0-9]+)?)\s*g\s+pro\s+(?:Päckchen|Packung)/i);
      if(match){
        const grams=Number(match[1].replace(',','.'));
        if(Number.isFinite(grams)&&grams>0)return {available:quantity*grams,unitMismatch:false,converted:true};
      }
    }
    return {available:0,unitMismatch:true,converted:false};
  };
  const FAMILY_FRESH_QUALIFIERS=new Set(['frisch','frische','frischer','frisches','bio']);
  const FAMILY_FROZEN_QUALIFIERS=new Set(['tk','tiefkühl','tiefgekühlt','tiefgefroren','gefroren']);
  const familyText=value=>String(value||'')
    .trim()
    .toLocaleLowerCase('de-DE')
    .replace(/[·_]+/g,' ')
    .replace(/\s+/g,' ');
  // Allow the complete family label as well as each alias. A compound
  // ingredient such as 'Feta / Hirtenkäse' must match its exact family.
  const familyAliases=value=>[familyText(value),...String(value||'')
    .split(/\s*[/|]\s*/)
    .map(familyText)].filter((alias,index,all)=>alias&&all.indexOf(alias)===index);
  // Eiersorten nach bestätigter Größe auf die Vorratsfamilie "Eier"
  // abbilden, ohne M- und L-Eier stillschweigend auszutauschen.
  const eggSizeNeed=name=>{
    const match=familyText(name).match(/^(?:ei|eier)\s+(?:größe|groesse)\s+([ml])$/);
    return match?match[1]:null;
  };
  const familyNeedMatch=(name,familyName)=>{
    const need=familyText(name);
    if(!need)return null;
    const eggSize=eggSizeNeed(name);
    if(eggSize&&familyText(familyName)==='eier')
      return {matched:true,mode:'egg_'+eggSize,alias:'eier'};
    for(const alias of familyAliases(familyName)){
      if(need===alias)return {matched:true,mode:'generic',alias};
      const prefix=need.startsWith(alias+' ')?need.slice(alias.length).trim():'';
      const suffix=need.endsWith(' '+alias)?need.slice(0,need.length-alias.length).trim():'';
      const remainder=prefix||suffix;
      if(!remainder)continue;
      const tokens=remainder.split(/\s+/).filter(Boolean);
      const allowed=tokens.every(token=>FAMILY_FRESH_QUALIFIERS.has(token)||FAMILY_FROZEN_QUALIFIERS.has(token));
      if(!allowed)continue;
      const mode=tokens.some(token=>FAMILY_FROZEN_QUALIFIERS.has(token))
        ?'frozen'
        :tokens.some(token=>FAMILY_FRESH_QUALIFIERS.has(token))
          ?'fresh'
          :'generic';
      return {matched:true,mode,alias};
    }
    return null;
  };
  const familyRowMode=item=>{
    const text=familyText((item?.name||'')+' '+(item?.variant_label||''));
    if(/(?:^|\s)(?:tk|tiefkühl|tiefgekühlt|tiefgefroren|gefroren)(?:\s|$)/.test(text))return 'frozen';
    if(/(?:^|\s)(?:frisch|frische|frischer|frisches)(?:\s|$)/.test(text))return 'fresh';
    return 'neutral';
  };
  const familyFrozenFirstFor=item=>{
    const text=familyText((item?.name||'')+' '+(item?.family_name||'')+' '+(item?.catalog_family_name||''));
    // Individually removable frozen filled pasta is not a solid raw meat block.
    // The filling (e.g. chicken) does not determine package divisibility.
    if(/gefüllte teigwaren|gyoza|mandu|dumpling|teigtaschen/.test(text))return false;
    return [
      'hähnchen','huhn','hackfleisch','hack','rind','schwein','pute','fleisch'
    ].some(token=>text.includes(token));
  };
  const familyNeedModeFromName=name=>{
    const eggSize=eggSizeNeed(name);
    if(eggSize)return 'egg_'+eggSize;
    const text=' '+familyText(name)+' ';
    if(/\s(?:tk|tiefkühl|tiefgekühlt|tiefgefroren|gefroren)\s/.test(text))return 'frozen';
    if(/\s(?:frisch|frische|frischer|frisches|bio)\s/.test(text))return 'fresh';
    return 'generic';
  };
  const inventoryFamilyRowsInfo=(familyName,targetUnit,rows=state?.inventory||[],mode='generic')=>{
    // V841: For generic cooked onions, the remaining frozen sliced onions
    // are interchangeable with fresh onions. A specifically "frisch" need
    // is never allowed to consume frozen onions.
    const onionCookingFallback=familyText(familyName)==='zwiebel'&&mode==='generic';
    let matches=(rows||[]).filter(item=>
      item?.is_active!==false&&item?.family_name&&(
        familyText(item.family_name)===familyText(familyName)
        ||(onionCookingFallback&&familyText(item.family_name)==='zwiebeln tk')
      )
    );
    if(mode==='egg_m'||mode==='egg_l'){
      const needSize=mode.slice(-1);
      matches=matches.filter(item=>{
        const variant=familyText([item.variant_label,item.catalog_variant_label].filter(Boolean).join(' '));
        return new RegExp('(?:^|\\s)(?:größe|groesse)\\s*'+needSize+'(?:\\s|$)').test(variant);
      });
    }else if(mode==='fresh'){
      const explicitFresh=matches.filter(item=>familyRowMode(item)==='fresh');
      matches=explicitFresh.length?explicitFresh:matches.filter(item=>familyRowMode(item)!=='frozen');
    }else if(mode==='frozen'){
      matches=matches.filter(item=>familyRowMode(item)==='frozen');
    }

    let available=0;
    let compatible=0;
    let converted=false;
    matches.forEach(item=>{
      const info=inventoryQuantityInUnit(item,targetUnit);
      if(!info.unitMismatch){
        available+=Math.max(0,info.available||0);
        compatible+=1;
        converted=converted||info.converted;
      }
    });
    return {
      available,
      converted,
      unitMismatch:matches.length>0&&compatible===0,
      family:true,
      familyName,
      familyMode:mode,
      rows:matches
    };
  };
  const inventoryFamilyStockInfo=(name,targetUnit,rows=state?.inventory||[])=>{
    const families=new Map();
    (rows||[]).forEach(item=>{
      if(item?.is_active===false||!item?.family_name)return;
      const key=familyText(item.family_name);
      if(!families.has(key))families.set(key,{name:item.family_name,rows:[]});
      families.get(key).rows.push(item);
    });

    let selected=null;
    for(const family of families.values()){
      const match=familyNeedMatch(name,family.name);
      if(match){selected={...family,match};break;}
    }
    if(!selected)return {available:0,converted:false,unitMismatch:false,family:false,rows:[]};
    return inventoryFamilyRowsInfo(selected.name,targetUnit,rows,selected.match.mode);
  };
  const ingredientStockInfo=(item,inventoryRows,inventoryById,inventoryByName,inventoryAliases=state?.aliases||[])=>{
    const shared=window.__modFoodStockResolverV746;
    if(shared?.resolve){
      return shared.resolve({
        item,
        inventoryRows,
        inventoryAliases
      });
    }
    const unit=String(item?.unit||'').trim();
    const name=ingredientName(item);
    if(item?.inventory_id){
      const stock=inventoryById.get(item.inventory_id)||null;
      if(stock?.family_name){
        return {...inventoryFamilyRowsInfo(stock.family_name,unit,inventoryRows,familyNeedModeFromName(name)),stock:null};
      }
      return {...inventoryQuantityInUnit(stock,unit),stock,family:false,rows:stock?[stock]:[]};
    }
    const exact=inventoryByName.get(normalizedIngredient(name,unit))||null;
    if(exact?.family_name){
      return {...inventoryFamilyRowsInfo(exact.family_name,unit,inventoryRows,familyNeedModeFromName(name)),stock:null};
    }
    if(exact)return {...inventoryQuantityInUnit(exact,unit),stock:exact,family:false,rows:[exact]};
    const familyInfo=inventoryFamilyStockInfo(name,unit,inventoryRows);
    return {...familyInfo,stock:null};
  };


  const recipeInstructions=recipe=>String(recipe?.instructions||'').split(/\s*\|\s*|\n+/).map(line=>line.trim().replace(/^\s*(?:\d+[.)]|[-•])\s*/,'' )).filter(Boolean);
  const mealTypeOptions=selected=>['breakfast','snack','lunch','dinner'].map(type=>'<option value="'+type+'" '+(type===selected?'selected':'')+'>'+esc(MEAL_LABELS[type])+'</option>').join('');
  const recipeCategoryOptions=selected=>RECIPE_CATEGORY_ORDER.map(type=>'<option value="'+type+'" '+(type===selected?'selected':'')+'>'+esc(RECIPE_GROUP_LABELS[type]||type)+'</option>').join('');
  const planningMealType=type=>['breakfast','snack','lunch','dinner'].includes(type)?type:'dinner';
  const statusLabel=status=>normalizedStatus(status)==='completed'?'Erledigt':normalizedStatus(status)==='skipped'?'Ausgefallen':'Geplant';
  const priorityLabel=value=>({tomorrow:'Morgen verwenden',three_days:'In den nächsten 3 Tagen',later:'Hält sich länger'}[value]||'Keine Priorität');

  const fallback={
    meals:[
      {id:'breakfast',meal_date:todayIso(),meal_type:'breakfast',title:'Skyr-Bananen-Bowl',status:'completed',sort_order:1,recipe_id:null,ingredients:[
        {label:'250 g Skyr Natur',quantity:250,unit:'g',inventory_id:null},
        {label:'1 Banane',quantity:1,unit:'Stück',inventory_id:null},
        {label:'3 EL zarte Haferflocken',quantity:3,unit:'EL',inventory_id:null}
      ]},
      {id:'snack',meal_date:todayIso(),meal_type:'snack',title:'Apfel & Mandeln',status:'planned',sort_order:2,recipe_id:null,ingredients:[
        {label:'1 Apfel',quantity:1,unit:'Stück',inventory_id:null},
        {label:'25 g Mandeln naturbelassen',quantity:25,unit:'g',inventory_id:null}
      ]},
      {id:'lunch',meal_date:todayIso(),meal_type:'lunch',title:'Roggenbrot mit Pute & Gurke',status:'completed',sort_order:3,recipe_id:null,ingredients:[
        {label:'2 Scheiben Roggen-Vollkornbrot · 111 g',quantity:111,unit:'g',inventory_id:null},
        {label:'100 g Putenbrust-Aufschnitt',quantity:100,unit:'g',inventory_id:null},
        {label:'30 g Frischkäse Balance',quantity:30,unit:'g',inventory_id:null},
        {label:'118 g Gurke auf dem Brot',quantity:118,unit:'g',inventory_id:null},
        {label:'106 g Tomaten separat',quantity:106,unit:'g',inventory_id:null}
      ]},
      {id:'dinner',meal_date:todayIso(),meal_type:'dinner',title:'Hähnchen, Kartoffeln & Brokkoli',status:'planned',sort_order:4,recipe_id:null,ingredients:[
        {label:'200 g Hähnchenbrust',quantity:200,unit:'g',inventory_id:null},
        {label:'300 g Kartoffeln',quantity:300,unit:'g',inventory_id:null},
        {label:'300 g Brokkoli',quantity:300,unit:'g',inventory_id:null},
        {label:'2–3 EL Magerquark als Dip',quantity:null,unit:'EL',inventory_id:null}
      ]}
    ],
    inventory:[
      {id:'cucumber',name:'Gurke',quantity:324,unit:'g',quantity_label:'324 g',forecast_label:null,tone:'fresh',note:'442 g gewogen',opened:false,use_priority:'three_days',is_active:true},
      {id:'tomatoes',name:'Tomaten · Fruchtig & Süß',quantity:394,unit:'g',quantity_label:'394 g',forecast_label:null,tone:'fresh',note:'500-g-Packung',opened:false,use_priority:'three_days',is_active:true},
      {id:'broccoli',name:'Brokkoli',quantity:500,unit:'g',quantity_label:'500 g',forecast_label:'200 g nach dem Abendessen',tone:'priority',note:'Noch unangebrochen · morgen zuerst verwenden',opened:false,use_priority:'tomorrow',is_active:true},
      {id:'chicken',name:'Hähnchenbrustfilet',quantity:600,unit:'g',quantity_label:'600 g',forecast_label:'400 g nach dem Abendessen',tone:'priority',note:'Noch unangebrochen · morgen zuerst verwenden',opened:false,use_priority:'tomorrow',is_active:true},
      {id:'potatoes',name:'Kartoffeln',quantity:2500,unit:'g',quantity_label:'2.500 g',forecast_label:'2.200 g nach dem Abendessen',tone:'stock',note:'2.500 g Ausgangsbestand',opened:false,use_priority:'later',is_active:true},
      {id:'skyr',name:'Skyr Natur',quantity:250,unit:'g',quantity_label:'250 g',forecast_label:null,tone:'priority',note:null,opened:true,use_priority:'tomorrow',is_active:true},
      {id:'cream',name:'Frischkäse Balance',quantity:270,unit:'g',quantity_label:'270 g',forecast_label:null,tone:'priority',note:null,opened:true,use_priority:'tomorrow',is_active:true},
      {id:'quark',name:'Magerquark',quantity:250,unit:'g',quantity_label:'250 g',forecast_label:null,tone:'stock',note:'Dip-Menge noch offen',opened:false,use_priority:'later',is_active:true},
      {id:'bread',name:'Roggen-Vollkornbrot',quantity:389,unit:'g',quantity_label:'ca. 389 g · 7 Scheiben',forecast_label:null,tone:'priority',note:'500 g / 9 Scheiben',opened:true,use_priority:'tomorrow',is_active:true},
      {id:'turkey',name:'Putenbrust-Aufschnitt',quantity:0,unit:'g',quantity_label:'0 g',forecast_label:null,tone:'empty',note:'100-g-Packung verwendet',opened:false,use_priority:'later',is_active:true},
      {id:'bananas',name:'Bananen',quantity:4,unit:'Stück',quantity_label:'4 Stück',forecast_label:null,tone:'fresh',note:'5 Stück Ausgangsbestand',opened:false,use_priority:'later',is_active:true},
      {id:'apples',name:'Granny Smith',quantity:8,unit:'Stück',quantity_label:'8 Stück',forecast_label:'7 nach dem Snack',tone:'stock',note:null,opened:false,use_priority:'later',is_active:true},
      {id:'almonds',name:'Mandeln naturbelassen',quantity:200,unit:'g',quantity_label:'200 g',forecast_label:'175 g nach dem Snack',tone:'stock',note:null,opened:false,use_priority:'later',is_active:true},
      {id:'oats',name:'Zarte Haferflocken',quantity:null,unit:'g',quantity_label:'Rest nicht grammgenau',forecast_label:null,tone:'stock',note:'500-g-Packung',opened:true,use_priority:'later',is_active:true},
      {id:'mince',name:'Hackfleisch gemischt',quantity:800,unit:'g',quantity_label:'800 g',forecast_label:null,tone:'stock',note:null,opened:false,use_priority:'later',is_active:true},
      {id:'pepsi',name:'Pepsi Zero Cherry',quantity:7.5,unit:'l',quantity_label:'6 × 1,25 l',forecast_label:null,tone:'stock',note:'Getränkevorrat',opened:false,use_priority:'later',is_active:true}
    ],
    aliases:[],
    recipes:[],
    shopping:[],
    cart:[],
    leftovers:[],
    lots:[],
    products:[]
  };

  function ensureRoot(){
    let root=document.getElementById(ROOT_ID);
    if(root)return root;
    const app=document.querySelector('main.app');
    if(!app)return null;
    root=document.createElement('section');
    root.id=ROOT_ID;
    root.className='mod-food-root-v544';
    root.setAttribute('aria-label','FOOD');
    app.appendChild(root);
    return root;
  }

  function client(){
    try{
      if(typeof window.getSupabaseClient==='function')return window.getSupabaseClient();
      if(typeof getSupabaseClient==='function')return getSupabaseClient();
    }catch(_){}
    return null;
  }

  function flattenMeals(rows){
    return (rows||[]).map(row=>({
      ...row,
      status:normalizedStatus(row.status),
      ingredients:(row.food_meal_ingredients||[]).sort((a,b)=>(a.sort_order||0)-(b.sort_order||0))
    }));
  }

  const sourceIsReal=key=>sourceState[key]==='cloud'||sourceState[key]==='stale';

  function withTimeout(promise,label,ms=REQUEST_TIMEOUT_MS){
    let timer;
    return Promise.race([
      Promise.resolve(promise).finally(()=>clearTimeout(timer)),
      new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(new Error(label+' hat zu lange gebraucht.')),ms);
      })
    ]);
  }

  function keepOrFallback(key){
    if(state&&Array.isArray(state[key])&&sourceIsReal(key)){
      sourceState[key]='stale';
      return state[key];
    }
    sourceState[key]='fallback';
    return structuredClone(fallback[key]||[]);
  }

  function unavailableSnapshot(message){
    cloudIssues=[message];
    state=Object.fromEntries(SOURCE_KEYS.map(key=>[key,keepOrFallback(key)]));
    return state;
  }

  async function safeQuery(key,promise,timeoutMs=REQUEST_TIMEOUT_MS){
    try{
      const result=await withTimeout(promise,key,timeoutMs);
      if(result?.error)return {data:null,error:result.error};
      return result||{data:[]};
    }catch(error){
      return {data:null,error};
    }
  }

  // Zusatzverzehr bleibt eine eigene, echte Aufnahme. In der History unabhängig
  // von einer normalen Mahlzeit anzeigen und bei großen Datenmengen paginieren.
  async function loadExtraHistory(supabase,userId){
    const all=[];
    const pageSize=500;
    for(let offset=0;offset<10000;offset+=pageSize){
      const result=await withTimeout(
        supabase.from('food_extra_consumptions')
          .select('id,consumption_date,consumed_at,title,kind,quantity,unit,calories_kcal,protein_g,carbohydrates_g,fat_g,note,created_at')
          .eq('user_id',userId).lt('consumption_date',todayIso())
          .order('consumption_date',{ascending:false})
          .order('created_at',{ascending:false})
          .range(offset,offset+pageSize-1),
        'Zusatzverzehr-Historie',8000
      );
      if(result?.error)throw result.error;
      const page=result?.data||[];
      all.push(...page);
      if(page.length<pageSize)return {data:all};
    }
    throw new Error('Die Zusatzverzehr-Historie ist größer als 10.000 Einträge und benötigt eine weitere Seitennavigation.');
  }

  // Paginated, bounded checklist read. Never confuse checked ingredients with
  // consumption or stock movements. Only recent preparation progress matters.
  async function loadPrepChecks(supabase){
    const rows=[],size=750;
    for(let offset=0;offset<15000;offset+=size){
      const response=await supabase.from('food_meal_ingredient_prep_checks')
        .select('ingredient_id,checked_at').gte('checked_at',plusDays(todayIso(),-45)+'T00:00:00Z')
        .order('checked_at',{ascending:false}).range(offset,offset+size-1);
      if(response.error)throw response.error;
      const chunk=response.data||[];
      rows.push(...chunk);
      if(chunk.length<size)return {data:rows};
    }
    throw new Error('Die Zubereitungs-Checkliste ist größer als 15.000 Einträge; bitte Bereich einschränken.');
  }

  async function loadIngredientIdentities(supabase,userId){
    if(!userId)throw new Error('Zutatenstamm: Anmeldung fehlt.');
    const result=await supabase.rpc('food_catalog_identity_snapshot_v1');
    if(result?.error)throw result.error;
    const identities=result?.data?.identities,positions=result?.data?.positions;
    if(!Array.isArray(identities)||!Array.isArray(positions))
      throw new Error('Zutatenstamm: unvollständige Cloud-Antwort.');
    if(identities.length>25000||positions.length>25000)
      throw new Error('Zutatenstamm überschreitet den Ladebereich.');
    return {data:[...identities,...positions]};
  }

  // Paint today's verified titles while the complete snapshot is loading.
  // Preview data is never fed to any editing, nutrition or booking controls.
  async function loadTodayPreview(supabase,userId,show){
    const date=todayIso();
    const result=await safeQuery('Tagesvorschau',supabase.from('food_meals')
      .select('meal_type,title,status,sort_order').eq('user_id',userId)
      .eq('meal_date',date).order('sort_order'),SESSION_TIMEOUT_MS);
    if(result?.error||!Array.isArray(result?.data)||todayIso()!==date)return;
    const session=await withTimeout(supabase.auth.getSession(),'Tagesvorschau-Sitzung',SESSION_TIMEOUT_MS);
    if(!session?.error&&session?.data?.session?.user?.id===userId&&todayIso()===date)show(result.data);
  }

  async function load(showToday,tab='shopping',onSource=null,onlyKeys=null){
    const epoch=loadEpoch;
    const keys=onlyKeys||FOOD_TAB_SOURCES[tab]||FOOD_TAB_SOURCES.today;
    const supabase=client();
    if(!supabase)return unavailableSnapshot('Cloud-Verbindung fehlt.');
    let session;
    try{
      session=await withTimeout(supabase.auth.getSession(),'Anmeldung',SESSION_TIMEOUT_MS);
    }catch(error){
      if(epoch!==loadEpoch)return state;
      return unavailableSnapshot('Cloud-Sitzung antwortet gerade nicht.');
    }
    const user=session?.data?.session?.user;
    if(epoch!==loadEpoch)return state;
    if(session?.error||!user?.id){
      state=null;
      sourceOwner=null;
      sourceRequests.clear();
      return unavailableSnapshot('Cloud-Sitzung ist nicht verfügbar.');
    }
    if(sourceOwner!==user.id){
      bookedAwaitingRead.clear();
      state=null;
      sourceRequests=new Map();
      sourceState=Object.fromEntries(SOURCE_KEYS.map(key=>[key,'unknown']));
      sourceOwner=user.id;
      document.getElementById?.(ROOT_ID)?.dispatchEvent(new CustomEvent('mod-food-nutrition-invalidate-v973',{bubbles:true}));
      for(const loadedTab of tabProgress.keys())if(loadedTab!==tab)tabProgress.delete(loadedTab);
    }
    if(showToday&&!sourceRequests.has('meals'))void loadTodayPreview(supabase,user.id,showToday).catch(()=>{});
    const queries={
      meals:()=>safeQuery('Mahlzeiten',supabase.from('food_meals').select('id,meal_date,meal_type,title,status,sort_order,note,recipe_id,prepared_servings,eaten_servings,leftover_id,source_meal_id,prepared_at,inventory_booked_at,prepared_sources_snapshot,calories_kcal_per_serving_override,rating,rating_updated_at,rating_note,cooking_instructions_override,food_meal_ingredients(id,name,label,quantity,unit,quantity_confirmed,sort_order,inventory_id,thaw_started_at,allocation_override,eaten_only_extra,explicit_stock_selection)').lte('meal_date',foodMealReadHorizonIso()).order('meal_date').order('sort_order')),
      inventory:()=>safeQuery('Vorrat',supabase.from('food_inventory_overview').select('id,name,family_name,variant_label,catalog_family_name,catalog_group_label,catalog_variant_label,quantity,unit,quantity_label,forecast_label,tone,note,sort_order,is_active,opened,use_priority,pending_weighing,shopping_excluded').order('sort_order')),
      aliases:()=>safeQuery('Vorratsaliase',supabase.from('food_inventory_aliases').select('id,inventory_id,alias').order('alias')),
      lots:()=>safeQuery('Bestandschargen',supabase.from('food_inventory_lots').select('id,inventory_id,product_id,best_before_date,unopened_packages,opened_packages,opened_remaining_quantity,opened_remaining_unit,package_quantity,package_unit,storage_location,purchased_on,package_label,note,batch_data,created_at,updated_at,best_before_label').order('created_at')),
      recipes:()=>safeQuery('Rezepte',supabase.from('food_recipes').select('id,title,meal_type,description,servings,prep_minutes,difficulty,instructions,display_note,rating,rating_updated_at,rating_note,calories_kcal_per_serving,protein_g_per_serving,carbs_g_per_serving,fat_g_per_serving,food_recipe_ingredients(id,name,label,quantity,unit,sort_order,inventory_id)').eq('active',true).order('title')),
      shopping:()=>safeQuery('Einkauf',supabase.from('food_shopping_items').select('id,label,quantity,unit,checked,created_at').order('created_at')),
      cart:()=>safeQuery('Einkaufswagen',supabase.from('food_shopping_cart_state').select('id,shopping_key,added_at').order('added_at')),
      leftovers:()=>safeQuery('Restportionen',supabase.from('food_leftovers').select('id,recipe_id,source_meal_id,available_servings,original_servings,status,note,created_at,food_recipes(title,meal_type)').eq('status','available').gt('available_servings',0).order('created_at',{ascending:false})),
      products:()=>safeQuery('Produktstamm',supabase.from('shopping_products').select('id,inventory_id,category,brand,product_name,variant,barcode,active,package_quantity,package_unit,product_data,nutrition_per_100')),
      intakes:()=>safeQuery('Kreatin-Einnahmen',supabase.from('food_creatine_intakes').select('id,intake_date,supplement_code,inventory_id,inventory_name,variant_label,quantity_g,creatine_g,nutrition_snapshot,confirmed_at').gte('intake_date',plusDays(todayIso(),-180)).lte('intake_date',planningHorizonIso()).order('intake_date',{ascending:false})),
      freezer:()=>safeQuery('Gefrierportionen',supabase.from('food_freezer_portions').select('id,inventory_id,product_id,source_lot_id,frozen_lot_id,meal_ingredient_id,quantity,unit,status,needed_on,label,note,origin_lot_snapshot,frozen_at,thaw_started_at,thawed_at').neq('status','cancelled').order('needed_on',{ascending:true,nullsFirst:false})),
      mealPrepFreezer:()=>safeQuery('TK-Meal-Prep',supabase.from('food_mealprep_freezer_portions').select('id,leftover_id,meal_id,servings,status,frozen_on,needed_on,thaw_started_at,thawed_at,note,created_at').in('status',['frozen','thawing','thawed']).order('needed_on',{ascending:true,nullsFirst:false})),
      pendingCheckout:()=>safeQuery('Offene Einkaufsbuchungen',supabase.from('shopping_checkout_items').select('id,label,inventory_id,product_id,quantity,unit,checkout_id,best_before_date,inventory_applied_at,shopping_checkouts!inner(status)').is('inventory_applied_at',null).eq('shopping_checkouts.status','review').gte('created_at',plusDays(todayIso(),-3))),
      extras:()=>safeQuery('Zusatzverzehr-Historie',loadExtraHistory(supabase,user.id),LONG_REQUEST_TIMEOUT_MS),
      prepChecks:()=>safeQuery('Zubereitungs-Checkliste',loadPrepChecks(supabase),LONG_REQUEST_TIMEOUT_MS),
      preferences:()=>safeQuery('Zutatenvorlieben',supabase.from('food_ingredient_preferences').select('id,ingredient_name,preference,note').eq('is_current_selection',true).order('ingredient_name'),LONG_REQUEST_TIMEOUT_MS),
      ingredientIdentities:()=>safeQuery('Zutatenstamm-Zuordnungen',loadIngredientIdentities(supabase,user.id),LONG_REQUEST_TIMEOUT_MS),
      extraShoppingDays:()=>safeQuery('Zusätzliche Einkaufstage',supabase.from('shopping_extra_days').select('shopping_date,first_meal,note').eq('user_id',user.id).gte('shopping_date',plusDays(todayIso(),-7)).lte('shopping_date',planningHorizonIso()).order('shopping_date')),
      onionPlan:()=>safeQuery('Gewogene Zwiebel-Einzelstücke',supabase.rpc('food_onion_piece_plan_v967'),LONG_REQUEST_TIMEOUT_MS),
    };
    const requests=sourceRequests;
    const results=await Promise.all(keys.map(key=>{
      if(!requests.has(key)){
        requests.set(key,Promise.resolve().then(queries[key]).catch(error=>({data:null,error})));
      }
      return requests.get(key).then(result=>{
        if(!result?.error)onSource?.(key);
        return result;
      });
    }));
    if(epoch!==loadEpoch)return state;
    const next=Object.fromEntries(SOURCE_KEYS.map(key=>[key,state?.[key]||[]]));
    cloudIssues=[];
    keys.forEach((key,index)=>{
      const result=results[index];
      if(result?.error){
        cloudIssues.push(key+': '+(result.error?.message||'Cloud-Anfrage fehlgeschlagen'));
        next[key]=keepOrFallback(key);
        return;
      }
      sourceState[key]='cloud';
      const rows=result?.data||[];
      next[key]=key==='meals'?flattenMeals(rows):key==='onionPlan'?(Array.isArray(rows.pieces)&&rows.projections?[rows]:[]):rows;
    });
    state=next;
    return state;
  }

  function invalidateLoad(){
    loadEpoch++;
    for(const entry of tabProgress.values())entry.cancelNutrition?.();
    sourceRequests=new Map();
    tabProgress=new Map();
    document.getElementById?.(ROOT_ID)?.dispatchEvent(new CustomEvent('mod-food-nutrition-invalidate-v973',{bubbles:true}));
  }

  function progressMarkup(tab){
    const value=tabProgress.get(tab);
    const pct=value?.ready?100:Math.min(99,(value?.phase||0)+Math.floor(86*(value?.loaded.size||0)/FOOD_TAB_SOURCES[tab].length));
    return '<small class="food-tab-progress-v971" data-food-tab-progress="'+tab+'"'+(value?.pending?' data-loading':'')+
      ' aria-label="'+pct+' Prozent'+(value?.pending?', lädt':value?.ready?', geladen':value?.error?', nicht vollständig geladen':', nicht geladen')+'">'+
      (value?.pending?'<i aria-hidden="true"></i>':'')+pct+' %</small>';
  }

  function wireTabs(root){
    root.querySelectorAll('[data-food-tab]').forEach(button=>{
      button.onclick=()=>{
        const tab=button.dataset.foodTab;
        if(activeTab===tab&&tabProgress.get(tab)?.pending)return;
        activeTab=tab;
        render();
        root.querySelector('[data-food-tab="'+tab+'"]')?.focus({preventScroll:true});
      };
    });
  }

  const FOOD_NUTRITION_TABS=new Set(['today','plan','history','recipes']);
  const foodNextPaint=()=>new Promise(resolve=>{
    if(!document.hidden&&typeof requestAnimationFrame==='function')requestAnimationFrame(()=>requestAnimationFrame(resolve));
    else setTimeout(resolve,0);
  });

  function waitForFoodNutrition(root,serial,progress){
    if(!window.__modFoodNutritionV711)return Promise.resolve(true);
    return new Promise(resolve=>{
      const finish=ok=>{
        clearTimeout(timer);
        root.removeEventListener('mod-food-nutrition-ready-v973',ready);
        delete progress.cancelNutrition;
        resolve(ok);
      };
      const ready=event=>{
        if(String(event.detail?.serial)===String(serial))finish(event.detail.ok===true);
      };
      const timer=setTimeout(()=>finish(false),FOOD_LOAD_TIMEOUT_MS);
      progress.cancelNutrition=()=>finish(false);
      root.addEventListener('mod-food-nutrition-ready-v973',ready);
    });
  }

  function syncProgress(root,tab){
    const el=root?.querySelector('[data-food-tab-progress="'+tab+'"]');
    if(el)el.outerHTML=progressMarkup(tab);
  }

  function cloudNotice(){
    if(!cloudIssues.length)return '';
    const fallbackActive=SOURCE_KEYS.some(key=>sourceState[key]==='fallback');
    const text=fallbackActive
      ?'Mindestens ein Bereich zeigt gerade nur die Notfallansicht. Änderungen daran sind gesperrt, damit keine falschen IDs gespeichert werden.'
      :'Die Cloud war langsam. Die zuletzt bestätigten Daten bleiben sichtbar und können erneut synchronisiert werden.';
    return '<div class="food-cloud-warning-v548" role="status"><div><strong>Cloud hakt gerade</strong><span>'+esc(text)+'</span></div><button type="button" data-food-retry>Erneut laden</button></div>';
  }

  function shell(){
    return '<div class="food-hero-v544"><div><span class="food-kicker-v544">TAGESKÜCHE</span><h2>Was ist heute dran?</h2></div><div class="food-date-v544"><strong>'+new Date().getDate()+'</strong><span>'+new Intl.DateTimeFormat('de-DE',{month:'short',timeZone:'Europe/Berlin'}).format(new Date()).replace('.','').toUpperCase()+'</span></div></div>'+
      '<nav class="food-nav-v544" aria-label="FOOD Bereiche">'+TABS.map(tab=>'<button type="button" data-food-tab="'+tab+'" class="'+(tab===activeTab?'active':'')+'" aria-pressed="'+(tab===activeTab)+'">'+LABELS[tab]+progressMarkup(tab)+'</button>').join('')+'</nav>'+
      '<div class="food-content-v544"><div class="food-loading-v544">FOOD wird gedeckt …</div></div>';
  }

  function familyAllocationProductText(product,stock){
    if(!product)return String(stock?.variant_label||stock?.name||'Produkt').trim();
    const brand=String(product.brand||'').trim();
    const name=String(product.product_name||stock?.name||'Produkt').trim();
    const variant=String(product.variant||'').trim();
    let label=name||String(stock?.name||'Produkt').trim();
    if(brand&&!familyText(label).includes(familyText(brand)))label=brand+' '+label;
    if(variant&&!familyText(label).includes(familyText(variant)))label+=' · '+variant;
    return label;
  }

  function familyAllocationProductLabel(stock){
    const activeLots=(state?.lots||[])
      .filter(lot=>String(lot.inventory_id||'')===String(stock?.id||''))
      .filter(lot=>Number(lot.unopened_packages||0)>0||Number(lot.opened_remaining_quantity||0)>0)
      .sort((a,b)=>
        String(a.best_before_date||'9999-12-31').localeCompare(String(b.best_before_date||'9999-12-31'))||
        String(a.purchased_on||'9999-12-31').localeCompare(String(b.purchased_on||'9999-12-31'))||
        String(a.created_at||'').localeCompare(String(b.created_at||''))||
        String(a.id||'').localeCompare(String(b.id||''))
      );
    const lotProduct=activeLots.map(lot=>(state?.products||[]).find(product=>String(product.id||'')===String(lot.product_id||''))).find(Boolean)||null;
    if(lotProduct)return familyAllocationProductText(lotProduct,stock);

    const products=(state?.products||[]).filter(row=>row.active!==false&&String(row.inventory_id||'')===String(stock?.id||''));
    if(products.length===1)return familyAllocationProductText(products[0],stock);
    return String(stock?.variant_label||stock?.name||'Produkt').trim();
  }

  function familyAllocationConvertQuantity(value,sourceUnit,targetUnit){
    const q=Number(value)||0;
    const source=String(sourceUnit||'').trim();
    const target=String(targetUnit||'').trim();
    if(source===target)return q;
    if(source==='kg'&&target==='g')return q*1000;
    if(source==='g'&&target==='kg')return q/1000;
    if(source==='l'&&target==='ml')return q*1000;
    if(source==='ml'&&target==='l')return q/1000;
    return null;
  }

  function familyAllocationLotQuantity(lot,stock,targetUnit){
    const stockUnit=String(stock?.unit||'').trim();
    let total=0;
    const packageQty=Number(lot?.package_quantity)||0;
    const unopened=Math.max(0,Number(lot?.unopened_packages)||0);
    if(packageQty>0&&unopened>0&&String(lot?.package_unit||'').trim()===stockUnit)total+=packageQty*unopened;
    const openedQty=Math.max(0,Number(lot?.opened_remaining_quantity)||0);
    if(openedQty>0&&String(lot?.opened_remaining_unit||'').trim()===stockUnit)total+=openedQty;
    return familyAllocationConvertQuantity(total,stockUnit,targetUnit);
  }

  function familyAllocationStockParts(stock,targetUnit,take,consumedBefore=0){
    const total=Number(inventoryQuantityInUnit(stock,targetUnit).available)||0;
    if(total<=0||take<=0)return [];

    const lots=(state?.lots||[])
      .filter(lot=>String(lot.inventory_id||'')===String(stock?.id||''))
      .flatMap(lot=>{
        const linked=(state?.freezer||[]).find(p=>String(p.frozen_lot_id||'')===String(lot.id));
        const thaw=['thawing','thawed'].includes(linked?.status);
        const reserved=linked?.status==='frozen'&&Boolean(linked.meal_ingredient_id);
        const frozen=frozenStorageLocation(lot.storage_location);
        const opened=familyAllocationConvertQuantity(Number(lot.opened_remaining_quantity)||0,lot.opened_remaining_unit||lot.package_unit||stock.unit,targetUnit);
        const unopened=familyAllocationConvertQuantity((Number(lot.unopened_packages)||0)*(Number(lot.package_quantity)||0),lot.package_unit||stock.unit,targetUnit);
        return [opened>0?{lot,quantity:opened,kind:'opened',thaw,reserved,frozen}:null,
          unopened>0?{lot,quantity:unopened,kind:'new',thaw,reserved,frozen}:null].filter(Boolean);
      })
      .filter(entry=>entry.quantity!==null&&entry.quantity>0)
      .sort((a,b)=>{
        const meat=familyFrozenFirstFor(stock);
        const rank=e=>e.reserved&&!e.thaw?9:meat?0:e.thaw?0:e.kind==='opened'?1:e.frozen?3:2;
        const fa=rank(a),fb=rank(b);
        if(fa!==fb)return fa-fb;
        if(meat){
          // Meat: older purchase first, regardless of freezer or fridge;
          // original frozen-pack expiration is not a fresh use-by date.
          const da=String(a.lot.purchased_on||String(a.lot.created_at||'').slice(0,10));
          const db=String(b.lot.purchased_on||String(b.lot.created_at||'').slice(0,10));
          return da.localeCompare(db)||
            String(a.lot.created_at||'').localeCompare(String(b.lot.created_at||''))||
            String(a.lot.id||'').localeCompare(String(b.lot.id||''));
        }
        const ma=a.frozen?'9999-12-31':String(a.lot.best_before_date||'9999-12-31');
        const mb=b.frozen?'9999-12-31':String(b.lot.best_before_date||'9999-12-31');
        return ma.localeCompare(mb)||
          String(a.lot.purchased_on||'9999-12-31').localeCompare(String(b.lot.purchased_on||'9999-12-31'))||
          String(a.lot.created_at||'').localeCompare(String(b.lot.created_at||''))||
          String(a.lot.id||'').localeCompare(String(b.lot.id||''));
      });

    const tracked=lots.reduce((sum,entry)=>sum+entry.quantity,0);
    const segments=[];
    const untracked=Math.max(0,total-tracked);
    if(untracked>0)segments.push({quantity:untracked,label:familyAllocationProductLabel(stock),frozen:false});

    for(const entry of lots){
      const product=(state?.products||[]).find(row=>String(row.id||'')===String(entry.lot.product_id||''))||null;
      const freezer=(state?.freezer||[]).find(p=>String(p.frozen_lot_id||'')===String(entry.lot.id)
        &&['frozen','thawing','thawed'].includes(p.status));
      const chicken=stock?.name==='Hähnchenbrustfilet';
      const physicalLabel=chicken
        ?'Hähnchenbrustfilet · Kauf '+(entry.lot.purchased_on?fmtDate(String(entry.lot.purchased_on).slice(0,10)):'unbekannt')
        :familyAllocationProductText(product,stock);
      const status=freezer?.status==='thawed'?' · aufgetaut'
        :freezer?.status==='thawing'?' · Auftauen läuft'
        :entry.frozen?' · TK-Portion'
        :entry.kind==='opened'?' · angebrochene Packung':' · neue Packung';
      const lotDate=String(entry.lot.purchased_on||'').slice(0,10);
      const lotDateLabel=lotDate?' · Kauf '+fmtDate(lotDate):' · Kaufdatum unbekannt';
      segments.push({quantity:entry.quantity,label:physicalLabel+status+
        (chicken?'':lotDateLabel),
        lotId:String(entry.lot.id||''),
        // 'previously frozen and already thawed' is not a new thaw task.
        frozen:entry.frozen,
        indivisible:entry.frozen&&!entry.thaw&&familyFrozenFirstFor(stock)});
    }

    let skip=Math.max(0,Number(consumedBefore)||0);
    let remaining=Math.max(0,Number(take)||0);
    const parts=[];
    for(const segment of segments){
      if(remaining<=0.0001)break;
      const segmentQty=Math.max(0,Number(segment.quantity)||0);
      if(skip>=segmentQty-.0001){skip=Math.max(0,skip-segmentQty);continue;}
      const available=Math.max(0,segmentQty-skip);
      const partiallyConsumed=skip>0.0001;
      skip=0;
      // Frozen physical packs cannot be split before thawing.
      if(segment.indivisible&&(partiallyConsumed||available>remaining+0.0001))continue;
      const quantity=Math.min(available,remaining);
      if(quantity<=0)continue;
      const previous=parts[parts.length-1];
      if(previous&&previous.label===segment.label&&previous.frozen===segment.frozen&&
         previous.lotId===segment.lotId)previous.quantity+=quantity;
      else parts.push({label:segment.label,quantity,frozen:segment.frozen,lotId:segment.lotId||null});
      remaining-=quantity;
    }

    // No imaginary fallback quantity: untracked legacy stock is already
    // represented by an explicit segment above.
    return parts;
  }

  function familyAllocationLotDate(inventoryId){
    const dates=(state?.lots||[])
      .filter(lot=>String(lot.inventory_id||'')===String(inventoryId||''))
      .filter(lot=>Number(lot.unopened_packages||0)>0||Number(lot.opened_remaining_quantity||0)>0)
      .map(lot=>String(lot.purchased_on||''))
      .filter(Boolean)
      .sort();
    if(dates.length)return dates[0];
    // Legacy residual quantity has no lot. The database consumes legacy stock
    // before newly recorded purchases, so the UI must use the same priority.
    return '0001-01-01';
  }

  function familyAllocationCandidates(item,inventoryRows=state?.inventory||[]){
    const name=ingredientName(item);
    const unit=String(item?.unit||'').trim();
    let info=null;
    const shared=typeof window==='undefined'?null:window.__modFoodStockResolverV746;
    if(item?.explicit_stock_selection===true||shared?.explicitVariantStockName?.(item)){
      const exact=shared?.resolve?.({item,inventoryRows})||{rows:(inventoryRows||[]).filter(row=>String(row.id)===String(item.inventory_id)&&row.is_active!==false)};
      return (exact.rows||[]).map(stock=>({stock,info:inventoryQuantityInUnit(stock,unit)}))
        .filter(entry=>!entry.info.unitMismatch&&entry.info.available>0);
    }

    const resolved=shared?.resolve?.({item,inventoryRows,inventoryAliases:state?.aliases||[]});
    if(resolved?.resolution==='confirmed-variant'&&resolved.familyName?.startsWith('Zwiebel')){
      info=resolved;
    }else if(item?.inventory_id){
      const pinned=(inventoryRows||[]).find(row=>String(row.id)===String(item.inventory_id));
      if(!pinned?.family_name)return [];
      info=inventoryFamilyRowsInfo(pinned.family_name,unit,inventoryRows,familyNeedModeFromName(name));
    }else{
      const exact=(inventoryRows||[]).find(row=>normalizedIngredient(row.name,row.unit)===normalizedIngredient(name,unit));
      if(exact?.family_name)info=inventoryFamilyRowsInfo(exact.family_name,unit,inventoryRows,familyNeedModeFromName(name));
      else info=inventoryFamilyStockInfo(name,unit,inventoryRows);
    }

    if(!info?.family)return [];
    const generic=info.familyMode==='generic';
    const meatPurchaseFirst=familyFrozenFirstFor({name,family_name:info.familyName});
    const mealContext=item?.id?mealIngredientContext(item.id):null;
    const breadTopping=familyText(info.familyName)==='tomaten'&&
      /(?:brot|brötchen|toast|sandwich|stulle)/i.test(String(mealContext?.meal?.title||''));
    const tomatoSizeRank=stock=>{
      const label=familyText((stock.name||'')+' '+(stock.variant_label||''));
      if(/(?:fleisch|rispen|strauch|groß)/.test(label)&&!/cherry|mini|dattel/.test(label))return 0;
      if(/cherry|mini|dattel/.test(label))return 2;
      return 1;
    };
    return (info.rows||[])
      .map(stock=>({stock,info:inventoryQuantityInUnit(stock,unit)}))
      .filter(entry=>!entry.info.unitMismatch&&Number(entry.info.available)>0)
      .sort((a,b)=>{
        // For bread toppings use larger tomatoes first when available;
        // other dishes retain purchase-date FIFO.
        if(breadTopping){
          const sizeDiff=tomatoSizeRank(a.stock)-tomatoSizeRank(b.stock);
          if(sizeDiff)return sizeDiff;
        }
        // Vegetables: matching fresh stock before TK. Meat: purchase age
        // decides across storage modes, never a global frozen-first rank.
        const pa=generic&&!meatPurchaseFirst&&familyRowMode(a.stock)==='frozen'?1:0;
        const pb=generic&&!meatPurchaseFirst&&familyRowMode(b.stock)==='frozen'?1:0;
        if(pa!==pb)return pa-pb;
        if(!meatPurchaseFirst){
          // For interchangeable tomato varieties, older purchases are used
          // first even if the newer pack happens to be opened.
          if(familyText(info.familyName)==='tomaten'){
            const da=familyAllocationLotDate(a.stock.id);
            const db=familyAllocationLotDate(b.stock.id);
            if(da!==db)return da.localeCompare(db);
          }
          const active=stock=>(state?.lots||[])
            .filter(lot=>String(lot.inventory_id||'')===String(stock.id))
            .filter(lot=>Number(lot.unopened_packages||0)>0||Number(lot.opened_remaining_quantity||0)>0);
          const al=active(a.stock),bl=active(b.stock);
          const open=lots=>lots.some(lot=>Number(lot.opened_remaining_quantity||0)>0)?0:1;
          if(open(al)!==open(bl))return open(al)-open(bl);
          const expiry=lots=>lots
            .filter(lot=>!frozenStorageLocation(lot.storage_location))
            .map(lot=>String(lot.best_before_date||'')).filter(Boolean).sort()[0]||'9999-12-31';
          const cmp=expiry(al).localeCompare(expiry(bl));
          if(cmp)return cmp;
        }
        const da=familyAllocationLotDate(a.stock.id);
        const db=familyAllocationLotDate(b.stock.id);
        return da.localeCompare(db)||
          Number(a.stock.sort_order||0)-Number(b.stock.sort_order||0)||
          String(a.stock.id||'').localeCompare(String(b.stock.id||''));
      });
  }


  function onionProjectionForItem(item,data=state){
    if(!item?.id||(Array.isArray(item.allocation_override)&&item.allocation_override.length))return null;
    const plan=data?.onionPlan?.[0]?.projections?.[String(item.id)];
    if(!plan||String(plan.unit)!==String(item.unit)||Math.abs(Number(plan.requested)-Number(item.quantity))>0.000001||
       String(plan.name||'')!==String(item.name||'')||String(plan.label||'')!==String(item.label||''))return null;
    return plan;
  }
  function projectedOnionAllocation(item){
    const plan=onionProjectionForItem(item);
    if(!plan)return null;
    return {allocations:(plan.allocations||[]).map(part=>({
      inventoryId:String(part.inventory_id),lotId:part.lot_id||null,productId:part.product_id||null,
      pieceId:part.piece_id||null,quantity:Number(part.quantity),unit:part.unit,label:part.label,
      frozen:part.frozen===true,requiresReview:part.requires_review===true
    })),remaining:Number(plan.remaining)||0,measuredProjection:true};
  }

  function familyAllocationForItem(item,quantities=null){
    const projected=projectedOnionAllocation(item);
    if(projected)return projected;
    const q=num(item?.quantity);
    if(q===null||q<0)return null;
    const unit=String(item?.unit||'').trim();
    const candidates=familyAllocationCandidates(item);
    if(!candidates.length)return null;

    let remaining=q;
    const allocations=[];
    for(const entry of candidates){
      if(remaining<=0.0001)break;
      let available=Number(entry.info.available)||0;
      if(quantities?.has(String(entry.stock.id))){
        const virtualStock={...entry.stock,quantity:quantities.get(String(entry.stock.id))};
        available=Number(inventoryQuantityInUnit(virtualStock,unit).available)||0;
      }
      if(available<=0)continue;
      const take=Math.min(available,remaining);
      const baseAvailable=Number(entry.info.available)||0;
      const consumedBefore=Math.max(0,baseAvailable-available);
      const parts=familyAllocationStockParts(entry.stock,unit,take,consumedBefore);
      parts.forEach(part=>allocations.push({
        inventoryId:String(entry.stock.id),
        label:part.label,
        quantity:part.quantity,
        unit:item?.unit||unit,
        frozen:part.frozen===true,
        lotId:part.lotId||null
      }));
      remaining-=parts.reduce((sum,part)=>sum+(Number(part.quantity)||0),0);
    }
    return allocations.length?{allocations,remaining:Math.max(0,remaining)}:null;
  }

  function specificAllocationForItem(item,quantities=null){
    const q=num(item?.quantity);
    if(q===null||q<0)return null;
    const unit=String(item?.unit||'').trim();
    const name=ingredientName(item);

    let stock=null;
    if(item?.inventory_id){
      stock=(state?.inventory||[]).find(row=>String(row.id)===String(item.inventory_id))||null;
    }
    if(!stock){
      stock=(state?.inventory||[]).find(row=>
        row?.is_active!==false&&normalizedIngredient(row.name,row.unit)===normalizedIngredient(name,unit)
      )||null;
    }
    if(!stock)return null;

    const family=String(stock.family_name||'').trim();
    if(family&&familyText(family)===familyText(name))return null;

    const baseInfo=inventoryQuantityInUnit(stock,unit);
    if(baseInfo.unitMismatch)return null;
    const baseAvailable=Math.max(0,Number(baseInfo.available)||0);

    let available=baseAvailable;
    if(quantities?.has(String(stock.id))){
      const virtualStock={...stock,quantity:quantities.get(String(stock.id))};
      const virtualInfo=inventoryQuantityInUnit(virtualStock,unit);
      if(virtualInfo.unitMismatch)return null;
      available=Math.max(0,Number(virtualInfo.available)||0);
    }

    const take=Math.min(q,available);
    const consumedBefore=Math.max(0,baseAvailable-available);
    const parts=take>0?familyAllocationStockParts(stock,unit,take,consumedBefore):[];
    const allocations=parts.length
      ?parts.map(part=>({
          inventoryId:String(stock.id),
          label:part.label,
          quantity:part.quantity,
          unit:item?.unit||unit,
          frozen:part.frozen===true,
          lotId:part.lotId||null
        }))
      :[];

    return {
      allocations,
      remaining:Math.max(0,q-allocations.reduce((sum,part)=>sum+(Number(part.quantity)||0),0)),
      specific:true
    };
  }

  function reserveSpecificIngredient(item,quantities){
    if(!item?.inventory_id||!quantities)return;
    const id=String(item.inventory_id);
    const stock=(state?.inventory||[]).find(row=>String(row.id)===id);
    if(!stock)return;
    const needed=num(item.quantity);
    if(needed===null)return;
    const source=String(item.unit||'').trim();
    const target=String(stock.unit||'').trim();
    let inStockUnit=null;
    if(source===target)inStockUnit=needed;
    else if(source==='g'&&target==='kg')inStockUnit=needed/1000;
    else if(source==='kg'&&target==='g')inStockUnit=needed*1000;
    else if(source==='ml'&&target==='l')inStockUnit=needed/1000;
    else if(source==='l'&&target==='ml')inStockUnit=needed*1000;
    if(inStockUnit===null)return;
    quantities.set(id,Math.max(0,(Number(quantities.get(id))||0)-inStockUnit));
  }

  function reserveFamilyAllocation(allocation,quantities){
    if(!allocation||!quantities)return;
    for(const part of allocation.allocations||[]){
      const stock=(state?.inventory||[]).find(row=>String(row.id)===String(part.inventoryId));
      if(!stock)continue;
      const source=String(part.unit||'').trim();
      const target=String(stock.unit||'').trim();
      let inStockUnit=null;
      if(source===target)inStockUnit=part.quantity;
      else if(source==='g'&&target==='kg')inStockUnit=part.quantity/1000;
      else if(source==='kg'&&target==='g')inStockUnit=part.quantity*1000;
      else if(source==='ml'&&target==='l')inStockUnit=part.quantity/1000;
      else if(source==='l'&&target==='ml')inStockUnit=part.quantity*1000;
      if(inStockUnit===null)continue;
      const id=String(part.inventoryId);
      quantities.set(id,Math.max(0,(Number(quantities.get(id))||0)-inStockUnit));
    }
  }

  // Only render explicit measured selections; never infer a piece or a slice
  // from a pack average or from the current stock. Booking units stay unchanged.
  function measuredAllocationDetail(part,item){
    const positive=value=>typeof value==='number'||typeof value==='string'
      ?Number.isFinite(Number(value))&&Number(value)>0?Number(value):null
      :null;
    const index=value=>{
      const n=positive(value);
      return Number.isSafeInteger(n)?n:null;
    };
    const rawSlices=Array.isArray(part?.selected_slice_numbers)
      ?part.selected_slice_numbers
      :part?.slice_number!=null?[part.slice_number]:[];
    const slices=rawSlices.map(index);
    if(slices.length&&slices.every(n=>n!==null)&&new Set(slices).size===slices.length){
      const rawWeights=Array.isArray(part?.individual_slice_weights_g)
        ?part.individual_slice_weights_g
        :slices.length===1?[part?.slice_weight_g]:[];
      const weights=rawWeights.map(positive);
      const measured=weights.length===slices.length&&weights.every(n=>n!==null);
      return (slices.length===1?'Scheibe ':'Scheiben ')+slices.map((n,i)=>
        'Nr. '+n+(measured?' ('+fmtQty(weights[i],'g')+')':'')).join(' + ');
    }
    const piece=index(part?.piece_index);
    if(piece===null)return '';
    const gross=positive(part?.gross_weight_g)??positive(part?.piece_weight_g);
    return ingredientName(item)+' Nr. '+piece+(gross===null?'':' · '+fmtQty(gross,'g')+' brutto');
  }

  function manualAllocationForItem(item){
    const raw=Array.isArray(item?.allocation_override)?item.allocation_override:[];
    if(!raw.length)return null;
    const allocations=raw.map((part,index)=>{
      const inventoryId=String(part?.inventory_id||'').trim();
      const stock=(state?.inventory||[]).find(row=>String(row.id)===inventoryId)||null;
      const quantity=Math.max(0,Number(part?.quantity)||0);
      const unit=String(part?.unit||item?.unit||stock?.unit||'').trim();
      if(!inventoryId||quantity<=0)return null;
      const lotId=String(part?.lot_id||'').trim()||null;
      const lot=lotId?(state?.lots||[]).find(row=>String(row.id)===lotId&&String(row.inventory_id)===inventoryId):null;
      const productId=String(part?.product_id||lot?.product_id||'').trim()||null;
      const product=(state?.products||[]).find(row=>String(row.id)===productId)||null;
      const fallback=stock?familyAllocationProductLabel(stock):'Vorratsquelle '+(index+1);
      const frozen=lot?frozenStorageLocation(lot.storage_location):part?.frozen===true||(stock&&familyRowMode(stock)==='frozen');
      const savedLabel=String(part?.label||'').trim();
      const date=lot?.purchased_on?fmtDate(String(lot.purchased_on).slice(0,10)):'unbekannt';
      const piece=(state?.onionPlan?.[0]?.pieces||[]).find(p=>String(p.piece_id)===String(part?.piece_id));
      const measuredDetail=measuredAllocationDetail(piece?{...piece,...part}:part,item);
      const label=lot
        ?familyAllocationProductText(product,stock)+(measuredDetail?' · '+measuredDetail:'')+(part.piece_id&&Number.isFinite(Number(part.remaining_after_g))&&part.remaining_after_g!==undefined?' · Entnahme '+fmtQty(part.actual_weight_g||part.quantity,'g')+' · Rest '+fmtQty(part.remaining_after_g,'g'):'')+' · '+(frozen?'TK-Portion':Number(lot.opened_remaining_quantity)>0?'Altbestand / angebrochen':'Neue Packung')+' · Kauf '+date+' · ursprünglich '+fmtQty(lot.package_quantity,lot.package_unit)
        :savedLabel||[fallback,measuredDetail].filter(Boolean).join(' · ');
      return {inventoryId,label,quantity,unit,frozen,lotId,productId,pieceId:part.piece_id||null,manual:true};
    }).filter(Boolean);
    if(!allocations.length)return null;
    return {allocations,remaining:0,manual:true};
  }

  function mealIngredientContext(ingredientId){
    const id=String(ingredientId||'');
    for(const meal of (state?.meals||[])){
      const ingredient=(meal.ingredients||[]).find(item=>String(item.id)===id);
      if(ingredient)return {meal,ingredient};
    }
    return null;
  }

  function editableAllocationContext(item){
    if(!item?.id)return null;
    const context=mealIngredientContext(item.id);
    if(!context)return null;
    if(normalizedStatus(context.meal.status)!=='planned'||context.meal.inventory_booked_at)return null;
    return context;
  }

  function plannedFamilyAllocationMaps(){
    if(plannedAllocationCacheState===state&&plannedAllocationCache)return plannedAllocationCache;

    const quantities=new Map((state?.inventory||[]).map(stock=>[String(stock.id),Math.max(0,num(stock.quantity)||0)]));
    const maps=new Map();
    const meals=[...(state?.meals||[])]
      .filter(meal=>String(meal.meal_date||'')>=recentPlanningStartIso())
      .sort((a,b)=>String(a.meal_date||'').localeCompare(String(b.meal_date||''))||
        Number(a.sort_order||0)-Number(b.sort_order||0)||
        String(a.id||'').localeCompare(String(b.id||'')));

    for(const meal of meals){
      const perMeal=new Map();
      maps.set(String(meal.id||''),perMeal);
      if(normalizedStatus(meal.status)!=='planned'||meal.inventory_booked_at)continue;
      const items=[...(meal.ingredients||[])].sort((a,b)=>Number(a.sort_order||0)-Number(b.sort_order||0));
      for(const item of items){
        const allocation=manualAllocationForItem(item)||familyAllocationForItem(item,quantities)||specificAllocationForItem(item,quantities);
        if(allocation){
          if(item?.id)perMeal.set(String(item.id),allocation);
          reserveFamilyAllocation(allocation,quantities);
        }else{
          reserveSpecificIngredient(item,quantities);
        }
      }
    }

    plannedAllocationCacheState=state;
    plannedAllocationCache=maps;
    return maps;
  }

  function allocationMarkup(allocation,item){
    const actualParts=Array.isArray(allocation?.allocations)?allocation.allocations:[];
    const requested=Math.max(0,Number(item?.quantity)||0);
    const editable=editableAllocationContext(item);
    // Display only: a specifically assigned, still-frozen physical portion
    // belongs in the plan even while the availability resolver uses fresh stock.
    // Never use this projection for booking, shopping, or editing allocations.
    const pending=[];
    if(editable&&!allocation?.manual&&!/(?:zwiebel|paprika)/i.test(ingredientName(item))&&
      sourceIsReal('meals')&&sourceIsReal('lots')&&sourceIsReal('freezer')&&sourceIsReal('inventory')){
      const seen=new Set();
      let total=0;
      for(const portion of state?.freezer||[]){
        if(portion.status!=='frozen'||String(portion.meal_ingredient_id||'')!==String(item.id))continue;
        const lot=(state?.lots||[]).find(row=>String(row.id)===String(portion.frozen_lot_id));
        if(!lot||seen.has(String(lot.id))||!frozenStorageLocation(lot.storage_location))continue;
        const stock=(state?.inventory||[]).find(row=>String(row.id)===String(lot.inventory_id));
        if(!stock)continue;
        const qty=familyAllocationConvertQuantity(Number(portion.quantity)||0,portion.unit,item.unit);
        const physical=familyAllocationLotQuantity(lot,stock,item.unit);
        if(!(qty>0)||!(physical>=qty-0.0001)||total+qty>requested+0.0001)continue;
        const product=(state?.products||[]).find(row=>String(row.id)===String(lot.product_id))||null;
        const name=stock.name==='Hähnchenbrustfilet'?stock.name:familyAllocationProductText(product,stock);
        const date=lot.purchased_on?fmtDate(String(lot.purchased_on).slice(0,10)):'unbekannt';
        pending.push({label:name+' · Kauf '+date+' · Noch aufzutauen',quantity:qty,unit:item.unit,
          frozen:true,lotId:String(lot.id),pendingThaw:true});
        total+=qty;
        seen.add(String(lot.id));
      }
    }
    const parts=pending.length?[...pending]:actualParts;
    if(pending.length){
      let left=requested-pending.reduce((sum,part)=>sum+part.quantity,0);
      for(const part of actualParts){
        if(left<=0.0001)break;
        if(pending.some(row=>row.lotId===part.lotId))continue;
        const quantity=Math.min(left,Math.max(0,Number(part.quantity)||0));
        if(quantity>0){parts.push({...part,quantity});left-=quantity;}
      }
    }
    const allocated=parts.reduce((sum,part)=>sum+Math.max(0,Number(part.quantity)||0),0);
    const missing=pending.length?Math.max(0,requested-allocated):
      Math.max(0,Math.min(Number(allocation?.remaining??requested)||0,requested-allocated));
    if(!parts.length&&missing<=0.0001)return '';

    const generic=familyText(ingredientName(item));
    const needed=Math.max(0,Number(item?.quantity)||0);
    const sourceEditAllowed=Boolean(editable)&&!pending.length&&missing<=0.0001&&!allocation?.measuredProjection&&!parts.some(part=>part.pieceId);
    const singleComplete=!pending.length&&parts.length===1&&missing<=0.0001&&Math.abs((Number(parts[0]?.quantity)||0)-needed)<=0.0001;
    const thawing=Boolean(item?.thaw_started_at);
    let html='<div class="food-ingredient-allocation-v712">';
    parts.forEach((part,index)=>{
      const rawLabel=String(part.label||'').trim();
      const detailLabel=!rawLabel||familyText(rawLabel)===generic?'Produkt nicht genauer erfasst':rawLabel;
      const frozen=part.frozen===true;
      const portion=part.lotId?(state?.freezer||[]).find(row=>
        String(row.frozen_lot_id)===String(part.lotId)&&['frozen','thawing','thawed'].includes(row.status)):null;
      const warming=portion?['thawing','thawed'].includes(portion.status):frozen&&thawing&&!part.pendingThaw;
      const thawClass=warming?' is-thawing-v741':'';
      const status=part.pendingThaw||/auftauen läuft|aufgetaut/i.test(detailLabel)?'':
        portion?.status==='thawed'?' · Aufgetaut':
        warming?' · Auftauen läuft':frozen?' · eingefroren':'';
      const canEdit=sourceEditAllowed&&Boolean(part.inventoryId);
      const amount=canEdit
        ?'<button type="button" class="food-allocation-qty-edit-v749" data-food-allocation-edit="'+esc(item.id)+'" data-food-allocation-index="'+index+'" aria-label="Menge von '+esc(detailLabel)+' ändern">'+esc(fmtQty(part.quantity,part.unit))+'</button>'
        :((singleComplete&&!canEdit)?'':'<b>'+esc(fmtQty(part.quantity,part.unit))+'</b>');
      html+='<div class="food-ingredient-allocation-line-v712 '+(frozen?'is-frozen-v736 ':'')+thawClass+(singleComplete&&!canEdit?' is-single-source-v741':'')+(canEdit?' is-editable-v749':'')+'">'
        +'<span class="food-allocation-arrow-v741" aria-hidden="true">↳</span>'
        +'<span class="food-allocation-copy-v741">'+esc(detailLabel)+status+(part.requiresReview?' · Zustand prüfen':'')+'</span>'
        +amount
        +'</div>';
    });
    if(pending.length){
      html+='<div class="food-ingredient-allocation-line-v712"><span class="food-allocation-arrow-v741" aria-hidden="true">↳</span>'
        +'<span class="food-allocation-copy-v741">Geplante Chargen · TK-Portion erst nach Auftau-Bestätigung verfügbar</span></div>';
    }
    if(missing>0.0001){
      // A counted, physically present fruit cannot be labelled "not in stock"
      // just because its recipe requires edible grams rather than whole pieces.
      // Gross fruit weights are NOT silently converted into edible grams.
      const info=ingredientStockInfo(item,state?.inventory||[],
        new Map((state?.inventory||[]).map(row=>[String(row.id),row])),
        new Map((state?.inventory||[]).map(row=>[normalizedIngredient(row.name,row.unit),row])));
      const unconverted=(info?.unitMismatch===true
        ?(info.rows||[]).filter(row=>row?.is_active!==false&&Number(row.quantity)>0):[]);
      if(!parts.length&&unconverted.length){
        const units=new Map();
        unconverted.forEach(row=>{
          const unit=String(row.unit||'Stück');
          units.set(unit,(units.get(unit)||0)+Number(row.quantity));
        });
        const physical=[...units].map(([unit,qty])=>fmtQty(qty,unit)).join(' + ');
        html+='<div class="food-ingredient-allocation-line-v712 is-unit-unconverted-v912">'
          +'<span class="food-allocation-arrow-v741" aria-hidden="true">↳</span>'
          +'<span class="food-allocation-copy-v741">Vorrat vorhanden: '+esc(physical)
          +' · benötigte '+esc(fmtQty(missing,item?.unit))
          +' noch nicht in Vorratseinheit umgerechnet bzw. als essbare Menge bestätigt</span>'
          +'</div>';
      }else{
        html+='<div class="food-ingredient-allocation-line-v712 is-missing">'
          +'<span class="food-allocation-arrow-v741" aria-hidden="true">↳</span>'
          +'<span class="food-allocation-copy-v741">Noch nicht im Vorrat vorhanden</span>'
          +'<b>'+esc(fmtQty(missing,item?.unit))+'</b>'
          +'</div>';
      }
    }
    return html+'</div>';
  }

  // Verbrauchsbuchungen sind ein unveraenderlicher Mahlzeitenstand; niemals gegen
  // aktuellen Vorrat oder heutige Lagerorte neu aufloesen.
  function preparedIngredientListMarkup(meal){
    const snapshot=meal?.prepared_sources_snapshot;
    const sources=Array.isArray(snapshot?.sources)
      ?snapshot.sources.filter(row=>row&&Number(row.quantity)>0):[];
    const original=Array.isArray(snapshot?.ingredients)
      ?snapshot.ingredients.map(item=>{
        if(item?.id)return item;
        const matches=(meal?.ingredients||[]).filter(row=>ingredientName(row)===ingredientName(item)&&String(row.unit||'')===String(item.unit||'')&&Number(row.quantity)===Number(item.quantity));
        return matches.length===1?{...item,id:matches[0].id}:item;
      }):(meal?.ingredients||[]);
    const eatenExtras=(meal?.ingredients||[]).filter(row=>row.eaten_only_extra===true);
    if(!sources.length&&!original.length&&!eatenExtras.length)return '';

    const ranking=source=>{
      const names=[source?.name,source?.label].map(familyText).filter(Boolean);
      const index=original.findIndex(item=>{
        const key=familyText(ingredientName(item));
        return key&&names.some(name=>name===key||name.includes(key)||key.includes(name));
      });
      return index<0?9999:index;
    };
    const ordered=sources.map((source,index)=>({source,index}))
      .sort((a,b)=>ranking(a.source)-ranking(b.source)||a.index-b.index)
      .map(entry=>entry.source);

    // V830: Gespeicherte Zutatenliste ist VOLLSTÄNDIG; snapshot.sources
    // enthält nur chargengenau aufgelöste Vorratsanteile und darf die
    // anderen Zutaten (Knusperbrot, Frischkäse, Gewürze) nie verdrängen.
    // V930: A stored product name can differ from the recipe ingredient name
    // (for example "Haferkeks" vs "ja! Hafergebäck"). Match names first;
    // use a UNIQUE snapshot amount+unit only for otherwise unmatched entries.
    // Never consult today's stock or silently guess between equal-sized items.
    const originalItems=original.filter(item=>item?.eaten_only_extra!==true);
    const matchesName=(item,source)=>{
      const name=familyText(ingredientName(item));
      const candidates=[source?.name,source?.label].map(familyText).filter(Boolean);
      return Boolean(name)&&candidates.some(candidate=>candidate===name
        ||candidate.includes(name)||name.includes(candidate));
    };
    const nameReserved=new Set(ordered.filter(source=>originalItems.some(item=>matchesName(item,source))));
    const sameSnapshotAmount=(a,b)=>{
      const x=Number(a?.quantity),y=Number(b?.quantity);
      const ua=String(a?.unit||'').trim().toLocaleLowerCase('de-DE');
      const ub=String(b?.unit||'').trim().toLocaleLowerCase('de-DE');
      return Number.isFinite(x)&&x>0&&Number.isFinite(y)&&y>0&&ua&&ua===ub&&Math.abs(x-y)<0.001;
    };
    const unmatchedItems=originalItems.filter(item=>!ordered.some(source=>matchesName(item,source)));
    const uniqueSnapshotSource=item=>{
      if(!unmatchedItems.includes(item)
        ||unmatchedItems.filter(other=>sameSnapshotAmount(item,other)).length!==1)return null;
      const candidates=ordered.filter(source=>!nameReserved.has(source)&&sameSnapshotAmount(item,source));
      return candidates.length===1?candidates[0]:null;
    };
    const usedSources=new Set();
    const itemRows=original.filter(item=>item?.eaten_only_extra!==true).flatMap(item=>{
      const matches=ordered.filter(source=>matchesName(item,source));
      const fresh=(matches.length?matches:[uniqueSnapshotSource(item)].filter(Boolean))
        .filter(source=>!usedSources.has(source));
      if(fresh.length){
        fresh.forEach(source=>usedSources.add(source));
        return fresh.map(source=>{
          const wasFrozen=source.frozen===true;
          let label=String(source.label||source.name||ingredientName(item)).trim();
          if(wasFrozen)label=label.replace(/\s*[·,-]\s*frisch\s*$/i,'').trim()+' · aufgetaut (TK)';
          const canonical=canonicalIngredientName(item,source);
          const raw=String(source.name||ingredientName(item));
          const oldName=Array.from(raw).map(ch=>'\\^$.*+?()[]{}|'.includes(ch)?'\\'+ch:ch).join('');
          const detail=familyText(label)===familyText(raw)||familyText(label)===familyText(canonical)
            ?'':(/\s·\s/.test(label)?label:label.replace(new RegExp('(?<![\\p{L}\\p{N},-])'+oldName+'(?![\\p{L}\\p{N},-])','giu'),()=>canonical));
          const av=String(item?.name||'').trim().toLowerCase()==='avocado'
            ?/Avocado\s+Nr\.\s*(\d+).*?(\d+)\s*g\s*(?:brutto|Bruttogewicht)/i.exec(String(item.label||'')):null;
          const origin=/\bChile\b/i.test(String(source.label||''))?' · Chile':'';
          const shownName=av?canonical+' · Nr. '+av[1]+origin:canonical;
          const shownAmount=av?av[2]+' g brutto':fmtQty(source.quantity,source.unit);
          return '<li class="food-ingredient-has-allocation-v712"><span>'+esc(shownName)+'</span><b>'+esc(shownAmount)+'</b>'
            +(av||!detail?'':'<div class="food-ingredient-allocation-v712"><div class="food-ingredient-allocation-line-v712 is-single-source-v741">'
            +'<span class="food-allocation-arrow-v741" aria-hidden="true">↳</span>'
            +'<span class="food-allocation-copy-v741">'+esc(detail)+'</span></div></div>')+'</li>';
        });
      }
      const isUnweighed=String(item?.unit||'').toLowerCase()==='nach belieben'&&num(item.quantity)===null;
      return ['<li class="food-ingredient-has-allocation-v712"><span>'+esc(canonicalIngredientName(item))+'</span>'+
        (isUnweighed?'':'<b>'+esc(num(item.quantity)===null?'Menge offen':ingredientQuantityForDisplay(item))+'</b>')+'</li>'];
    });
    const unassigned=ordered.filter(source=>!usedSources.has(source))
      .map(source=>'<li><span>'+esc(canonicalIngredientName({name:source.name||source.label||'Vorratszutat',label:source.label,inventory_id:source.inventory_id},source))+
        '</span><b>'+esc(fmtQty(source.quantity,source.unit))+'</b></li>');
    const rows=[...itemRows,...unassigned];
    const extraMarkup=eatenExtras.length
      ?'<div class="food-recipe-detail-block-v572 food-meal-eaten-extras-v809"><strong>Zusätzlich an diesem Tag gegessen (nicht Teil des Meal Prep)</strong><ul>'
        +eatenExtras.map(item=>'<li><span>'+esc(canonicalIngredientName(item))+'</span><b>'+esc(fmtQty(item.quantity,item.unit))+'</b></li>').join('')
        +'</ul></div>'
      :'';
    return '<div class="food-recipe-detail-block-v572 food-prepared-ingredients-v761">'
      +'<strong>Zubereitet mit</strong><ul>'+rows.join('')+'</ul>'
      +'</div>'+extraMarkup;
  }

  // A missing product link is visible, never silently hidden. Historical
  // records must not be retroactively attributed to today's stock.
  function missingIngredientSourceMarkup(item,historical=false){
    const name=ingredientName(item);
    const isWater=/^(wasser|leitungswasser)$/i.test(name);
    if(isWater||seasoningByTaste(item)||String(item?.unit||'').toLowerCase()==='nach belieben')return '';
    let label='';
    if(isWater){
      label='Leitungswasser · keine Handelscharge';
    }else if(historical){
      label='Produkt/Charge zum Zubereitungszeitpunkt nicht dokumentiert';
    }else if(!sourceIsReal('inventory')){
      label='Produkt-/Chargenprüfung derzeit nicht verfügbar';
    }else{
      const rows=(state?.inventory||[]).filter(row=>row.is_active!==false);
      const stock=item?.inventory_id
        ?rows.find(row=>String(row.id)===String(item.inventory_id))
        :null;
      const exact=stock||rows.find(row=>normalizedIngredient(row.name,row.unit)===normalizedIngredient(name,item.unit));
      const familyMatches=exact?[]:rows.filter(row=>row.family_name&&familyNeedMatch(name,row.family_name));
      const unique=exact||(familyMatches.length===1?familyMatches[0]:null);
      label=unique
        ?familyAllocationProductLabel(unique)+' · aktuell keine verfügbare Chargenzuordnung'
        :'Produktstamm/Charge nicht eindeutig zugeordnet';
    }
    return '<div class="food-ingredient-allocation-v712"><div class="food-ingredient-allocation-line-v712 is-missing">'
      +'<span class="food-allocation-arrow-v741" aria-hidden="true">↳</span>'
      +'<span class="food-allocation-copy-v741">'+esc(label)+'</span></div></div>';
  }

  function ingredientListMarkup(items,allocationMap=null,prepMealId=null){
    const isSpice=item=>seasoningByTaste(item)||String(item?.unit||'').toLowerCase()==='nach belieben';
    const ordered=[...items.filter(item=>!isSpice(item)),...items.filter(isSpice)];
    return '<ul>'+ordered.map(item=>{
      const q=num(item.quantity);
      const isTapWater=/^(wasser|leitungswasser)$/i.test(ingredientName(item));
      const isOptionalSeasoning=seasoningByTaste(item)||String(item?.unit||'').toLowerCase()==='nach belieben';
      const allocation=isTapWater||isOptionalSeasoning?null:((item?.id&&allocationMap?.get?.(String(item.id)))||manualAllocationForItem(item)||familyAllocationForItem(item)||specificAllocationForItem(item));
      const allocationHtml=isTapWater||isOptionalSeasoning?'':(allocationMarkup(allocation,item)||missingIngredientSourceMarkup(item));
      const editable=editableAllocationContext(item);
      const canRemove=Boolean(editable);
      const quantityHtml=isOptionalSeasoning
        ?''
        :q===null||Number.isNaN(q)
        ?''
        :'<b class="'+(allocationHtml?'food-ingredient-total-v741':'')+'">'+esc(ingredientQuantityForDisplay(item))+'</b>';
      const removeHtml=canRemove
        ?'<button type="button" class="food-ingredient-remove-v751" data-food-remove-meal-ingredient="'+esc(item.id)+'" aria-label="'+esc(canonicalIngredientName(item))+' nur aus dieser Mahlzeit entfernen" title="Nur aus dieser Mahlzeit entfernen">×</button>'
        :'';
      // Presentation-only piece detail: keep the canonical name "Avocado" for
      // nutrition, family matching and stock booking. The per-piece label may
      // carry the actual whole-fruit weight, which must be visible in the UI.
      const avocadoLabel=String(item?.label||'');
      const avocadoMatch=/\bAvocado\s+Nr\.\s*(\d+)\b.*?\b(\d+(?:[.,]\d+)?)\s*g\s*(?:brutto|Bruttogewicht)/i.exec(avocadoLabel);
      const displayName=String(item?.name||'').trim().toLowerCase()==='avocado'&&avocadoMatch
        ?'Avocado Nr. '+avocadoMatch[1]+' · '+avocadoMatch[2]+' g brutto'
        :canonicalIngredientName(item);
      const paprikaDetailHtml=/paprika/i.test(String(item?.name||''))
        &&String(item?.unit||'').trim().toLocaleLowerCase('de-DE')==='stück'
        &&String(item?.label||'').trim()
        ?'<small style="display:block;margin-top:3px;font-size:10px;line-height:1.45;color:#617764;">'+esc(String(item.label).trim())+'</small>'
        :'';
      const canCheck=Boolean(prepMealId&&item.id&&sourceIsReal('prepChecks'));
      const isChecked=canCheck&&prepDoneSet.has(String(item.id));
      const checkButton=canCheck
        ?'<button type="button" class="food-prep-check-v915" data-food-prep-check="'+esc(item.id)+'" data-food-prep-meal="'+esc(prepMealId)+'" aria-pressed="'+isChecked+'" aria-label="'+esc(displayName)+(isChecked?' bereits verwendet':' als verwendet markieren')+'" title="Nur Zubereitungsfortschritt, kein Vorratsabzug">'+(isChecked?'✓':'○')+'</button>'
        :'';
      return '<li data-food-ingredient-id="'+esc(item.id||'')+'" class="'+(allocationHtml?'food-ingredient-has-allocation-v712 ':'')+(canRemove?'has-remove-v751 ':'')+(canCheck?'food-prep-track-v915 ':'')+(isChecked?'food-prep-checked-v915':'')+'"><span>'+esc(displayName)+paprikaDetailHtml+'</span>'+checkButton+
        quantityHtml+
        removeHtml+
        allocationHtml+'</li>';
    }).join('')+'</ul>';
  }

  function splitMealIngredients(recipe,items){
    const recipeItems=recipe?.food_recipe_ingredients||recipe?.ingredients||[];
    const remaining=new Map();
    const key=item=>normalizedIngredient(ingredientName(item),item?.unit)+'|'+String(item?.unit||'').trim().toLocaleLowerCase('de-DE');
    recipeItems.forEach(item=>remaining.set(key(item),(remaining.get(key(item))||0)+1));
    const prep=[];
    const fresh=[];
    (items||[]).forEach(item=>{
      const itemKey=key(item);
      const left=remaining.get(itemKey)||0;
      if(left>0){
        prep.push(item);
        remaining.set(itemKey,left-1);
      }else{
        fresh.push(item);
      }
    });
    return {prep,fresh};
  }

  // Stable meal ingredient UUIDs are cooking positions. Never use array indices:
  // reordering and adding/removing a row must not retarget a cooking instruction.
  // Legacy recipe text is bound only when the old name is unambiguous. A real
  // substitution remains a draft until its method and cooking time are reviewed.
  function cookingNameKey(item){
    const raw=ingredientName(item).toLocaleLowerCase('de-DE').trim();
    const aliases={
      'sushi-reis':'sushireis',
      'tomatenketchup':'ketchup',
      'toastbrot, weiß':'toastbrot',
      'mais-tortillas':'mais tortillas',
      'esn isoclear whey protein isolate cactus fruit':'esn isoclear whey protein isolate'
    };
    return aliases[raw]||raw;
  }
  function cookingUnitKey(item){
    return String(item?.unit||'').trim().toLocaleLowerCase('de-DE');
  }
  function cookingPositionKey(item){
    return cookingNameKey(item)+'\u0000'+cookingUnitKey(item);
  }
  function sameIngredientComposition(a,b){
    const keys=items=>(items||[]).map(cookingPositionKey).sort();
    return JSON.stringify(keys(a))===JSON.stringify(keys(b));
  }
  function storedCookingSteps(override){
    if(Array.isArray(override))return override.filter(step=>typeof step==='string').flatMap(step=>recipeInstructions({instructions:step}));
    return typeof override?.text==='string'?recipeInstructions({instructions:override.text}):[];
  }
  function cookingPositionPlan(steps,baseItems,items,stableSnapshot=false){
    const before=Array.isArray(baseItems)?baseItems:[];
    const after=Array.isArray(items)?items:[];
    const id=item=>String(item?.id||'');
    const uniqueIds=rows=>rows.every(item=>id(item))&&new Set(rows.map(id)).size===rows.length;
    const stable=stableSnapshot&&uniqueIds(before)&&uniqueIds(after);
    const byId=new Map(after.map(item=>[id(item),item]));
    const pairs=[];
    for(const old of before){
      // A template has different IDs from its planned meal; only fall back to
      // unique culinary names in legacy templates, never to positional guesses.
      const key=cookingPositionKey(old);
      const matching=stable?[byId.get(id(old))].filter(Boolean):after.filter(item=>cookingPositionKey(item)===key);
      if(matching.length===1&&(stable||before.filter(item=>cookingPositionKey(item)===key).length===1)){
        pairs.push({old,current:matching[0]});
      }
    }
    const pending=stable
      ?pairs.length!==before.length||pairs.length!==after.length||pairs.some(pair=>cookingPositionKey(pair.old)!==cookingPositionKey(pair.current))
      :!sameIngredientComposition(before,after);
    // Quantity rules only bind a unique old name/unit. No ambiguity or unit
    // conversion is silently resolved. Render replacements simultaneously.
    const normalized=item=>ingredientName(item).toLocaleLowerCase('de-DE');
    const uniquePairs=pairs.filter(pair=>before.filter(item=>normalized(item)===normalized(pair.old)).length===1);
    const sameUnits=uniquePairs.filter(pair=>cookingUnitKey(pair.old)===cookingUnitKey(pair.current));
    const adjusted=recipeInstructionAmounts(steps,sameUnits.map(pair=>pair.old),sameUnits.map(pair=>({...pair.current,name:ingredientName(pair.old)})));
    const references=new Map(uniquePairs.filter(pair=>normalized(pair.old)!==normalized(pair.current))
      .map(pair=>[normalized(pair.old),pair]));
    const escapeRegExp=value=>Array.from(String(value)).map(ch=>'\\^$.*+?()[]{}|'.includes(ch)?'\\'+ch:ch).join('');
    const names=[...references.keys()].filter(Boolean).sort((a,b)=>b.length-a.length);
    const pattern=names.length?new RegExp('(?<![\\p{L}\\p{N},-])(?:'+names.map(escapeRegExp).join('|')+')(?![\\p{L}\\p{N},-])','giu'):null;
    const draft=adjusted.map(step=>pattern?String(step).replace(pattern,match=>{
      const pair=references.get(match.toLocaleLowerCase('de-DE'));
      return pair?ingredientName(pair.current):match;
    }):String(step));
    return {pending,steps:pending?[]:draft,draft};
  }
  function mealCookingPlan(recipe,items,override){
    const saved=storedCookingSteps(override);
    // The snapshot is authored text plus stable ingredient references, not an
    // independent recipe. Keep the text as a marked draft if review is needed.
    const snapshot=Array.isArray(override?.ingredients)?override.ingredients:null;
    const base=saved.length
      ?{steps:saved,items:snapshot||items}
      :{steps:spiceInstructionsByTaste(recipeInstructions(recipe)),items:recipe.food_recipe_ingredients||recipe.ingredients||[]};
    return cookingPositionPlan(base.steps,base.items,items,Boolean(saved.length&&snapshot));
  }
  function cookingReviewMarkup(plan){
    return '<p role="status">Zutaten geändert: Zubereitungsentwurf prüfen. Noch nicht freigegeben.</p>'+
      (plan.draft?.length?'<div aria-label="Nicht freigegebener Zubereitungsentwurf"><strong>Entwurf (nicht als fertige Anleitung verwenden)</strong><ol>'+plan.draft.map(step=>'<li>'+esc(step)+'</li>').join('')+'</ol></div>':'');
  }
  function standaloneCookingMarkup(meal){
    const saved=storedCookingSteps(meal.cooking_instructions_override);
    const snapshot=meal.cooking_instructions_override?.ingredients;
    const items=meal.ingredients||[];
    const plan=normalizedStatus(meal.status)==='planned'&&Array.isArray(snapshot)
      ?cookingPositionPlan(saved,snapshot,items,true):null;
    const steps=plan?plan.steps:Array.isArray(snapshot)?recipeInstructionAmounts(saved,snapshot,items):saved;
    if(!steps.length&&!plan?.pending)return '';
    return '<div class="food-recipe-detail-block-v572"><strong>Zubereitung</strong>'+
      (plan?.pending?cookingReviewMarkup(plan):
        '<ol>'+canonicalInstructionText(steps,items).map(step=>'<li>'+esc(step)+'</li>').join('')+'</ol>')+'</div>';
  }
  function recipePresentation(recipe,expanded,itemsOverride=null,servingsOverride=null,ingredientGroups=null,allocationMap=null,preparedMeal=null,showStoredNutrition=true,prepMealId=null,cookingOverride=null){
    const items=itemsOverride||(recipe.food_recipe_ingredients||recipe.ingredients||[]);
    const servings=Math.max(1,Number(servingsOverride??recipe.servings)||1);
    const baseSteps=preparedMeal?recipeInstructions(recipe):spiceInstructionsByTaste(recipeInstructions(recipe));
    const plan=itemsOverride&&!preparedMeal?mealCookingPlan(recipe,items,cookingOverride):null;
    const savedSteps=storedCookingSteps(cookingOverride);
    const currentSteps=plan?plan.steps:(preparedMeal&&savedSteps.length?savedSteps:baseSteps);
    const instructions=canonicalInstructionText(currentSteps,items);
    // Stored recipe kcal are a historical catalog estimate. Meal cards use
    // the current ingredient quantities/products from food-nutrition-v711.js.
    // Avoid flashing outdated kcal before that authoritative calculation runs.
    const nutrition=showStoredNutrition?[
      num(recipe.calories_kcal_per_serving)!==null?Math.round(Number(recipe.calories_kcal_per_serving))+' kcal':null,
      num(recipe.protein_g_per_serving)!==null?fmtQty(recipe.protein_g_per_serving,'g')+' Protein':null
    ].filter(Boolean).join(' · '):'';
    const ingredientBlocks=preparedMeal?preparedIngredientListMarkup(preparedMeal):'<div class="food-recipe-detail-block-v572"><strong>Zutaten für '+esc(portionLabel(servings))+'</strong>'+ingredientListMarkup(items,allocationMap,prepMealId)+'</div>';
    const details=expanded
      ?'<div class="food-recipe-details-v572">'+ingredientBlocks+'<div class="food-recipe-detail-block-v572"><strong>Zubereitung</strong>'+(plan?.pending?cookingReviewMarkup(plan):instructions.length?'<ol>'+instructions.map(step=>'<li>'+esc(step)+'</li>').join('')+'</ol>':'<p>Noch keine Zubereitung hinterlegt.</p>')+'</div>'+(recipe.description?'<p class="food-recipe-note-v572">'+esc(recipe.description)+'</p>':'')+'</div>'
      :'';
    const meta=[portionLabel(servings),recipe.prep_minutes?recipe.prep_minutes+' Min.':null,nutrition||null].filter(Boolean).join(' · ');
    return {details,meta};
  }

  const normalizedRecipeRating=value=>{
    const rating=Number(value);
    return Number.isInteger(rating)&&rating>=1&&rating<=5?rating:null;
  };

  function recipeRatingControl(recipe,kind='recipe'){
    const rating=normalizedRecipeRating(recipe?.rating);
    const id=String(recipe?.id||'');
    const targetAttribute=kind==='meal'?'data-food-rate-meal':'data-food-rate-recipe';
    const stars=[1,2,3,4,5].map(value=>{
      const active=rating!==null&&value<=rating;
      const pressed=rating===value;
      const label=value===1?'1 Stern':value+' Sterne';
      return '<button type="button" class="'+(active?'is-active':'')+'" '+targetAttribute+'="'+esc(id)+'" data-food-rating="'+value+'" aria-label="'+label+'" aria-pressed="'+pressed+'" title="'+label+'">★</button>';
    }).join('');
    const status=rating===null?'Unbewertet':rating+' von 5 Sternen';
    return '<div class="food-recipe-rating-v636" role="group" aria-label="Bewertung für '+esc(displayRecipeTitle(recipe?.title)||(kind==='meal'?'Mahlzeit':'Rezept'))+'"><span>'+esc(status)+'</span><div class="food-recipe-stars-v636">'+stars+'</div></div>';
  }

  function ratingNoteControl(entry,kind='recipe'){
    const note=String(entry?.rating_note||'');
    const target=kind==='meal'?'meal':'recipe';
    const title=note?'Anmerkung zur Planung · vorhanden':'Anmerkung zur Planung hinzufügen';
    const noteKey=target+':'+String(entry?.id||'');
    return '<details class="food-rating-note-v887" data-food-rating-note-details'+
      (expandedRatingNotes.has(noteKey)?' open':'')+'>'+
      '<summary>'+esc(title)+'</summary>'+
      '<form data-food-rating-note-form data-food-note-kind="'+target+'" data-food-note-id="'+esc(entry?.id||'')+'">'+
        '<label>Was soll beim nächsten Mal anders sein?'+
          '<textarea name="rating_note" rows="3" maxlength="2000" placeholder="z. B. weniger Joghurt, mehr Gemüse, Sauce kräftiger würzen …">'+esc(note)+'</textarea>'+
        '</label>'+
        '<button type="submit" class="food-action-v544 compact">Anmerkung speichern</button>'+
      '</form></details>';
  }

  async function saveRatingNote(kind,id,note){
    const isMeal=kind==='meal';
    const key=isMeal?'meals':'recipes';
    if(!sourceIsReal(key))throw new Error('Die Daten sind gerade nicht sicher synchronisiert. Bitte erneut laden.');
    const entry=(state?.[key]||[]).find(item=>String(item.id)===String(id));
    if(!entry)throw new Error('Eintrag nicht gefunden.');
    const value=String(note||'').trim();
    if(value.length>2000)throw new Error('Bitte höchstens 2.000 Zeichen verwenden.');
    const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
    const result=await withTimeout(
      supabase.from(isMeal?'food_meals':'food_recipes')
        .update({rating_note:value||null}).eq('id',id).select('id,rating_note').single(),
      'Anmerkung speichern',8000
    );
    if(result?.error)throw result.error;
    entry.rating_note=result.data?.rating_note??null;
    sourceState[key]='cloud';
    renderState();
  }

  async function setRecipeRating(recipeId,value){
    if(!sourceIsReal('recipes'))throw new Error('Die Rezeptdaten sind gerade nicht sicher mit der Cloud synchronisiert. Bitte zuerst „Erneut laden“ verwenden.');
    const recipe=(state?.recipes||[]).find(item=>String(item.id)===String(recipeId));
    if(!recipe)throw new Error('Rezept nicht gefunden.');
    const requested=value===null?null:normalizedRecipeRating(value);
    if(value!==null&&requested===null)throw new Error('Die Bewertung muss zwischen 1 und 5 Sternen liegen.');
    const current=normalizedRecipeRating(recipe.rating);
    const next=requested!==null&&current===requested?null:requested;
    const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
    const result=await withTimeout(
      supabase.from('food_recipes')
        .update({rating:next,rating_updated_at:next===null?null:new Date().toISOString()})
        .eq('id',recipeId)
        .select('id,rating,rating_updated_at')
        .single(),
      'Rezeptbewertung speichern',
      8000
    );
    if(result?.error)throw result.error;
    recipe.rating=result.data?.rating??null;
    recipe.rating_updated_at=result.data?.rating_updated_at??null;
    sourceState.recipes='cloud';
    renderState();
    return result.data;
  }

  async function setMealRating(mealId,value){
    if(!sourceIsReal('meals'))throw new Error('Die Mahlzeiten sind noch nicht sicher mit der Cloud synchronisiert. Bitte „Erneut laden“ verwenden.');
    const meal=(state?.meals||[]).find(item=>String(item.id)===String(mealId));
    if(!meal)throw new Error('Mahlzeit nicht gefunden.');
    if(normalizedStatus(meal.status)==='skipped')throw new Error('Nicht gegessene Mahlzeiten können nicht bewertet werden.');
    const requested=normalizedRecipeRating(value);
    if(requested===null)throw new Error('Die Bewertung muss zwischen 1 und 5 Sternen liegen.');
    const current=normalizedRecipeRating(meal.rating);
    const next=requested===current?null:requested;
    const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
    const result=await withTimeout(
      supabase.from('food_meals')
        .update({rating:next,rating_updated_at:next===null?null:new Date().toISOString()})
        .eq('id',mealId)
        .select('id,rating,rating_updated_at')
        .single(),
      'Mahlzeitenbewertung speichern',8000
    );
    if(result?.error)throw result.error;
    meal.rating=result.data?.rating??null;
    meal.rating_updated_at=result.data?.rating_updated_at??null;
    sourceState.meals='cloud';
    renderState();
    return result.data;
  }

  function mealPrepSource(meal){
    if(!meal?.source_meal_id)return null;
    return (state?.meals||[]).find(item=>String(item.id)===String(meal.source_meal_id))||null;
  }

  function mealPrepSourceLabel(meal){
    const source=mealPrepSource(meal);
    if(!source?.meal_date)return '';
    const weekday=new Intl.DateTimeFormat('de-DE',{weekday:'long',timeZone:'Europe/Berlin'}).format(new Date(source.meal_date+'T12:00:00'));
    const suffix=source.meal_type==='dinner'?'abend':source.meal_type==='lunch'?'mittag':source.meal_type==='breakfast'?'morgen':'';
    return weekday+suffix;
  }

  function noteSentences(note){
    return String(note||'').trim().split(/[.!?]+(?:\s+|$)|\n+/).map(part=>part.trim()).filter(Boolean);
  }

  // V808: Decide storage from real follow-up dates and physical TK confirmation.
  // Words like "nicht einfrieren" in notes must NEVER trigger a freeze order.
  function mealPrepStorageAdvice(meal){
    if(!meal?.id||meal.source_meal_id||meal.leftover_id)return null;
    const leftovers=Math.max(0,Number(meal.prepared_servings||0)-Number(meal.eaten_servings||0));
    if(leftovers<=0)return null;
    const date=String(meal.meal_date||'');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
    const start=Date.parse(date+'T12:00:00Z');
    if(!Number.isFinite(start))return null;
    const planned=(state?.meals||[])
      .filter(row=>String(row.source_meal_id||'')===String(meal.id))
      .filter(row=>['planned','completed'].includes(normalizedStatus(row.status)))
      .map(row=>{
        const when=Date.parse(String(row.meal_date||'')+'T12:00:00Z');
        const days=Math.round((when-start)/86400000);
        const storedFrozen=(state?.mealPrepFreezer||[]).some(part=>
          String(part.meal_id||'')===String(row.id)&&
          ['frozen','thawing','thawed'].includes(String(part.status||'')));
        return {row,days,storedFrozen};
      })
      .filter(x=>Number.isFinite(x.days)&&x.days>=0)
      .sort((a,b)=>a.days-b.days);
    const soon=planned.filter(x=>x.days<=2&&!x.storedFrozen);
    const later=planned.filter(x=>x.days>2&&!x.storedFrozen);
    const frozen=planned.filter(x=>x.storedFrozen);
    const assigned=planned.reduce((n,x)=>n+Number(x.row.eaten_servings||1),0);
    const free=Math.max(0,leftovers-assigned);
    const notes=[];
    if(soon.length){
      const dates=[...new Set(soon.map(x=>String(x.row.meal_date)))];
      notes.push('Für '+dates.map(fmtDate).join(' und ')+': nach dem Kochen zügig abkühlen lassen, abgedeckt in den Kühlschrank stellen und beim Essen gründlich erhitzen. Nicht einfrieren.');
    }
    if(later.length){
      const dates=[...new Set(later.map(x=>String(x.row.meal_date)))];
      notes.push('Für '+dates.map(fmtDate).join(' und ')+': längere Lagerung nötig. Nach dem Abkühlen einfrieren, wenn die Portion wirklich in den Tiefkühler kommt. Erst dann als TK bestätigen.');
    }
    if(frozen.length)notes.push('Als tatsächlich eingefroren bestätigte Portionen behalten ihren TK-Status.');
    if(free>0)notes.push('Für '+portionLabel(free)+' ohne Folgetermin die Lagerung festlegen. Nicht automatisch einfrieren.');
    return notes.length?{
      title:soon.length&&!later.length&&!free?'🥗 Kühlschrank · Meal Prep':'🍱 Meal-Prep-Lagerung',
      text:notes.join(' ')
    }:null;
  }

  function visibleMealNote(note,{suppressGenericMealPrep=false,completed=false}={}){
    // Ein alter Auftau-Auftrag ist nach dem Verbrauch kein Mahlzeitenkommentar.
    if(completed&&/^\s*Auftauen\s*:/i.test(String(note||'')))return '';
    if(String(note||'').includes('Avocado-Einzelstück Nr. 2'))return '';
    const parts=noteSentences(note)
      .filter(part=>!/einfrier/i.test(part)&&(!completed||!/auftau/i.test(part)))
      .map(part=>part.replace(/^Meal Prep:\s*/i,'').trim())
      .filter(Boolean);
    const text=parts.join(' ');
    if(suppressGenericMealPrep&&/^Meal Prep vom .+bereits zubereitet\.?$/i.test(String(note||'').trim()))return '';
    return text;
  }

  function mealPrepStorageMarkup(meal){
    const advice=mealPrepStorageAdvice(meal);
    return advice?'<div class="food-freeze-hint-v664"><div><strong>'+esc(advice.title)+'</strong><small>'+esc(advice.text)+'</small></div></div>':'';
  }

  function plannedThawTasks(){
    if(plannedThawCacheState===state&&plannedThawCache)return plannedThawCache;

    const today=todayIso();
    const meals=[...(state?.meals||[])]
      .filter(meal=>
        normalizedStatus(meal.status)==='planned'&&
        !meal.inventory_booked_at&&
        String(meal.meal_date||'')>=today
      )
      .sort((a,b)=>String(a.meal_date||'').localeCompare(String(b.meal_date||''))||Number(a.sort_order||0)-Number(b.sort_order||0));
    const allocationMaps=plannedFamilyAllocationMaps();
    const tasks=[];

    for(const target of meals){
      const map=allocationMaps.get(String(target.id||''))||new Map();
      for(const item of (target.ingredients||[])){
        // TK-Zwiebeln und TK-Paprika werden direkt aus dem Frost gegart;
        // für sie niemals eine Kühlschrank-Auftau-Erinnerung erzeugen.
        if(/(?:zwiebel|paprika)/i.test(ingredientName(item)))continue;
        const allocation=item?.id?map.get(String(item.id)):null;
        const frozen=(allocation?.allocations||[]).filter(part=>part.frozen===true);
        const linkedParts=(state?.freezer||[]).filter(portion=>
          String(portion.meal_ingredient_id||'')===String(item.id||'') &&
          ['frozen','thawing','thawed'].includes(String(portion.status||'')) &&
          (state?.lots||[]).some(lot=>String(lot.id)===String(portion.frozen_lot_id)));
        const linkedTotal=linkedParts.reduce((sum,p)=>sum+Math.max(0,Number(p.quantity)||0),0);
        if(!frozen.length&&!linkedParts.length)continue;
        const quantity=linkedParts.length?linkedTotal:
          frozen.reduce((sum,part)=>sum+(Number(part.quantity)||0),0);
        if(quantity<=0)continue;
        const missingQuantity=linkedParts.length
          ?Math.max(0,(Number(item.quantity)||0)-linkedTotal):quantity;
        const candidateParts=new Map();
        if(!linkedParts.length){
          for(const part of frozen){
            const lotId=String(part.lotId||'');
            if(lotId&&Number(part.quantity)>0)candidateParts.set(lotId,(candidateParts.get(lotId)||0)+Number(part.quantity));
          }
        }
        const candidateDetails=candidateParts.size>1&&Math.abs([...candidateParts.values()].reduce((sum,n)=>sum+n,0)-quantity)<.000001
          ?'Aus dem TK-Vorrat: '+[...candidateParts.values()].map(q=>fmtQty(q,item.unit)).join(' + ')+' · noch nicht zugeordnet'
          :null;
        const portionDetails=linkedParts.length
          ?linkedParts.map(p=>fmtQty(Number(p.quantity),item.unit)+' '+
             (p.status==='thawed'?'aufgetaut':p.status==='thawing'?'Auftauen läuft':'noch eingefroren')).join(' · ')
             +(missingQuantity>0.000001?' · '+fmtQty(missingQuantity,item.unit)+' noch nicht zugeordnet':'')
          :candidateDetails;
        const planDifference=linkedParts.length&&linkedParts.every(p=>p.status!=='frozen')
          ?Math.max(0,(Number(item.quantity)||0)-linkedTotal):0;
        const first=linkedParts[0]||null;
        const anyThawing=linkedParts.some(p=>p.status==='thawing');
        const allThawed=linkedParts.length>0&&missingQuantity<=0.000001&&linkedParts.every(p=>p.status==='thawed');
        const noExactStart=linkedParts.length>1;
        tasks.push({
          targetMealId:String(target.id||''),
          ingredientId:String(item.id||''),
          targetDate:String(target.meal_date||''),
          dueDate:String(target.meal_date||'')===today?today:plusDays(String(target.meal_date||''),-1),
          targetType:target.meal_type,
          targetTitle:target.title||'Mahlzeit',
          ingredient:ingredientName(item),
          quantity,
          unit:item.unit,
          portionDetails,
          planDifference,
          missingQuantity,
          linkedQuantity:linkedTotal,
          thawStartedAt:noExactStart?null:(first?.thaw_started_at||(!linkedParts.length?item.thaw_started_at:null)),
          thawingConfirmed:anyThawing,
          thawedAt:allThawed?(first?.thawed_at||true):null,
          freezerPortionId:first?.id||null
        });
      }
    }

    plannedThawCacheState=state;
    plannedThawCache=tasks;
    return tasks;
  }

  // V918: Preparatory reminders from explicit recipe/meal instructions.
  // An optional marinade is a suggestion, never a false safety requirement.
  function plannedAheadPrepTasks(){
    const result=[],today=todayIso();
    const timing=step=>/über\s*nacht|am\s+vortag|am\s+vorabend|am\s+abend\s+davor|(?:mindestens|ca\.|rund)\s*(?:[2-9]|1\d|2\d)\s*stunden/i.test(step);
    const subject=(step,pattern)=>{const m=step.match(pattern);return m?m[0][0].toLocaleUpperCase('de-DE')+m[0].slice(1):'';};
    for(const meal of state?.meals||[]){
      if(normalizedStatus(meal.status)!=='planned'||meal.inventory_booked_at||
        !/^\d{4}-\d{2}-\d{2}$/.test(String(meal.meal_date||''))||
        meal.meal_date<today||meal.source_meal_id||meal.leftover_id||/^meal prep:/i.test(meal.title||''))continue;
      const recipe=(state?.recipes||[]).find(r=>String(r.id)===String(meal.recipe_id||''));
      const override=meal.cooking_instructions_override;
      const directions=Array.isArray(override)?override.join('\n'):
        typeof override?.text==='string'?override.text:String(recipe?.instructions||'');
      const title=String(meal.title||recipe?.title||'Mahlzeit');
      const tasks=[];
      for(const line of (directions+'\n'+String(meal.note||'')).split(/\n+/)){
        const early=timing(line);
        const when=early?'heute':'morgen vor der Zubereitung';
        if(/marinier|marinade|einlegen|durchziehen/i.test(line)){
          const food=subject(line,/(?:Hähnchenbrustfilet|Putenbrustfilet|Hähnchen|Pute|Rindfleisch|Schweinefleisch|Fleisch|Tofu|Lachs|Fisch|Gemüse)/i)
            ||subject(title,/(?:Hähnchen|Pute|Rindfleisch|Schweinefleisch|Tofu|Lachs|Fisch|Gemüse)/i);
          if(food)tasks.push(food+' marinieren ('+when+')');
          else if(/marinade/i.test(line))tasks.push('Marinade anrühren ('+when+')');
        }
        if(/einweich|quell(?:en|zeit)|trockenbohnen|trockenlinsen|kichererbsen\s+getrocknet/i.test(line)){
          const food=subject(line,/(?:Haferflocken|Couscous|Glasnudeln|Reisnudeln|Bulgur|Quinoa|Kichererbsen|(?:Trocken)?bohnen|(?:Trocken)?linsen|Reis|Chiasamen|Leinsamen)/i);
          if(food){
            if(/haferflocken/i.test(food)&&/quell/i.test(line))
              tasks.push('Haferflocken-Teig '+(/kurz/i.test(line)?'kurz ':'')+'quellen lassen ('+(early?'heute':'morgen vor dem Ausbacken')+')');
            else if(/glasnudeln|reisnudeln/i.test(food)&&/einweich/i.test(line)&&/oder garen/i.test(line))
              tasks.push(food+' nach Packungsanleitung einweichen oder garen ('+when+')');
            else tasks.push(food+(/einweich|trockenbohnen|trockenlinsen/i.test(line)?' einweichen':' quellen lassen')+' ('+when+')');
          }
        }
        if(/vorteig|teigruhe|gehen\s+lassen|ruhen\s+lassen|kalte\s+gare/i.test(line)&&
          /teig|hefe|pizza|brot|brötchen/i.test(line+' '+title)){
          const food=/pizza/i.test(title+' '+line)?'Pizzateig':/vorteig/i.test(line)?'Vorteig':/hefe/i.test(line)?'Hefeteig':'Teig';
          const action=/gehen\s+lassen|hefe|kalte\s+gare/i.test(line)?'kneten und gehen lassen':'vorbereiten und ruhen lassen';
          tasks.push(food+' '+action+' ('+(early?'heute':'morgen vor dem Backen')+')');
        }
      }
      if(!tasks.length)continue;
      result.push({mealId:String(meal.id),dueDate:plusDays(meal.meal_date,-1),
        mealDate:meal.meal_date,title,tasks:[...new Set(tasks)]});
    }
    return result;
  }

  function prepAheadAlertMarkup(){
    const today=todayIso();
    const tasks=plannedAheadPrepTasks().filter(t=>t.dueDate===today);
    if(!tasks.length)return '';
    return '<details class="food-prep-ahead-v918">'+
      '<summary>🧂 Für morgen vorbereiten · '+tasks.length+' '+(tasks.length===1?'Gericht':'Gerichte')+' · Details öffnen</summary>'+
      '<ul>'+tasks.map(t=>'<li><strong>'+esc(t.title)+'</strong><span>'+esc(t.tasks.join(' · '))+
        '</span><small>Für '+esc(fmtDate(t.mealDate))+'</small></li>').join('')+'</ul>'+
      '</details>';
  }

  function thawReminderMarkupForMeal(){
    return '';
  }

  function thawTodayAlertsMarkup(){
    const today=todayIso();
    const tomorrow=plusDays(today,1);
    const hour=new Date().getHours();
    const tasks=plannedThawTasks().filter(task=>task.dueDate===today);
    if(!tasks.length)return '';

    const timing=task=>{
      if(task.linkedQuantity>0&&task.missingQuantity>0.000001)return 'Teilweise zugeordnet · weiteres TK-Teilstück fehlt';
      if(task.thawedAt)return 'Aufgetaut · im Vorrat bestätigt';
      if(task.thawingConfirmed&&!task.thawStartedAt)return 'Auftauen läuft · Startzeit nicht erfasst';
      if(task.thawStartedAt){
        const date=new Date(task.thawStartedAt);
        const time=Number.isNaN(date.getTime())?'':new Intl.DateTimeFormat('de-DE',{
          day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'
        }).format(date);
        return time?'Auftauen läuft · seit '+time:'Auftauen läuft · Startzeit unbekannt';
      }
      if(task.targetDate===today){
        if(task.targetType==='dinner'){
          if(hour<11)return 'Heute Vormittag in den Kühlschrank legen';
          if(hour<14)return 'Jetzt in den Kühlschrank legen · spätestens mittags';
          return 'Jetzt in den Kühlschrank legen';
        }
        return 'Jetzt in den Kühlschrank legen';
      }
      if(task.targetDate===tomorrow){
        return task.targetType==='dinner'
          ?'Heute Abend in den Kühlschrank legen · spätestens morgen früh'
          :'Heute Abend in den Kühlschrank legen';
      }
      return 'Heute Abend in den Kühlschrank legen';
    };

    const targetLabel=task=>{
      const meal=MEAL_LABELS[task.targetType]||task.targetType||'Mahlzeit';
      if(task.targetDate===today)return 'heute · '+meal;
      if(task.targetDate===tomorrow)return 'morgen · '+meal;
      return fmtDate(task.targetDate)+' · '+meal;
    };

    const rows=tasks.map(task=>{
      const thawed=Boolean(task.thawedAt);
      const thawing=Boolean(task.thawStartedAt||task.thawingConfirmed);
      const action=thawed?'none':todayThawUndoAction(task)?'undo':thawing?'none':'start';
      const title=action==='undo'?'Auftauen rückgängig machen':action==='start'?'Auftauen starten':thawed?'Aufgetaut':'Auftauen läuft';
      return '<div class="food-thaw-entry-v739 '+(thawed?'is-thawing-v739':thawing?'is-thawing-v739':'is-frozen-v739')+'">'
        +'<div class="food-thaw-copy-v739"><b>'+esc(timing(task))+'</b><span>'+esc(fmtQty(task.quantity,task.unit)+' '+task.ingredient+' · für '+targetLabel(task)+' „'+task.targetTitle+'“')+'</span>'
        +(task.portionDetails?'<small>'+esc(task.portionDetails)+'</small>':'')
        +(task.linkedQuantity>0&&task.missingQuantity>0.000001
            ?'<button type="button" class="food-thaw-more-piece-v836" data-food-freezer-plan-hint="'+esc(task.ingredientId)+'">+ Weiteres Teilstück auswählen ('+esc(fmtQty(task.missingQuantity,task.unit))+')</button>'
            :'')
        +'</div>'
        +'<button type="button" class="food-thaw-thermometer-button-v740 '+(thawing?'is-active-v740':'')+'" data-food-thaw-start="'+esc(task.ingredientId)+'" data-food-thaw-action="'+action+'" aria-label="Auftauen" aria-pressed="'+thawing+'" title="'+title+'" '+(action==='none'?'disabled':'')+'>'
          +'<span class="food-thaw-thermometer-v740" aria-hidden="true"><i></i></span>'
        +'</button>'
        +'</div>';
    }).join('');

    return '<section class="food-thaw-today-v736 food-thaw-panel-v739"><strong>Auftauen · heute dran</strong>'+rows+'</section>';
  }


  function syncThawReminder(ingredientId){
    plannedAllocationCacheState=null;
    plannedAllocationCache=null;
    plannedThawCacheState=null;
    plannedThawCache=null;
    if(activeTab!=='today')return;
    const root=ensureRoot();
    const panel=root?.querySelector('.food-thaw-today-v736');
    if(!panel||root.getAttribute('aria-hidden')==='true')return;
    const find=area=>[...(area?.querySelectorAll('[data-food-thaw-start]')||[])]
      .find(button=>String(button.dataset.foodThawStart)===ingredientId);
    const button=find(panel);
    if(!button)return;
    const template=document.createElement('template');
    template.innerHTML=thawTodayAlertsMarkup();
    const next=find(template.content);
    const row=button.closest('.food-thaw-entry-v739');
    const nextRow=next?.closest('.food-thaw-entry-v739');
    if(!nextRow){
      row?.remove();
      if(!panel.querySelector('[data-food-thaw-start]'))panel.remove();
      return;
    }
    const copy=row.querySelector('.food-thaw-copy-v739');
    const nextCopy=nextRow.querySelector('.food-thaw-copy-v739');
    if(copy&&nextCopy){wire(nextCopy);copy.replaceWith(nextCopy);}
    row.className=nextRow.className;
    button.className=next.className;
    for(const attr of ['aria-pressed','aria-label','title','data-food-thaw-action'])button.setAttribute(attr,next.getAttribute(attr));
    button.disabled=next.disabled;
  }

  const todayThawActions=new Map();
  function todayThawUndoAction(task){
    if(task.thawedAt)return null;
    const action=todayThawActions.get(task.ingredientId);
    const activeParts=(state?.freezer||[]).filter(p=>String(p.meal_ingredient_id)===task.ingredientId
      &&['frozen','thawing','thawed'].includes(p.status));
    // Legacy reminders only changed the planned ingredient timestamp, never a physical lot.
    if(task.thawStartedAt&&!activeParts.length&&sourceIsReal('meals')&&sourceIsReal('freezer'))
      return {portionId:null,stamp:task.thawStartedAt};
    const matches=activeParts.filter(p=>p.status==='thawing'&&p.thaw_started_at&&
      (state?.lots||[]).some(l=>String(l.id)===String(p.frozen_lot_id)&&
        l.batch_data?.today_thaw_undo_v971&&l.storage_location==='Kühlschrank'));
    // Never choose between multiple eligible portions without explicit selection.
    const selected=matches.find(p=>String(p.id)===action?.portionId&&p.thaw_started_at===action?.stamp)
      ||(matches.length===1?matches[0]:null);
    return selected?{portionId:String(selected.id),stamp:selected.thaw_started_at}:null;
  }
  async function changeTodayThaw(id,portionId,undoStamp){
    if(!sourceIsReal('meals'))throw new Error('Die Mahlzeitdaten sind nicht sicher synchronisiert.');
    const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
    const result=await withTimeout(supabase.rpc('set_food_today_thaw',{
      p_meal_ingredient_id:id,p_portion_id:portionId,p_undo_started_at:undoStamp
    }),'Auftaustatus speichern',12000);
    if(result?.error)throw result.error;
    const updated=result?.data;
    if(!updated||!Object.hasOwn(updated,'ingredient_thaw_started_at')||(!undoStamp&&!updated.thaw_started_at)||(undoStamp&&updated.thaw_started_at!==null)||(portionId&&(String(updated.id)!==portionId||updated.status!==(undoStamp?'frozen':'thawing')||!updated.frozen_lot_id)))
      throw new Error('Der Server hat den Auftaustatus nicht eindeutig bestätigt.');
    const row=(state?.meals||[]).flatMap(meal=>meal.ingredients||[]).find(item=>String(item.id)===id);
    if(row)row.thaw_started_at=updated.ingredient_thaw_started_at;
    if(portionId){
      const portion=(state?.freezer||[]).find(p=>String(p.id)===portionId);
      if(portion)Object.assign(portion,{status:updated.status,thaw_started_at:updated.thaw_started_at,updated_at:updated.updated_at});
      const lot=(state?.lots||[]).find(l=>String(l.id)===String(updated.frozen_lot_id));
      if(lot)Object.assign(lot,{storage_location:updated.storage_location,batch_data:updated.batch_data,updated_at:updated.updated_at});
    }
    if(undoStamp)todayThawActions.delete(id);
    else todayThawActions.set(id,{portionId,stamp:updated.thaw_started_at});
    syncThawReminder(id);
  }

  async function startThawing(ingredientId){
    if(!sourceIsReal('meals'))throw new Error('Die Mahlzeitdaten sind gerade nicht sicher mit der Cloud synchronisiert.');
    const id=String(ingredientId||'');
    if(!id)throw new Error('Auftau-Zutat nicht gefunden.');
    let localItem=null;
    for(const meal of state?.meals||[]){
      const found=(meal.ingredients||[]).find(item=>String(item.id||'')===id);
      if(found){localItem=found;break;}
    }
    if(!localItem)throw new Error('Auftau-Zutat nicht gefunden.');
    // Explicitly pick ONE real physical portion; never move all associated
    // portions just because one ingredient's thermometer was tapped.
    const linkedFrozen=(state.freezer||[]).filter(p=>
      String(p.meal_ingredient_id||'')===id&&p.status==='frozen'
      &&(state.lots||[]).some(l=>String(l.id)===String(p.frozen_lot_id)));
    if(linkedFrozen.length){
      const options=linkedFrozen.map(p=>'<option value="'+esc(p.id)+'">'+
        esc(fmtQty(Number(p.quantity),p.unit)+' · '+(p.label||localItem.name||'TK-Portion'))+'</option>').join('');
      return addModal('❄️ Welche Einzelportion auftauen?',
        '<form><label>Ausgewähltes TK-Stück<select name="portion_id">'+options+'</select></label>'
        +'<p class="food-modal-copy-v544">Nur die ausgewählte Portion wird als tatsächlich zum Auftauen entnommen markiert.</p>'
        +'<button class="food-action-v544" type="submit">🌡️ Auftauen dieser Portion starten</button></form>',
        async form=>{
          const chosen=linkedFrozen.find(p=>String(p.id)===String(form.get('portion_id')));
          if(!chosen)throw new Error('Teilstück nicht gefunden.');
          await changeTodayThaw(id,String(chosen.id),null);
        });
    }
    return changeTodayThaw(id,null,null);
  }

  // A linked one-meal/one-leftover batch can contain unequal physical servings.
  // Fractional recipe weights stay in the data for nutrition and stock; the
  // meal card describes what is on the plate, not how the batch is weighted.
  function linkedTwoMealPortions(meal){
    if(!meal?.id||meal.leftover_id&&!meal.source_meal_id||normalizedStatus(meal.status)==='skipped')return null;
    const source=meal.source_meal_id?mealPrepSource(meal):meal;
    const prepared=num(source?.prepared_servings),eaten=num(source?.eaten_servings);
    if(prepared!==2||eaten===null||eaten<=0||eaten>=prepared)return null;
    const children=(state?.meals||[]).filter(row=>String(row.source_meal_id||'')===String(source.id)&&normalizedStatus(row.status)!=='skipped');
    if(children.length!==1)return null;
    const child=children[0];
    const rest=num(child.eaten_servings);
    if(rest===null||rest<=0||Math.abs(eaten+rest-prepared)>.011)return null;
    const first=eaten>rest+.011?'1 große Portion':rest>eaten+.011?'1 kleinere Portion':'1 Portion';
    const second=eaten>rest+.011?'1 kleinere Portion':rest>eaten+.011?'1 große Portion':'1 Portion';
    return {first,second};
  }

  function mealPlanMeta(meal){
    const linked=linkedTwoMealPortions(meal);
    if(linked)return meal.source_meal_id?linked.second:linked.first+' · '+linked.second+' Meal Prep';
    const prepared=Math.max(.01,Number(meal.prepared_servings)||1);
    const eaten=Math.max(.01,Number(meal.eaten_servings)||prepared);
    const rest=Math.max(0,prepared-eaten);
    const isMealPrep=Boolean(meal.leftover_id||meal.source_meal_id);
    if(isMealPrep)return portionLabel(eaten);
    if(rest>0)return portionLabel(prepared)+' · '+portionLabel(rest)+' Meal Prep';
    return portionLabel(eaten);
  }

  // V976: verified ESN forms, independent daily plan and one confirmation.
  const CREATINE_ALTERNATION_START='2026-12-25';
  function creatineProfile(item){
    const name=String(item?.name||'').trim().toLowerCase();
    if(name==='creatine gummies mango')return {code:'esn_creatine_gummies',portion:20,label:'4 Gummies',variant:'Gummies Mango'};
    if(name==='ultrapure creatine fresh cherry pulver')return {code:'esn_creatine_powder',portion:4,label:'2 Messlöffel (4 g)',variant:'Pulver Fresh Cherry'};
    if(/^esn .* (?:creatine|kreatin).*sticks/i.test(name))return {code:'esn_creatine_stick',portion:4,label:'1 Stick',variant:item.variant_label||item.name};
    return null;
  }

  function creatineStockChoices(date){
    return (state?.inventory||[]).map(item=>{
      const profile=creatineProfile(item);
      return profile?{...item,...profile}:null;
    }).filter(item=>item&&item.is_active!==false&&
      Number(item.quantity)>=item.portion&&String(item.unit||'').trim().toLowerCase()==='g'&&
      (date>=CREATINE_ALTERNATION_START||item.code==='esn_creatine_stick')
    ).sort((a,b)=>(Number(Boolean(b.opened))-Number(Boolean(a.opened)))||
      String(a.name||'').localeCompare(String(b.name||''),'de'));
  }
  function creatinePreferredStock(date,choices){
    if(date<CREATINE_ALTERNATION_START)return choices[0]||null;
    const preferred=day=>{
      const offset=Math.round((Date.parse(day+'T00:00:00Z')-Date.parse(CREATINE_ALTERNATION_START+'T00:00:00Z'))/86400000);
      return offset%2===0?'esn_creatine_gummies':'esn_creatine_powder';
    };
    const pool=choices.map(item=>({...item,remaining:Number(item.quantity)}));
    const pick=day=>{
      const available=pool.filter(item=>item.remaining>=item.portion);
      return available.find(item=>item.code===preferred(day))||
        available.find(item=>item.code!=='esn_creatine_stick')||available[0]||null;
    };
    // Future recommendations are projections, never actual stock deductions.
    for(let day=todayIso();day<date;day=plusDays(day,1)){
      if((state?.intakes||[]).some(row=>row.intake_date===day&&row.confirmed_at))continue;
      const selected=pick(day);
      if(selected)selected.remaining-=selected.portion;
    }
    const selected=pick(date);
    return selected?choices.find(item=>item.id===selected.id)||null:null;
  }
  function creatineNutritionDescription(per100,grams){
    if(!per100||!Number.isFinite(Number(grams)))return '';
    const kcal=per100.energy_kcal??per100.calories_kcal,protein=per100.protein_g;
    if(kcal==null||protein==null)return '';
    const format=value=>Number(value).toLocaleString('de-DE',{maximumFractionDigits:2});
    return ' · '+format(Number(kcal)*Number(grams)/100)+' kcal · '+format(Number(protein)*Number(grams)/100)+' g Protein';
  }
  function creatineStockNutrition(stock){
    if(stock?.code!=='esn_creatine_gummies')return '';
    const product=(state?.products||[]).find(p=>String(p.inventory_id)===String(stock.id)&&p.active!==false&&Number(p.product_data?.gummies_per_serving)===4);
    return creatineNutritionDescription(product?.nutrition_per_100,stock.portion);
  }

  function dailyCreatineReminderMarkup(meal){
    const date=String(meal?.meal_date||'');
    if(String(meal?.meal_type||'')!=='breakfast'||date<'2026-10-10')return '';
    const intake=(state?.intakes||[]).find(row=>row.intake_date===date&&row.confirmed_at);
    const main=(title,description)=>'<div class="food-creatine-main-v773"><strong>'+esc(title)+'</strong><span>'+esc(description)+'</span></div>';
    if(date==='2026-10-10'){
      return '<div class="food-creatine-reminder-v768 is-confirmed-v772" role="status">'+
        main('💪 Kreatin','1 Stick · am 10.10. manuell berücksichtigt')+
        '<span class="food-creatine-done-v773">✓ Eingenommen</span>'+
        '<small class="food-creatine-status-v773">Manuell erfasst · keine weitere Abbuchung</small></div>';
    }
    if(intake){
      const label=intake.supplement_code==='esn_creatine_gummies'?'4 Gummies':
        intake.supplement_code==='esn_creatine_powder'?'2 Messlöffel':'1 Stick';
      const selected=String(intake.variant_label||intake.inventory_name||'ESN').trim();
      return '<div class="food-creatine-reminder-v768 is-confirmed-v772" role="status">'+
        main('💪 Kreatin',label+' · '+selected+' · '+intake.quantity_g+' g gebucht'+
          creatineNutritionDescription(intake.nutrition_snapshot,intake.quantity_g))+
        '<span class="food-creatine-done-v773">✓ Eingenommen</span></div>';
    }
    const choices=creatineStockChoices(date),first=creatinePreferredStock(date,choices);
    const ready=sourceState.intakes==='cloud'&&sourceState.inventory==='cloud'&&sourceState.products==='cloud';
    const reached=date<=todayIso();
    const selection=ready&&reached&&choices.length>1
      ?'<label class="food-creatine-choose-v772">Sorte <select data-food-creatine-choice>'+
        choices.map(stock=>'<option value="'+esc(stock.id)+'"'+(stock.id===first?.id?' selected':'')+'>'+
          esc(stock.label+' · '+stock.variant+' · '+Math.floor(Number(stock.quantity)/stock.portion)+' Portionen')+'</option>').join('')+
        '</select></label>'
      :'';
    const action=ready&&reached&&first
      ?'<button type="button" class="food-creatine-confirm-v772" data-food-creatine-confirm="'+esc(date)+
        '" data-food-creatine-inventory="'+esc(first.id)+'" title="Nur nach tatsächlicher Einnahme bestätigen">Einnehmen</button>'
      :'<span class="food-creatine-pending-v773">'+esc(!ready?'Cloud prüfen':!reached?'Noch nicht fällig':'Vorrat leer')+'</span>';
    return '<div class="food-creatine-reminder-v768" role="note">'+
      main('💪 Kreatin',first?first.label+' · '+first.variant+creatineStockNutrition(first):'Keine volle Tagesportion auf Vorrat')+
      action+selection+'</div>';
  }

  function creatineFallbackMarkup(date,meals,inHistory=false){
    if(date<CREATINE_ALTERNATION_START||meals.some(meal=>meal.meal_type==='breakfast'))return '';
    if(inHistory&&!(state?.intakes||[]).some(row=>row.intake_date===date&&row.confirmed_at))return '';
    return dailyCreatineReminderMarkup({meal_date:date,meal_type:'breakfast'});
  }

  async function confirmCreatineIntake(date,inventoryId){
    if(bookedAwaitingRead.has('intakes:'+String(date)))return refreshAfterBooking('intakes',date);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(String(date||'')))throw new Error('Ungültiges Tagesdatum');
    if(date<'2026-10-11'||date>todayIso())throw new Error('Einnahme ist für diesen Tag noch nicht möglich');
    if(sourceState.intakes!=='cloud'||sourceState.inventory!=='cloud'||sourceState.products!=='cloud')throw new Error('Einnahme und Vorrat müssen mit der Cloud synchronisiert sein');
    const supabase=client();
    if(!supabase)throw new Error('Cloud-Verbindung fehlt');
    const res=await withTimeout(supabase.rpc('confirm_daily_creatine_intake',{
      p_intake_date:date,p_inventory_id:inventoryId
    }),'Kreatin-Buchung',15000);
    if(res?.error)throw res.error;
    await refreshAfterBooking('intakes',date);
    return res.data;
  }

  const mealDetailsSlot=html=>'<div data-food-meal-details-slot style="display:contents">'+html+'</div>';

  function mealCard(meal,inHistory=false){
    const status=normalizedStatus(meal.status);
    const expanded=expandedMeals.has(String(meal.id));
    const recipe=meal.recipe_id?(state?.recipes||[]).find(item=>String(item.id)===String(meal.recipe_id)):null;
    const sourceMeal=mealPrepSource(meal);
    const historyRecipe=recipe||(sourceMeal?.recipe_id?(state?.recipes||[]).find(item=>String(item.id)===String(sourceMeal.recipe_id)):null);
    // Rating belongs to the recipe when present, otherwise to this individual meal.
    // Show it consistently in Today, Plan and History, including planned meals.
    const mealRatingMarkup=status!=='skipped'
      ?'<div class="food-history-rating-v851">'+(historyRecipe?recipeRatingControl(historyRecipe):recipeRatingControl(meal,'meal'))
        +ratingNoteControl(historyRecipe||meal,historyRecipe?'recipe':'meal')+'</div>'
      :'';
    // A finished meal is a prerequisite, but don't nag after unrelated food.
    // Match only ingredient names from this meal; the user still confirms tasting.
    const tasteTokens=value=>String(value||'').toLocaleLowerCase('de-DE')
      .replace(/[^a-zäöüß0-9]+/g,' ').trim().split(/\s+/)
      .filter(word=>word.length>=4&&!['dose','glas','ohne','schote','konserve','frisch','leicht','natur','tiefgekühlte','gemahlen','getrocknet','tiefgekuhlt','tiefkühl'].includes(word));
    const mealTasteTokens=new Set((meal.ingredients||[]).flatMap(item=>tasteTokens(ingredientName(item))));
    const pendingTastes=sourceIsReal('preferences')
      ?(state?.preferences||[]).filter(row=>row.preference==='Würde ich probieren'
        &&tasteTokens(row.ingredient_name).some(word=>mealTasteTokens.has(word))):[];
    const tasteAction=status==='completed'&&pendingTastes.length
      ?'<div class="food-taste-prompt-v918"><button type="button" class="food-action-v544 compact" data-food-taste-feedback="'+esc(meal.id)+'">🍽️ Neue Zutat probiert? Bewerten</button></div>'
      :'';
    const isMealPrep=Boolean(meal.leftover_id||meal.source_meal_id);
    const sourceLabel=mealPrepSourceLabel(meal);
    const frozenPrep=(state?.mealPrepFreezer||[]).find(item=>String(item.meal_id||'')===String(meal.id));
    const prepStorage=frozenPrep?(frozenPrep.status==='thawing'?'🌡️ AUFTAUEN LÄUFT':frozenPrep.status==='thawed'?'✓ AUFGETAUT':'❄️ EINGEFROREN'):'';
    const mealPrepReady=Boolean(meal.leftover_id)||normalizedStatus(sourceMeal?.status)==='completed';
    const action=status==='planned'
      ?'<button type="button" class="food-action-v544 food-meal-complete-v573" data-food-complete="'+esc(meal.id)+'">'+(isMealPrep?'Als gegessen markieren':'Als zubereitet markieren')+'</button>'
      :'';
    const skipAction=status==='planned'
      ?'<button type="button" class="food-action-v544 compact food-meal-skip-v840" data-food-skip="'+esc(meal.id)+'">'+(isMealPrep?'Nicht gegessen':'Nicht zubereitet')+'</button>'
      :'';
    const statusMeta=status==='completed'
      ?(meal.prepared_at?(isMealPrep?fmtPreparedAt(meal.prepared_at).replace('Zubereitet am ','Gegessen am '):fmtPreparedAt(meal.prepared_at)):(isMealPrep?'Gegessen · Zeitpunkt nicht erfasst':'Erledigt · Zeitpunkt nicht erfasst'))
      :status==='skipped'?(isMealPrep?'Nicht gegessen':'Nicht zubereitet'):'Geplant';
    const reopenAction=status==='skipped'
      ?'<button type="button" class="food-action-v544 compact" data-food-reopen-skipped="'+esc(meal.id)+'">Wieder öffnen</button>'
      :'';

    if(isMealPrep){
      const title=displayRecipeTitle(meal.title||recipe?.title)||'Meal Prep';
      const extras=meal.ingredients||[];
      const detailNote=visibleMealNote(meal.note,{suppressGenericMealPrep:true,completed:status==='completed'});
      const extrasSummary=extras.length
        ?extras.map(item=>fmtQty(item.quantity,item.unit)+' '+canonicalIngredientName(item)).join(' · ')
        :'';
      const excludedSourceIds=new Set(
        (meal.prepared_sources_snapshot?.nutrition_portion?.exclude_ingredient_ids||[]).map(String));
      const excludedSourceIngredients=(sourceMeal?.ingredients||[])
        .filter(row=>excludedSourceIds.has(String(row.id)));
      const isExcludedFromPrep=row=>excludedSourceIngredients.some(excluded=>
        String(row.name||'').toLowerCase()===String(excluded.name||'').toLowerCase()
        &&Number(row.quantity)===Number(excluded.quantity));
      const sourceIngredients=sourceMeal?preparedIngredientListMarkup({
        ...sourceMeal,
        prepared_sources_snapshot:{
          ...(sourceMeal.prepared_sources_snapshot||{}),
          sources:(sourceMeal.prepared_sources_snapshot?.sources||[])
            .filter(row=>!isExcludedFromPrep(row)),
          ingredients:(sourceMeal.prepared_sources_snapshot?.ingredients||[])
            .filter(row=>!isExcludedFromPrep(row))
        },
        ingredients:(sourceMeal.ingredients||[]).filter(row=>!excludedSourceIds.has(String(row.id)))
      }):'';
      // Manche alte Meal-Prep-Portionen haben keine Originalmahlzeit verknüpft.
      // Nur wenn der Originalnachweis fehlt, Rezeptbestandteile als
      // unverbindliche Referenz zeigen, niemals als belegten Verzehr.
      const referenceIngredients=!sourceIngredients&&historyRecipe
        ?'<div class="food-recipe-detail-block-v572 food-mealprep-reference-v882"><strong>Rezept-Zutaten (historische Mengen nicht belegt)</strong>'+
          '<ul>'+(historyRecipe.food_recipe_ingredients||[]).map(item=>
            '<li><span>'+esc(canonicalIngredientName(item))+'</span><b>'+
            esc(fmtQty(item.quantity,item.unit))+'</b></li>').join('')+'</ul></div>'
        :'';
      const originalPreparedMeta=sourceMeal
        ?'<p class="food-recipe-note-v572">Ursprünglich am '+esc(fmtDate(sourceMeal.meal_date))+' für '+esc(portionLabel(sourceMeal.prepared_servings||1))+' zubereitet.</p>'
        :'';
      // V805: Keine pauschale TK-Zuordnung; erst nach ausdruecklicher Bestätigung.
      const confirmFrozen=expanded&&status==='planned'&&meal.leftover_id&&!frozenPrep&&mealPrepReady&&sourceIsReal('mealPrepFreezer')
        ?'<div class="food-mealprep-freeze-optional-v805"><small>Nur falls diese Portion wirklich eingefroren wurde:</small>'
         +'<button type="button" class="food-action-v544 compact" data-food-mealprep-action="register"'
         +' data-leftover-id="'+esc(meal.leftover_id)+'" data-mealprep-meal-id="'+esc(meal.id)+'"'
         +' data-mealprep-needed-on="'+esc(plusDays(meal.meal_date,-1))+'"'
         +' data-servings="'+esc(meal.eaten_servings||1)+'">🧊 Als eingefroren bestätigen</button></div>'
        :'';
      const details=expanded
        ?'<div class="food-recipe-details-v572">'
          +(detailNote?'<p class="food-recipe-note-v572">'+esc(detailNote)+'</p>':'')
          +originalPreparedMeta+sourceIngredients+referenceIngredients+standaloneCookingMarkup(meal)
          +(extras.length?(status==='completed'?preparedIngredientListMarkup(meal):'<div class="food-recipe-detail-block-v572"><strong>Frisch dazu an diesem Tag</strong>'+ingredientListMarkup(extras,plannedFamilyAllocationMaps().get(String(meal.id))||null,status==='planned'?meal.id:null)+'</div>'):'')
          +(!sourceIngredients&&!referenceIngredients&&!extras.length&&!detailNote?'<p class="food-recipe-note-v572">Für diese Meal-Prep-Portion sind keine Zutatendetails gespeichert.</p>':'')
        +'</div>'
        :'';
      return '<article class="food-recipe-card-v544 food-leftover-meal-v632 '+(frozenPrep?'is-frozen-mealprep-v804 ':'')+(expanded?'is-expanded-v572':'')+'" data-food-meal-card="'+esc(meal.id)+'">'
        +'<button type="button" class="food-recipe-toggle-v572" data-food-meal-toggle="'+esc(meal.id)+'" aria-expanded="'+expanded+'">'
          +'<span><small class="food-recipe-type-v544">'+esc(String(MEAL_LABELS[meal.meal_type]||meal.meal_type||'Mahlzeit').toLocaleUpperCase('de-DE'))+' · MEAL PREP'+(prepStorage?' · '+esc(prepStorage):'')+(sourceLabel?' · vom '+esc(sourceLabel):'')+'</small><h4>'+esc(title)+'</h4><em>'+esc(mealPlanMeta(meal)+' · '+(mealPrepReady?'bereits vorbereitet':'wird vorher vorbereitet'))+'</em>'+(extrasSummary?'<small class="food-meal-extras-summary-v703">'+esc(extrasSummary)+'</small>':'')+'</span>'
          +'<b aria-hidden="true">'+(expanded?'−':'+')+'</b>'
        +'</button>'
        +dailyCreatineReminderMarkup(meal)
        +(num(meal.calories_kcal_per_serving_override)!==null
          ?'<p class="food-meal-plan-note-v581"><strong>'+esc(Math.round(Number(meal.calories_kcal_per_serving_override)).toLocaleString('de-DE'))+' kcal</strong> · '+esc(String(meal.note||'').includes('1216 g')?'1.216 g Pfannenrest':'Meal-Prep-Portion')+' · Zutaten bereits bei der Zubereitung gebucht</p>'
          :'')
        +mealDetailsSlot(details+confirmFrozen)
        +(sourceMeal&&status==='planned'
          ?'<div class="food-meal-plan-actions-v630"><button type="button" class="food-action-v544 compact" data-food-mealprep-weight="'+esc(meal.id)+'">⚖️ Portionsgewicht &amp; Bestandteile</button></div>'
          :'')
        +(status==='completed'?'<p class="food-meal-plan-note-v581">'+esc(statusMeta)+'</p>':'')
        +(status==='planned'?'<div class="food-meal-plan-actions-v630">'+action+skipAction+'</div>':'')
        +(status==='skipped'?'<div class="food-meal-plan-actions-v630">'+reopenAction+'</div>':'')
        +mealRatingMarkup+tasteAction
        +'</article>';
    }

    if(recipe){
      const presentationRecipe=num(meal.calories_kcal_per_serving_override)!==null?{...recipe,calories_kcal_per_serving:meal.calories_kcal_per_serving_override}:recipe;
      const allocationMap=plannedFamilyAllocationMaps().get(String(meal.id))||null;
      const view=recipePresentation(presentationRecipe,expanded,meal.ingredients||[],meal.prepared_servings,null,allocationMap,status==='completed'?meal:null,false,status==='planned'?meal.id:null,meal.cooking_instructions_override);
      const note=visibleMealNote(meal.note,{completed:status==='completed'});
      const planNote=expanded&&note?'<p class="food-recipe-note-v572">'+esc(note)+'</p>':'';
      const freezeHint=status==='planned'?mealPrepStorageMarkup(meal):'';
      const quantityAction=status==='planned'
        ?'<button type="button" class="food-action-v544 compact" data-food-edit-planned-meal="'+esc(meal.id)+'">Zutaten &amp; Mengen ändern</button>'
        :'';
      return '<article class="food-recipe-card-v544 '+(expanded?'is-expanded-v572':'')+'" data-food-meal-card="'+esc(meal.id)+'">'
        +'<button type="button" class="food-recipe-toggle-v572" data-food-meal-toggle="'+esc(meal.id)+'" aria-expanded="'+expanded+'">'
          +'<span><small class="food-recipe-type-v544">'+esc(MEAL_LABELS[meal.meal_type]||meal.meal_type)+'</small><h4>'+esc(displayRecipeTitle(meal.title||recipe.title))+'</h4><em>'+esc(view.meta)+'</em></span>'
          +'<b aria-hidden="true">'+(expanded?'−':'+')+'</b>'
        +'</button>'
        +dailyCreatineReminderMarkup(meal)
        +freezeHint+mealDetailsSlot(view.details+planNote)
        +'<p class="food-meal-plan-note-v581">'+esc(mealPlanMeta(meal)+' · '+statusMeta)+'</p>'
        +(status==='planned'?'<div class="food-meal-plan-actions-v630">'+quantityAction+action+skipAction+'</div>':'')
        +(status==='skipped'?'<div class="food-meal-plan-actions-v630">'+reopenAction+'</div>':'')
        +mealRatingMarkup+tasteAction
        +'</article>';
    }

    const items=meal.ingredients||[];
    const portionMeta=mealPlanMeta(meal);
    const editAction=status==='planned'
      ?'<button type="button" class="food-action-v544 compact" data-food-edit-free-meal="'+esc(meal.id)+'">Zutaten bearbeiten</button>'
      :'';
    const note=visibleMealNote(meal.note,{completed:status==='completed'});
    const details=expanded
      ?'<div class="food-recipe-details-v572">'
        +(items.length?(status==='completed'?preparedIngredientListMarkup(meal):'<div class="food-recipe-detail-block-v572"><strong>'+ (linkedTwoMealPortions(meal)?'Zutaten für beide Portionen zusammen':'Zutaten') +'</strong>'+ingredientListMarkup(items,plannedFamilyAllocationMaps().get(String(meal.id))||null,status==='planned'?meal.id:null)+'</div>'):'')
        +standaloneCookingMarkup(meal)
        +(status==='completed'?'':mealPrepStorageMarkup(meal))
        +(note?'<p class="food-recipe-note-v572">'+esc(note)+'</p>':'')
        +(!items.length&&!note&&!freezeInstruction(meal.note)?'<p class="food-recipe-note-v572">Für diese Mahlzeit sind keine weiteren Details hinterlegt.</p>':'')
        +(expanded&&editAction?'<div class="food-meal-edit-actions-v618">'+editAction+'</div>':'')
        +'</div>'
      :'';
    return '<article class="food-meal-card-v544 '+(expanded?'is-expanded-v573':'')+' status-'+status+'" data-food-meal-card="'+esc(meal.id)+'">'
      +'<button type="button" class="food-meal-toggle-v573" data-food-meal-toggle="'+esc(meal.id)+'" aria-expanded="'+expanded+'">'
        +'<span><small class="food-recipe-type-v544">'+esc(MEAL_LABELS[meal.meal_type]||meal.meal_type)+'</small><h4>'+esc(meal.title)+'</h4><em>'+esc(portionMeta+' · '+statusMeta)+'</em></span>'
        +'<b aria-hidden="true">'+(expanded?'−':'+')+'</b>'
      +'</button>'
      +dailyCreatineReminderMarkup(meal)
      +mealDetailsSlot(details)+(status==='planned'?'<div class="food-meal-plan-actions-v630">'+action+skipAction+'</div>':'')
      +(status==='skipped'?'<div class="food-meal-plan-actions-v630">'+reopenAction+'</div>':'')
      +mealRatingMarkup+tasteAction
      +'</article>';
  }

  function todayView(data){
    const meals=data.meals.filter(meal=>meal.meal_date===todayIso()).sort((a,b)=>(a.sort_order||0)-(b.sort_order||0));
    return '<div class="food-section-head-v544"><div><span>HEUTE</span><h3>Dein Tagesplan</h3></div><small>'+meals.length+' Mahlzeiten</small></div>'+
      '<div class="food-nutrition-alarm-v795" data-food-nutrition-alarm aria-live="polite" hidden></div>'+
      '<div class="food-nutrition-global-v845" data-food-nutrition-audit aria-live="polite"></div>'+
      '<div class="food-day-summary-v778" data-food-day-summary-today aria-label="Kalorien und Protein des Tages">'+
        '<span class="food-day-summary-title-v778" data-food-day-summary-label>Tag gesamt</span>'+
        '<strong class="food-day-summary-value-v778" data-food-day-kcal>… kcal</strong>'+
        '<span class="food-day-summary-separator-v778" aria-hidden="true">·</span>'+
        '<strong class="food-day-summary-value-v778" data-food-day-protein>… g Protein</strong>'+
        '<button type="button" class="food-day-summary-note-v778 food-day-summary-goto-v838" data-food-day-summary-note data-food-day-summary-goto hidden aria-label="Offenen Tageswert prüfen"></button>'+
      '</div>'+
      thawTodayAlertsMarkup()+prepAheadAlertMarkup()+creatineFallbackMarkup(todayIso(),meals)+
      (meals.length?'<div class="food-meal-list-v544">'+meals.map(mealCard).join('')+'</div>':'<div class="food-empty-card-v544"><h4>Heute ist noch nichts eingeplant.</h4><p>Ein Rezept kann direkt aus dem Rezeptgarten eingeplant werden.</p><button type="button" class="food-action-v544" data-food-jump="recipes">Rezepte öffnen</button></div>');
  }

  function planView(data){
    const horizon=planCalendarEndIso();
    const future=data.meals.filter(meal=>meal.meal_date>todayIso()&&meal.meal_date<=horizon).sort((a,b)=>(a.meal_date+a.sort_order).localeCompare(b.meal_date+b.sort_order));
    const groups=[];
    const byDate=new Map();
    future.forEach(meal=>{
      let group=byDate.get(meal.meal_date);
      if(!group){group={date:meal.meal_date,meals:[]};byDate.set(meal.meal_date,group);groups.push(group);}
      group.meals.push(meal);
    });
    const priority=data.inventory.filter(item=>item.is_active!==false&&item.use_priority==='tomorrow');
    const assignedLeftoverIds=new Set((data.meals||[]).filter(meal=>meal.meal_date>=todayIso()&&meal.leftover_id).map(meal=>String(meal.leftover_id)));
    const leftovers=(data.leftovers||[]).filter(item=>Number(item.available_servings)>0&&!assignedLeftoverIds.has(String(item.id)));
    const leftoverBlock=leftovers.length
      ?'<section class="food-leftovers-v572"><div class="food-leftovers-head-v572"><strong>Restportionen</strong><span>'+leftovers.length+' verfügbar</span></div><div class="food-leftovers-grid-v572">'+leftovers.map(item=>{const recipe=item.food_recipes||{};return '<article><div><small>'+esc(RECIPE_GROUP_LABELS[recipe.meal_type]||MEAL_LABELS[recipe.meal_type]||'RESTE')+'</small><strong>'+esc(displayRecipeTitle(recipe.title)||'Restportion')+'</strong><span>'+esc(portionLabel(item.available_servings))+' verfügbar</span></div><button type="button" class="food-action-v544 compact" data-food-schedule-leftover="'+esc(item.id)+'">Einplanen</button>'
        +'<button type="button" class="food-action-v544 compact" data-food-mealprep-action="register"'
        +' data-leftover-id="'+esc(item.id)+'" data-servings="1" title="Nur bei tatsächlich eingefrorener Portion">🧊 1 Portion eingefroren bestätigen</button></article>';}).join('')+'</div></section>'
      :'';
    const freshness=window.ModFoodFreshnessV913?.auditPlan?.({
      ...data,gaps:deriveShopping(data),today:todayIso(),resolveStock:use=>window.__modFoodStockResolverV746?.resolve({item:use,inventoryRows:data.inventory||[],inventoryAliases:data.aliases||[]})
    })||[];
    const freshnessMarkup=freshness.length
      ?'<details class="food-cloud-warning-v548" data-food-freshness-audit-details '+(freshnessAuditExpanded?'open':'')+'><summary><strong>Frische- und MHD-Prüfung: '+freshness.length+' Punkte</strong> · Details anzeigen</summary><div><span>Vor dem nächsten Einkauf diese Punkte klären. Keine Mengen oder Mahlzeiten wurden stillschweigend geändert.</span>'
        +'<ul>'+freshness.map(issue=>'<li><strong>'+esc(issue.subject)+'</strong> · '+esc(issue.message)+'</li>').join('')+'</ul>'
        +(freshness.some(i=>i.block)?'<strong>Plan noch nicht freigabereif: blockierende Bestands-, Rest- oder Einkaufsfragen klären.</strong>':'')
        +'</div></details>'
      :'<section class="food-priority-strip-v544"><strong>Frische-Check</strong><span>Für die auswertbaren Plan- und Chargendaten keine Fristüberschreitung erkannt. Fehlende Öffnungsdaten bleiben ungeprüft.</span></section>';
    return '<div class="food-section-head-v544"><div><span>PLAN</span><h3>Geplant bis '+esc(fmtDate(horizon))+'</h3></div><small>Heute bleibt bei Heute</small></div>'+
      freshnessMarkup+prepAheadAlertMarkup()+
      '<div class="food-priority-strip-v544"><strong>Als Nächstes im Blick</strong><span>'+esc(priority.map(item=>item.name).join(' · ')||'Noch keine Prioritäten')+'</span></div>'+
      leftoverBlock+
      (groups.length?'<div class="food-plan-days-v685">'+groups.map(group=>'<details class="food-day-group-v544 food-plan-day-v685" data-food-plan-day="'+esc(group.date)+'" '+(expandedPlanDays.has(group.date)?'open':'')+'><summary class="food-day-label-v544"><span class="food-plan-day-title-v685"><strong>'+esc(fmtDay(group.date))+'</strong><em>'+esc(fmtDate(group.date))+'</em><span class="food-plan-day-summary-v778" data-food-day-summary-plan>Kalorien &amp; Protein werden berechnet …</span></span><b class="food-plan-day-count-v685">'+esc(group.meals.length)+'</b></summary><div class="food-plan-day-body-v685">'+dayBody(group,expandedPlanDays.has(group.date),false)+'</div></details>').join('')+'</div>':'<div class="food-empty-card-v544"><h4>Noch kein weiterer Tag geplant.</h4><p>Wähle bei einem Rezept „Einplanen“, dann landet es hier – mit dem Vorrat abgeglichen.</p><button type="button" class="food-action-v544" data-food-jump="recipes">Rezept einplanen</button></div>');
  }

  function extraHistoryCard(extra){
    const qty=fmtQty(extra.quantity,extra.unit);
    const kcal=num(extra.calories_kcal);
    const protein=num(extra.protein_g);
    const meta=[qty,kcal===null?'Kalorien unbekannt':Math.round(kcal*10)/10+' kcal',
      protein===null?'Protein unbekannt':Math.round(protein*10)/10+' g Protein'].join(' · ');
    return '<article class="food-meal-card-v544 food-history-extra-v887" data-food-extra-history="'+esc(extra.id)+'">'+
      '<div class="food-history-extra-body-v887">'+
      '<small>🍬 ZUSÄTZLICHER '+esc(extra.kind==='drink'?'DRINK':'SNACK')+'</small>'+
      '<h4>'+esc(extra.title)+'</h4><p>'+esc(meta)+'</p>'+
      (extra.note?'<p class="food-history-extra-note-v887">'+esc(extra.note)+'</p>':'')+
      '</div></article>';
  }

  function historyView(data){
    const past=(data.meals||[]).filter(meal=>meal.meal_date<todayIso());
    const extras=(data.extras||[]).filter(extra=>extra.consumption_date<todayIso());
    const byDate=new Map();
    const groupFor=date=>{
      if(!byDate.has(date))byDate.set(date,{date,meals:[],extras:[]});
      return byDate.get(date);
    };
    past.forEach(meal=>groupFor(meal.meal_date).meals.push(meal));
    extras.forEach(extra=>groupFor(extra.consumption_date).extras.push(extra));
    (data.intakes||[]).filter(row=>row.confirmed_at&&row.intake_date>=CREATINE_ALTERNATION_START&&row.intake_date<todayIso()).forEach(row=>groupFor(row.intake_date));
    const groups=[...byDate.values()].sort((a,b)=>b.date.localeCompare(a.date));
    groups.forEach(group=>group.meals.sort((a,b)=>(a.sort_order||0)-(b.sort_order||0)));
    return '<div class="food-section-head-v544"><div><span>HISTORY</span><h3>Vergangene Tage</h3></div><small>'+
      past.length+' Mahlzeiten · '+extras.length+' Extras</small></div>'+
      (groups.length
        ?'<div class="food-plan-days-v685 food-history-days-v887">'+groups.map(group=>
          '<details class="food-day-group-v544 food-plan-day-v685 food-history-day-v887" data-food-history-day="'+esc(group.date)+'" '+(expandedHistoryDays.has(group.date)?'open':'')+'>'+
            '<summary class="food-day-label-v544"><span class="food-plan-day-title-v685">'+
              '<strong>'+esc(fmtDay(group.date))+'</strong><em>'+esc(fmtDate(group.date))+'</em>'+
              '<span class="food-history-day-count-v887">'+group.meals.length+' Mahlzeiten · '+group.extras.length+' Extras</span></span>'+
              '<b class="food-day-toggle-indicator-v887" aria-hidden="true"></b>'+
            '</summary>'+
            '<div class="food-plan-day-body-v685">'+dayBody(group,expandedHistoryDays.has(group.date),true)+'</div></details>'
         ).join('')+'</div>'
        :'<div class="food-empty-card-v544"><h4>Noch keine vergangenen Mahlzeiten oder Extras.</h4><p>Bestätigter Zusatzverzehr erscheint hier auch ohne Mahlzeitenzuordnung.</p></div>');
  }

  function dayBody(group,expanded,inHistory){
    return '<div class="food-meal-list-v544" data-food-day-items'+(expanded?' data-mounted="true"':'')+'>'+
      (expanded?creatineFallbackMarkup(group.date,group.meals,inHistory)+group.meals.map(meal=>mealCard(meal,inHistory)).join('')+(group.extras||[]).map(extraHistoryCard).join(''):'')+'</div>';
  }

  function mountDayItems(day,date,inHistory){
    const target=day.querySelector('[data-food-day-items]');
    if(!target||target.dataset.mounted||!state)return;
    const meals=(state.meals||[]).filter(meal=>meal.meal_date===date)
      .sort((a,b)=>Number(a.sort_order||0)-Number(b.sort_order||0));
    const extras=inHistory?(state.extras||[]).filter(extra=>extra.consumption_date===date):[];
    target.innerHTML=creatineFallbackMarkup(date,meals,inHistory)+meals.map(meal=>mealCard(meal,inHistory)).join('')+extras.map(extraHistoryCard).join('');
    target.dataset.mounted='true';
    decorateCards(target);
    wire(target);
    day.dispatchEvent(new CustomEvent('mod-food-nutrition-local-mount-v973',{bubbles:true,detail:{date,inHistory}}));
  }

  function inventoryNoteHtml(note){
    const parts=String(note||'').split(/\s*·\s*/).map(part=>part.trim()).filter(Boolean);
    if(!parts.length)return '';
    return '<div class="food-stock-meta-v629">'+parts.map(part=>{
      const wide=/^(Nährwerte|Zutaten:|nach dem Öffnen|Herstellerportion)/i.test(part);
      return '<span class="'+(wide?'is-wide':'')+'">'+esc(part)+'</span>';
    }).join('')+'</div>';
  }

  const frozenStorageLocation=value=>/gefrier|tiefkühl|freezer|frozen/i.test(String(value||''));
  const lotQuantityForInventory=(lot,item)=>{
    const target=String(item?.unit||'').trim();
    const packUnit=String(lot?.package_unit||'').trim();
    const openedUnit=String(lot?.opened_remaining_unit||packUnit).trim();
    let total=0;
    let known=false;
    const packageQuantity=num(lot?.package_quantity);
    const unopened=Math.max(0,Number(lot?.unopened_packages)||0);
    if(packageQuantity!==null&&Number.isFinite(packageQuantity)&&unopened>0&&packUnit===target){
      total+=packageQuantity*unopened;
      known=true;
    }
    const openedQuantity=num(lot?.opened_remaining_quantity);
    if(openedQuantity!==null&&Number.isFinite(openedQuantity)&&openedQuantity>0&&openedUnit===target){
      total+=openedQuantity;
      known=true;
    }
    return known?total:null;
  };

  function stockLotDisplayIsFrozen(lot,product){
    const location=String(lot?.storage_location||'').trim();
    if(location)return frozenStorageLocation(location);
    // Fallback just for a sealed retail package explicitly sold as deep-frozen.
    // Never use the catalogue to override a recorded fridge or other location.
    if(!(Number(lot?.unopened_packages)>0)||Number(lot?.opened_packages)>0||Number(lot?.opened_remaining_quantity)>0
      ||lot?.batch_data?.thaw_started_at)return false;
    return /^tiefkühl/i.test(String(product?.category||'').trim())||
      /(?:^|[^\p{L}])(?:tk|tiefgekühlt)(?:$|[^\p{L}])/iu.test(String(product?.variant||''));
  }

  function inventoryStorageSlices(item,data=state){
    const lots=(data?.lots||[]).filter(lot=>String(lot.inventory_id)===String(item.id));
    if(!lots.length)return [];
    const grouped=new Map();
    const products=new Map((data?.products||[]).map(product=>[String(product.id),product]));
    for(const lot of lots){
      const quantity=lotQuantityForInventory(lot,item);
      if(quantity===null||quantity<=0)continue;
      const frozen=stockLotDisplayIsFrozen(lot,products.get(String(lot.product_id)));
      const key=frozen?'frozen':'fresh';
      grouped.set(key,(grouped.get(key)||0)+quantity);
    }
    const slices=[];
    if((grouped.get('fresh')||0)>0)slices.push({kind:'fresh',quantity:grouped.get('fresh'),label:'frisch'});
    if((grouped.get('frozen')||0)>0)slices.push({kind:'frozen',quantity:grouped.get('frozen'),label:'eingefroren'});
    const aggregate=num(item.quantity);
    const explained=slices.reduce((sum,slice)=>sum+slice.quantity,0);
    if(aggregate!==null&&Math.abs(explained-aggregate)>.05)return [];
    return slices;
  }

  // Each physical poultry portion has its own lot and freezer status.
  function chickenPiecesMarkup(item,data=state){
    if(item?.name!=='Hähnchenbrustfilet')return '';
    const lots=(data.lots||[]).filter(l=>String(l.inventory_id)===String(item.id)&&
      (Number(l.opened_remaining_quantity||0)>0||Number(l.unopened_packages||0)>0))
      .sort((a,b)=>String(a.purchased_on||'').localeCompare(String(b.purchased_on||''))||
        Number(a.opened_remaining_quantity||0)-Number(b.opened_remaining_quantity||0));
    if(!lots.length)return '';
    const timestamp=x=>new Intl.DateTimeFormat('de-DE',{day:'2-digit',month:'2-digit',
      year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'}).format(new Date(x));
    return '<div class="food-chicken-pieces-v822"><strong>Einzelportionen</strong>'+lots.map(lot=>{
      const q=lotQuantityForInventory(lot,item);if(!(q>0))return '';
      const portion=(data.freezer||[]).find(p=>String(p.frozen_lot_id)===String(lot.id)&&
        ['frozen','thawing','thawed'].includes(p.status));
      const status=portion?.status==='thawed'?'thawed':portion?.status==='thawing'?'thawing'
        :frozenStorageLocation(lot.storage_location)?'frozen':'fresh';
      const text=status==='frozen'?'❄️ Eingefroren':status==='thawing'?'🌡️ Auftauen läuft'
        :status==='thawed'?'✓ Aufgetaut':'Im Kühlschrank';
      const time=status==='thawing'
        ?portion?.thaw_started_at?' · seit '+timestamp(portion.thaw_started_at):' · Startzeit unbekannt'
        :status==='thawed'&&portion?.thawed_at?' · seit '+timestamp(portion.thawed_at)
        :status==='frozen'&&portion?.frozen_at?' · seit '+timestamp(portion.frozen_at):'';
      const purchase='Kauf '+(lot.purchased_on?fmtDate(String(lot.purchased_on).slice(0,10)):'unbekannt');
      const action=status==='frozen'?'<button type="button" data-food-freezer-prepare-lot="'+esc(lot.id)+'">Auftauen auswählen</button>':'';
      return '<div class="food-chicken-piece-v822 is-'+status+'"><div><strong>'+esc(fmtQty(q,item.unit))+'</strong>'
        +'<span>'+esc(text)+'</span><small>'+esc(purchase+time)+'</small></div>'+action+'</div>';
    }).join('')+'</div>';
  }

  // Photo-inventory rule V906: an MHD must be stored on a physical lot,
  // not just inside notes. Month-only expiry 0827 means 08/2027, never a made-up day.
  function normalizeInventoryMhdLabel(value){
    const raw=String(value||'').trim();
    const compact=/^(0[1-9]|1[0-2])(\d{2})$/.exec(raw);
    if(compact)return compact[1]+'/20'+compact[2];
    const month=/^(0?[1-9]|1[0-2])[./-](20\d{2}|\d{2})$/.exec(raw);
    if(month)return month[1].padStart(2,'0')+'/'+(month[2].length===2?'20'+month[2]:month[2]);
    if(/^\d{4}$/.test(raw))throw new Error('MHD bitte als MM/JJJJ angeben, z. B. 08/2027.');
    return raw;
  }
  function inventoryMhdMarkup(item,data=state){
    const activeLots=(data?.lots||[]).filter(lot=>
      String(lot.inventory_id||'')===String(item.id)&&
      (Number(lot.unopened_packages)>0||Number(lot.opened_packages)>0||Number(lot.opened_remaining_quantity)>0));
    const expiry=activeLots.map(lot=>{
      const printed=normalizeInventoryMhdLabel(lot.best_before_label);
      const date=String(lot.best_before_date||'').slice(0,10);
      const display=printed||(date?fmtDate(date):'');
      const month=/^(0[1-9]|1[0-2])\/(20\d{2})$/.exec(printed);
      const sort=date||(month?month[2]+'-'+month[1]+'-01':'9999-12-31');
      return {display,sort};
    }).filter(v=>v.display).sort((a,b)=>a.sort.localeCompare(b.sort));
    if(!expiry.length)return '';
    const unique=new Set(expiry.map(v=>v.display));
    return '<span class="food-stock-mhd-v707">'+(unique.size>1?'Nächstes MHD':'MHD')+' '+esc(expiry[0].display)+'</span>';
  }
  // A note containing product details never counts as a structured product/lot.
  function inventoryTraceabilityIssues(item,data=state){
    if(item?.is_active===false||item?.pending_weighing===true||!(Number(item?.quantity)>0))return [];
    const lots=(data?.lots||[]).filter(lot=>String(lot.inventory_id||'')===String(item.id)
      &&(Number(lot.unopened_packages)>0||Number(lot.opened_packages)>0||Number(lot.opened_remaining_quantity)>0));
    if(!lots.length)return ['Chargenzuordnung fehlt'];
    const products=new Map((data?.products||[]).map(p=>[String(p.id||''),p]));
    const issues=[];
    if(lots.some(lot=>!lot.product_id||!products.has(String(lot.product_id))))
      issues.push('Produktzuordnung fehlt');
    const packaged=/päckchen|packung|dose|glas|flasche|beutel|riegel|stick/i
      .test(String(item.unit||'')+' '+lots.map(lot=>String(lot.package_label||'')).join(' '));
    const branded=lots.some(lot=>Boolean(products.get(String(lot.product_id||''))?.brand));
    if((packaged||branded)&&lots.some(lot=>!String(lot.best_before_label||'').trim()&&!String(lot.best_before_date||'').trim()))
      issues.push('MHD fehlt');
    return issues;
  }
  function inventoryTraceabilityMarkup(item,data=state){
    const issues=inventoryTraceabilityIssues(item,data);
    if(!issues.length)return '';
    return '<div class="food-stock-lot-untracked-v848" role="note"><b>Erfassung noch prüfen</b><span>'+
      esc(issues.join(' · '))+'</span><small>Produkt, Charge und MHD strukturiert hinterlegen. Nicht nur in Notizen.</small></div>';
  }

  // V848: product families remain grouped, but every physical lot gets a separate row.
  function inventoryCurrentProductMarkup(item,data=state){
    const products=new Map((data?.products||[]).map(p=>[String(p.id||''),p]));
    const all=(data?.lots||[]).filter(lot=>String(lot.inventory_id||'')===String(item.id));
    const lots=all.filter(lot=>Number(lot.unopened_packages)>0||Number(lot.opened_remaining_quantity)>0)
      .sort((a,b)=>(Number(b.opened_remaining_quantity)>0?1:0)-(Number(a.opened_remaining_quantity)>0?1:0)
        ||String(a.best_before_date||a.best_before_label||'9999').localeCompare(String(b.best_before_date||b.best_before_label||'9999'))
        ||String(a.created_at||'').localeCompare(String(b.created_at||'')));
    let tracked=0;
    const rows=lots.map(lot=>{
      const product=products.get(String(lot.product_id||''))||null;
      const label=product?[product.brand,product.product_name,product.variant].filter(Boolean).join(' · '):item.name;
      const opened=Math.max(0,Number(lot.opened_remaining_quantity)||0);
      const unopened=Math.max(0,Number(lot.unopened_packages)||0);
      const packQty=Math.max(0,Number(lot.package_quantity)||0);
      const packUnit=String(lot.package_unit||item.unit||'').trim();
      const openUnit=String(lot.opened_remaining_unit||packUnit).trim();
      const qty=lotQuantityForInventory(lot,item);
      if(qty!==null)tracked+=qty;
      const parts=[];
      if(opened>0)parts.push(fmtQty(opened,openUnit)+' · angebrochen');
      if(unopened>0)parts.push(unopened+' × '+fmtQty(packQty,packUnit)+' · ungeöffnet');
      const meta=[];
      if(lot.best_before_label)meta.push('MHD '+lot.best_before_label);
      else if(lot.best_before_date)meta.push('MHD '+fmtDate(lot.best_before_date));
      if(lot.purchased_on)meta.push('Kauf '+fmtDate(String(lot.purchased_on).slice(0,10)));
      const frozen=stockLotDisplayIsFrozen(lot,product);
      if(lot.storage_location)meta.push(frozen?'Tiefkühler':lot.storage_location);
      else if(frozen)meta.push('TK-Ware · Lagerort nicht erfasst');
      const openedOn=String(lot.batch_data?.opened_on||lot.batch_data?.opened_at||'').slice(0,10);
      if(opened>0)meta.push(openedOn?'Geöffnet '+fmtDate(openedOn):'⚠ Öffnungsdatum unbekannt');
      const edit='<button type="button" data-food-edit-lot="'+esc(lot.id)+'">Bearbeiten</button>';
      const setOpenedDate=opened>0?'<button type="button" data-food-opened-date-lot="'+esc(lot.id)+'">'+(openedOn?'Öffnungsdatum korrigieren':'Öffnungsdatum eintragen')+'</button>':'';
      const remove='<button type="button" data-food-discard-lot="'+esc(lot.id)+'">Entfernen</button>';
      return '<div class="food-stock-lot-v848 '+(opened>0?'is-open-v848':'is-closed-v848')+(frozen?' is-frozen-v848':'')+'" data-food-lot-id="'+esc(lot.id)+'">'+
        '<div class="food-stock-lot-top-v848"><b>'+esc(label)+'</b><span>'+esc(opened>0?'Angebrochen':'Ungeöffnet')+'</span></div>'+
        '<strong>'+esc(parts.join(' + '))+'</strong>'+
        (meta.length?'<small>'+esc(meta.join(' · '))+'</small>':'')+
        '<div class="food-stock-lot-actions-v848">'+edit+setOpenedDate+remove+'</div></div>';
    });
    const aggregate=Math.max(0,Number(item.quantity)||0);
    const untracked=Math.max(0,aggregate-tracked);
    if(untracked>0.05)rows.unshift('<div class="food-stock-lot-untracked-v848"><b>Ohne Chargenzuordnung</b><span>'+
      esc(fmtQty(untracked,item.unit))+'</span><small>Wird nicht automatisch von einer anderen Charge abgezogen.</small></div>');
    if(!rows.length)return '';
    return '<div class="food-stock-lots-v848" aria-label="Einzelne Bestandschargen"><div class="food-stock-lots-head-v848">Chargen einzeln verwalten · '+lots.length+'</div>'+rows.join('')+'</div>';
  }

  // V800: use the same future meal plan and stock allocation logic as Food
  // shopping and the ingredient source breakdown. Purely informational:
  // this index does not reserve inventory or modify the meal plan.
  function inventoryNextUseDates(data){
    const stocks=(data.inventory||[]).filter(item=>item.is_active!==false);
    const byId=new Map(stocks.map(item=>[String(item.id),item]));
    const byName=new Map(stocks.map(item=>[normalizedIngredient(item.name,item.unit),item]));
    const allocations=plannedFamilyAllocationMaps();
    const earliest=new Map();
    const today=todayIso();
    const horizon=planningHorizonIso();
    const record=(id,date)=>{
      const key=String(id||'');
      if(!byId.has(key))return;
      const prev=earliest.get(key);
      if(!prev||date<prev)earliest.set(key,date);
    };
    const meals=(data.meals||[]).filter(meal=>
      String(meal.meal_date||'')>=today&&String(meal.meal_date||'')<=horizon&&
      normalizedStatus(meal.status)==='planned'&&!meal.inventory_booked_at
    ).sort((a,b)=>String(a.meal_date).localeCompare(String(b.meal_date)));
    for(const meal of meals){
      const plan=allocations.get(String(meal.id))||new Map();
      for(const ingredient of meal.ingredients||[]){
        if(!(Number(ingredient.quantity)>0))continue;
        const allocated=plan.get(String(ingredient.id))?.allocations||[];
        const usedIds=[...new Set(allocated
          .filter(part=>Number(part.quantity)>0)
          .map(part=>String(part.inventoryId||'')))].filter(id=>byId.has(id));
        if(usedIds.length){
          usedIds.forEach(id=>record(id,meal.meal_date));
          continue;
        }
        // In older meals the source is recorded only by inventory_id.
        const direct=String(ingredient.inventory_id||'');
        if(byId.has(direct)){
          record(direct,meal.meal_date);
          continue;
        }
        const info=ingredientStockInfo(ingredient,stocks,byId,byName);
        if(info.stock?.id)record(info.stock.id,meal.meal_date);
        else if(info.rows?.length===1)record(info.rows[0].id,meal.meal_date);
      }
    }
    return earliest;
  }

  // V869: Net grams remain the canonical lot and nutrition quantity.
  // An original box with a verified piece count and net weight can be
  // displayed and consumed in whole pieces without converting the stock unit.
  function inventoryCountedPieces(item){
    if(!item||String(item.unit)!=='g')return null;
    const products=(state?.products||[]).filter(product=>product.active!==false
      &&String(product.inventory_id||'')===String(item.id||''));
    const product=products.find(product=>{
      const meta=product.product_data||{};
      const pieces=Number(meta.pieces_per_box);
      const grams=Number(meta.grams_per_piece);
      const net=Number(meta.net_weight_g);
      return Number.isInteger(pieces)&&pieces>0&&Number.isFinite(grams)&&grams>0
        &&Number.isFinite(net)&&net>0
        &&Math.abs(pieces*grams-net)<0.051;
    });
    if(!product)return null;
    const meta=product.product_data;
    const weight=Number(meta.grams_per_piece);
    const net=Number(meta.net_weight_g);
    const originalPieces=Number(meta.pieces_per_box);
    const actualGrams=Number(item.quantity);
    if(!Number.isFinite(actualGrams)||actualGrams<0)return null;
    const remaining=actualGrams/weight;
    if(Math.abs(remaining-Math.round(remaining))>0.001
      ||remaining>originalPieces+0.001)return null;
    return {
      remaining:Math.round(remaining),total:originalPieces,
      weight,net,unitLabel:shoppingPieceLabel(item),
      stockGrams:actualGrams
    };
  }
  function shoppingPieceLabel(item){
    return String(item.family_name||'').toLocaleLowerCase('de-DE')==='pralinen'
      ?'Pralinen':'Stück';
  }

  function inventoryCard(item,nextUses){
    const expanded=expandedInventory.has(String(item.id));
    const pieceInfo=inventoryCountedPieces(item);
    const baseQuantity=pieceInfo
      ?pieceInfo.remaining+' von '+pieceInfo.total+' '+pieceInfo.unitLabel
      :fmtQty(item.quantity,item.unit);
    const pending=item.pending_weighing===true;
    const known=num(item.quantity);
    const empty=!pending&&known!==null&&known<=0;
    const quantity=pending
      ?((known!==null&&known>0)?baseQuantity+' + Einkauf noch abwiegen':'Einkauf noch abwiegen')
      :baseQuantity;
    const pieceDescription=pieceInfo
      ?'<div class="food-stock-piece-info-v869">Gesamtpackung: '+esc(fmtQty(pieceInfo.net,'g'))
        +' · 1 '+esc(pieceInfo.unitLabel==='Pralinen'?'Praline':'Stück')
        +': '+esc(fmtQty(pieceInfo.weight,'g'))
        +' · Rest: '+esc(fmtQty(pieceInfo.stockGrams,'g'))+'</div>':'';
    const measuredGrossWeights=(state?.lots||[])
      .filter(lot=>String(lot.inventory_id||'')===String(item.id))
      .flatMap(lot=>Array.isArray(lot.batch_data?.remaining_piece_weights_g)
        ?lot.batch_data.remaining_piece_weights_g.filter(g=>Number.isFinite(Number(g))&&Number(g)>0).map(Number):[]);
    const onionPieces=(state?.onionPlan?.[0]?.pieces||[]).filter(p=>String(p.inventory_id)===String(item.id))
      .sort((a,b)=>String(a.purchased_on||'').localeCompare(String(b.purchased_on||''))||Number(a.piece_index)-Number(b.piece_index));
    const grossWeightDetail=onionPieces.length
      ?'<div class="food-stock-piece-info-v869">Einzelstücke brutto: '+esc(onionPieces.map(p=>'Nr. '+p.piece_index+' · '+fmtQty(p.gross_weight_g,'g')+(p.status==='partial'?' (Rest '+fmtQty(p.remaining_weight_g,'g')+')':'')).join(' | '))+' · '+esc(fmtQty(onionPieces.reduce((n,p)=>n+Number(p.remaining_weight_g),0),'g'))+' Gesamt-Rest</div>'
      :measuredGrossWeights.length
      ?'<div class="food-stock-piece-info-v869">Einzelstücke brutto (mit Schale/Kern/Strunk): '
        +esc(measuredGrossWeights.map(g=>fmtQty(g,'g')).join(' · '))+'</div>'
      :'';
    const pieceConsumeAction=pieceInfo&&!empty
      ?'<button type="button" data-food-piece-consume="'+esc(item.id)+'">'+esc(pieceInfo.unitLabel)+' verbrauchen</button>'
      :'';
    const freezePlanned=!empty&&/einfrier/i.test(String(item.forecast_label||''));
    const forecast=!empty&&item.forecast_label
      ?(freezePlanned
        ?'<span class="food-freeze-plan-v664"><span>'+esc(item.forecast_label)+'</span></span>'
        :'<span class="food-forecast-v544">↳ '+esc(item.forecast_label)+'</span>')
      :'';
    const priority=!empty&&item.use_priority&&item.use_priority!=='later'?'<span class="food-priority-v544">'+esc(priorityLabel(item.use_priority))+'</span>':'';
    const weighing=pending?'<span class="food-weigh-pending-v625">⚖ Menge noch offen</span>':'';
    const tomorrowClass=!empty&&item.use_priority==='tomorrow'?' priority-tomorrow-v574':'';
    const freezePlanClass=freezePlanned?' has-freeze-plan-v664':'';
    const slices=empty?[]:inventoryStorageSlices(item);
    const chickenPieces=empty?'':chickenPiecesMarkup(item);
    const showSlices=!chickenPieces&&(slices.length>1||slices.some(slice=>slice.kind==='frozen'));
    const sliceMarkup=showSlices
      ?'<div class="food-stock-slices-v664" aria-label="Bestandsaufteilung">'+slices.map(slice=>
        '<div class="food-stock-slice-v664 is-'+slice.kind+'"><span>'+esc(slice.label)+'</span><strong>'+esc(fmtQty(slice.quantity,item.unit))+'</strong></div>'
      ).join('')+'</div>'
      :'';
    const weighAction=pending?'<button type="button" data-food-weigh="'+esc(item.id)+'">Jetzt abwiegen</button>':'';
    const status=empty?'leer':(item.opened?'angebrochen':'unangebrochen');
    const displayName=String(item.catalog_variant_label||item.variant_label||item.name||'Variante').trim();
    const details=item.note&&expanded?'<div class="food-stock-details-v697">'+inventoryNoteHtml(item.note)+'</div>':'';
    const mhd=empty?'':inventoryMhdMarkup(item);
    const nextUseDate=nextUses?.get(String(item.id))||null;
    const nextUse='<div class="food-stock-next-use-v800"><span>Nächste Verwendung am</span><strong>'+esc(nextUseDate?fmtDate(nextUseDate):'Nicht eingeplant')+'</strong></div>';
    // Isoclear already has a specific flavor variant. Avoid displaying a
    // redundant 'Aktuelles Produkt' layer beneath Strawberry Lime / Fresh Cherry.
    // Product IDs and batch data remain available for booking and history.
    const isIsoclearFlavor=String(item.catalog_family_name||item.family_name||'').trim().toLocaleLowerCase('de-DE')==='esn isoclear whey protein isolate';
    const currentProduct=inventoryCurrentProductMarkup(item);
    const traceability=inventoryTraceabilityMarkup(item);
    const visualTone=empty?'empty':(item.tone==='priority'?'priority':'stock');

    const hasTrackedLots=(state?.lots||[]).some(lot=>String(lot.inventory_id||'')===String(item.id) && (Number(lot.unopened_packages)>0||Number(lot.opened_remaining_quantity)>0));
    const storageAction=!empty&&!hasTrackedLots?'<button type="button" data-food-storage="'+esc(item.id)+'">Zustand &amp; Verwendung</button>':'';
    const quantityAction=hasTrackedLots?'':'<button type="button" data-food-adjust="'+esc(item.id)+'">Menge ändern</button>';
    const addLotAction='<button type="button" data-food-add-lot="'+esc(item.id)+'">+ Charge</button>';
    return '<article class="food-stock-card-v544 food-stock-variant-v736 tone-'+esc(visualTone)+tomorrowClass+freezePlanClass+(expanded?' is-details-open-v697':'')+'" data-food-stock-card="'+esc(item.id)+'"><div class="food-stock-top-v544"><div><h4>'+esc(displayName)+'</h4><strong>'+esc(quantity)+'</strong></div><span class="food-stock-open-v544 '+(empty?'is-empty-v629':(item.opened?'is-opened-v704':'is-unopened-v704'))+'">'+status+'</span></div>'+mhd+pieceDescription+grossWeightDetail+currentProduct+traceability+nextUse+weighing+priority+forecast+sliceMarkup+chickenPieces+details+'<div class="food-stock-actions-v544">'+pieceConsumeAction+quantityAction+addLotAction+weighAction+storageAction+'</div></article>';
  }

  function garlicParts(data=state){
    const rows=(data?.inventory||[]).filter(item=>item.is_active!==false);
    const bulb=rows.find(item=>String(item.name||'').trim().toLocaleLowerCase('de-DE')==='knoblauchknollen'&&String(item.unit||'')==='Knolle')||null;
    const clove=rows.find(item=>String(item.name||'').trim().toLocaleLowerCase('de-DE')==='knoblauchzehen'&&String(item.unit||'')==='Zehe')||null;
    return {bulb,clove,bulbs:Math.max(0,num(bulb?.quantity)||0),cloves:Math.max(0,num(clove?.quantity)||0)};
  }

  function garlicCard(data){
    const garlic=garlicParts(data);
    if(!garlic.bulb&&!garlic.clove)return '';
    const quantity=fmtQty(garlic.bulbs,'Knolle')+' · '+fmtQty(garlic.cloves,'Zehe');
    const tone=garlic.bulbs>0||garlic.cloves>0?'stock':'empty';
    const open=garlic.bulb&&garlic.bulbs>0?'<button type="button" data-food-open-garlic="'+esc(garlic.bulb.id)+'">Knolle öffnen</button>':'';
    return '<article class="food-stock-card-v544 food-stock-variant-v736 tone-'+tone+'"><div class="food-stock-top-v544"><div><h4>Knollen &amp; Zehen</h4><strong>'+esc(quantity)+'</strong></div><span class="food-stock-open-v544">kombiniert</span></div><p>Ganze Knollen und lose Zehen gemeinsam verwaltet.</p><div class="food-stock-actions-v544"><button type="button" data-food-garlic-adjust>Menge ändern</button>'+open+'</div></article>';
  }


  // V784: real freezer portions are always backed by an existing inventory lot.
  const freezerLotQuantity=lot=>{
    if(!lot)return null;
    const unopened=Math.max(0,Number(lot.unopened_packages)||0);
    const packed=Math.max(0,Number(lot.package_quantity)||0);
    const opened=Math.max(0,Number(lot.opened_remaining_quantity)||0);
    const unitA=String(lot.package_unit||'').trim();
    const unitB=String(lot.opened_remaining_unit||'').trim();
    if(unopened&&opened&&unitA.toLowerCase()!==unitB.toLowerCase())return null;
    const unit=opened?unitB:unitA;
    if(!unit)return null;
    const value=unopened*packed+opened;
    return value>0?{quantity:value,unit}:null;
  };

  function freezerLotLabel(lot,data=state){
    const stock=(data?.inventory||[]).find(x=>String(x.id)===String(lot.inventory_id));
    const product=(data?.products||[]).find(x=>String(x.id)===String(lot.product_id));
    const brand=[product?.brand,product?.product_name,product?.variant].filter(Boolean).join(' · ');
    const display=frozenStorageLocation(lot.storage_location)
      ?brand.replace(/\s*·\s*Frisch\s*·/gi,' ·').replace(/\s*·\s*Frisch$/gi,''):brand;
    return display||stock?.name||lot.package_label||'Vorratsportion';
  }

  // V793: render Vorrat thaw cards with the same markup and CSS as
  // "Heute > Auftauen · heute dran". One shared visual language and thermometer.
  function freezerThawCardMarkup({headline,description,extra='',status='frozen',action='',id=''}) {
    const warming=status==='thawing'||status==='thawed';
    const actionData=action==='start_thaw'||action==='finish_thaw'
      ?' data-food-freezer-action="'+esc(action)+'" data-freezer-id="'+esc(id)+'"'
      :action==='plan-hint'
        ?' data-food-freezer-plan-hint="'+esc(id)+'"':'';
    const aria=action==='finish_thaw'?'Aufgetaut bestätigen'
      :action==='plan-hint'?'Passende TK-Portion auswählen'
      :action?'Auftauen starten':status==='thawed'?'Aufgetaut':'Auftauen geplant';
    return '<div class="food-thaw-entry-v739 '+(warming?'is-thawing-v739':'is-frozen-v739')+' food-stock-thaw-v793">'
      +'<div class="food-thaw-copy-v739"><b>'+esc(headline)+'</b>'
      +'<span>'+esc(description)+'</span>'
      +(extra?'<span>'+esc(extra)+'</span>':'')+'</div>'
      +'<button type="button" class="food-thaw-thermometer-button-v740 '+(warming?'is-active-v740':'')+'"'
      +actionData+' title="'+esc(aria)+'" aria-label="'+esc(aria)+'" aria-pressed="'+warming+'"'
      +(action?'':' disabled')+'>'
      +'<span class="food-thaw-thermometer-v740" aria-hidden="true"><i></i></span></button>'
      +'</div>';
  }

  function freezerTaskMarkup(portion,action=''){
    const stock=(state?.inventory||[]).find(item=>String(item.id)===String(portion.inventory_id));
    const lot=(state?.lots||[]).find(item=>String(item.id)===String(portion.frozen_lot_id||portion.source_lot_id));
    const label=stock?.name||portion.label||'Lebensmittel';
    const amount=Number(portion.quantity)||0;
    if(portion.status!=='planned'){
      const target=(state?.meals||[]).find(meal=>(meal.ingredients||[]).some(ing=>
        String(ing.id||'')===String(portion.meal_ingredient_id||'')&&portion.meal_ingredient_id));
      const time=portion.thaw_started_at
        ?new Intl.DateTimeFormat('de-DE',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'}).format(new Date(portion.thaw_started_at))
        :null;
      const targetText=target?' · für '+fmtDate(target.meal_date)+' '+(MEAL_LABELS[target.meal_type]||target.meal_type||'Mahlzeit')+' „'+target.title+'“':'';
      const heading=portion.status==='thawing'
        ?'Auftauen läuft'+(time?' · seit '+time:' · Startzeit unbekannt')
        :portion.status==='thawed'?'Aufgetaut'
        :'Auftauen am '+(portion.needed_on?fmtDate(portion.needed_on):'geplanten Tag');
      const description=fmtQty(amount,portion.unit)+' '+label+targetText;
      const frozenOn=portion.frozen_at
        ?new Intl.DateTimeFormat('de-DE',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Berlin'}).format(new Date(portion.frozen_at))
        :lot?.batch_data?.frozen_on?fmtDate(String(lot.batch_data.frozen_on)):null;
      const extra=portion.status==='thawed'&&portion.thawed_at
        ?'Aufgetaut am '+new Intl.DateTimeFormat('de-DE',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'}).format(new Date(portion.thawed_at))
        :frozenOn?'Eingefroren am '+frozenOn:'';
      return freezerThawCardMarkup({headline:heading,description,extra,status:portion.status,
        action,id:portion.id});
    }
    const stamp=timestamp=>new Intl.DateTimeFormat('de-DE',{
      day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'
    }).format(new Date(timestamp));
    const needed=portion.needed_on?'Auftauen ab '+fmtDate(portion.needed_on):'Noch kein Auftautermin';
    const freezeOn=portion.frozen_at?'Eingefroren am '+stamp(portion.frozen_at)
      :lot?.batch_data?.frozen_on?'Eingefroren am '+fmtDate(String(lot.batch_data.frozen_on)):'';
    const thawing=portion.status==='thawing'&&portion.thaw_started_at?'Auftauen läuft seit '+stamp(portion.thaw_started_at):'';
    const thawed=portion.status==='thawed'&&portion.thawed_at?'Aufgetaut am '+stamp(portion.thawed_at):'';
    const detail=portion.status==='planned'
      ?[portion.note,needed].filter(Boolean).join(' · ')
      :[thawing,thawed,freezeOn,needed].filter(Boolean).join(' · ');
    const button=action==='freeze'
      ?'<button type="button" class="food-freezer-icon-button-v790" data-food-freezer-action="freeze" data-freezer-id="'+esc(portion.id)+'" title="Eingefroren bestätigen" aria-label="'+esc(fmtQty(amount,portion.unit)+' '+label)+' eingefroren bestätigen">🧊</button>'
      :action==='start_thaw'
      ?'<button type="button" class="food-freezer-icon-button-v790" data-food-freezer-action="start_thaw" data-freezer-id="'+esc(portion.id)+'" title="Auftauen starten" aria-label="Auftauen starten">🌡️</button>'
      :action==='finish_thaw'
      ?'<button type="button" class="food-freezer-icon-button-v790" data-food-freezer-action="finish_thaw" data-freezer-id="'+esc(portion.id)+'" title="Aufgetaut bestätigen" aria-label="Aufgetaut bestätigen">✓</button>':'';
    const editWeight=portion.status==='planned'
      ?'<button type="button" class="food-freezer-secondary-v790 food-freezer-weight-button-v806" data-food-freezer-weight="'+esc(portion.id)+'"'
       +' title="Tatsächlich gewogene Menge und zugehörige Mahlzeit korrigieren" aria-label="Gewicht bearbeiten">✎</button>':'';
    const cancel=portion.status==='planned'
      ?'<button type="button" class="food-freezer-secondary-v790" data-food-freezer-action="cancel" data-freezer-id="'+esc(portion.id)+'" title="Planung verwerfen" aria-label="Planung verwerfen">×</button>':'';
    return '<article class="food-freezer-line-v784 food-freezer-compact-v790 '+(portion.status==='planned'?'is-freeze-planned-v822':'')+'">'
      +'<div class="food-freezer-copy-v790"><strong>'+esc(fmtQty(amount,portion.unit)+' '+label)+'</strong>'
      +(portion.status==='planned'?'<small>Zum Einfrieren vorgesehen</small>':'')
      +(detail?'<small>'+esc(detail)+'</small>':'')
      +'</div><div class="food-freezer-actions-v784">'+editWeight+button+cancel+'</div></article>';
  }

  function freezerLotMarkup(lot){
    const q=freezerLotQuantity(lot);if(!q)return '';
    const task=(state?.freezer||[]).find(portion=>String(portion.frozen_lot_id||'')===String(lot.id));
    if(task&&task.status!=='frozen')return '';
    const freezeDate=task?.frozen_at
      ?new Intl.DateTimeFormat('de-DE',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'}).format(new Date(task.frozen_at))
      :lot.batch_data?.frozen_on?fmtDate(String(lot.batch_data.frozen_on)):null;
    const status=freezeDate?'Eingefroren am '+freezeDate:'Einfrierdatum nicht erfasst';
    const original=lot.best_before_date?' · ursprüngliches MHD '+fmtDate(lot.best_before_date):'';
    const purchase=lot.purchased_on?' · gekauft '+fmtDate(String(lot.purchased_on).slice(0,10)):'';
    const chicken=(state.inventory||[]).some(i=>String(i.id)===String(lot.inventory_id)&&i.name==='Hähnchenbrustfilet');
    const label=chicken?'Hähnchenbrustfilet · Teilstück':freezerLotLabel(lot);
    const action='<button type="button" class="food-freezer-secondary-v790" data-food-freezer-prepare-lot="'+esc(lot.id)+'">Auftauen auswählen</button>';
    return '<article class="food-freezer-line-v784 food-freezer-compact-v790 is-frozen-v822">'
      +'<div class="food-freezer-copy-v790"><strong>'+esc(label)+' · '+esc(fmtQty(q.quantity,q.unit))+'</strong>'
      +'<small>❄️ '+esc(status+purchase+original)+'</small></div>'
      +'<div class="food-freezer-actions-v784">'+action+'</div></article>';
  }

  // V786: use the same food-plan thaw allocations, but never move inventory automatically.
  // V824: Allow several separate frozen pieces to cover one planned ingredient.
  // A partial assignment must keep offering the remaining weight.
  function freezerPlanHintMarkup(task,data=state){
    const ingredient=(data.meals||[]).flatMap(meal=>meal.ingredients||[])
      .find(item=>String(item.id)===String(task.ingredientId));
    if(!ingredient?.inventory_id)return '';
    const outstanding=Number(task.missingQuantity??task.quantity)||0;
    if(outstanding<=0.000001)return '';
    const today=todayIso();
    const due=String(task.dueDate||'')<=today||Boolean(task.thawStartedAt);
    const eligible=(data.lots||[]).filter(lot=>String(lot.inventory_id)===String(ingredient.inventory_id)
      &&frozenStorageLocation(lot.storage_location)).some(lot=>{
        const q=freezerLotQuantity(lot);
        const reservedOther=(data.freezer||[]).some(p=>String(p.frozen_lot_id)===String(lot.id)
          &&p.meal_ingredient_id&&String(p.meal_ingredient_id)!==String(task.ingredientId));
        return !reservedOther&&q&&q.quantity>0
          &&q.unit.toLowerCase()===String(task.unit||'').toLowerCase();
      });
    const headline=Number(task.linkedQuantity||0)>0
      ?'Weitere TK-Portion auswählen'
      :due?'Jetzt in den Kühlschrank legen':'Auftauen am '+fmtDate(task.dueDate);
    const target=task.targetType?(MEAL_LABELS[task.targetType]||task.targetType)+' ':'';
    const description=fmtQty(outstanding,task.unit)+' noch zuordnen · '+task.ingredient
      +' · für '+fmtDate(task.targetDate)+' '+target+'„'+task.targetTitle+'“';
    return freezerThawCardMarkup({headline,description,
      extra:eligible?'Auch mehrere kleinere Teilstücke auswählbar':'Keine passende freie TK-Portion vorhanden',
      status:'frozen',action:due&&eligible?'plan-hint':'',id:task.ingredientId});
  }

  function freezerPlanHintModal(ingredientId){
    if(!sourceIsReal('meals')||!sourceIsReal('lots')||!sourceIsReal('freezer'))
      return alert('Essensplan und Vorrat müssen aktuell aus der Cloud geladen sein.');
    const hint=plannedThawTasks().find(item=>String(item.ingredientId)===String(ingredientId));
    const ingredient=(state?.meals||[]).flatMap(meal=>meal.ingredients||[])
      .find(item=>String(item.id)===String(ingredientId));
    if(!hint||!ingredient?.inventory_id)return alert('Geplante Zutat nicht mehr vorhanden.');
    const missing=Math.max(0,Number(hint.missingQuantity??hint.quantity)||0);
    if(!missing)return alert('Die benötigte Zutatenmenge ist bereits vollständig zugeordnet.');
    const lots=(state?.lots||[]).filter(lot=>String(lot.inventory_id)===String(ingredient.inventory_id)
      &&frozenStorageLocation(lot.storage_location))
      .filter(lot=>{
        const q=freezerLotQuantity(lot);
        const otherMeal=(state?.freezer||[]).some(p=>String(p.frozen_lot_id)===String(lot.id)
          &&p.meal_ingredient_id&&String(p.meal_ingredient_id)!==String(ingredientId));
        return !otherMeal&&q&&q.quantity>0
          &&String(q.unit).toLowerCase()===String(hint.unit||'').toLowerCase();
      });
    if(!lots.length)return alert('Keine freie passende TK-Portion vorhanden.');
    const choices=lots.map(lot=>{
      const info=freezerLotQuantity(lot);
      return '<option value="'+esc(lot.id)+'">'+esc(freezerLotLabel(lot))+
        ' · '+esc(fmtQty(info.quantity,info.unit))+'</option>';
    }).join('');
    const initial=Math.min(missing,freezerLotQuantity(lots[0]).quantity);
    const modal=addModal('❄️ TK-Teilstück der Mahlzeit zuordnen',
      '<form><p class="food-modal-copy-v544"><strong>Noch '+esc(fmtQty(missing,hint.unit))+
      '</strong> für '+esc(hint.targetTitle)+' · '+esc(fmtDate(hint.targetDate))+'</p>'
      +'<label>Welches konkrete TK-Teilstück?<select name="lot">'+choices+'</select></label>'
      +'<label>Menge aus diesem Teilstück ('+esc(hint.unit)+')'
      +'<input type="number" name="quantity" min="0.01" step="0.01" value="'+esc(initial)+'" max="'+esc(initial)+'" required></label>'
      +'<p class="food-modal-copy-v544">Du kannst danach weitere separate Stücke derselben Zutat zuordnen. Nur wenn du den Auftau-Start bestätigst, wechselt das gewählte Stück in den Kühlschrank.</p>'
      +'<button type="submit" class="food-action-v544">🌡️ Dieses Teilstück zum Auftauen bestätigen</button></form>',
      async form=>{
        const lot=lots.find(item=>String(item.id)===String(form.get('lot')));
        if(!lot)throw new Error('Bitte ein vorhandenes Teilstück auswählen.');
        const amount=Number(form.get('quantity'));
        if(!(amount>0&&amount<=missing+0.000001&&amount<=freezerLotQuantity(lot).quantity+0.000001))
          throw new Error('Portionsmenge übersteigt den freien Bedarf oder das Teilstück.');
        const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
        const result=await supabase.rpc('prepare_food_frozen_for_meal',{
          p_lot_id:lot.id,p_quantity:amount,
          p_needed_on:hint.targetDate,p_meal_ingredient_id:ingredientId
        });
        if(result.error)throw result.error;
        const thaw=await supabase.rpc('advance_food_freezer_portion',{
          p_portion_id:result.data,p_action:'start_thaw'
        });
        if(thaw.error){
          invalidateLoad();await render();
          throw new Error('Teilstück zugeordnet, aber Auftau-Start nicht gespeichert: '+thaw.error.message);
        }
        invalidateLoad();await render();
      });
    const lotField=modal?.querySelector('[name="lot"]');
    const amountField=modal?.querySelector('[name="quantity"]');
    const updateMax=()=>{
      const lot=lots.find(item=>String(item.id)===String(lotField?.value));
      const max=lot?Math.min(missing,freezerLotQuantity(lot).quantity):missing;
      if(amountField){amountField.max=String(max);amountField.value=String(max);}
    };
    lotField?.addEventListener('change',updateMax);
    return modal;
  }

  // V790: Checkout purchases awaiting stock confirmation are a preview, never an
  // actionable freezer lot. This deliberately does not book any quantity.
  function pendingFreezerPreviewMarkup(data){
    if(!sourceIsReal('pendingCheckout')||!sourceIsReal('meals'))return [];
    const now=todayIso();
    const result=[];
    for(const purchase of (data.pendingCheckout||[])){
      const name=String(purchase.label||'').trim();
      if(!/(hähnchen|hühnchen|hackfleisch|pute|rindfleisch|schweinefleisch|fischfilet|brot|brötchen|baguette|toast|wrap|beeren|brokkoli|spinat)/i.test(name))continue;
      if(String(purchase.unit||'').toLowerCase()!=='g'||Number(purchase.quantity)<=0)continue;
      if((data.lots||[]).some(lot=>String(lot.inventory_id)===String(purchase.inventory_id)
        &&String(lot.batch_data?.checkout_id||'')===String(purchase.checkout_id)))continue;
      const amount=Number(purchase.quantity);
      let left=amount, freshToday=0;
      const uses=(data.meals||[]).filter(m=>normalizedStatus(m.status)==='planned'&&String(m.meal_date)>=now)
        .sort((a,b)=>String(a.meal_date).localeCompare(String(b.meal_date))||Number(a.sort_order||0)-Number(b.sort_order||0))
        .flatMap(meal=>(meal.ingredients||[]).filter(i=>String(i.inventory_id||'')===String(purchase.inventory_id)
          &&String(i.unit||'').toLowerCase()==='g'&&Number(i.quantity)>0)
          .map(i=>({date:meal.meal_date,quantity:Number(i.quantity)})));
      for(const use of uses){
        if(use.date!==now)continue;
        if(use.quantity<=left){freshToday+=use.quantity;left-=use.quantity;}
      }
      const freezer=left;
      const parts=[];
      for(const use of uses){
        if(use.date===now||use.quantity>left)continue;
        parts.push(fmtQty(use.quantity,'g')+' für '+fmtDate(use.date));
        left-=use.quantity;
      }
      if(left>0)parts.push(fmtQty(left,'g')+' Reserve');
      if(freezer<=0)continue;
      result.push('<article class="food-freezer-line-v784 food-freezer-compact-v790 is-checkout-preview-v790">'
        +'<div class="food-freezer-copy-v790"><strong>'+esc(name)+' · '+esc(fmtQty(freezer,'g'))+' TK vorgesehen</strong>'
        +'<small>Vorschau aus dem Einkauf · noch nicht als Vorrat gebucht</small>'
        +'<small>'+esc(parts.join(' · '))+(freshToday?' · '+esc(fmtQty(freshToday,'g'))+' heute frisch lassen':'')+'</small>'
        +'<small>Erst nach Bonabschluss lassen sich die Portionen einzeln bestätigen.</small></div></article>');
    }
    return result;
  }


  // V804: Bereits zubereitete TK-Mahlzeiten sind keine Rohwarenchargen.
  // Eine Meal-Prep-Portion besitzt einen eigenen Auftauzustand und ggf. ein Zielgericht.
  function mealprepFreezerMarkup(portion,action=''){
    const meal=(state?.meals||[]).find(row=>String(row.id)===String(portion.meal_id||''));
    const leftover=(state?.leftovers||[]).find(row=>String(row.id)===String(portion.leftover_id));
    const rawTitle=leftover?.food_recipes?.title||meal?.title||'Fertige Meal-Prep-Portion';
    const title=String(rawTitle).replace(/^TK-Rest:\\s*/i,'');
    const count=Number(portion.servings)||1;
    const destination=meal?' · für '+fmtDate(meal.meal_date)+' ('+(MEAL_LABELS[meal.meal_type]||'Mahlzeit')+')':'';
    const frozenDate=portion.frozen_on?' · eingefroren am '+fmtDate(portion.frozen_on):' · Einfrierdatum nicht bekannt';
    const dateText=portion.needed_on?' · Auftauen ab '+fmtDate(portion.needed_on):' · noch kein Auftautermin';
    const info=portion.status==='thawing'
      ?'🌡️ Auftauen läuft'+(portion.thaw_started_at?' · seit '+new Intl.DateTimeFormat('de-DE',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'}).format(new Date(portion.thaw_started_at)):'')
      :portion.status==='thawed'?'✓ Aufgetaut':'❄️ Eingefroren';
    const actionLabel=action==='start_thaw'?'🌡️':action==='finish_thaw'?'✓':'';
    const actionTitle=action==='start_thaw'?'Auftauen starten':action==='finish_thaw'?'Aufgetaut bestätigen':'';
    const button=action
      ?'<button type="button" class="food-freezer-icon-button-v790" data-food-mealprep-action="'+esc(action)+'" data-mealprep-id="'+esc(portion.id)+'" title="'+esc(actionTitle)+'" aria-label="'+esc(actionTitle)+'">'+actionLabel+'</button>'
      :'';
    return '<article class="food-freezer-line-v784 food-freezer-compact-v790 food-mealprep-freezer-v804 '+(portion.status==='frozen'?'is-frozen-mealprep-v804':'')+'">'
      +'<div class="food-freezer-copy-v790"><strong>'+esc(portionLabel(count)+' '+title)+'</strong>'
      +'<small>'+esc(info+destination)+'</small>'
      +'<small>'+esc(frozenDate+dateText)+'</small></div>'
      +(button?'<div class="food-freezer-actions-v784">'+button+'</div>':'')+'</article>';
  }

  function freezerBoardMarkup(data,mode){
    const portions=data.freezer||[];
    const cooked=(data.mealPrepFreezer||[]).filter(portion=>['frozen','thawing','thawed'].includes(portion.status));
    const cookedFrozen=cooked.filter(portion=>portion.status==='frozen');
    const lots=(data.lots||[]).filter(lot=>freezerLotQuantity(lot));
    const frozenLots=lots.filter(lot=>frozenStorageLocation(lot.storage_location));
    const planned=portions.filter(portion=>portion.status==='planned');
    const previews=pendingFreezerPreviewMarkup(data);
    const living=portions.filter(portion=>['frozen','thawing','thawed'].includes(portion.status)
      &&(data.lots||[]).some(lot=>String(lot.id)===String(portion.frozen_lot_id)&&!!freezerLotQuantity(lot)));
    const now=todayIso();
    const cookedDue=cooked.filter(portion=>portion.status==='thawing'
      ||(portion.status==='frozen'&&portion.needed_on&&portion.needed_on<=now)
      ||(portion.status==='thawed'&&portion.thawed_at
        &&new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(portion.thawed_at))===now));
    const cookedLater=cooked.filter(portion=>portion.status==='frozen'&&portion.needed_on&&portion.needed_on>now);
    const due=living.filter(portion=>{
      const isThawed=portion.status==='thawed';
      const todayThawed=Boolean(portion.thawed_at)
        &&new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'})
          .format(new Date(portion.thawed_at))===now;
      return portion.status==='thawing'
        ||(portion.status==='frozen'&&portion.needed_on&&portion.needed_on<=now)
        ||(isThawed&&((portion.needed_on&&portion.needed_on<=now)||todayThawed));
    })
      .sort((a,b)=>(a.status==='thawing'?-1:0)-(b.status==='thawing'?-1:0)
        ||String(a.needed_on||'').localeCompare(String(b.needed_on||'')));
    const later=living.filter(portion=>portion.status==='frozen'&&portion.needed_on&&portion.needed_on>now)
      .sort((a,b)=>String(a.needed_on).localeCompare(String(b.needed_on)));
    const section=(title,count,content,empty)=>'<section class="food-freezer-section-v784 '+(mode==='auftauen'?'is-thaw-v790':'is-freeze-v790')+'">'
      +'<header><strong>'+esc(title)+'</strong><span>'+count+'</span></header>'
      +(content||'<p class="food-freezer-empty-v784">'+esc(empty)+'</p>')+'</section>';
    if(mode==='tk'){
      return section('❄️ Noch einzufrieren',planned.length+previews.length,
        planned.map(portion=>freezerTaskMarkup(portion,'freeze')).join('')+previews.join(''),
        'Keine offenen Einfrieraufgaben.')
        +section('🧊 Bereits eingefroren',frozenLots.length+cookedFrozen.length,
          frozenLots.map(freezerLotMarkup).join('')+cookedFrozen.map(row=>mealprepFreezerMarkup(row)).join(''),
          'Aktuell kein TK-Bestand.');
    }
    const mealHints=sourceIsReal('meals')&&sourceIsReal('lots')?plannedThawTasks():[];
    const ingredientStockIds=new Map((data.meals||[])
      .flatMap(meal=>meal.ingredients||[])
      .filter(ingredient=>ingredient.id&&ingredient.inventory_id)
      .map(ingredient=>[String(ingredient.id),String(ingredient.inventory_id)]));
    // Bereits aufgetaute Teilstücke dürfen den noch offenen Rest NICHT verstecken.
    const hints=mealHints.filter(hint=>ingredientStockIds.has(String(hint.ingredientId))
      &&Number(hint.missingQuantity)>0.000001);
    const hintNow=hints.filter(hint=>hint.dueDate<=now||hint.thawStartedAt);
    const hintLater=hints.filter(hint=>hint.dueDate>now&&!hint.thawStartedAt);
    return section('🌡️ Jetzt auftauen / Auftauen läuft',due.length+hintNow.length+cookedDue.length,
       due.map(portion=>freezerTaskMarkup(portion,portion.status==='thawing'?'finish_thaw':
         portion.status==='frozen'?'start_thaw':'')).join('')
       +hintNow.map(hint=>freezerPlanHintMarkup(hint,data)).join('')
       +cookedDue.map(row=>mealprepFreezerMarkup(row,row.status==='frozen'?'start_thaw':row.status==='thawing'?'finish_thaw':'')).join(''),
       'Aktuell kein Auftauen fällig.')
      +section('📅 Später auftauen',later.length+hintLater.length+cookedLater.length,
        later.map(portion=>freezerTaskMarkup(portion)).join('')
        +hintLater.map(hint=>freezerPlanHintMarkup(hint,data)).join('')
        +cookedLater.map(row=>mealprepFreezerMarkup(row)).join(''),
        'Keine weiteren Auftautermine geplant.');
  }

  function freezerPlanModal(){
    if(!sourceIsReal('lots')||!sourceIsReal('freezer')||!sourceIsReal('inventory'))
      return alert('Bitte zuerst den echten Cloud-Vorrat laden.');
    const lots=(state?.lots||[]).filter(lot=>!frozenStorageLocation(lot.storage_location)&&freezerLotQuantity(lot));
    if(!lots.length)return alert('Keine passende chargengenau erfasste Frischware vorhanden.');
    const options=lots.map(lot=>{
      const q=freezerLotQuantity(lot);
      return '<option value="'+esc(lot.id)+'">'+esc(freezerLotLabel(lot))+' · '+esc(fmtQty(q.quantity,q.unit))+'</option>';
    }).join('');
    const mealTargets=sourceIsReal('meals')?(state.meals||[])
      .filter(meal=>normalizedStatus(meal.status)==='planned'&&String(meal.meal_date)>=todayIso())
      .flatMap(meal=>(meal.ingredients||[]).filter(ing=>ing.inventory_id&&Number(ing.quantity)>0)
        .map(ing=>({
          id:String(ing.id),inventoryId:String(ing.inventory_id),
          date:String(meal.meal_date),title:String(meal.title||'Mahlzeit'),
          quantity:Number(ing.quantity),unit:String(ing.unit||'')
        }))):[];
    const mealOptions='<option value="">Noch keiner Mahlzeit zuordnen</option>'
      +mealTargets.map(use=>'<option data-meal-inventory="'+esc(use.inventoryId)+'" value="'+esc(use.id)+'">'
        +esc(fmtDate(use.date))+' · '+esc(use.title)+' · '+esc(fmtQty(use.quantity,use.unit))
        +'</option>').join('');
    const modal=addModal('❄️ Portion zum Einfrieren vormerken',
      '<form><p class="food-modal-copy-v544">Hier nur planen. Der Bestand ändert sich erst beim Klick auf „Eingefroren“ im TK-Tab.</p>'
      +'<label>Vorratscharge<select name="lot">'+options+'</select></label>'
      +'<label>Menge<input name="quantity" type="number" min="0.01" step="0.01" required inputmode="decimal"></label>'
      +'<label>Geplante Verwendung<select name="meal_ingredient_id">'+mealOptions+'</select></label>'
      +'<label>Auftauen beginnen am (optional)<input name="needed_on" type="date"></label>'
      +'<p class="food-modal-copy-v544">Als Termin wird bei Fleisch und Fisch zunächst der Vortag vorgeschlagen; bei Brot der Verwendungstag. Größere Stücke benötigen gegebenenfalls früheres Auftauen im Kühlschrank.</p>'
      +'<button class="food-action-v544" type="submit">Portion vormerken</button></form>',
      async form=>{
        const lot=lots.find(row=>String(row.id)===String(form.get('lot')));
        const q=freezerLotQuantity(lot);
        const amount=Number(form.get('quantity'));
        if(!q||!Number.isFinite(amount)||amount<=0||amount>q.quantity)
          throw new Error('Die Menge passt nicht zur ausgewählten Charge.');
        const mealId=String(form.get('meal_ingredient_id')||'');
        if(mealId&&(!sourceIsReal('meals')||!mealTargets.some(t=>t.id===mealId&&t.inventoryId===String(lot.inventory_id))))
          throw new Error('Diese Mahlzeit passt nicht zur Vorratscharge.');
        const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
        const result=await supabase.rpc('plan_food_freezer_portion',{
          p_source_lot_id:lot.id,p_quantity:amount,p_unit:q.unit,
          p_needed_on:String(form.get('needed_on')||'')||null,
          p_note:null,p_meal_ingredient_id:mealId||null
        });
        if(result.error)throw result.error;
        invalidateLoad();await render();
      });
    const lotField=modal?.querySelector('[name="lot"]');
    const mealField=modal?.querySelector('[name="meal_ingredient_id"]');
    const dateField=modal?.querySelector('[name="needed_on"]');
    const quantityField=modal?.querySelector('[name="quantity"]');
    const refreshTargets=()=>{
      const chosen=lots.find(lot=>String(lot.id)===String(lotField?.value));
      [...(mealField?.options||[])].forEach((option,index)=>{
        if(index===0)return;
        option.disabled=String(option.dataset.mealInventory||'')!==String(chosen?.inventory_id||'');
      });
      if(mealField)mealField.value='';
    };
    lotField?.addEventListener('change',refreshTargets);
    mealField?.addEventListener('change',()=>{
      const use=mealTargets.find(t=>t.id===String(mealField.value));
      const lot=lots.find(l=>String(l.id)===String(lotField?.value));
      if(!use||!lot)return;
      const kind=String(freezerLotLabel(lot)).toLocaleLowerCase('de-DE');
      const early=/(hähnchen|hack|fleisch|pute|rind|schwein|lachs|fisch)/.test(kind);
      if(dateField)dateField.value=plusDays(use.date,early?-1:0);
      const q=freezerLotQuantity(lot);
      if(!q||!quantityField)return;
      const unitA=String(use.unit).trim().toLowerCase(),unitB=String(q.unit).trim().toLowerCase();
      let inferred=null;
      if(unitA===unitB)inferred=use.quantity;
      else if(unitA==='kg'&&unitB==='g')inferred=use.quantity*1000;
      else if(unitA==='g'&&unitB==='kg')inferred=use.quantity/1000;
      if(inferred>0&&inferred<=q.quantity)quantityField.value=String(inferred);
    });
    refreshTargets();
    return modal;
  }

  function freezerPrepareModal(lotId){
    if(!sourceIsReal('freezer')||!sourceIsReal('lots'))return alert('Bitte zuerst den Cloud-Vorrat synchronisieren.');
    const lot=(state?.lots||[]).find(row=>String(row.id)===String(lotId));
    const info=freezerLotQuantity(lot);
    if(!lot||!info||!frozenStorageLocation(lot.storage_location))return alert('Diese TK-Portion ist nicht mehr verfügbar.');
    const source=freezerLotLabel(lot);
    const targets=(state.meals||[]).filter(m=>normalizedStatus(m.status)==='planned'&&!m.inventory_booked_at)
      .flatMap(m=>(m.ingredients||[]).filter(i=>String(i.inventory_id)===String(lot.inventory_id)
        &&String(i.unit)===String(info.unit)).map(i=>{
        const assigned=(state.freezer||[]).filter(p=>String(p.meal_ingredient_id||'')===String(i.id)
          &&['frozen','thawing','thawed'].includes(p.status))
          .reduce((s,p)=>s+(Number(p.quantity)||0),0);
        return {id:i.id,date:m.meal_date,title:m.title,free:Math.max(0,Number(i.quantity)-assigned)};
      })).filter(t=>t.free>0).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    const choices='<option value="">Keine Mahlzeit zuordnen</option>'+targets.map(t=>
      '<option value="'+esc(t.id)+'">'+esc(fmtDate(t.date)+' · '+t.title+' · frei '+fmtQty(t.free,info.unit))+'</option>').join('');
    const modal=addModal('❄️ Einzelportion auftauen',
      '<form><p class="food-modal-copy-v544">'+esc(source)+' · im TK '+esc(fmtQty(info.quantity,info.unit))+'</p>'
      +'<label>Wie viel möchtest du auftauen? ('+esc(info.unit)+')<input type="number" name="quantity" min="0.01" max="'+esc(info.quantity)+'" step="0.01" inputmode="decimal" value="'+esc(info.quantity)+'" required></label>'
      +'<label>Mahlzeit (optional)<select name="meal_ingredient_id">'+choices+'</select></label>'
      +'<label>Auftautermin / Verwendungstag<input type="date" name="needed_on" value="'+esc(todayIso())+'"></label>'
      +'<label>Aktion<select name="thaw_action">'
      +'<option value="plan">Später auftauen · bleibt im Tiefkühler</option>'
      +'<option value="start">Jetzt tatsächlich in den Kühlschrank gelegt · Auftauen starten</option>'
      +'</select></label>'
      +'<p class="food-modal-copy-v544">Nur bei bestätigtem Auftau-Start wechselt die Portion in den Kühlschrank. Die Gesamtmenge wird beim Auftauen nicht verbraucht.</p>'
      +'<button type="submit" class="food-action-v544">Einzelportion bestätigen</button></form>',
      async form=>{
        const amount=Number(form.get('quantity'));
        if(!Number.isFinite(amount)||amount<=0||amount>info.quantity)throw new Error('Die gewählte Menge ist nicht verfügbar.');
        const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
        const target=targets.find(t=>String(t.id)===String(form.get('meal_ingredient_id')||''));
        if(target&&amount>target.free+.000001)
          throw new Error('Für diese Mahlzeit fehlen nur noch '+fmtQty(target.free,info.unit)+'.');
        const method=target?'prepare_food_frozen_for_meal':'prepare_food_frozen_portion';
        const args=target
          ?{p_lot_id:lot.id,p_quantity:amount,p_needed_on:target.date,p_meal_ingredient_id:target.id}
          :{p_lot_id:lot.id,p_quantity:amount,p_needed_on:String(form.get('needed_on')||'')||null};
        const result=await supabase.rpc(method,args);
        if(result.error)throw result.error;
        if(String(form.get('thaw_action')||'plan')==='start'){
          const move=await supabase.rpc('advance_food_freezer_portion',{
            p_portion_id:result.data,p_action:'start_thaw'
          });
          if(move.error)throw new Error('Portion vorgemerkt; Auftau-Start nicht bestätigt: '+move.error.message);
        }
        invalidateLoad();await render();
      });
    const select=modal?.querySelector('[name="meal_ingredient_id"]');
    const qty=modal?.querySelector('[name="quantity"]');
    const date=modal?.querySelector('[name="needed_on"]');
    select?.addEventListener('change',()=>{
      const t=targets.find(t=>String(t.id)===String(select.value));
      if(qty){const max=t?Math.min(info.quantity,t.free):info.quantity;qty.max=String(max);qty.value=String(max);}
      if(date){date.disabled=Boolean(t);date.value=t?String(t.date):todayIso();}
    });
    return modal;
  }


  // V806: Eine physische Packungsabweichung ist etwas anderes als blosses Umportionieren.
  // Die zugehörige Mahlzeit und ggf. das reale Gesamtgewicht müssen atomar korrigiert werden.
  function freezerMeasuredQuantityModal(id){
    if(!sourceIsReal('freezer')||!sourceIsReal('lots')||!sourceIsReal('meals')){
      return alert('Bitte zuerst den aktuellen Vorrat und die Mahlzeiten synchronisieren.');
    }
    const part=(state?.freezer||[]).find(item=>String(item.id)===String(id));
    if(!part||part.status!=='planned')return alert('Die Gefrierportion ist nicht mehr als offen geplant.');
    const ingredientMeal=(state?.meals||[]).find(meal=>(meal.ingredients||[])
      .some(ing=>String(ing.id)===String(part.meal_ingredient_id||'')&&part.meal_ingredient_id));
    const ingredient=ingredientMeal?.ingredients?.find(ing=>String(ing.id)===String(part.meal_ingredient_id||''));
    const stock=(state?.inventory||[]).find(item=>String(item.id)===String(part.inventory_id));
    const oldAmount=Number(part.quantity);
    const name=stock?.name||part.label||'Lebensmittel';
    const mealLine=ingredientMeal
      ?'<p class="food-modal-copy-v544"><b>Zugeordnet:</b> '+esc(ingredientMeal.title)
       +' · '+esc(fmtDate(ingredientMeal.meal_date))+'<br>'
       +'Aktuelle Zutat: '+esc(fmtQty(ingredient?.quantity,ingredient?.unit))
       +'</p>'
      :'<p class="food-modal-copy-v544">Diese Portion hat keine direkt verknüpfte Mahlzeitenzutat. Der Vorrat wird nur bei einer echten Gewichtsabweichung korrigiert.</p>';
    const body='<form class="food-freezer-weigh-modal-v806">'
      +'<p class="food-modal-copy-v544"><b>'+esc(name)+'</b><br>Geplant: '+esc(fmtQty(oldAmount,part.unit))
      +' · Gesamtvorrat laut App: '+esc(fmtQty(stock?.quantity,stock?.unit))+'</p>'
      +mealLine
      +'<label>Tatsächlich abgewogen ('+esc(part.unit)+')'
      +'<input name="measured" type="number" min="0.01" step="0.01" inputmode="decimal" value="'+esc(oldAmount)+'" required></label>'
      +'<label>Was ist der Grund für die Abweichung?'
      +'<select name="reason">'
      +'<option value="shortfall">Tatsächlich weniger/mehr in der Packung · auch Gesamtvorrat korrigieren</option>'
      +'<option value="allocation">Nur anders portioniert · Gesamtvorrat bleibt unverändert</option>'
      +'</select></label>'
      +'<p data-food-freezer-weigh-summary class="food-modal-copy-v544"></p>'
      +'<p class="food-modal-copy-v544">Speichert die TK-Sollmenge, die verknüpfte geplante Mahlzeit und deren Nährwerte zusammen. Nichts wird dabei als gegessen markiert oder automatisch eingefroren.</p>'
      +'<button class="food-action-v544" type="submit">Gewicht und Planung übernehmen</button>'
      +'</form>';
    const modal=addModal('⚖️ TK-Portion abwiegen',body,async form=>{
      const raw=String(form.get('measured')||'').trim().replace(',','.');
      const measured=Number(raw);
      if(!Number.isFinite(measured)||measured<=0)throw new Error('Bitte die gemessene Portionsmenge eintragen.');
      if(measured===oldAmount)return false;
      const correctStock=String(form.get('reason')||'')==='shortfall';
      if(ingredientMeal&&ingredient){
        const proposed=ingredientMeal.ingredients.map(row=>String(row.id)===String(ingredient.id)
          ?{...row,quantity:Number(row.quantity)+(measured-oldAmount)}
          :row);
        if(!(await confirmDailyKcalChange(ingredientMeal,proposed)))return false;
      }
      const supabase=client();
      if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const result=await supabase.rpc('correct_food_freezer_portion_weight',{
        p_portion_id:id,p_actual_quantity:measured,p_adjust_inventory:correctStock,
        p_confirm_freezing:false
      });
      if(result.error){
        const msg=String(result.error.message||'');
        if(/PGRST202|Could not find the function|correct_food_freezer_portion_weight.*does not exist|not found in the schema cache/i.test(msg)){
          throw new Error('Die serverseitige TK-Gewichtskorrektur ist noch nicht aktiviert. Es wurde nichts geändert.');
        }
        throw result.error;
      }
      invalidateLoad();
      await render();
    });
    const input=modal?.querySelector('[name="measured"]');
    const reason=modal?.querySelector('[name="reason"]');
    const summary=modal?.querySelector('[data-food-freezer-weigh-summary]');
    const refresh=()=>{
      if(!summary)return;
      const amount=Number(String(input?.value||'').replace(',','.'));
      const delta=Number.isFinite(amount)?amount-oldAmount:0;
      const physical=reason?.value==='shortfall';
      const total=Number(stock?.quantity||0)+(physical?delta:0);
      const mealQty=Number(ingredient?.quantity||0)+delta;
      summary.textContent='Neue TK-Portion: '+fmtQty(amount,part.unit)
       +(ingredient? ' · Mahlzeitenzutat: '+fmtQty(mealQty,ingredient.unit):'')
       +' · Gesamtvorrat danach: '+fmtQty(total,stock?.unit||part.unit)
       +(physical?' (echte Waagenkorrektur)':' (nur umportioniert)');
    };
    input?.addEventListener('input',refresh);
    reason?.addEventListener('change',refresh);
    refresh();
    return modal;
  }

  function freezerDueModal(id){
    if(!sourceIsReal('freezer'))return alert('Die TK-Daten sind gerade nicht sicher geladen.');
    const portion=(state?.freezer||[]).find(item=>String(item.id)===String(id));
    if(!portion)return;
    return addModal('Auftau-Termin festlegen','<form><p class="food-modal-copy-v544">'
      +esc((state.inventory||[]).find(item=>item.id===portion.inventory_id)?.name||'Portion')
      +' · '+esc(fmtQty(portion.quantity,portion.unit))+'</p>'
      +'<label>Auftauen beginnen am<input type="date" name="date" value="'+esc(portion.needed_on||'')+'"></label>'
      +'<button type="submit" class="food-action-v544">Speichern</button></form>',
      async form=>{
        const supabase=client();if(!supabase)throw new Error('Keine Cloud-Verbindung.');
        const result=await supabase.rpc('set_food_freezer_due_date',{p_portion_id:id,p_needed_on:String(form.get('date')||'')||null});
        if(result.error)throw result.error;
        invalidateLoad();await render();
      });
  }

  async function freezerTransition(id,action){
    if(!sourceIsReal('freezer')||!sourceIsReal('lots'))throw new Error('Bitte erst den aktuellen Cloud-Bestand laden.');
    const supabase=client();if(!supabase)throw new Error('Keine Cloud-Verbindung.');
    const result=await supabase.rpc('advance_food_freezer_portion',{p_portion_id:id,p_action:action});
    if(result.error)throw result.error;
    invalidateLoad();await render();
  }

  async function freezerTrackLot(lotId){
    if(!sourceIsReal('freezer')||!sourceIsReal('lots'))throw new Error('Cloud-Bestand ist nicht geladen.');
    const supabase=client();if(!supabase)throw new Error('Keine Cloud-Verbindung.');
    const result=await supabase.rpc('track_food_frozen_lot',{p_lot_id:lotId});
    if(result.error)throw result.error;
    invalidateLoad();await render();
  }

  function createInventorySearchContext(data){
    const nextUses=inventoryNextUseDates(data);
    const collator=new Intl.Collator('de-DE',{sensitivity:'base',numeric:true});
    const productsByInventoryId=new Map();
    const productById=new Map((data.products||[]).map(product=>[String(product.id),product]));
    for(const product of (data.products||[])){
      if(!product?.inventory_id)continue;
      const key=String(product.inventory_id);
      if(!productsByInventoryId.has(key))productsByInventoryId.set(key,[]);
      productsByInventoryId.get(key).push(product);
    }

    const haystacks=new Map();
    for(const item of (data.inventory||[])){
      const products=productsByInventoryId.get(String(item.id))||[];
      const haystack=[
        item.name,item.family_name,item.variant_label,
        item.catalog_family_name,item.catalog_group_label,item.catalog_variant_label,item.note,
        ...products.flatMap(product=>[product.brand,product.product_name,product.variant,product.category,product.barcode])
      ].filter(Boolean).join(' ').toLocaleLowerCase('de-DE');
      haystacks.set(String(item.id),haystack);
    }
    return {data,nextUses,collator,productsByInventoryId,productById,haystacks};
  }

  function inventoryResults(context){
    const {data,nextUses,collator,productsByInventoryId,productById,haystacks}=context;
    const needle=String(inventorySearch||'').trim().toLocaleLowerCase('de-DE');
    const regular=(data.inventory||[]).filter(item=>{
      const name=String(item.name||'').trim().toLocaleLowerCase('de-DE');
      if(name==='knoblauchknollen'||name==='knoblauchzehen')return false;
      return !needle||(haystacks.get(String(item.id))||'').includes(needle);
    });
    const isActuallyEmpty=item=>{
      const quantity=num(item.quantity);
      return item.pending_weighing!==true&&quantity!==null&&quantity<=0;
    };
    const allAvailable=regular.filter(item=>!isActuallyEmpty(item));
    const availableRows=inventoryLocationTab==='frisch'
      ?allAvailable.filter(item=>{
        const lots=(data.lots||[]).filter(lot=>String(lot.inventory_id)===String(item.id));
        if(!lots.length)return true; // legacy stock without lots stays visible
        const totalTracked=lots.reduce((sum,lot)=>sum+(freezerLotQuantity(lot)?.quantity||0),0);
        const freshTracked=lots.filter(lot=>!stockLotDisplayIsFrozen(lot,productById.get(String(lot.product_id))))
          .reduce((sum,lot)=>sum+(freezerLotQuantity(lot)?.quantity||0),0);
        return freshTracked>0||Number(item.quantity||0)-totalTracked>.001;
      })
      :allAvailable;
    const emptyRows=inventoryLocationTab==='alle'?regular.filter(isActuallyEmpty):[];
    const isDrink=item=>(productsByInventoryId.get(String(item.id))||[]).some(product=>
      String(product?.category||'').trim().toLocaleLowerCase('de-DE')==='getränke'
    );
    const toCard=item=>({
      name:item.name||'',
      family:String(item.catalog_family_name||item.family_name||item.name||'').trim(),
      group:String(item.catalog_group_label||'').trim(),
      variant:String(item.catalog_variant_label||item.variant_label||item.name||'').trim(),
      display:String(item.catalog_variant_label||item.variant_label||item.name||'').trim(),
      html:inventoryCard(item,nextUses)
    });

    const foodCards=availableRows.filter(item=>!isDrink(item)).map(toCard);
    const drinkCards=availableRows.filter(isDrink).map(toCard);
    const emptyCards=emptyRows.map(toCard).sort((a,b)=>collator.compare(String(a.family||''),String(b.family||''))||collator.compare(String(a.variant||''),String(b.variant||'')));

    const garlic=garlicCard(data);
    const garlicState=garlicParts(data);
    const garlicMatches=!needle||'knoblauch knollen zehen knolle zehe'.includes(needle);
    if(garlic&&garlicMatches&&(garlicState.bulbs>0||garlicState.cloves>0)){
      foodCards.push({name:'Knoblauch',family:'Knoblauch',group:'',variant:'Knollen & Zehen',display:'Knollen & Zehen',html:garlic});
    }

    const familyLayout=cards=>{
      const families=new Map();
      cards.forEach(card=>{
        const family=card.family||card.name||'Sonstiges';
        if(!families.has(family))families.set(family,[]);
        families.get(family).push(card);
      });
      const familyNames=[...families.keys()].sort((a,b)=>collator.compare(a,b));
      return familyNames.map(family=>{
        const children=families.get(family);
        const grouped=new Map();
        for(const child of children){
          const group=child.group||'';
          if(!grouped.has(group))grouped.set(group,[]);
          grouped.get(group).push(child);
        }
        const groups=[...grouped.keys()].sort((a,b)=>{
          if(!a&&!b)return 0;
          if(!a)return -1;
          if(!b)return 1;
          return collator.compare(a,b);
        });
        const body=groups.map(group=>{
          const variants=grouped.get(group).sort((a,b)=>collator.compare(String(a.variant||a.name||''),String(b.variant||b.name||'')));
          const grid='<div class="food-inventory-grid-v544">'+variants.map(item=>item.html).join('')+'</div>';
          return group
            ?'<div class="food-inventory-subgroup-v736"><div class="food-inventory-subgroup-head-v736"><strong>'+esc(group)+'</strong><span>'+variants.length+' '+(variants.length===1?'Variante':'Varianten')+'</span></div>'+grid+'</div>'
            :grid;
        }).join('');
        return '<section class="food-inventory-family-v694"><div class="food-inventory-family-head-v694"><strong>'+esc(family)+'</strong><span>'+children.length+' '+(children.length===1?'Variante':'Varianten')+'</span></div>'+body+'</section>';
      }).join('');
    };

    const group=(label,cards)=>cards.length
      ?'<section class="food-inventory-group-v690"><div class="food-inventory-group-head-v690"><strong>'+esc(label)+'</strong><span>'+cards.length+' '+(cards.length===1?'Variante':'Varianten')+'</span></div>'+familyLayout(cards)+'</section>'
      :'';
    const availableGroups=group('Lebensmittel',foodCards)+group('Getränke',drinkCards);
    const unavailable=emptyCards.length
      ?'<details class="food-inventory-empty-group-v705" data-food-empty-group '+((needle||unavailableInventoryOpen)?'open':'')+'><summary><span><strong>Nicht vorrätig</strong><small>Aktuell 0 Bestand</small></span><b>'+emptyCards.length+'</b></summary><div class="food-inventory-empty-body-v705">'+familyLayout(emptyCards)+'</div></details>'
      :'';
    const emptyCopy=needle?'Keine passenden Vorräte gefunden.':'Der Vorrat ist leer.';
    return availableGroups+unavailable||'<div class="food-inventory-grid-v544"><div class="food-empty-card-v544"><h4>'+esc(emptyCopy)+'</h4></div></div>';
  }

  function inventoryView(data){
    const tools='<div class="food-inventory-tools-v697"><label><span>Vorrat durchsuchen</span><input type="search" data-food-inventory-search value="'+esc(inventorySearch)+'" placeholder="Familie, Variante, Marke, Produkt, Barcode …" autocomplete="off"></label><small>Sortierung: A–Z nach Familie, Gruppe und Variante</small></div>';
    const freezerModes=[['alle','Alle'],['frisch','Frisch'],['tk','❄️ TK'],['auftauen','Auftauen']];
    const filterBar='<nav class="food-freezer-tabs-v784" aria-label="Vorrat nach Lagerzustand">'
      +freezerModes.map(([id,label])=>'<button type="button" data-food-inventory-mode="'+id+'" aria-pressed="'+(inventoryLocationTab===id)+'" class="'+(inventoryLocationTab===id?'active':'')+'">'+esc(label)+'</button>').join('')
      +'</nav>';
    const special=inventoryLocationTab==='tk'||inventoryLocationTab==='auftauen';
    inventorySearchContext=special?null:createInventorySearchContext(data);
    const contentBody=special?freezerBoardMarkup(data,inventoryLocationTab)
      :tools+'<div data-food-inventory-results>'+inventoryResults(inventorySearchContext)+'</div>';
    const actions=special
      ?(inventoryLocationTab==='tk'
        ?'<button type="button" class="food-action-v544 compact" data-food-freezer-add>+ Einfrieren planen</button>'
        :'')
      :'<button type="button" class="food-action-v544 compact" data-food-add-inventory>+ Vorrat</button>';
    return '<div class="food-section-head-v544"><div><span>VORRAT</span><h3>Was wirklich da ist</h3></div>'+actions+'</div>'
      +filterBar+contentBody;
  }

  // V959 / #542: existing physical stock and a planning deadline are different
  // facts. Use a chronological *conditional* reservation for older produce;
  // never create stock, certify safety or change an actual lot here.
  const shoppingDateValue=value=>/^\d{4}-\d{2}-\d{2}$/.test(String(value||'').slice(0,10))?String(value).slice(0,10):null;
  const shoppingProduceLots=(data,stock)=>(data.lots||[]).filter(lot=>String(lot.inventory_id)===String(stock.id)
    &&!/tk|tiefkühl|gefrier|freezer|frozen/i.test(String(lot.storage_location||'')));
  function shoppingWholeFruitLotCount(lot){
    const gross=Number(lot.batch_data?.gross_piece_weight_g);
    const count=Number(lot.unopened_packages);
    // A weighed whole fruit is evidence, an arbitrary gram-based lot is not.
    return lot.package_unit==='g'&&Number.isFinite(gross)&&gross>0&&Math.abs(Number(lot.package_quantity)-gross)<1e-8
      &&Number.isInteger(count)&&count>0?count:0;
  }
  function shoppingProduceStockAmount(data,stock,unit,kind){
    const direct=inventoryQuantityInUnit(stock,unit);
    if(!direct.unitMismatch||kind!=='fruit'||unit!=='Stück'||stock.unit!=='g')return direct;
    const measured=shoppingProduceLots(data,stock).filter(lot=>shoppingWholeFruitLotCount(lot)>0);
    const grams=measured.reduce((n,lot)=>n+shoppingWholeFruitLotCount(lot)*Number(lot.package_quantity),0);
    const count=measured.reduce((n,lot)=>n+shoppingWholeFruitLotCount(lot),0);
    return count>0&&grams<=Number(stock.quantity)+1e-8?{available:count,converted:true,unitMismatch:false}:direct;
  }
  // A positive inspection records what the user saw TODAY on this exact
  // lot. It never extends a manufacturer date or changes inventory quantities.
  function shoppingLotReviewedToday(lot,day=todayIso()){
    const mark=lot?.batch_data?.shopping_review_v960;
    return mark?.status==='good'&&mark.checked_on===day
      &&Boolean(lot.updated_at)&&Boolean(mark.checked_at)
      &&Number.isFinite(Date.parse(lot.updated_at))
      &&Date.parse(lot.updated_at)===Date.parse(mark.checked_at);
  }
  function datedProduceShoppingLedger(data,stockInfo,need,reservedLots=null){
    const policy=window.ModFoodFreshnessV913;
    if(!policy||!Array.isArray(data.lots))return null;
    const kind=policy.classify({name:need.label});
    if(!['fruit','vegetable'].includes(kind))return null;
    const rows=stockInfo.stock?[stockInfo.stock]:(stockInfo.rows||[]);
    const ledger=[];
    for(const stock of rows){
      if(!stock||stock.is_active===false||stock.pending_weighing)continue;
      if(/\b(tk|tiefkühl|tiefgekühlt|gefroren|frozen)\b/i.test(String(stock.name||'')))continue;
      const limit=shoppingProduceStockAmount(data,stock,need.unit,kind);
      if(limit.unitMismatch||!(limit.available>0))continue;
      const entries=[];
      let recorded=0;
      for(const lot of shoppingProduceLots(data,stock)){
        const bought=shoppingDateValue(lot.purchased_on);
        const product=(data.products||[]).find(p=>p.id===lot.product_id);
        const end=policy.deadline(bought,kind,{mhd:lot.best_before_date,openedOn:lot.batch_data?.opened_on||lot.batch_data?.opened_at||lot.opened_at,item:stock,product});
        const dataType=String(lot.batch_data?.date_type||lot.batch_data?.expiry_type||'');
        const opened=shoppingDateValue(lot.batch_data?.opened_on||lot.batch_data?.opened_at||lot.opened_at);
        const explicitOpenDays=Number(product?.product_data?.after_open_use_within_days);
        const explicitInclusive=Number(product?.product_data?.max_calendar_days_from_open_including_opening_day);
        const hardEnd=[
          shoppingDateValue(lot.batch_data?.use_by),
          shoppingDateValue(lot.batch_data?.use_by_current_lot),
          /use.by|verbrauchsdatum/i.test(dataType)?shoppingDateValue(lot.best_before_date):null,
          opened&&Number.isInteger(explicitOpenDays)&&explicitOpenDays>0?plusDays(opened,explicitOpenDays):null,
          opened&&Number.isInteger(explicitInclusive)&&explicitInclusive>0?plusDays(opened,explicitInclusive-1):null
        ].filter(Boolean).sort()[0]||null;
        const q=(value,unit)=>inventoryQuantityInUnit({...stock,quantity:Number(value)||0,unit:unit||stock.unit},need.unit).available;
        const amount=kind==='fruit'&&stock.unit==='g'&&need.unit==='Stück'
          ?shoppingWholeFruitLotCount(lot)
          :q((Number(lot.unopened_packages)||0)*(Number(lot.package_quantity)||0),lot.package_unit)+q(lot.opened_remaining_quantity,lot.opened_remaining_unit);
        recorded+=amount;
        const reserved=Number(reservedLots?.get(String(lot.id)))||0;
        if(amount>reserved)entries.push({id:String(lot.id),bought,end:shoppingDateValue(end),hardEnd,available:amount-reserved,reviewedToday:shoppingLotReviewedToday(lot)});
      }
      // A genuine booked quantity without a complete lot/date can only be
      // reserved for checking, never passed off as a verified fresh lot.
      // Do not refill an expired or previously reserved physical lot.
      const unmatched=Math.max(0,limit.available-recorded);
      const unknownId='unverified-stock:'+String(stock.id);
      if(unmatched>(Number(reservedLots?.get(unknownId))||0))
        entries.push({id:unknownId,bought:null,end:null,hardEnd:null,available:unmatched-(Number(reservedLots?.get(unknownId))||0)});
      let remaining=limit.available;
      for(const entry of entries.sort((a,b)=>(a.end||'9999-12-31').localeCompare(b.end||'9999-12-31'))){
        entry.available=Math.min(remaining,entry.available);
        remaining-=entry.available;
        if(entry.available>0)ledger.push(entry);
      }
    }
    return ledger.sort((a,b)=>(a.end||'9999-12-31').localeCompare(b.end||'9999-12-31'));
  }
  function takeDatedProduce(ledger,uses){
    let supplied=0,shortageDate=null;const missingUses=[],reviewUses=[];
    for(const use of [...uses].sort((a,b)=>a.date.localeCompare(b.date)||(['breakfast','lunch','snack','dinner'].indexOf(a.mealType)-['breakfast','lunch','snack','dinner'].indexOf(b.mealType)))){
      let missing=Number(use.quantity)||0;
      for(const lot of ledger){
        if(missing<=1e-8)break;
        if((lot.bought&&use.date<lot.bought)||(lot.hardEnd&&use.date>lot.hardEnd))continue;
        const take=Math.min(missing,lot.available);
        if(take<=0)continue;
        lot.available-=take;missing-=take;supplied+=take;
        if(!lot.reviewedToday&&(!lot.bought||!lot.end||use.date>lot.end))
          reviewUses.push({date:use.date,quantity:take,lotId:lot.id,plannedUntil:lot.end});
      }
      if(missing>1e-8){if(!shortageDate)shortageDate=use.date;missingUses.push({...use,quantity:missing});}
    }
    return {supplied,shortageDate,missingUses,reviewUses};
  }

  function deriveShopping(data,stockReviews=[]){
    const needs=new Map(), presenceNeeds=new Map();
    const plannedCartKeys=new Set([...(data.cart||[]).map(row=>String(row.shopping_key||'')),...(data.pendingShoppingKeys||[]).map(String)]);
    const realInventory=(data.inventory||[]).filter(row=>row.is_active!==false);
    const inventoryByIdForShopping=new Map((data.inventory||[]).map(stock=>[stock.id,stock]));
    const productsByInventoryId=new Map((data.products||[]).filter(product=>product.active!==false&&product.inventory_id).map(product=>[product.inventory_id,product]));
    const holidayShopping=christmasShopping2026(data.extraShoppingDays);
    data.meals
      .filter(meal=>meal.meal_date>=todayIso()&&(meal.meal_date<=planningHorizonIso()||(holidayShopping&&meal.meal_date<='2026-12-28'))&&normalizedStatus(meal.status)==='planned')
      .forEach(meal=>(meal.ingredients||[]).forEach(item=>{
        if((meal.leftover_id||meal.source_meal_id)&&item.eaten_only_extra!==true)return;
        const name=ingredientName(item);
        if(isNonShoppingIngredient(name))return;
        const quantity=num(item.quantity);
        if(quantity===null||quantity<=0){
          if(String(item.unit||'').trim().toLowerCase()==='nach belieben'&&seasoningByTaste(item)){
            const key=normalizedIngredient(name);
            const old=presenceNeeds.get(key);
            if(!old||meal.meal_date<old.date)presenceNeeds.set(key,{name,date:meal.meal_date,mealType:meal.meal_type,item});
          }
          return;
        }
        const unit=String(item.unit||'').trim();
        // Recipe nutrition remains in grams, but grocery stock counts whole fruit.
        // Generic apple recipes have no inventory_id: use the actual available
        // apple-family variety (e.g. 6 Pink Lady), not an unrelated apple SKU.
        const linkedStock=inventoryByIdForShopping.get(item.inventory_id)||null;
        const namedFruit=normalizedIngredient(name,unit).toLocaleLowerCase('de-DE');
        const fruitFamily=unit==='g'&&!item.inventory_id
          ?(['apfel','äpfel'].includes(namedFruit)?'apfel'
            :namedFruit==='mandarine'?'mandarinen/clementinen'
            :namedFruit==='avocado'?'avocado':/^(?:mango|mango frisch|mango, frisch|mango \(essbar\))$/.test(namedFruit)?'mango':null)
          :null;
        const fruitFamilyStock=fruitFamily
          ?(data.inventory||[])
            .filter(stock=>stock.is_active!==false&&stock.unit==='Stück'
              &&normalizedIngredient(stock.family_name)===fruitFamily)
            .sort((a,b)=>Math.max(0,Number(b.quantity)||0)-Math.max(0,Number(a.quantity)||0))[0]||null
          :null;
        const pieceStock=linkedStock||fruitFamilyStock;
        const onionPlan=onionProjectionForItem(item,data);
        const pieceData=productsByInventoryId.get(pieceStock?.id)?.product_data||{};
        const pieceWeight=Number(pieceData.edible_weight_per_piece_g
          ||pieceData.edible_weight_per_piece_estimated_g||pieceData.piece_weight_g);
        const gramsToPieces=!onionPlan&&unit==='g'&&pieceStock?.unit==='Stück'
          &&Number.isFinite(pieceWeight)&&pieceWeight>0;
        // Mango is recorded as a whole fruit, not measured edible grams.
        // One fruit per recipe is a provisional grocery count, never a nutrition conversion.
        const wholeMango=unit==='g'&&fruitFamily==='mango'&&(!pieceStock||pieceStock.unit==='Stück');
        const shoppingUnit=gramsToPieces||wholeMango?'Stück':unit;
        // The saved 150 g Pink Lady weight is estimated. A 160 g snack is
        // one fruit, not two; allow 10% size variation when budgeting pieces.
        // Linked products keep their existing exact gram-to-piece behaviour.
        const shoppingQuantity=wholeMango?(gramsToPieces?Math.max(1,Math.ceil(quantity/pieceWeight)):1):gramsToPieces
          ?(fruitFamily?Math.max(1,Math.ceil(quantity/(pieceWeight*1.1)-1e-8)):quantity/pieceWeight)
          :quantity;
        // Isoclear flavours share availability but not nutritional metadata.
        // Count their combined stock ONCE and merge demand into one family key.
        const isIsoclearFamily=item?.explicit_stock_selection!==true&&String(linkedStock?.family_name||'').trim().toLocaleLowerCase('de-DE')
          ==='esn isoclear whey protein isolate';
        // V861: Preparation qualifiers are not separate grocery products.
        // Preserve the recipe ingredient itself for nutrition and cooking.
        const frozenNeed=/\b(tk|tiefkühl|tiefgekühlt|gefroren|tiefgefroren)\b/i.test(name);
        const explicitName=window.__modFoodStockResolverV746?.explicitVariantStockName?.(item);
        const shoppingName=explicitName|| (isIsoclearFamily?linkedStock.family_name
          :/^karotten (?:warm|rohkost|roh)$/i.test(name)?'Karotten'
          :(/^körniger frischkäse$/i.test(name)&&/leicht/i.test(String(item.label||'')))?'Körniger Frischkäse leicht'
          :fruitFamily==='mango'?'Mango frisch':name);
        const resolvedFamily=ingredientStockInfo(
          {inventory_id:item.inventory_id||null,name:shoppingName,label:item.label,unit:shoppingUnit,explicit_stock_selection:item.explicit_stock_selection===true},
          data.inventory||[],inventoryByIdForShopping,
          new Map((data.inventory||[]).map(row=>[normalizedIngredient(row.name,row.unit),row])),data.aliases||[]
        );
        // All generic family demands share one stock ledger. Otherwise two
        // recipe variants can each incorrectly count the same 500 g twice.
        const requestedProduce=window.ModFoodFreshnessV913?.classify?.({name:shoppingName});
        const unrelatedProduceFamily=['fruit','vegetable'].includes(requestedProduce)&&resolvedFamily?.family
          &&window.ModFoodFreshnessV913?.classify?.({name:resolvedFamily.familyName})!==requestedProduce;
        const sharedFamily=isIsoclearFamily
          ?linkedStock.family_name
          :resolvedFamily?.family&&!unrelatedProduceFamily?(resolvedFamily.onionColor==='rote'?'Rote Zwiebel':resolvedFamily.onionColor==='gelbe'?'Gelbe Zwiebel':resolvedFamily.familyName):null;
        const stockId=sharedFamily?null:(explicitName?resolvedFamily.stock?.id||null:item.inventory_id||null);
        // Do not collapse an explicitly frozen ingredient into the fresh family.
        const familyLabel=sharedFamily&&(frozenNeed||resolvedFamily?.familyMode==='frozen')&&!/\b(tk|tiefkühl|tiefgekühlt|gefroren|tiefgefroren)\b/i.test(sharedFamily)?sharedFamily+' TK':sharedFamily&&resolvedFamily?.familyMode==='fresh'&&!/\bfrisch\b/i.test(sharedFamily)?sharedFamily+' frisch':sharedFamily;
        const normalizedFamily=familyLabel?normalizedIngredient(familyLabel,shoppingUnit):null;
        const canonical=normalizedFamily||normalizedIngredient(shoppingName,shoppingUnit);
        const key=sharedFamily
          ?'family|'+canonical+'|'+shoppingUnit.toLocaleLowerCase('de-DE')
          :(stockId?'stock|'+stockId+'|'+shoppingUnit:'free|'+canonical+'|'+shoppingUnit.toLocaleLowerCase('de-DE'));
        const current=needs.get(key)||{inventory_id:stockId,label:familyLabel||shoppingName,canonical,unit:shoppingUnit,explicitVariant:Boolean(explicitName),variantEvidence:explicitName?String(item.label||name):null,required:0,uses:[]};
        current.required+=shoppingQuantity;
        current.uses.push({date:meal.meal_date,mealType:meal.meal_type,quantity:shoppingQuantity,ingredientId:item.id||null});
        if(current.canonical==='pfeffer schwarz')current.label='Pfeffer schwarz';
        if(current.canonical==='knoblauchzehen')current.label='Knoblauchzehen';
        needs.set(key,current);
      }));

    const inventoryRows=(data.inventory||[]).filter(item=>item.is_active!==false);
    const inventoryById=new Map(inventoryRows.map(item=>[item.id,item]));
    const inventoryByName=new Map(inventoryRows.map(item=>[normalizedIngredient(item.name,item.unit),item]));
    const gaps=[];
    // Presence-only requirements never consume a fictitious gram quantity.
    // A package is a purchase suggestion, with actual contents verified on the receipt.
    if(window.__modFoodStockResolverV746?.resolve){
      for(const need of presenceNeeds.values()){
        const info=window.__modFoodStockResolverV746.resolve({item:{...need.item,name:need.name,unit:''},inventoryRows:realInventory,inventoryAliases:data.aliases||[]});
        const presence=window.__modFoodStockResolverV746.presenceStatus?.(info)||(info.available>0?'present':'missing');
        if(presence==='present')continue;
        const matches=info.rows||[];
        if(presence==='unknown'&&matches.some(row=>row.quantity===null)){
          stockReviews.push({label:need.name,currentStock:'Vorratsmenge unbekannt',date:need.date,message:'Vorhandensein prüfen; erst bei bestätigtem Fehlbestand nachkaufen.'});
          continue;
        }
        if(matches.length&&matches.every(row=>row.shopping_excluded===true&&!row.pending_weighing))continue;
        const buyFrom=regularShoppingDate(need.date,need.mealType,data.extraShoppingDays);
        gaps.push({label:need.name,unit:'Packung',missing:1,required:1,available:0,currentAvailable:0,
          inventory_id:null,buyFrom:buyFrom<todayIso()&&!christmasPurchaseDate(need.date,need.mealType,data.extraShoppingDays)?todayIso():buyFrom,shortageDate:need.date,
          uses:[],presenceOnly:true,stockUnverified:matches.some(row=>row.pending_weighing===true)});
      }
    }
    const projection=window.ModFoodFreshnessV913?.projectRestUsage?.({...data,today:todayIso(),conditionalExisting:true,resolveStock:use=>window.__modFoodStockResolverV746?.resolve({item:use,inventoryRows,inventoryAliases:data.aliases||[]})});
    const projectedCoverage=new Map((projection?.coverage||[]).filter(row=>row.ingredientId).map(row=>[String(row.ingredientId),row]));
    const measuredOnionCoverage=new Set();
    for(const meal of data.meals||[])for(const item of meal.ingredients||[]){
      const plan=onionProjectionForItem(item,data);
      if(!plan)continue;
      const id=String(item.id);
      measuredOnionCoverage.add(id);
      projectedCoverage.set(id,{ingredientId:id,date:meal.meal_date,unit:plan.unit,requested:Number(plan.requested),
        supplied:Math.max(0,Number(plan.requested)-Number(plan.remaining)),
        reviewQuantity:(plan.allocations||[]).filter(part=>part.requires_review).reduce((n,part)=>n+Number(part.quantity),0)});
    }
    const reviewedLotIds=new Set((data.lots||[]).filter(lot=>shoppingLotReviewedToday(lot)).map(lot=>String(lot.id)));
    const conditionalLots=new Map();
    for(const allocation of projection?.allocations||[]){
      if(!allocation.requiresReview||!allocation.ingredientId)continue;
      const key=String(allocation.ingredientId);
      const group=conditionalLots.get(key)||[];
      group.push(allocation);conditionalLots.set(key,group);
    }
    const projectedReviewUses=row=>{
      if(!(Number(row.reviewQuantity)>0))return [];
      const allocations=conditionalLots.get(String(row.ingredientId))||[];
      const pending=allocations.filter(part=>!reviewedLotIds.has(String(part.lotId)));
      if(allocations.length&&!pending.length)return [];
      if(!pending.length)return [{date:row.date,quantity:row.reviewQuantity}];
      // Convert the total conditional recipe quantity proportionally from
      // the actual lot allocation, without changing its unit or stock.
      const total=allocations.reduce((n,part)=>n+(Number(part.quantity)||0),0);
      return pending.map(part=>({date:row.date,quantity:total>0?row.reviewQuantity*Number(part.quantity)/total:row.reviewQuantity,lotId:part.lotId}));
    };

    const shortageDateFor=(need,available)=>{
      let remaining=Math.max(0,available||0);
      const byDate=new Map();
      need.uses.forEach(use=>byDate.set(use.date,(byDate.get(use.date)||0)+use.quantity));
      for(const [date,quantity] of [...byDate.entries()].sort((a,b)=>a[0].localeCompare(b[0]))){
        if(remaining>=quantity){remaining-=quantity;continue;}
        return date;
      }
      return null;
    };

    const reservedStock=new Map(),reservedLots=new Map();
    // Reserve exact variants first so a flexible family cannot count the same physical stock twice.
    [...needs.values()].sort((a,b)=>Number(b.explicitVariant)-Number(a.explicitVariant)).forEach(need=>{
      const normalizedNeed=need.canonical||normalizedIngredient(need.label,need.unit);

      if(normalizedNeed==='knoblauchzehen'){
        const cloveStock=inventoryByName.get('knoblauchzehen');
        const bulbStock=inventoryRows.find(item=>String(item.name||'').trim().toLocaleLowerCase('de-DE')==='knoblauchknollen')||null;
        const cloveInfo=inventoryQuantityInUnit(cloveStock,'Zehe');
        const available=cloveInfo.available;
        const missing=Math.max(0,need.required-available);
        const bulbsAvailable=String(bulbStock?.unit||'')==='Knolle'?Math.max(0,num(bulbStock?.quantity)||0):0;
        if(missing>0&&bulbsAvailable<=0){
          const shortageDate=shortageDateFor(need,available);
          gaps.push({...need,inventory_id:null,available,currentAvailable:available,missing,label:'Knoblauchzehen',garlic:true,purchaseInventoryId:bulbStock?.id||null,purchaseName:'Knoblauchknollen',purchaseQuantity:1,purchaseUnit:'Knolle',shortageDate,buyFrom:shortageDate});
        }
        return;
      }

      let stockInfo=ingredientStockInfo(
        {inventory_id:need.inventory_id||null,name:need.label,label:need.variantEvidence||need.label,unit:need.unit},
        inventoryRows,inventoryById,inventoryByName,data.aliases||[]
      );
      // V1/V842: Verified product-family aliases for the grocery forecast only.
      // This never changes recipes, nutrition, lots, or physical inventory.
      // Preserve white/brown almond butter and light/regular cheese identity.
      if(!(Number(stockInfo?.available)>0)){
        const aliases={
          'mandelmus':'mandelmus weiß',
          'körniger frischkäse leicht':'körniger frischkäse'
        };
        const target=aliases[normalizedNeed]||null;
        if(target){
          const candidates=inventoryRows.filter(row=>
            normalizedIngredient(row.family_name||'',need.unit)===target);
          const isConfirmedLight=target!=='körniger frischkäse'||candidates.every(row=>{
            const products=(data.products||[]).filter(product=>product.active!==false
              &&String(product.inventory_id||'')===String(row.id));
            return products.length>0&&products.every(product=>
              /leicht|0[,.]4\s*%|0[,.]5\s*%/i.test(
                String(product.variant||'')+' '+String(product.product_name||'')));
          });
          if(candidates.length&&isConfirmedLight){
            let available=0,compatible=0,converted=false;
            candidates.forEach(row=>{
              const measured=inventoryQuantityInUnit(row,need.unit);
              if(!measured.unitMismatch){
                available+=Math.max(0,Number(measured.available)||0);
                compatible++;
                converted=converted||measured.converted;
              }
            });
            if(compatible)stockInfo={
              ...stockInfo,available,family:true,familyName:candidates[0].family_name,
              rows:candidates,stock:null,converted,unitMismatch:false
            };
          }
        }
      }
      // Do not let a brand flavour / unrelated alias satisfy a fruit or vegetable.
      const needKind=window.ModFoodFreshnessV913?.classify?.({name:need.label});
      if(['fruit','vegetable'].includes(needKind)){
        const candidates=stockInfo.stock?[stockInfo.stock]:(stockInfo.rows||[]);
        if(candidates.length&&!candidates.some(row=>window.ModFoodFreshnessV913.classify(row)===needKind||window.ModFoodFreshnessV913.classify({name:row.family_name})===needKind)){
          stockInfo={available:0,unitMismatch:false,converted:false,rows:[],stock:null,family:false};
        }
      }
      // Capture the physical aggregate BEFORE any projected reservation.
      const physicalRows=stockInfo.stock?[stockInfo.stock]:(stockInfo.rows||[]);
      if(needKind==='fruit'&&need.unit==='Stück'&&stockInfo.unitMismatch){
        const measured=physicalRows.map(row=>shoppingProduceStockAmount(data,row,need.unit,needKind));
        const count=measured.reduce((n,x)=>n+(x.available||0),0);
        if(count>0)stockInfo={...stockInfo,available:count,converted:true,unitMismatch:false};
      }
      const hasMeasuredOnionCoverage=need.uses.some(use=>measuredOnionCoverage.has(String(use.ingredientId)));
      if(hasMeasuredOnionCoverage&&need.unit==='g'){
        const ids=new Set(physicalRows.map(row=>String(row.id)));
        const measured=(data?.onionPlan?.[0]?.pieces||[]).filter(piece=>ids.has(String(piece.inventory_id)))
          .reduce((n,piece)=>n+Math.max(0,Number(piece.remaining_weight_g)||0),0);
        if(measured>0)stockInfo={...stockInfo,available:Number(stockInfo.available||0)+measured,converted:true,unitMismatch:false};
      }
      const physicalAvailable=Math.max(0,Number(stockInfo.available)||0);
      const physicalText=physicalRows.filter(row=>Number(row.quantity)>0).map(row=>fmtQty(Number(row.quantity),row.unit)).join(' + ');
      const physicalStockLabel=physicalAvailable>0?fmtQty(physicalAvailable,need.unit)
        +(stockInfo.converted&&physicalText&&!physicalText.includes(fmtQty(physicalAvailable,need.unit))?' ('+physicalText+')':'')
        :physicalText||fmtQty(0,need.unit);
      if(!need.explicitVariant&&stockInfo.family&&(stockInfo.rows||[]).some(row=>reservedStock.has(String(row.id)))){
        const adjusted=stockInfo.rows.map(row=>{
          const reserved=reservedStock.get(String(row.id));
          if(!reserved||reserved.unit!==row.unit)return row;
          return {...row,quantity:Math.max(0,Number(row.quantity||0)-reserved.amount)};
        });
        stockInfo={...stockInfo,rows:adjusted,available:adjusted.reduce((total,row)=>total+(inventoryQuantityInUnit(row,need.unit).available||0),0)};
      }
      const stock=stockInfo.stock||null;

      // V1 14.11.2026: Die Familienauflösung liefert stock:null und die
      // einzelnen Produktvarianten nur in rows. Bei einem noch zu prüfenden
      // oder vom Einkauf ausgeschlossenen Gesamtbestand keinen Scheineinkauf
      // erzeugen. Gemischte Familien mit kaufbaren Varianten bleiben planbar.
      const familyRows=Array.isArray(stockInfo.rows)
        ?stockInfo.rows.filter(row=>row?.is_active!==false):[];
      // V1/V842: An unweighed quantity is UNKNOWN, not a reason to
      // suppress the recipe ingredient from the shopping list.
      const stockUnverified=Boolean(stock?.pending_weighing===true
        ||(familyRows.length>0&&familyRows.every(row=>row?.pending_weighing===true)));
      if((stock?.shopping_excluded===true&&!stockUnverified)
        ||(familyRows.length>0&&familyRows.every(row=>row?.shopping_excluded===true)
          &&!stockUnverified))return;
      // A fruit recorded as whole pieces with unknown edible yield is already
      // physically stocked. Do not invent zero stock or auto-order edible grams.
      // Keep the measurement reminder on the recipe ingredient instead.
      const measuredProducePending=!hasMeasuredOnionCoverage&&stockInfo.unitMismatch===true
        &&(normalizedNeed==='avocado'||stockInfo.resolution==='confirmed-variant'&&/^Zwiebel/.test(stockInfo.familyName||''))
        &&familyRows.some(row=>row.unit==='Stück'&&Number(row.quantity)>0);
      if(measuredProducePending){
        // A physically present unweighed avocado only suppresses an automatic
        // gram purchase if a dated lot can actually cover a planned date.
        const eligible=familyRows.some(row=>(data.lots||[]).some(l=>String(l.inventory_id)===String(row.id)
          &&(Number(l.unopened_packages)>0||Number(l.opened_remaining_quantity)>0)
          &&l.purchased_on&&need.uses.some(use=>use.date>=l.purchased_on&&use.date<=plusDays(l.purchased_on,2)&&(!l.best_before_date||use.date<=l.best_before_date))));
        // Onion counts are a physical stock, not an automatic gram purchase.
        // Confirm the measured portion before booking; never invent weight.
        if(stockInfo.resolution==='confirmed-variant'&&/^Zwiebel/.test(stockInfo.familyName||'')||!window.ModFoodFreshnessV913||!Array.isArray(data.lots)||eligible)return;
      }

      const covered=need.uses.every(use=>{const row=projectedCoverage.get(String(use.ingredientId));return row&&row.unit===need.unit&&Math.abs(row.requested-use.quantity)<1e-8;});
      const datedLedger=covered?null:datedProduceShoppingLedger(data,stockInfo,need,need.explicitVariant?null:reservedLots);
      const originalLotAmounts=datedLedger?.map(lot=>({...lot}))||[];
      let suppliedByVariant=0;
      // Physically frozen portions reserved for a specific planned ingredient are not
      // available for earlier meals. Reserve only verified, compatible real lots.
      const reservedForIngredient=new Map();
      const ingredientUses=new Map(need.uses.filter(u=>u.ingredientId).map(u=>[String(u.ingredientId),u]));
      const matchingStocks=new Set((stockInfo.stock?[stockInfo.stock]:(stockInfo.rows||[])).map(row=>String(row.id)));
      const countedLots=new Set();
      let reservedTotal=0;
      if(!datedLedger&&!covered){
        for(const portion of data.freezer||[]){
          const ingredientId=String(portion.meal_ingredient_id||'');
          const use=ingredientUses.get(ingredientId);
          const lotId=String(portion.frozen_lot_id||'');
          if(!use||!lotId||countedLots.has(lotId)||!matchingStocks.has(String(portion.inventory_id))||
             !['frozen','thawing','thawed'].includes(portion.status)||portion.unit!==need.unit)continue;
          const lot=(data.lots||[]).find(x=>String(x.id)===lotId&&String(x.inventory_id)===String(portion.inventory_id));
          const amount=Number(portion.quantity);
          if(!lot||lot.opened_remaining_unit!==need.unit||!(amount>0)||Number(lot.opened_remaining_quantity)!==amount)continue;
          const already=reservedForIngredient.get(ingredientId)||0;
          const accepted=Math.min(amount,Math.max(0,use.quantity-already),Math.max(0,Number(stockInfo.available||0)-reservedTotal));
          if(accepted<=0)continue;
          countedLots.add(lotId);reservedForIngredient.set(ingredientId,already+accepted);reservedTotal+=accepted;
        }
      }
      let remaining=Math.max(0,(stockInfo.available||0)-reservedTotal);
      const windows=new Map();
      const shortFreshWindowDays=freshConsumptionWindowDays(need,stock,(data.products||[]).filter(product=>product.active!==false));
      const freshnessPolicy=window.ModFoodFreshnessV913;
      const produceKind=freshnessPolicy?.classify?.({name:need.label});
      const isFreshProduce=['fruit','vegetable'].includes(produceKind);

      need.uses.forEach(use=>{
        const routineBuyFrom=regularShoppingDate(use.date,use.mealType,data.extraShoppingDays);
        const freshBuyFrom=shortFreshWindowDays?plusDays(use.date,-shortFreshWindowDays):null;
        // For fresh berries planned beyond the normal shopping's freshness
        // window, defer to the first suitable date. Buying on meal day
        // before consumption is also valid (e.g. Wed morning snack shop).
        // Preserve the agreed Wednesday/Saturday slots. A fresh-produce recipe
        // outside the slot's window is flagged, not silently assigned an extra shopping trip.
        const specialBuyFrom=christmasPurchaseDate(use.date,use.mealType,data.extraShoppingDays,shortFreshWindowDays);
        const scheduledBuyFrom=specialBuyFrom||(isFreshProduce?routineBuyFrom:(freshBuyFrom&&routineBuyFrom<freshBuyFrom?freshBuyFrom:routineBuyFrom));
        const gapIdentity={inventory_id:stockInfo.family?null:(need.inventory_id||stock?.id||null),label:stockInfo.family?need.label:(stock?.name||need.label),unit:need.unit};
        const preserveExistingKey=plannedCartKeys.size>0&&plannedCartKeys.has(shoppingGapKey({...gapIdentity,buyFrom:scheduledBuyFrom}));
        const buyFrom=scheduledBuyFrom<todayIso()&&!preserveExistingKey&&!specialBuyFrom?todayIso():scheduledBuyFrom;
        const current=windows.get(buyFrom)||{buyFrom,required:0,uses:[],shortageDate:use.date};
        current.required+=use.quantity;
        current.uses.push(use);
        if(use.date<current.shortageDate)current.shortageDate=use.date;
        windows.set(buyFrom,current);
      });

      [...windows.values()].sort((a,b)=>a.buyFrom.localeCompare(b.buyFrom)).forEach(window=>{
        const projectedBeforeWindow=datedLedger?datedLedger.reduce((sum,lot)=>sum+lot.available,0):null;
        const plannedCoverage=covered?window.uses.map(use=>projectedCoverage.get(String(use.ingredientId))):null;
        const dated=plannedCoverage?{supplied:plannedCoverage.reduce((s,row)=>s+row.supplied,0),shortageDate:plannedCoverage.find(row=>row.supplied+1e-8<row.requested)?.date||null,reviewUses:plannedCoverage.flatMap(projectedReviewUses),missingUses:window.uses.flatMap((use,index)=>plannedCoverage[index].requested-plannedCoverage[index].supplied>1e-8?[{...use,quantity:plannedCoverage[index].requested-plannedCoverage[index].supplied}]:[])}:datedLedger?takeDatedProduce(datedLedger,window.uses):null;
        let reservedShortageDate=null;
        const missingUses=dated?.missingUses||[];
        let available=dated?dated.supplied:0;
        if(!dated){
          for(const use of [...window.uses].sort((a,b)=>a.date.localeCompare(b.date)||(['breakfast','lunch','snack','dinner'].indexOf(a.mealType)-['breakfast','lunch','snack','dinner'].indexOf(b.mealType)))){
            const reserved=Math.min(use.quantity,reservedForIngredient.get(String(use.ingredientId||''))||0);
            const free=Math.min(remaining,Math.max(0,use.quantity-reserved));
            available+=reserved+free;remaining-=free;
            if(reserved+free+1e-8<use.quantity){if(!reservedShortageDate)reservedShortageDate=use.date;missingUses.push({...use,quantity:use.quantity-reserved-free});}
          }
        }
        suppliedByVariant+=available;
        const missing=Math.max(0,window.required-available);
        if(dated?.reviewUses?.length){
          const reviewQuantity=dated.reviewUses.reduce((n,x)=>n+x.quantity,0);
          const dates=[...new Set(dated.reviewUses.map(x=>x.date))].sort();
          const lotIds=[...new Set(dated.reviewUses.map(use=>String(use.lotId||'')).filter(id=>(data.lots||[]).some(lot=>String(lot.id)===id)))];
          const unresolvedReview=dated.reviewUses.some(use=>!lotIds.includes(String(use.lotId||'')));
          stockReviews.push({label:need.label,currentStock:physicalStockLabel,quantity:reviewQuantity,unit:need.unit,date:dates[0],dates,lotIds,unresolvedReview,
            message:'Frischefenster/MHD überschritten oder Chargendatum unbekannt. '+fmtQty(reviewQuantity,need.unit)+' aus vorhandenem Bestand unter Vorbehalt eingeplant. Zustand vor Verwendung prüfen; erst bei Nichteignung Bestand korrigieren und nachkaufen.'});
        }
        if(missing<=1e-8)return;
        // Piece-counted produce is purchased as whole fruit, even when a
        // gram-based recipe needs only a fraction of the standard piece.
        const productData=productsByInventoryId.get(need.inventory_id)?.product_data||{};
        const knownPieceWeight=Number(productData.edible_weight_per_piece_g||productData.piece_weight_g);
        // Physical piece goods (wraps, eggs, fruit etc.) can only be
        // purchased in whole units. Recipe portions remain a separate rule.
        const purchaseMissing=need.unit==='Stück'
          ?Math.ceil(missing-1e-8):missing;
        const actualShortageDate=dated?dated.shortageDate:(reservedShortageDate||shortageDateFor({uses:window.uses},available));

        gaps.push({
          ...need,
          required:window.required,
          uses:window.uses,
          missingUses,
          inventory_id:stockInfo.family?null:(need.inventory_id||stock?.id||null),
          purchaseInventoryIds:[...matchingStocks],
          available,
          currentAvailable:physicalAvailable,
          currentStockLabel:physicalStockLabel,
          projectedBeforeWindow,
          missing:purchaseMissing,
          label:stockInfo.family?need.label:(stock?.name||need.label),
          unitMismatch:stockInfo.unitMismatch,
          convertedStock:stockInfo.converted,
          stockUnverified:stockUnverified&&!(Number(stockInfo.available)>0),
          perishableUnverified:Boolean(plannedCoverage?.some(row=>row.uncertain&&row.supplied+1e-8<row.requested)),
          shortageDate:actualShortageDate||window.shortageDate,
          buyFrom:window.buyFrom,
          freshDeadline:isFreshProduce?freshnessPolicy.deadline(window.buyFrom,produceKind):null,
          freshWindowDays:shortFreshWindowDays||null
        });
      });
      if(!covered&&need.explicitVariant&&stock&&stock.unit===need.unit){
        reservedStock.set(String(stock.id),{unit:stock.unit,amount:(reservedStock.get(String(stock.id))?.amount||0)+suppliedByVariant});
        originalLotAmounts.forEach((lot,index)=>{
          const used=lot.available-(datedLedger[index]?.available||0);
          if(used>0)reservedLots.set(lot.id,(reservedLots.get(lot.id)||0)+used);
        });
      }
    });
    return gaps;
  }

  function shoppingUsageTimeline(uses,unit){
    const byDate=new Map();
    (uses||[]).forEach(use=>byDate.set(use.date,(byDate.get(use.date)||0)+(Number(use.quantity)||0)));
    return [...byDate.entries()]
      .sort((a,b)=>String(a[0]).localeCompare(String(b[0])))
      .map(([date,quantity])=>fmtShortDate(date)+' '+fmtQty(quantity,unit))
      .join(' · ');
  }

  function shoppingView(data){
    const collator=new Intl.Collator('de-DE',{sensitivity:'base',numeric:true});
    const today=todayIso();
    const gaps=deriveShopping(data);
    const manual=(data.shopping||[]).filter(item=>!item.checked);
    const cartSet=new Set((data.cart||[]).map(item=>String(item.shopping_key||'')));
    const inventoryRows=(data.inventory||[]).filter(item=>item.is_active!==false);
    const inventoryById=new Map(inventoryRows.map(item=>[item.id,item]));
    const inventoryByName=new Map(inventoryRows.map(item=>[normalizedIngredient(item.name,item.unit),item]));
    const derivedKeys=new Set(gaps.map(item=>normalizedIngredient(item.label,item.unit)+'|'+String(item.unit||'').toLocaleLowerCase('de-DE')));
    const nowRows=[];
    const laterRows=[];
    const cartRows=[];

    const pushRow=(bucket,row)=>bucket.push(row);

    gaps.forEach(item=>{
      const key=shoppingGapKey(item);
      const inCart=cartSet.has(key);
      const buyText=item.garlic?'Kaufen '+fmtQty(item.purchaseQuantity,item.purchaseUnit):'Kaufen '+fmtQty(item.missing,item.unit);
      const stockName=item.garlic?item.purchaseName:item.label;
      const stockQty=item.garlic?item.purchaseQuantity:item.missing;
      const stockUnit=item.garlic?item.purchaseUnit:item.unit;
      const stockId=item.garlic?item.purchaseInventoryId:item.inventory_id;
      const delayed=Boolean(item.buyFrom&&item.buyFrom>today);
      const usePlan=shoppingUsageTimeline(item.uses,item.unit);
      const timing=item.shortageDate
        ?(delayed?'Kaufen ab '+fmtShortDate(item.buyFrom)+' · fehlt ab '+fmtShortDate(item.shortageDate):'Fehlt ab '+fmtShortDate(item.shortageDate))
        :(delayed?'Kaufen ab '+fmtShortDate(item.buyFrom):'');
      const freshTiming=item.freshWindowDays&&item.shortageDate
        ?' · Frischware: möglichst kurz vor Verzehr kaufen ('+fmtShortDate(item.buyFrom)+'–'+fmtShortDate(item.shortageDate)+'), geplanter Verbrauch bis '+fmtShortDate(item.freshDeadline||plusDays(item.buyFrom,item.freshWindowDays))
        :'';
      const currentAvailable=Math.max(0,Number(item.currentAvailable??item.available)||0);
      const windowAvailable=Math.max(0,Number(item.available)||0);
      const preWindowPlanned=Math.max(0,currentAvailable-windowAvailable);
      const stockText=currentAvailable>windowAvailable+.0001
        ?'Aktuell '+fmtQty(currentAvailable,item.unit)+' · davor bereits '+fmtQty(preWindowPlanned,item.unit)+' eingeplant · danach '+fmtQty(windowAvailable,item.unit)+' übrig'
        :'Aktuell '+fmtQty(currentAvailable,item.unit);
      const conversion=item.convertedStock?'<em>Vorrat passend umgerechnet</em>':'';
      const html='<li class="food-shopping-gap-v572 '+(delayed?'is-later-v638 ':'')+(inCart?'is-in-cart-v639':'')+'"><strong>'+esc(canonicalIngredientName({name:item.label,inventory_id:item.inventory_id}))+'</strong><span><small>'+esc(stockText)+(usePlan?' · Bedarf '+esc(usePlan):'')+'</small><b>'+esc(buyText)+'</b>'+(timing?'<em>'+esc(timing+freshTiming)+'</em>':'')+conversion+(item.unitMismatch?'<em>Einheit prüfen</em>':'')+'<button type="button" data-food-stock-gap data-food-stock-name="'+esc(stockName)+'" data-food-stock-quantity="'+esc(stockQty)+'" data-food-stock-unit="'+esc(stockUnit||'')+'" data-food-stock-id="'+esc(stockId||'')+'" data-food-cart-key="'+esc(key)+'">Vorhanden / eingekauft</button></span>'+shoppingCartButton(key,inCart)+'</li>';
      pushRow(inCart?cartRows:(delayed?laterRows:nowRows),{label:item.label||'',html});
    });

    manual.forEach(item=>{
      const required=num(item.quantity);
      const unit=String(item.unit||'').trim();
      const duplicateKey=normalizedIngredient(item.label,unit)+'|'+unit.toLocaleLowerCase('de-DE');
      if(derivedKeys.has(duplicateKey))return;
      const key=manualShoppingKey(item);
      const inCart=cartSet.has(key);

      if(required===null||required<=0||!unit){
        const html='<li class="manual '+(inCart?'is-in-cart-v639':'')+'"><strong>'+esc(item.label)+'</strong><span><button type="button" data-shopping-check="'+esc(item.id)+'" aria-label="'+esc(item.label)+' abhaken">✓ Abhaken</button></span>'+shoppingCartButton(key,inCart)+'</li>';
        pushRow(inCart?cartRows:nowRows,{label:item.label||'',html});
        return;
      }

      const stockInfo=ingredientStockInfo({name:item.label,unit},inventoryRows,inventoryById,inventoryByName);
      const stock=stockInfo.stock||null;
      if(stock?.pending_weighing===true)return;
      const available=stockInfo.available;
      const missing=Math.max(0,required-available);
      if(missing<=0)return;

      const html='<li class="food-shopping-gap-v572 manual '+(inCart?'is-in-cart-v639':'')+'"><strong>'+esc(item.label)+'</strong><span><small>Benötigt '+esc(fmtQty(required,unit))+' · Vorrat '+esc(fmtQty(available,unit))+'</small><b>Kaufen '+esc(fmtQty(missing,unit))+'</b>'+(stockInfo.converted?'<em>Vorrat passend umgerechnet</em>':'')+(stockInfo.unitMismatch?'<em>Einheit prüfen</em>':'')+'<button type="button" data-food-stock-gap data-food-stock-name="'+esc(item.label)+'" data-food-stock-quantity="'+esc(missing)+'" data-food-stock-unit="'+esc(unit)+'" data-food-stock-id="'+esc((stockInfo.family||stockInfo.unitMismatch)?'':(stock?.id||''))+'" data-shopping-id="'+esc(item.id)+'" data-shopping-required="'+esc(required)+'" data-food-cart-key="'+esc(key)+'">Vorhanden / eingekauft</button></span>'+shoppingCartButton(key,inCart)+'</li>';
      pushRow(inCart?cartRows:nowRows,{label:item.label||'',html});
    });

    nowRows.sort((a,b)=>collator.compare(String(a.label||''),String(b.label||'')));
    laterRows.sort((a,b)=>collator.compare(String(a.label||''),String(b.label||'')));
    cartRows.sort((a,b)=>collator.compare(String(a.label||''),String(b.label||'')));

    const nowHtml=nowRows.length
      ?'<div class="food-shopping-group-v638"><div class="food-shopping-group-head-v638"><strong>Noch holen</strong><span>'+nowRows.length+' Positionen</span></div><ul class="food-shopping-list-v544">'+nowRows.map(item=>item.html).join('')+'</ul></div>'
      :'';
    const laterHtml=laterRows.length
      ?'<div class="food-shopping-group-v638 is-later-v638"><div class="food-shopping-group-head-v638"><strong>Später kaufen</strong><span>Frische Sachen erst kurz vor dem Einsatz</span></div><ul class="food-shopping-list-v544">'+laterRows.map(item=>item.html).join('')+'</ul></div>'
      :'';
    const cartHtml=cartRows.length
      ?'<div class="food-shopping-group-v638 food-shopping-cart-group-v639"><div class="food-shopping-group-head-v638"><strong>Im Einkaufswagen</strong><span>'+cartRows.length+' '+(cartRows.length===1?'Position':'Positionen')+'</span></div><ul class="food-shopping-list-v544">'+cartRows.map(item=>item.html).join('')+'</ul></div>'
      :'';
    const all=nowHtml+laterHtml+cartHtml;

    return '<div class="food-section-head-v544"><div><span>EINKAUF</span><h3>Was noch fehlt</h3></div><button type="button" class="food-action-v544 compact" data-food-add-shopping>+ Eintrag</button></div>'
      +(all||'<div class="food-empty-card-v544"><div class="food-empty-icon-v544">✓</div><h4>Aus dem aktuellen Plan fehlt gerade nichts.</h4><p>Vorrat und geplante Rezeptmengen decken sich aktuell.</p></div>');
  }

  async function toggleShoppingCart(key,inCart){
    const shoppingKey=String(key||'').trim();
    if(!shoppingKey)throw new Error('Einkaufsposition konnte nicht zugeordnet werden.');
    if(!sourceIsReal('cart'))throw new Error('Der Einkaufswagen ist gerade nicht sicher mit der Cloud synchronisiert. Bitte neu laden.');

    const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
    const session=await withTimeout(supabase.auth.getSession(),'Anmeldung',2500);
    const user=session?.data?.session?.user;
    if(session?.error||!user?.id)throw new Error('Nicht angemeldet.');

    if(inCart){
      const result=await supabase.from('food_shopping_cart_state')
        .delete()
        .eq('user_id',user.id)
        .eq('shopping_key',shoppingKey);
      if(result.error)throw result.error;
    }else{
      const result=await supabase.from('food_shopping_cart_state')
        .upsert({user_id:user.id,shopping_key:shoppingKey,added_at:new Date().toISOString()},{onConflict:'user_id,shopping_key'});
      if(result.error)throw result.error;
    }
    await mutate(()=>true);
  }

  async function clearShoppingCartKey(supabase,key){
    const shoppingKey=String(key||'').trim();
    if(!shoppingKey)return;
    const result=await supabase.from('food_shopping_cart_state').delete().eq('shopping_key',shoppingKey);
    if(result.error)throw result.error;
  }

  function stockGapModal(button){
    const name=String(button?.dataset?.foodStockName||'').trim();
    const suggested=Number(button?.dataset?.foodStockQuantity||0);
    const unit=String(button?.dataset?.foodStockUnit||'').trim();
    const inventoryId=String(button?.dataset?.foodStockId||'').trim()||null;
    const shoppingId=String(button?.dataset?.shoppingId||'').trim()||null;
    const shoppingRequired=Number(button?.dataset?.shoppingRequired||0);
    const cartKey=String(button?.dataset?.foodCartKey||'').trim()||null;
    if(!name)return;

    let modal;
    modal=addModal('Vorrat übernehmen','<form><p class="food-modal-copy-v544"><strong>'+esc(name)+'</strong></p><div class="food-form-grid-v544"><label>Menge vorhanden / gekauft<input name="quantity" type="number" min="0.01" step="0.01" inputmode="decimal" value="'+esc(suggested||1)+'" required></label><label>Einheit<input name="unit" value="'+esc(unit||'Stück')+'" required></label></div><label class="food-weigh-later-v625"><input name="weigh_later" type="checkbox"> Menge später abwiegen</label><p class="food-modal-copy-v544">Ideal für lose Ware wie Zucchini, Paprika oder Obst. Der Einkauf gilt dann als erledigt, das echte Gewicht trägst du zuhause nach.</p><button class="food-action-v544" type="submit">In Vorrat übernehmen</button></form>',async form=>{
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const session=await withTimeout(supabase.auth.getSession(),'Anmeldung',2500);
      const user=session?.data?.session?.user;
      if(session?.error||!user?.id)throw new Error('Nicht angemeldet.');

      const weighLater=form.get('weigh_later')==='on';
      const quantity=Number(form.get('quantity'));
      const chosenUnit=String(form.get('unit')||'').trim();
      if(!weighLater&&(!Number.isFinite(quantity)||quantity<=0))throw new Error('Bitte eine gültige Menge eingeben.');
      if(!chosenUnit)throw new Error('Bitte eine Einheit eingeben.');

      let existing=inventoryId
        ?(state?.inventory||[]).find(item=>String(item.id)===String(inventoryId))
        :(state?.inventory||[]).find(item=>String(item.name||'').trim().toLocaleLowerCase('de-DE')===name.toLocaleLowerCase('de-DE'));

      if(!existing){
        const archivedLookup=await supabase
          .from('food_inventory')
          .select('id,name,quantity,unit,is_active,sort_order,pending_weighing')
          .eq('user_id',user.id)
          .eq('name',name)
          .limit(1)
          .maybeSingle();
        if(archivedLookup.error)throw archivedLookup.error;
        if(archivedLookup.data)existing=archivedLookup.data;
      }

      if(weighLater){
        const current=Math.max(0,num(existing?.quantity)||0);
        const hasKnownStock=current>0;
        if(existing&&hasKnownStock&&String(existing.unit||'')!==chosenUnit){
          throw new Error('Der bekannte Vorrat hat eine andere Einheit. Bitte erst die Einheit angleichen.');
        }

        if(existing){
          const pendingUpdate=await supabase.from('food_inventory').update({
            quantity:current,
            unit:hasKnownStock?existing.unit:chosenUnit,
            quantity_label:hasKnownStock?fmtQty(current,existing.unit):'Menge noch offen · abwiegen',
            is_active:true,
            opened:false,
            pending_weighing:true,
            note:'Eingekauft · Menge noch abwiegen',
            tone:hasKnownStock?'stock':'stock',
            forecast_label:null,
            use_priority:'three_days',
            archived_at:null,
            archived_reason:null
          }).eq('id',existing.id);
          if(pendingUpdate.error)throw pendingUpdate.error;
        }else{
          const maxSort=(state?.inventory||[]).reduce((max,item)=>Math.max(max,Number(item.sort_order)||0),0);
          const pendingInsert=await supabase.from('food_inventory').insert({
            user_id:user.id,name,quantity:0,unit:chosenUnit,quantity_label:'Menge noch offen · abwiegen',
            forecast_label:null,tone:'stock',note:'Eingekauft · Menge noch abwiegen',sort_order:maxSort+1,
            opened:false,use_priority:'three_days',is_active:true,pending_weighing:true
          });
          if(pendingInsert.error)throw pendingInsert.error;
        }

        if(shoppingId){
          const check=await supabase.from('food_shopping_items').update({checked:true}).eq('id',shoppingId);
          if(check.error)throw check.error;
        }
        await clearShoppingCartKey(supabase,cartKey);
        await mutate(()=>true);
        return;
      }

      let quantityAfter=quantity;
      if(existing){
        const current=num(existing.quantity);
        const isInactive=existing.is_active===false;
        const unitMatches=String(existing.unit||'')===chosenUnit;

        if(!unitMatches&&!isInactive){
          throw new Error('Die Einheit passt nicht zum vorhandenen Vorrat.');
        }
        if(!unitMatches&&!((current===null?0:current)<=0)){
          throw new Error('Der alte Vorrat hat noch eine Menge in einer anderen Einheit.');
        }

        if(isInactive){
          const newQuantity=(current===null?0:current)+quantity;
          const revive=await supabase.from('food_inventory').update({
            quantity:newQuantity,
            unit:chosenUnit,
            quantity_label:fmtQty(newQuantity,chosenUnit),
            is_active:true,
            opened:false,
            tone:'stock',
            forecast_label:null,
            use_priority:'later',
            pending_weighing:false,
            note:null,
            archived_at:null,
            archived_reason:null
          }).eq('id',existing.id);
          if(revive.error)throw revive.error;
          quantityAfter=newQuantity;
        }else{
          const newQuantity=(current===null?0:current)+quantity;
          const result=await supabase.rpc('adjust_food_inventory',{p_inventory_id:existing.id,p_new_quantity:newQuantity,p_reason:'Vorrat vorhanden / eingekauft',p_note:null});
          if(result.error)throw result.error;
          const clearPending=await supabase.from('food_inventory').update({pending_weighing:false,note:null}).eq('id',existing.id);
          if(clearPending.error)throw clearPending.error;
          quantityAfter=newQuantity;
        }
      }else{
        const maxSort=(state?.inventory||[]).reduce((max,item)=>Math.max(max,Number(item.sort_order)||0),0);
        const result=await supabase.from('food_inventory').insert({
          user_id:user.id,name,quantity,unit:chosenUnit,quantity_label:fmtQty(quantity,chosenUnit),
          forecast_label:null,tone:'stock',note:null,sort_order:maxSort+1,opened:false,use_priority:'later',is_active:true,pending_weighing:false
        });
        if(result.error)throw result.error;
      }
      if(shoppingId&&shoppingRequired>0&&quantityAfter>=shoppingRequired){
        const check=await supabase.from('food_shopping_items').update({checked:true}).eq('id',shoppingId);
        if(check.error)throw check.error;
      }
      await clearShoppingCartKey(supabase,cartKey);
      await mutate(()=>true);
    });

    const weighBox=modal?.querySelector('[name="weigh_later"]');
    const quantityInput=modal?.querySelector('[name="quantity"]');
    const syncWeighLater=()=>{
      const pending=weighBox?.checked===true;
      if(quantityInput){
        quantityInput.disabled=pending;
        quantityInput.required=!pending;
      }
    };
    weighBox?.addEventListener('change',syncWeighLater);
    syncWeighLater();
  }

  function openGarlicModal(id){
    const item=(state?.inventory||[]).find(row=>String(row.id)===String(id));
    if(!item)return;
    addModal('Knoblauchknolle öffnen','<form><p class="food-modal-copy-v544">Wie viele Zehen sind in dieser Knolle? Die App zieht 1 Knolle ab und legt genau diese Anzahl als Knoblauchzehen an.</p><label>Zehen in dieser Knolle<input name="cloves" type="number" min="1" step="1" inputmode="numeric" required></label><button class="food-action-v544" type="submit">Knolle in Zehen umwandeln</button></form>',async form=>{
      const cloves=Number(form.get('cloves'));
      if(!Number.isInteger(cloves)||cloves<1)throw new Error('Bitte die tatsächliche Zahl der Zehen eintragen.');
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const result=await supabase.rpc('open_food_garlic_bulb',{p_bulb_inventory_id:id,p_cloves:cloves});
      if(result.error)throw result.error;
      await mutate(()=>result.data);
    });
  }

  function recipeCard(recipe,data){
    const expanded=expandedRecipes.has(String(recipe.id));
    const view=recipePresentation(recipe,expanded);
    const preparedTotal=preparedPortionTotal(recipe.id,data);
    const meta=[view.meta,preparedPortionLabel(preparedTotal)].filter(Boolean).join(' · ');
    return '<article class="food-recipe-card-v544 '+(expanded?'is-expanded-v572':'')+'" data-food-recipe-card="'+esc(recipe.id)+'"><button type="button" class="food-recipe-toggle-v572" data-food-recipe-toggle="'+esc(recipe.id)+'" aria-expanded="'+expanded+'"><span><small class="food-recipe-type-v544">'+esc(RECIPE_GROUP_LABELS[recipe.meal_type]||MEAL_LABELS[recipe.meal_type]||recipe.meal_type)+'</small><h4>'+esc(displayRecipeTitle(recipe.title))+'</h4><em>'+esc(meta)+'</em></span><b aria-hidden="true">'+(expanded?'−':'+')+'</b></button>'+recipeRatingControl(recipe)+ratingNoteControl(recipe)+view.details+'<div class="food-recipe-actions-v582"><button type="button" class="food-action-v544 compact" data-food-edit-recipe="'+esc(recipe.id)+'">Bearbeiten</button><button type="button" class="food-action-v544 food-recipe-plan-v572" data-food-schedule="'+esc(recipe.id)+'">Einplanen</button></div></article>';
  }

  function recipesView(data){
    const recipes=data.recipes.length?data.recipes:data.meals.map(meal=>({id:meal.id,title:meal.title,meal_type:meal.meal_type,ingredients:meal.ingredients}));
    const collator=new Intl.Collator('de-DE',{sensitivity:'base',numeric:true});
    const knownCategories=RECIPE_CATEGORY_ORDER;
    if(!knownCategories.includes(activeRecipeCategory))activeRecipeCategory='breakfast';
    const selected=recipes
      .filter(recipe=>recipe.meal_type===activeRecipeCategory)
      .sort((a,b)=>collator.compare(String(a.title||''),String(b.title||'')));
    const categoryTabs=knownCategories.map(type=>{
      const count=recipes.filter(recipe=>recipe.meal_type===type).length;
      const label=RECIPE_GROUP_LABELS[type]||MEAL_LABELS[type]||type;
      const active=type===activeRecipeCategory;
      return '<button type="button" data-food-recipe-category="'+esc(type)+'" class="'+(active?'active':'')+'" aria-pressed="'+active+'"><span>'+esc(label)+'</span><small>'+count+'</small></button>';
    }).join('');
    const uncategorized=recipes.filter(recipe=>!knownCategories.includes(recipe.meal_type)).length;
    const selectedLabel=RECIPE_GROUP_LABELS[activeRecipeCategory]||MEAL_LABELS[activeRecipeCategory]||activeRecipeCategory;
    const grid=selected.length
      ?'<div class="food-recipe-grid-v544">'+selected.map(recipe=>recipeCard(recipe,data)).join('')+'</div>'
      :'<div class="food-empty-card-v544"><h4>Noch keine Rezepte in '+esc(selectedLabel)+'.</h4><p>Neue Rezepte kannst du direkt dieser Kategorie zuordnen.</p></div>';
    return '<div class="food-section-head-v544"><div><span>REZEPTE</span><h3>Deine Rezeptsammlung</h3></div><div class="food-section-actions-v549"><small>'+recipes.length+' Rezepte'+(uncategorized?' · '+uncategorized+' ohne Kategorie':'')+'</small><button type="button" class="food-action-v544 compact" data-food-add-recipe>+ Rezept</button></div></div>'
      +'<nav class="food-recipe-tabs-v628" aria-label="Rezeptkategorien">'+categoryTabs+'</nav>'
      +'<div class="food-recipe-category-head-v628"><strong>'+esc(selectedLabel)+'</strong><span>'+selected.length+' '+(selected.length===1?'Rezept':'Rezepte')+'</span></div>'
      +grid;
  }

  function content(data){
    if(activeTab==='today')return todayView(data);
    if(activeTab==='plan')return planView(data);
    if(activeTab==='history')return historyView(data);
    if(activeTab==='inventory')return inventoryView(data);
    if(activeTab==='shopping')return shoppingView(data);
    return recipesView(data);
  }

  async function mutate(task){
    const result=await task();
    invalidateLoad();
    await render();
    return result;
  }

  // V977: Booking refreshes are server-confirmed reads, not a new navigation.
  const BOOKING_REFRESH_KEYS={intakes:['intakes','inventory','lots'],
    meals:['meals','inventory','lots','leftovers','freezer','mealPrepFreezer','prepChecks','onionPlan']};
  let bookingRefreshQueue=Promise.resolve();
  const bookedAwaitingRead=new Map();

  function bookingComponentKey(node){
    for(const attr of ['data-food-meal-card','data-food-plan-day','data-food-history-day','data-food-extra-history','data-food-day-items','data-food-meal-details-slot'])
      if(node.hasAttribute(attr))return attr+':'+node.getAttribute(attr);
    return node.tagName+':'+(node.classList.item(0)||'');
  }
  function bookingChildren(parent){
    const counts=new Map();
    return new Map([...parent.children].map(node=>{
      const base=bookingComponentKey(node),index=counts.get(base)||0;
      counts.set(base,index+1);return [base+'#'+index,node];
    }));
  }
  function bookingContainer(node){
    return node.matches('.food-meal-list-v544,.food-plan-days-v685,.food-plan-day-body-v685,[data-food-plan-day],[data-food-history-day],[data-food-meal-card]');
  }
  // Compare only markup owned by FOOD. Nutrition, extras and user-opened
  // controls can augment the live DOM; an unchanged source node stays intact.
  function patchBookingChildren(live,oldView,newView){
    const before=bookingChildren(oldView),after=bookingChildren(newView),mounted=bookingChildren(live);
    for(const [key,oldNode] of before){
      if(!after.has(key))mounted.get(key)?.remove();
    }
    const ordered=[...after.entries()];
    for(let i=0;i<ordered.length;i++){
      const [key,next]=ordered[i],old=before.get(key),current=mounted.get(key);
      if(old&&current&&old.outerHTML===next.outerHTML)continue;
      if(old&&current&&bookingContainer(next)&&current.tagName===next.tagName){
        if(old.className!==next.className)current.className=next.className;
        patchBookingChildren(current,old,next);
        continue;
      }
      const fragment=document.createDocumentFragment();
      const replacement=next.cloneNode(true);
      fragment.append(replacement);
      // Wire only the new nodes. Existing controls must not receive duplicates.
      decorateCards(fragment);
      wire(fragment);
      if(current){
        if(current.tagName==='DETAILS'&&replacement.tagName==='DETAILS')replacement.open=current.open;
        current.replaceWith(fragment);
      }else{
        const following=ordered.slice(i+1).map(([k])=>mounted.get(k)).find(node=>node?.parentNode===live);
        live.insertBefore(fragment,following||null);
      }
      mounted.set(key,replacement);
    }
  }
  function bookingView(data){
    const template=document.createElement('template');
    template.innerHTML=cloudNotice()+content(data);
    return template.content;
  }
  function bookingVerified(kind,id){
    return kind==='intakes'
      ?sourceState.intakes==='cloud'&&(state?.intakes||[]).some(row=>String(row.intake_date)===id&&row.confirmed_at)
      :sourceState.meals==='cloud'&&(state?.meals||[]).some(row=>String(row.id)===id&&normalizedStatus(row.status)==='completed');
  }
  function showBookingReadWarning(root){
    if(!root||root.getAttribute('aria-hidden')==='true')return;
    root.querySelector('[data-food-booking-read-warning]')?.remove();
    const target=root.querySelector('.food-content-v544');
    if(!target||!bookedAwaitingRead.size)return;
    target.insertAdjacentHTML('afterbegin','<section class="food-cloud-warning-v548" data-food-booking-read-warning role="status"><div><strong>Buchung bestätigt, Anzeige noch nicht vollständig synchronisiert.</strong><span>Nur die Daten erneut abrufen, nicht erneut buchen.</span></div><button type="button" data-food-booking-read-retry>Anzeige aktualisieren</button></section>');
    target.querySelector('[data-food-booking-read-retry]')?.addEventListener('click',()=>{
      for(const [key,{kind,id}] of bookedAwaitingRead)void refreshAfterBooking(kind,id);
    });
    for(const {kind,id} of bookedAwaitingRead.values()){
      for(const button of target.querySelectorAll(kind==='intakes'?'[data-food-creatine-confirm]':'[data-food-complete],[data-food-skip]')){
        if(String(button.dataset.foodCreatineConfirm||button.dataset.foodComplete||button.dataset.foodSkip)===id){button.disabled=true;button.textContent='Gebucht · Anzeige prüfen';}
      }
      if(kind==='meals'){
        const card=[...target.querySelectorAll('[data-food-meal-card]')].find(node=>node.dataset.foodMealCard===id);
        card?.querySelectorAll('[data-food-edit-free-meal],[data-food-edit-planned-meal],[data-food-remove-meal-ingredient],[data-food-prep-check],[data-food-allocation-edit]').forEach(button=>button.disabled=true);
      }
    }
  }
  function refreshAfterBooking(kind,id){
    id=String(id);
    const key=kind+':'+id;
    bookedAwaitingRead.set(key,{kind,id});
    const refresh=async()=>{
      const root=ensureRoot(),owner=sourceOwner,tab=activeTab,serial=renderSerial;
      const stable=Boolean(state&&root?.querySelector('.food-content-v544')&&root.dataset.foodLoadRender!=='loading');
      const oldState=state,oldSources={...sourceState},oldIssues=cloudIssues;
      const keys=BOOKING_REFRESH_KEYS[kind];
      ++loadEpoch;
      const epoch=loadEpoch;
      if(stable)tabProgress.get(tab)?.cancelNutrition?.();
      keys.forEach(source=>sourceRequests.delete(source));
      root?.dispatchEvent(new CustomEvent('mod-food-nutrition-invalidate-v973',{bubbles:true}));
      try{
        if(!stable){await render();}
        else{
          await load(null,tab,null,keys);
          if(epoch!==loadEpoch)return;
          if(sourceOwner!==owner){await render();return;}
          if(renderSerial===serial&&activeTab===tab&&root.getAttribute('aria-hidden')!=='true'){
            const newState=state,newSources=sourceState,newIssues=cloudIssues;
            let before;
            // Recreate the old source view using the *current* expansion state
            // (the user may have opened a card during the server read).
            try{state=oldState;sourceState=oldSources;cloudIssues=oldIssues;prepDoneSet=new Set((state.prepChecks||[]).map(x=>String(x.ingredient_id)));before=bookingView(state);}
            finally{state=newState;sourceState=newSources;cloudIssues=newIssues;prepDoneSet=new Set((state.prepChecks||[]).map(x=>String(x.ingredient_id)));}
            const live=root.querySelector('.food-content-v544');
            patchBookingChildren(live,before,bookingView(state));
            // Closed days retain a lazy mount cache. Re-read from the newly
            // confirmed state when opened, without modifying visible cards.
            root.querySelectorAll('details[data-food-plan-day]:not([open]),details[data-food-history-day]:not([open])').forEach(day=>{
              const items=day.querySelector('[data-food-day-items][data-mounted]');
              if(items){items.replaceChildren();delete items.dataset.mounted;}
            });
            const nextSerial=++renderSerial;
            const progress=tabProgress.get(tab);
            const needsNutrition=Boolean(progress&&!progress.ready&&FOOD_NUTRITION_TABS.has(tab));
            const nutrition=needsNutrition?waitForFoodNutrition(root,nextSerial,progress):null;
            root.dataset.foodLoadRender=String(nextSerial);
            root.setAttribute('aria-busy','false');
            if(progress){progress.pending=false;syncProgress(root,tab);}
            if(nutrition)void nutrition.then(ok=>{
              if(renderSerial!==nextSerial||tabProgress.get(tab)!==progress)return;
              progress.error=!ok||FOOD_TAB_SOURCES[tab].some(source=>sourceState[source]!=='cloud');
              progress.ready=!progress.error;syncProgress(root,tab);
            });
          }
        }
        if(keys.every(source=>sourceState[source]==='cloud')&&bookingVerified(kind,id))bookedAwaitingRead.delete(key);
      }catch(error){console.warn('V977 FOOD: Buchung gespeichert, erneutes Lesen fehlgeschlagen',error);}
      finally{showBookingReadWarning(ensureRoot());}
    };
    const queued=bookingRefreshQueue.then(refresh,refresh);
    bookingRefreshQueue=queued.catch(()=>{});
    return queued;
  }

  async function saveInventoryStorage(id,opened,usePriority){
    const supabase=client();
    if(!supabase)throw new Error('Cloud-Verbindung fehlt.');

    const saveOnce=()=>supabase.from('food_inventory')
      .update({opened,use_priority:usePriority})
      .eq('id',id)
      .eq('is_active',true)
      .select('id,opened,use_priority')
      .maybeSingle();

    let lastError=null;
    for(let attempt=0;attempt<2;attempt+=1){
      if(attempt)await new Promise(resolve=>setTimeout(resolve,650));
      try{
        const result=await withTimeout(
          saveOnce(),
          attempt?'Vorratsstatus erneut speichern':'Vorratsstatus speichern',
          12000
        );
        if(!result?.error&&result?.data)return result.data;
        lastError=result?.error||new Error('Die Cloud hat den Speichervorgang nicht bestätigt.');
      }catch(error){
        lastError=error;
      }
    }

    await new Promise(resolve=>setTimeout(resolve,850));
    try{
      const check=await withTimeout(
        supabase.from('food_inventory')
          .select('id,opened,use_priority')
          .eq('id',id)
          .eq('is_active',true)
          .maybeSingle(),
        'Speicherstand prüfen',
        8000
      );
      if(!check?.error&&check?.data&&check.data.opened===opened&&check.data.use_priority===usePriority)return check.data;
      if(check?.error)lastError=check.error;
    }catch(error){
      lastError=error;
    }
    throw lastError||new Error('Der neue Vorratsstatus konnte nicht bestätigt werden.');
  }

  async function completeMeal(id){
    if(bookedAwaitingRead.has('meals:'+String(id)))return refreshAfterBooking('meals',id);
    const supabase=client();
    if(!supabase){
      throw new Error('Cloud-Verbindung zum sicheren Mahlzeitenabschluss erforderlich.');
    }
    const result=await supabase.rpc('complete_food_meal',{p_meal_id:id});
    if(result.error)throw result.error;
    await refreshAfterBooking('meals',id);
  }

  // V849: Undoing a skipped meal only reopens planning. It never books ingredients.
  async function reopenSkippedMeal(id){
    const meal=(state?.meals||[]).find(item=>String(item.id)===String(id));
    if(!meal||normalizedStatus(meal.status)!=='skipped'||meal.inventory_booked_at)throw new Error('Nur ausgefallene, nicht gebuchte Mahlzeiten können wieder geöffnet werden.');
    const sb=client();
    if(!sb)throw new Error('Cloud-Verbindung zum sicheren Speichern erforderlich.');
    const result=await withTimeout(
      sb.from('food_meals')
        .update({status:'planned',updated_at:new Date().toISOString()})
        .eq('id',id).eq('meal_date',meal.meal_date).eq('status','skipped')
        .is('inventory_booked_at',null)
        .select('id,status').maybeSingle(),
      'Mahlzeit wieder öffnen',15000
    );
    if(result?.error)throw result.error;
    if(result?.data?.status!=='planned')throw new Error('Zurücksetzen nicht bestätigt. Bitte Cloud-Verbindung prüfen.');
    await mutate(()=>result.data);
  }

  async function skipMeal(id){
    if(bookedAwaitingRead.has('meals:'+String(id)))throw new Error('Mahlzeit wurde bereits gebucht. Bitte Anzeige aktualisieren.');
    const meal=(state?.meals||[]).find(item=>String(item.id)===String(id));
    if(!meal||normalizedStatus(meal.status)!=='planned'||meal.inventory_booked_at)throw new Error('Nur noch nicht gebuchte Mahlzeiten können ausfallen.');
    const sb=client();
    if(!sb)throw new Error('Cloud-Verbindung zum sicheren Speichern erforderlich.');
    const res=await withTimeout(sb.rpc('skip_food_meal',{p_meal_id:id}),'Mahlzeit als ausgefallen speichern',15000);
    if(res?.error)throw res.error;
    await mutate(()=>res.data);
  }

  function addModal(title,body,onSubmit){
    const root=ensureRoot();
    if(!root)return;
    const old=root.querySelector('.food-modal-v544');if(old)old.remove();
    root.insertAdjacentHTML('beforeend','<div class="food-modal-v544" role="dialog" aria-modal="true"><div class="food-modal-card-v544"><div class="food-modal-head-v544"><h3>'+title+'</h3><button type="button" data-food-modal-close aria-label="Schließen">×</button></div>'+body+'</div></div>');
    const modal=root.querySelector('.food-modal-v544');
    modal.querySelector('[data-food-modal-close]')?.addEventListener('click',()=>modal.remove());
    modal.querySelector('form')?.addEventListener('submit',async event=>{
      event.preventDefault();
      const submit=modal.querySelector('button[type="submit"]');
      if(submit)submit.disabled=true;
      try{const saved=await onSubmit(new FormData(event.currentTarget));if(saved===false){if(submit)submit.disabled=false;}else modal.remove();}catch(error){console.error(error);alert(error?.message||'Das konnte nicht gespeichert werden.');if(submit)submit.disabled=false;}
    });
    return modal;
  }

  function tasteFeedbackModal(mealId){
    if(!sourceIsReal('meals')||!sourceIsReal('preferences')){
      alert('Bitte zuerst FOOD mit V1 synchronisieren.');return;
    }
    const meal=(state?.meals||[]).find(m=>String(m.id)===String(mealId));
    if(!meal||normalizedStatus(meal.status)!=='completed'){
      alert('Erst nach einer abgeschlossenen Mahlzeit ist Zutatenfeedback möglich.');return;
    }
    const rows=(state?.preferences||[]).filter(row=>row.preference==='Würde ich probieren')
      .sort((a,b)=>String(a.ingredient_name||'').localeCompare(String(b.ingredient_name||''),'de'));
    if(!rows.length){alert('Aktuell sind keine neuen Zutaten mehr als „Würde ich probieren“ markiert.');return;}
    const body='<form class="food-taste-form-v918">'+
      '<p>Nur wenn du die Zutat wirklich gegessen hast. Rezeptbewertung und Zutatenvorliebe bleiben getrennt.</p>'+
      '<label>Welche Zutat hast du probiert?<select name="preference_id" required>'+
      '<option value="">Zutat wählen</option>'+
      rows.map(row=>'<option value="'+esc(row.id)+'">'+esc(row.ingredient_name)+'</option>').join('')+
      '</select></label>'+
      '<label>Wie schmeckt sie dir?<select name="new_preference" required>'+
        ['Sehr gern','Gern','Ab und zu','Nur wenn es passt','Mag ich nicht','Nie']
          .map(status=>'<option value="'+esc(status)+'">'+esc(status)+'</option>').join('')+
      '</select></label>'+
      '<label>Optional: Was möchtest du dazu merken?<textarea name="note" rows="3" maxlength="500" placeholder="z. B. schön würzig, künftig öfter im Wok"></textarea></label>'+
      '<label class="food-taste-confirm-v918"><input type="checkbox" name="really_tasted" required> Ich habe die gewählte Zutat tatsächlich probiert.</label>'+
      '<button class="food-action-v544" type="submit">Zutatenvorliebe dauerhaft speichern</button></form>';
    addModal('Zutat nach dem Probieren bewerten',body,async form=>{
      if(form.get('really_tasted')!=='on')throw new Error('Bitte bestätigen, dass du die Zutat wirklich probiert hast.');
      const prefId=String(form.get('preference_id')||'');
      if(!rows.some(row=>String(row.id)===prefId))throw new Error('Bitte eine aktuelle unprobierte Zutat auswählen.');
      const sb=client();if(!sb)throw new Error('Cloud-Verbindung fehlt.');
      const result=await withTimeout(sb.rpc('record_food_ingredient_taste_feedback',{
        p_preference_id:prefId,p_meal_id:mealId,
        p_new_preference:String(form.get('new_preference')||''),
        p_note:String(form.get('note')||'').trim()||null
      }),'Zutatenfeedback speichern',10000);
      if(result?.error)throw result.error;
      await mutate(()=>result.data);
      return result.data;
    });
  }

  function recipeNeedPreview(recipe,preparedServings){
    const base=Math.max(.01,Number(recipe?.servings)||1);
    const factor=Math.max(.01,Number(preparedServings)||base)/base;
    const inventoryRows=(state?.inventory||[]).filter(item=>item.is_active!==false);
    const inventoryById=new Map(inventoryRows.map(item=>[item.id,item]));
    const inventoryByName=new Map(inventoryRows.map(item=>[normalizedIngredient(item.name,item.unit),item]));
    const items=recipe?.food_recipe_ingredients||recipe?.ingredients||[];
    if(!items.length)return '<p class="food-recipe-preview-empty-v572">Keine Zutaten hinterlegt.</p>';
    return '<div class="food-recipe-preview-v572">'+items.map(item=>{
      const required=num(item.quantity)===null?null:Number(item.quantity)*factor;
      const name=ingredientName(item);
      const shownName=canonicalIngredientName(item);
      if(seasoningByTaste(item)&&String(item?.unit||'').toLowerCase()==='nach belieben')
        return '<div><span><strong>'+esc(shownName)+'</strong> </span><b class="is-ok">Keine Mengenbuchung</b></div>';
      if(isNonShoppingIngredient(name)){
        return '<div><span><strong>'+esc(shownName)+'</strong><small>Benötigt '+esc(required===null?'offen':fmtQty(required,item.unit))+'</small></span><b class="is-ok">Kein Einkauf nötig</b></div>';
      }
      const stockInfo=ingredientStockInfo(item,inventoryRows,inventoryById,inventoryByName);
      const available=stockInfo.available;
      const presentWithDifferentUnit=stockInfo.unitMismatch===true
        ?(stockInfo.rows||[]).filter(row=>row?.is_active!==false&&Number(row.quantity)>0):[];
      const physicalStock=presentWithDifferentUnit
        .map(row=>fmtQty(row.quantity,row.unit)).join(' + ');
      const missing=required===null?null:Math.max(0,required-available);
      const stateLabel=required===null?'Menge offen'
        :physicalStock?'Vorrat da · Mengenprüfung offen'
        :missing>0?'Kaufen '+fmtQty(missing,item.unit):'Vorrat reicht';
      const availableText=physicalStock||fmtQty(available,item.unit);
      return '<div><span><strong>'+esc(shownName)+'</strong><small>Benötigt '+esc(required===null?'offen':fmtQty(required,item.unit))+' · vorhanden '+esc(availableText)+'</small></span><b class="'+(physicalStock?'':missing>0?'is-missing':'is-ok')+'">'+esc(stateLabel)+'</b></div>';
    }).join('')+'</div>';
  }

  function scheduleModal(recipeId){
    const recipe=(state?.recipes||[]).find(item=>String(item.id)===String(recipeId));
    if(!recipe){alert('Rezept nicht gefunden.');return;}
    const base=Math.max(1,Number(recipe.servings)||1);
    let modal;
    const body='<form><div class="food-form-grid-v544"><label class="food-plan-field-v546">Tag<input name="date" type="date" min="'+todayIso()+'" value="'+plusDays(todayIso(),1)+'" required></label><label class="food-plan-field-v546">Mahlzeit<select name="type">'+mealTypeOptions(planningMealType(recipe.meal_type))+'</select></label></div><div class="food-form-grid-v544"><label>Portionen zubereiten<input name="prepared" type="number" min="0.5" max="99" step="0.5" inputmode="decimal" value="'+esc(base)+'" required></label><label>Davon an diesem Tag<input name="eaten" type="number" min="0.5" max="'+esc(base)+'" step="0.5" inputmode="decimal" value="'+esc(base)+'" required></label></div><div class="food-portion-hint-v572" data-food-portion-hint></div><div data-food-recipe-preview>'+recipeNeedPreview(recipe,base)+'</div><button class="food-action-v544" type="submit">In den Plan übernehmen</button></form>';
    modal=addModal('Rezept einplanen',body,async form=>{
      const prepared=Number(form.get('prepared'));
      const eaten=Number(form.get('eaten'));
      if(!Number.isFinite(prepared)||prepared<=0)throw new Error('Bitte eine gültige Zahl zubereiteter Portionen wählen.');
      if(!Number.isFinite(eaten)||eaten<=0||eaten>prepared)throw new Error('Die Portionen für den Tag dürfen nicht größer sein als die zubereitete Menge.');
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const result=await supabase.rpc('schedule_food_recipe',{p_recipe_id:recipeId,p_meal_date:form.get('date'),p_meal_type:form.get('type'),p_prepared_servings:prepared,p_eaten_servings:eaten});
      if(result.error)throw result.error;
      await mutate(()=>result.data);
    });
    const preparedInput=modal.querySelector('[name="prepared"]');
    const eatenInput=modal.querySelector('[name="eaten"]');
    const preview=modal.querySelector('[data-food-recipe-preview]');
    const hint=modal.querySelector('[data-food-portion-hint]');
    const sync=()=>{
      const prepared=Math.max(.5,Number(preparedInput.value)||base);
      let eaten=Math.max(.5,Number(eatenInput.value)||prepared);
      eatenInput.max=String(prepared);
      if(eaten>prepared){eaten=prepared;eatenInput.value=String(prepared);}
      const rest=Math.max(0,prepared-eaten);
      if(preview)preview.innerHTML=recipeNeedPreview(recipe,prepared);
      if(hint)hint.textContent=rest>0?portionLabel(rest)+' werden nach dem Essen als Restportionen gespeichert.':'Es entstehen keine Restportionen.';
    };
    preparedInput?.addEventListener('input',sync);
    eatenInput?.addEventListener('input',sync);
    sync();
  }

  function scheduleLeftoverModal(leftoverId){
    const leftover=(state?.leftovers||[]).find(item=>String(item.id)===String(leftoverId));
    if(!leftover){alert('Restportion nicht gefunden.');return;}
    const max=Math.max(.5,Number(leftover.available_servings)||.5);
    const recipe=leftover.food_recipes||{};
    addModal('Restportion einplanen','<form><p class="food-leftover-modal-copy-v572"><strong>'+esc(displayRecipeTitle(recipe.title)||'Restportion')+'</strong><br>'+esc(portionLabel(max))+' verfügbar</p><div class="food-form-grid-v544"><label>Tag<input name="date" type="date" min="'+todayIso()+'" value="'+plusDays(todayIso(),1)+'" required></label><label>Mahlzeit<select name="type">'+mealTypeOptions(planningMealType(recipe.meal_type))+'</select></label></div><label>Portionen<input name="servings" type="number" min="0.5" max="'+esc(max)+'" step="0.5" value="'+esc(Math.min(1,max))+'" required></label><button class="food-action-v544" type="submit">Rest einplanen</button></form>',async form=>{
      const servings=Number(form.get('servings'));
      if(!Number.isFinite(servings)||servings<=0||servings>max)throw new Error('Ungültige Restportion.');
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const result=await supabase.rpc('schedule_food_leftover',{p_leftover_id:leftoverId,p_meal_date:form.get('date'),p_meal_type:form.get('type'),p_servings:servings});
      if(result.error)throw result.error;
      await mutate(()=>result.data);
    });
  }

  function freeMealIngredientRow(index,item={}){
    const activeInventory=(state?.inventory||[]).filter(entry=>entry.is_active!==false);
    const options=activeInventory.map(entry=>'<option value="'+esc(entry.id)+'" '+(String(item.inventory_id||'')===String(entry.id)?'selected':'')+'>'+esc(entry.name)+'</option>').join('');
    const displayName=String(item.name||'').trim()||ingredientName(item);
    return '<div class="food-recipe-ingredient-row-v549" data-food-free-meal-row>'
      +'<div class="food-recipe-row-head-v549"><strong>Zutat '+(index+1)+'</strong><button type="button" data-food-free-meal-remove aria-label="Zutat entfernen">×</button></div>'
      +'<label>Aus Vorrat wählen<select data-food-free-meal-inventory><option value="">Eigene Zutat eingeben</option>'+options+'</select></label>'
      +'<label>Name<input data-food-free-meal-name value="'+esc(displayName)+'" placeholder="z. B. Roggen-Vollkornbrot" required></label>'
      +'<div class="food-form-grid-v544"><label>Menge<input data-food-free-meal-quantity type="number" min="0.01" step="0.01" inputmode="decimal" value="'+esc(item.quantity??'')+'" placeholder="offen"></label><label>Einheit<input data-food-free-meal-unit value="'+esc(item.unit||'')+'" placeholder="g, ml, Stück …"></label></div>'
      +'</div>';
  }

  function wireFreeMealIngredientRow(row){
    const select=row.querySelector('[data-food-free-meal-inventory]');
    const name=row.querySelector('[data-food-free-meal-name]');
    const unit=row.querySelector('[data-food-free-meal-unit]');
    const sync=()=>{
      const item=(state?.inventory||[]).find(entry=>String(entry.id)===String(select?.value||''));
      if(item){
        if(name){name.value=item.name;name.readOnly=true;}
        if(unit){unit.value=item.unit||'';unit.readOnly=true;}
      }else{
        if(name)name.readOnly=false;
        if(unit)unit.readOnly=false;
      }
    };
    select?.addEventListener('change',sync);
    sync();
  }

  function renumberFreeMealRows(rows){
    rows.querySelectorAll('[data-food-free-meal-row]').forEach((row,index)=>{
      const strong=row.querySelector('.food-recipe-row-head-v549 strong');
      if(strong)strong.textContent='Zutat '+(index+1);
    });
  }

  // V802: Only user-initiated meal changes may exceed the goal,
  // and only after an explicit confirmation. Never alter any ingredient here.
  function dailyCalorieLimit(date){
    const weekday=new Date(String(date)+'T12:00:00Z').getUTCDay();
    return weekday===0||weekday===6?2200:1800;
  }
  function onlyNonIncreasingIngredientEdit(previous,proposed){
    const key=item=>JSON.stringify([String(item.name||ingredientName(item)||'').trim().toLowerCase(),
      String(item.unit||'').trim().toLowerCase(),String(item.inventory_id||''),item.eaten_only_extra===true,
      item.explicit_stock_selection===true,item.allocation_override||null]);
    const unused=[...previous];
    return proposed.every(item=>{
      const qty=num(item.quantity);
      const idx=unused.findIndex(old=>key(old)===key(item)&&
        (!item.id||String(old.id)===String(item.id))&&
        (qty===null?num(old.quantity)===null:num(old.quantity)!==null&&qty<=num(old.quantity)));
      if(idx<0)return false;
      unused.splice(idx,1);
      return true;
    });
  }
  function needsDailyKcalConfirmation(before,after,onlyReduction){
    if(!after?.complete||after.kcal<=dailyCalorieLimit(after.date))return false;
    return before?.complete===true?after.kcal>(before.kcal||0)+0.5:!onlyReduction;
  }

  async function confirmDailyKcalChange(meal,proposedIngredients){
    const api=window.__modFoodNutritionV711;
    if(!api?.previewMealDayCalories)throw new Error('Die Kalorienkontrolle ist noch nicht geladen. Bitte FOOD einmal neu öffnen.');
    const preview=await api.previewMealDayCalories(meal.id,proposedIngredients);
    const before=preview?.before,after=preview?.after;
    // A missing product nutritional profile is handled by the existing
    // ingredient-nutrition alarm. Do not invent an extra confirmation prompt.
    if(!after?.complete)return true;
    const limit=dailyCalorieLimit(after.date);
    const onlyReduction=onlyNonIncreasingIngredientEdit(meal.ingredients||[],proposedIngredients);
    if(needsDailyKcalConfirmation(before,after,onlyReduction)){
      const date=new Intl.DateTimeFormat('de-DE',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Berlin'})
        .format(new Date(String(after.date)+'T12:00:00Z'));
      return confirm('Kalorienziel überschritten\n\n'+date+': '+after.kcal+
        ' kcal geplant, '+(after.kcal-limit)+' kcal über dem Ziel von '+limit.toLocaleString('de-DE')+' kcal.\n\n'+
        'Trotzdem die tatsächlichen Mengen speichern?\n'+
        'OK = Änderung übernehmen · Abbrechen = weiter bearbeiten');
    }
    return true;
  }

  function editFreeMealModal(mealId){
    const meal=(state?.meals||[]).find(item=>String(item.id)===String(mealId));
    if(!meal){alert('Mahlzeit nicht gefunden.');return;}
    if(meal.recipe_id){alert('Diese Mahlzeit stammt aus einem Rezept. Bitte das Rezept bearbeiten.');return;}
    if(normalizedStatus(meal.status)==='completed'){alert('Bereits gebuchte Mahlzeiten werden nicht nachträglich verändert.');return;}

    const items=meal.ingredients||[];
    let modal;
    const rowsHtml=items.map((item,index)=>freeMealIngredientRow(index,item)).join('');
    const body='<form class="food-recipe-form-v549">'
      +'<p class="food-modal-copy-v544"><strong>'+esc(meal.title)+'</strong><br>Zutaten und Mengen für genau diese geplante Mahlzeit ändern.</p>'
      +'<div class="food-recipe-builder-v549"><div class="food-recipe-builder-head-v549"><strong>Zutaten</strong><button type="button" data-food-free-meal-add>+ Zutat</button></div><div data-food-free-meal-rows>'+rowsHtml+'</div></div>'
      +'<button class="food-action-v544" type="submit">Änderungen speichern</button>'
      +'</form>';

    modal=addModal('Mahlzeit bearbeiten',body,async()=>{
      if(!sourceIsReal('meals'))throw new Error('Die Mahlzeitdaten sind gerade nicht sicher mit der Cloud synchronisiert. Bitte zuerst neu laden.');
      const rows=[...modal.querySelectorAll('[data-food-free-meal-row]')];
      const ingredients=rows.map((row,index)=>{
        const inventoryId=String(row.querySelector('[data-food-free-meal-inventory]')?.value||'')||null;
        const inventoryItem=inventoryId?(state?.inventory||[]).find(item=>String(item.id)===inventoryId):null;
        const name=String(row.querySelector('[data-food-free-meal-name]')?.value||'').trim();
        const quantityRaw=String(row.querySelector('[data-food-free-meal-quantity]')?.value||'').trim();
        const quantity=quantityRaw===''?null:Number(quantityRaw);
        const unit=String(row.querySelector('[data-food-free-meal-unit]')?.value||'').trim()||null;
        if(!name)throw new Error('Bei Zutat '+(index+1)+' fehlt der Name.');
        if(quantity!==null&&(!Number.isFinite(quantity)||quantity<=0))throw new Error('Bei Zutat '+(index+1)+' ist die Menge ungültig.');
        if(quantity!==null&&!unit)throw new Error('Bei Zutat '+(index+1)+' fehlt die Einheit.');
        if(inventoryId&&!inventoryItem)throw new Error('Die ausgewählte Vorratszutat ist nicht mehr verfügbar.');
        return {inventory_id:inventoryId,name,quantity,unit,quantity_confirmed:quantity!==null};
      });

      if(!ingredients.length)throw new Error('Eine Mahlzeit benötigt mindestens eine Zutat.');
      if(!(await confirmDailyKcalChange(meal,ingredients)))return false;
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const result=await withTimeout(
        supabase.rpc('update_food_free_meal_ingredients',{p_meal_id:meal.id,p_ingredients:ingredients}),
        'Mahlzeit aktualisieren',
        10000
      );
      if(result.error)throw result.error;
      expandedMeals.add(String(meal.id));
      await mutate(()=>result.data);
    });

    const rows=modal.querySelector('[data-food-free-meal-rows]');
    rows.querySelectorAll('[data-food-free-meal-row]').forEach(wireFreeMealIngredientRow);
    modal.querySelector('[data-food-free-meal-add]')?.addEventListener('click',()=>{
      const index=rows.querySelectorAll('[data-food-free-meal-row]').length;
      rows.insertAdjacentHTML('beforeend',freeMealIngredientRow(index,{}));
      const row=rows.lastElementChild;
      wireFreeMealIngredientRow(row);
      row.querySelector('[data-food-free-meal-name]')?.focus();
    });
    rows.addEventListener('click',event=>{
      const remove=event.target?.closest?.('[data-food-free-meal-remove]');
      if(!remove)return;
      remove.closest('[data-food-free-meal-row]')?.remove();
      renumberFreeMealRows(rows);
    });
  }

  const sameAllocationOverride=(left,right)=>{
    const normalize=value=>(Array.isArray(value)?value:[])
      .map(part=>({
        inventory_id:String(part?.inventory_id||''),
        lot_id:String(part?.lot_id||''),
        product_id:String(part?.product_id||''),
        quantity:Number(part?.quantity)||0,
        unit:String(part?.unit||''),
        label:String(part?.label||''),
        frozen:part?.frozen===true
      }))
      .filter(part=>part.inventory_id&&part.quantity>0)
      .sort((a,b)=>a.inventory_id.localeCompare(b.inventory_id)||a.lot_id.localeCompare(b.lot_id)||a.product_id.localeCompare(b.product_id)||a.quantity-b.quantity);
    return JSON.stringify(normalize(left))===JSON.stringify(normalize(right));
  };

  async function saveMealIngredientAllocationDirect(meal,ingredient,allocations){
    if(!sourceIsReal('meals')||!sourceIsReal('inventory')){
      throw new Error('Mahlzeit oder Vorrat sind gerade nicht sicher mit der Cloud synchronisiert. Bitte FOOD einmal neu laden.');
    }
    const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');

    const normalized=(allocations||[]).map(part=>({
      inventory_id:String(part?.inventory_id||'').trim(),
      ...(part?.lot_id?{lot_id:String(part.lot_id)}:{}),
      ...(part?.product_id?{product_id:String(part.product_id)}:{}),
      quantity:Math.round((Number(part?.quantity)||0)*1000)/1000,
      unit:String(part?.unit||ingredient?.unit||'').trim(),
      label:String(part?.label||'').trim(),
      frozen:part?.frozen===true
    })).filter(part=>part.inventory_id&&part.quantity>0);

    if(!normalized.length)throw new Error('Mindestens eine Vorratsquelle muss eine Menge größer als 0 behalten.');

    const byInventory=new Map();
    normalized.forEach(part=>byInventory.set(part.inventory_id,(byInventory.get(part.inventory_id)||0)+part.quantity));
    for(const [inventoryId,quantity] of byInventory){
      const stock=(state?.inventory||[]).find(row=>String(row.id)===inventoryId);
      if(!stock||stock.is_active===false)throw new Error('Eine Vorratsquelle ist nicht mehr verfügbar.');
      const availability=inventoryQuantityInUnit(stock,ingredient.unit);
      if(availability.unitMismatch)throw new Error('Die Einheit von „'+String(stock.name||'Vorratsquelle')+'“ passt nicht zur Zutat.');
      if(quantity>Number(availability.available)+0.0001){
        throw new Error('Nicht genug „'+String(stock.name||'Vorratsquelle')+'“ vorhanden.');
      }
    }

    // A concrete source must keep its physical identity across quantity edits.
    const byLot=new Map();
    for(const part of normalized){
      if(!part.lot_id)continue;
      if(!sourceIsReal('lots'))throw new Error('Chargen sind nicht sicher geladen. Bitte FOOD neu öffnen.');
      const lot=(state?.lots||[]).find(row=>String(row.id)===part.lot_id&&String(row.inventory_id)===part.inventory_id);
      const stock=(state?.inventory||[]).find(row=>String(row.id)===part.inventory_id);
      if(!lot||!stock||(part.product_id&&String(lot.product_id)!==part.product_id))throw new Error('Die konkrete Charge ist nicht mehr verfügbar.');
      if(lot.product_id)part.product_id=String(lot.product_id);
      const assigned=(byLot.get(part.lot_id)||0)+part.quantity;
      byLot.set(part.lot_id,assigned);
      if(assigned>familyAllocationLotQuantity(lot,stock,part.unit)+.0001)throw new Error('Nicht genug in der konkreten Charge vorhanden: '+part.label);
    }
    const total=Math.round(normalized.reduce((sum,part)=>sum+part.quantity,0)*1000)/1000;
    const proposed=(meal.ingredients||[]).map(row=>String(row.id)===String(ingredient.id)
      ?{...row,quantity:total,allocation_override:normalized}:row);
    if(!(await confirmDailyKcalChange(meal,proposed)))return false;

    const payload={
      quantity:total,
      quantity_confirmed:true,
      label:fmtQty(total,ingredient.unit)+' '+String(ingredient.name||'Zutat'),
      allocation_override:normalized
    };

    const clearMeal=await withTimeout(
      supabase.from('food_meals')
        .update({calories_kcal_per_serving_override:null})
        .eq('id',meal.id)
        .select('id,calories_kcal_per_serving_override')
        .single(),
      'Mahlzeit vorbereiten',
      12000
    );
    if(clearMeal?.error)throw clearMeal.error;

    let saved=null;
    let lastError=null;
    for(let attempt=0;attempt<2&&!saved;attempt+=1){
      if(attempt)await new Promise(resolve=>setTimeout(resolve,500));
      try{
        const result=await withTimeout(
          supabase.from('food_meal_ingredients')
            .update(payload)
            .eq('id',ingredient.id)
            .eq('meal_id',meal.id)
            .select('id,quantity,unit,label,quantity_confirmed,allocation_override')
            .single(),
          attempt?'Quellenmenge erneut speichern':'Quellenmenge speichern',
          12000
        );
        if(!result?.error&&result?.data)saved=result.data;
        else lastError=result?.error||new Error('Die Cloud hat die Quellenmenge nicht bestätigt.');
      }catch(error){
        lastError=error;
      }
    }

    if(!saved){
      try{
        const check=await withTimeout(
          supabase.from('food_meal_ingredients')
            .select('id,quantity,unit,label,quantity_confirmed,allocation_override')
            .eq('id',ingredient.id)
            .eq('meal_id',meal.id)
            .single(),
          'Gespeicherte Quellenmenge prüfen',
          8000
        );
        const quantityMatches=Math.abs((Number(check?.data?.quantity)||0)-total)<=0.0001;
        if(!check?.error&&check?.data&&quantityMatches&&sameAllocationOverride(check.data.allocation_override,normalized)){
          saved=check.data;
        }else if(check?.error){
          lastError=check.error;
        }
      }catch(error){
        lastError=error;
      }
    }

    if(!saved)throw lastError||new Error('Die Quellenmenge konnte nicht gespeichert werden.');

    Object.assign(ingredient,saved);
    meal.calories_kcal_per_serving_override=null;
    plannedAllocationCacheState=null;
    plannedAllocationCache=null;
    plannedThawCacheState=null;
    plannedThawCache=null;
    sourceState.meals='cloud';
    expandedMeals.add(String(meal.id));
    renderState();
    return saved;
  }

  async function removeMealIngredient(ingredientId){
    const context=mealIngredientContext(ingredientId);
    if(!context)throw new Error('Zutat nicht gefunden.');
    const {meal,ingredient}=context;
    if(normalizedStatus(meal.status)==='completed'||meal.inventory_booked_at){
      throw new Error('Bereits gebuchte Mahlzeiten werden nicht nachträglich verändert.');
    }
    if(!confirm('„'+ingredientName(ingredient)+'“ nur aus dieser Mahlzeit entfernen? Das Rezept selbst bleibt unverändert.'))return false;
    if(!sourceIsReal('meals'))throw new Error('Die Mahlzeit ist gerade nicht sicher mit der Cloud synchronisiert. Bitte FOOD einmal neu laden.');

    const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');

    const clearMeal=await withTimeout(
      supabase.from('food_meals')
        .update({calories_kcal_per_serving_override:null})
        .eq('id',meal.id)
        .select('id')
        .single(),
      'Mahlzeit vorbereiten',
      12000
    );
    if(clearMeal?.error)throw clearMeal.error;

    let removed=false;
    let lastError=null;
    for(let attempt=0;attempt<2&&!removed;attempt+=1){
      if(attempt)await new Promise(resolve=>setTimeout(resolve,500));
      try{
        const result=await withTimeout(
          supabase.from('food_meal_ingredients')
            .delete()
            .eq('id',ingredient.id)
            .eq('meal_id',meal.id)
            .select('id')
            .maybeSingle(),
          attempt?'Zutat erneut entfernen':'Zutat entfernen',
          12000
        );
        if(!result?.error&&result?.data?.id)removed=true;
        else if(result?.error)lastError=result.error;
      }catch(error){
        lastError=error;
      }
    }

    if(!removed){
      try{
        const check=await withTimeout(
          supabase.from('food_meal_ingredients')
            .select('id')
            .eq('id',ingredient.id)
            .eq('meal_id',meal.id)
            .maybeSingle(),
          'Entfernung prüfen',
          8000
        );
        if(!check?.error&&!check?.data)removed=true;
        else if(check?.error)lastError=check.error;
      }catch(error){
        lastError=error;
      }
    }

    if(!removed)throw lastError||new Error('Die Zutat konnte nicht entfernt werden.');

    meal.ingredients=(meal.ingredients||[]).filter(item=>String(item.id)!==String(ingredient.id));
    meal.calories_kcal_per_serving_override=null;
    plannedAllocationCacheState=null;
    plannedAllocationCache=null;
    plannedThawCacheState=null;
    plannedThawCache=null;
    sourceState.meals='cloud';
    expandedMeals.add(String(meal.id));
    renderState();
    return true;
  }

  function allocationQuantityModal(ingredientId,sourceIndex){
    const context=mealIngredientContext(ingredientId);
    if(!context){alert('Zutat nicht gefunden.');return;}
    const {meal,ingredient}=context;
    if(normalizedStatus(meal.status)==='completed'||meal.inventory_booked_at){
      alert('Bereits gebuchte Mahlzeiten werden nicht nachträglich verändert.');
      return;
    }

    const plannedMap=plannedFamilyAllocationMaps().get(String(meal.id));
    const allocation=plannedMap?.get?.(String(ingredient.id))
      ||manualAllocationForItem(ingredient)
      ||familyAllocationForItem(ingredient)
      ||specificAllocationForItem(ingredient);
    const parts=Array.isArray(allocation?.allocations)?allocation.allocations:[];
    const missing=Math.max(0,Number(allocation?.remaining)||0);
    const index=Number(sourceIndex);
    const target=parts[index];

    if(!target||!target.inventoryId){alert('Diese Vorratsquelle konnte nicht eindeutig zugeordnet werden.');return;}
    if(missing>0.0001){alert('Die Quellenmenge kann erst geändert werden, wenn die Zutat vollständig aus vorhandenem Vorrat aufgeteilt ist.');return;}

    const originalTotal=parts.reduce((sum,part)=>sum+(Number(part.quantity)||0),0);
    const unit=String(target.unit||ingredient.unit||'').trim();
    let modal;
    const body='<form>'
      +'<p class="food-modal-copy-v544"><strong>'+esc(target.label||ingredientName(ingredient))+'</strong><br>Du änderst nur diese Vorratsquelle für diese Mahlzeit. Die Gesamtmenge von <strong>'+esc(ingredientName(ingredient))+'</strong> wird automatisch aus allen Quellen neu berechnet.</p>'
      +'<label>Neue Menge ('+esc(unit)+')<input name="quantity" type="number" min="0" step="0.01" inputmode="decimal" value="'+esc(Number(target.quantity)||0)+'" required autofocus></label>'
      +'<div class="food-allocation-total-preview-v749"><span>Gesamt danach</span><strong data-food-allocation-total-preview>'+esc(fmtQty(originalTotal,ingredient.unit))+'</strong></div>'
      +'<button class="food-action-v544" type="submit">Quellenmenge speichern</button>'
      +'</form>';

    modal=addModal('Quellenmenge ändern',body,async form=>{
      const next=Number(form.get('quantity'));
      if(!Number.isFinite(next)||next<0)throw new Error('Bitte eine gültige Menge ab 0 eingeben.');

      const allocations=parts.map((part,partIndex)=>({
        inventory_id:String(part.inventoryId||''),
        ...(part.lotId?{lot_id:String(part.lotId)}:{}),
        ...(part.productId?{product_id:String(part.productId)}:{}),
        quantity:partIndex===index?next:Number(part.quantity)||0,
        unit:String(part.unit||ingredient.unit||''),
        label:String(part.label||''),
        frozen:part.frozen===true
      })).filter(part=>part.inventory_id&&part.quantity>0);

      if(!allocations.length)throw new Error('Mindestens eine Vorratsquelle muss eine Menge größer als 0 behalten.');

      await saveMealIngredientAllocationDirect(meal,ingredient,allocations);
    });

    const input=modal?.querySelector('[name="quantity"]');
    const preview=modal?.querySelector('[data-food-allocation-total-preview]');
    const sync=()=>{
      const next=Math.max(0,Number(input?.value)||0);
      const total=parts.reduce((sum,part,partIndex)=>sum+(partIndex===index?next:(Number(part.quantity)||0)),0);
      if(preview)preview.textContent=fmtQty(total,ingredient.unit);
    };
    input?.addEventListener('input',sync);
    sync();
  }

  function plannedMealInventoryOptions(selectedId=''){
    const collator=new Intl.Collator('de-DE',{sensitivity:'base',numeric:true});
    const rows=[...(state?.inventory||[])]
      .filter(item=>item?.is_active!==false)
      .sort((a,b)=>{
        const aq=Math.max(0,Number(a?.quantity)||0);
        const bq=Math.max(0,Number(b?.quantity)||0);
        return (bq>0?1:0)-(aq>0?1:0)||collator.compare(String(a?.catalog_family_name||a?.family_name||a?.name||''),String(b?.catalog_family_name||b?.family_name||b?.name||''))||collator.compare(String(a?.name||''),String(b?.name||''));
      });
    return '<option value="">Vorratszutat auswählen</option>'+rows.map(item=>{
      const available=String(item.quantity_label||'').trim();
      const family=String(item.catalog_family_name||item.family_name||'').trim();
      const variant=String(item.catalog_variant_label||item.variant_label||'').trim();
      const parts=[family&&family!==item.name?family:null,variant&&variant!==item.name?variant:null,item.name].filter(Boolean);
      const label=[...new Set(parts)].join(' · ')+(available?' · '+available:'');
      return '<option value="'+esc(item.id)+'" data-unit="'+esc(item.unit||'')+'" '+(String(item.id)===String(selectedId||'')?'selected':'')+'>'+esc(label)+'</option>';
    }).join('');
  }

  function plannedMealAddedIngredientRow(){
    return '<div class="food-planned-add-row-v758" data-food-planned-add-row>'
      +'<span><strong>Neue Zutat</strong><small>Nur diese eingeplante Mahlzeit</small></span>'
      +'<div class="food-planned-add-controls-v758">'
        +'<select data-food-planned-add-inventory>'+plannedMealInventoryOptions()+'</select>'
        +'<input data-food-planned-add-quantity type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="Menge">'
        +'<input data-food-planned-add-unit placeholder="g, ml, Stück …">'
        +'<button type="button" class="food-planned-remove-v729" data-food-planned-add-remove>Entfernen</button>'
      +'</div>'
      +'<small data-food-planned-piece-hint hidden></small>'
    +'</div>';
  }

  function editPlannedMealQuantitiesModal(mealId){
    const meal=(state?.meals||[]).find(item=>String(item.id)===String(mealId));
    if(!meal){alert('Mahlzeit nicht gefunden.');return;}
    if(!meal.recipe_id){alert('Diese Mahlzeit stammt nicht aus einem Rezept.');return;}
    if(normalizedStatus(meal.status)==='completed'){alert('Bereits gebuchte Mahlzeiten werden nicht nachträglich verändert.');return;}

    const items=meal.ingredients||[];
    const recipe=(state?.recipes||[]).find(row=>String(row.id)===String(meal.recipe_id));
    if(!items.length||!recipe){alert('Für diese Mahlzeit sind keine Zutaten oder keine Rezeptvorlage hinterlegt.');return;}
    const cookingPlan=mealCookingPlan(recipe,items,meal.cooking_instructions_override);
    const initialInstructions=cookingPlan.draft.map((step,index)=>(index+1)+'. '+step).join('\n');

    let modal;
    const rows=items.map((item,index)=>{
      const quantity=num(item.quantity);
      const value=quantity===null||Number.isNaN(quantity)?'':String(quantity);
      const optionalSeasoning=String(item.unit||'').toLowerCase()==='nach belieben'&&seasoningByTaste(item);
      return '<div class="food-planned-qty-row-v630" data-food-planned-qty-row data-ingredient-id="'+esc(item.id)+'" data-food-planned-removed="false">'
        +'<span><strong>'+esc(canonicalIngredientName(item))+'</strong><small data-food-planned-qty-note>Nur diese Einplanung</small></span>'
        +'<span class="food-planned-qty-controls-v729">'+(optionalSeasoning?'':'<input type="number" min="0.01" step="0.01" inputmode="decimal" value="'+esc(value)+'" '+(value?'':'placeholder="offen"')+'>')+(optionalSeasoning?'':'<b>'+esc(item.unit||'')+'</b>')+'<button type="button" class="food-planned-remove-v729" data-food-planned-remove aria-pressed="false">Entfernen</button></span>'
      +'</div>';
    }).join('');

    const body='<form class="food-recipe-form-v549">'
      +'<p class="food-modal-copy-v544"><strong>'+esc(meal.title)+'</strong><br>Hier änderst du Mengen, entfernst Zutaten oder fügst etwas aus deinem Vorrat hinzu. Alles gilt nur für diese geplante Mahlzeit. Das Grundrezept bleibt unverändert.</p>'
      +'<div class="food-planned-qty-list-v630">'+rows+'</div>'
      +'<div class="food-planned-add-list-v758" data-food-planned-add-list></div>'
      +'<button type="button" class="food-action-v544 compact food-planned-add-button-v758" data-food-planned-add>+ Zutat aus Vorrat hinzufügen</button>'
      +'<label>Zubereitung dieser Mahlzeit<textarea name="instructions_override" rows="7" maxlength="12000">'+esc(initialInstructions)+'</textarea></label>'
      +(cookingPlan.pending?'<small>Bitte die Schritte an die geänderten Zutaten anpassen.</small>':'')
      +'<button class="food-action-v544" type="submit">Änderungen speichern</button>'
      +'</form>';

    modal=addModal('Zutaten & Mengen dieser Mahlzeit ändern',body,async()=>{
      if(!sourceIsReal('meals'))throw new Error('Die Mahlzeitdaten sind gerade nicht sicher mit der Cloud synchronisiert. Bitte zuerst neu laden.');

      const existingChanges=[...modal.querySelectorAll('[data-food-planned-qty-row]')].map((row,index)=>{
        const id=String(row.dataset.ingredientId||'');
        if(!id)throw new Error('Zutat '+(index+1)+' konnte nicht zugeordnet werden.');
        if(row.dataset.foodPlannedRemoved==='true')return {id,remove:true};

        const input=row.querySelector('input');
        const raw=String(input?.value??'').trim();
        if(!raw)return null;
        const quantity=Number(raw);
        if(!Number.isFinite(quantity)||quantity<=0)throw new Error('Bei Zutat '+(index+1)+' ist die Menge ungültig.');
        const previous=items.find(item=>String(item.id)===id);
        if(previous&&num(previous.quantity)===quantity&&previous.quantity_confirmed!==false)return null;
        if(previous&&/^(stück|scheiben?|beutel|päckchen|packung)$/i.test(String(previous.unit||''))&&!Number.isInteger(quantity))throw new Error('Bitte eine ganze Stückzahl eingeben.');
        return {id,quantity};
      }).filter(Boolean);

      const addChanges=[...modal.querySelectorAll('[data-food-planned-add-row]')].map((row,index)=>{
        const inventoryId=String(row.querySelector('[data-food-planned-add-inventory]')?.value||'').trim();
        const raw=String(row.querySelector('[data-food-planned-add-quantity]')?.value||'').trim();
        const unit=String(row.querySelector('[data-food-planned-add-unit]')?.value||'').trim();
        if(!inventoryId&&!raw&&!unit)return null;
        if(!inventoryId)throw new Error('Bei neuer Zutat '+(index+1)+' fehlt die Auswahl aus dem Vorrat.');
        const stock=(state?.inventory||[]).find(item=>String(item.id)===inventoryId);
        const pieces=inventoryCountedPieces(stock);
        const entered=Number(raw);
        if(!Number.isFinite(entered)||entered<=0)throw new Error('Bei neuer Zutat '+(index+1)+' fehlt eine gültige Menge.');
        if(!unit)throw new Error('Bei neuer Zutat '+(index+1)+' fehlt die Einheit.');
        if(pieces&&(!Number.isInteger(entered)||unit!=='Stück'))
          throw new Error('Bitte für diese Pralinen eine ganze Stückzahl wählen.');
        return {add:true,inventory_id:inventoryId,
          quantity:pieces?Number((entered*pieces.weight).toFixed(5)):entered,
          unit:pieces?'g':unit};
      }).filter(Boolean);

      const changes=[...existingChanges,...addChanges];
      const instructions=String(modal.querySelector('[name="instructions_override"]')?.value||'').trim();
      const instructionsEdited=instructions!==initialInstructions.trim();
      if(instructionsEdited)changes.push({instructions_override:instructions||null});
      if(!changes.length)throw new Error('Es gibt keine Änderung zum Speichern.');

      // Build exactly the form's proposed ingredient list, without changing
      // the actual meal until the user approves the possible overrun.
      const byId=new Map(existingChanges.filter(x=>!x.add).map(x=>[String(x.id),x]));
      const proposed=(meal.ingredients||[]).flatMap(item=>{
        const change=byId.get(String(item.id));
        if(change?.remove)return [];
        const quantity=change?.quantity??item.quantity;
        return [{...item,quantity,allocation_override:change&&num(quantity)!==num(item.quantity)?null:item.allocation_override}];
      });
      addChanges.forEach((change,index)=>{
        const stock=(state?.inventory||[]).find(row=>String(row.id)===String(change.inventory_id));
        proposed.push({
          id:'preview-added-'+index,inventory_id:change.inventory_id,explicit_stock_selection:true,
          name:stock?.name||'Neue Zutat',quantity:change.quantity,unit:change.unit,
          label:stock?.name||'Neue Zutat'
        });
      });
      if(!proposed.length)throw new Error('Eine Mahlzeit benötigt mindestens eine Zutat.');
      if((existingChanges.length||addChanges.length)&&!(await confirmDailyKcalChange(meal,proposed)))return false;

      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const result=await withTimeout(
        supabase.rpc('update_food_planned_meal_quantities',{p_meal_id:meal.id,p_quantities:changes}),
        'Mahlzeit aktualisieren',
        10000
      );
      if(result.error)throw result.error;
      expandedMeals.add(String(meal.id));
      await mutate(()=>result.data);
    });

    modal.querySelectorAll('[data-food-planned-remove]').forEach(button=>button.addEventListener('click',()=>{
      const row=button.closest('[data-food-planned-qty-row]');
      if(!row)return;
      const removeNext=row.dataset.foodPlannedRemoved!=='true';
      row.dataset.foodPlannedRemoved=removeNext?'true':'false';
      row.classList.toggle('is-removed-v729',removeNext);
      const input=row.querySelector('input');
      if(input)input.disabled=removeNext;
      const note=row.querySelector('[data-food-planned-qty-note]');
      if(note)note.textContent=removeNext?'Wird beim Speichern entfernt':'Nur diese Einplanung';
      button.textContent=removeNext?'Zurückholen':'Entfernen';
      button.setAttribute('aria-pressed',removeNext?'true':'false');
    }));

    const addList=modal.querySelector('[data-food-planned-add-list]');
    const wireAddedRow=row=>{
      const select=row.querySelector('[data-food-planned-add-inventory]');
      const unit=row.querySelector('[data-food-planned-add-unit]');
      const quantity=row.querySelector('[data-food-planned-add-quantity]');
      const hint=row.querySelector('[data-food-planned-piece-hint]');
      const sync=()=>{
        const inventory=(state?.inventory||[]).find(item=>String(item.id)===String(select?.value||''));
        const pieces=inventoryCountedPieces(inventory);
        if(unit){
          unit.value=pieces?'Stück':inventory?.unit||select?.selectedOptions?.[0]?.dataset?.unit||'';
          unit.readOnly=Boolean(pieces);
        }
        if(quantity){
          quantity.step=pieces?'1':'0.01';
          quantity.min=pieces?'1':'0.01';
          quantity.inputMode=pieces?'numeric':'decimal';
          quantity.placeholder=pieces?'Anzahl Pralinen':'Menge';
          if(pieces&&!quantity.value)quantity.value='1';
        }
        if(hint){hint.hidden=!pieces;hint.textContent=pieces?'1 Praline = '+fmtQty(pieces.weight,'g'):'';}
      };
      select?.addEventListener('change',sync);
      sync();
      row.querySelector('[data-food-planned-add-remove]')?.addEventListener('click',()=>row.remove());
    };
    modal.querySelector('[data-food-planned-add]')?.addEventListener('click',()=>{
      addList?.insertAdjacentHTML('beforeend',plannedMealAddedIngredientRow());
      const row=addList?.lastElementChild;
      if(row){wireAddedRow(row);row.querySelector('select')?.focus();}
    });
  }


  // V880: Validate a recipe at its real entry points before it enters the catalog.
  // Existing historical meals are deliberately NOT modified by this guard.
  function auditFoodRecipeBeforeSave(instructions,ingredients,recipeTitle=''){
    const clean=String(instructions||'').replace(/\r/g,'');
    const steps=clean.split(/\s*\|\s*|\n+/)
      .map(line=>line.trim().replace(/^\s*(?:\d+[.)]|[-•])\s*/,'')).filter(Boolean);
    const errors=[],warnings=[];
    const normalized=value=>String(value||'').toLocaleLowerCase('de-DE')
      .normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ß/g,'ss')
      .replace(/[^a-z0-9]+/g,' ').trim();
    const joined=normalized(steps.join(' '));
    const ingredientList=Array.isArray(ingredients)?ingredients:[];
    const isWater=item=>/^(wasser|leitungswasser)$/.test(normalized(item?.name));
    const waters=ingredientList.filter(isWater);
    const waterQuantity=waters.reduce((sum,item)=>{
      const qty=Number(item?.quantity);
      const unit=normalized(item?.unit);
      return sum+(Number.isFinite(qty)?qty*(unit==='l'?1000:1):0);
    },0);
    const statedMl=[...clean.matchAll(/([0-9]+(?:\.[0-9]{3})*(?:,[0-9]+)?)\s*ml\b/gi)]
      .map(match=>Number(match[1].replace(/\./g,'').replace(',','.')));
    const waterMentioned=/(?:^|[^a-z])(?:(?:koch)?wasser|kochfl[üu]ssigkeit)(?:[^a-z]|$)/i.test(clean);
    const explicitWater=/(?:[0-9]+(?:\.[0-9]{3})*(?:,[0-9]+)?)\s*ml\s+(?:(?:kaltes?|heisses?|heißes?|warmes?|lauwarmes?|kochendes?|abgemessenes?)\s+)?(?:koch)?wasser\b/i.test(clean)
      ||/(?:[0-9]+(?:\.[0-9]{3})*(?:,[0-9]+)?)\s*ml\s+(?:koch)?wasser\b/i.test(clean);
    if(!steps.length)errors.push('Die Zubereitung fehlt.');
    else if(steps.length<2)errors.push('Bitte mindestens zwei nachvollziehbare Arbeitsschritte angeben.');
    if(/f[uü]r den vorgesehenen kochschritt|hack zu k[oö]fte formen(?!.*[rlä])/i.test(clean))
      errors.push('Ein Platzhalter oder ein unklarer Kochschritt muss konkret erklärt werden.');
    if(waters.length){
      if(!waterMentioned)errors.push('Die gelistete Wasserzutat wird in der Zubereitung nicht erwähnt.');
      if(!statedMl.some(ml=>Math.abs(ml-waterQuantity)<0.02))
        errors.push('Die Gesamtmenge Wasser ('+waterQuantity+' ml) muss auch in der Zubereitung ausdrücklich stehen.');
      const mlUnits=waters.some(item=>!['ml','l'].includes(normalized(item?.unit)));
      if(mlUnits)errors.push('Wasser bitte in ml oder l angeben.');
      if(!/reis|bulgur|couscous|quinoa|brei|teig|sauce|soße|sosse|suppe|pochier|koch|gar|quark|joghurt|mix|shake|trink|auflauf|back/i.test(joined))
        warnings.push('Der Verwendungszweck des Wassers ist nicht eindeutig beschrieben.');
    }else if(explicitWater){
      errors.push('In der Zubereitung wird eine Wassermenge genannt, aber Wasser fehlt in der Zutatenliste.');
    }else if(waterMentioned && /\b(?:mit|in|etwas|einem)\s+wasser\b/i.test(clean)){
      warnings.push('Wasser erscheint in der Zubereitung ohne Mengenangabe in der Zutatenliste.');
    }
    // Drinking powders have manufacturer-defined ratios. Cooking with 10 g
    // protein coffee (e.g. pancakes) is deliberately not classified as a drink.
    const namedDrink=normalized(recipeTitle);
    const coffeeDrink=/(protein coffee|maxpresso)/.test(namedDrink)
      &&/(shak|trink|mix|ruhr|ruehr)/.test(joined);
    const isoclearDrink=/isoclear/.test(namedDrink)
      &&/(shak|trink|mix|ruhr|ruehr)/.test(joined);
    if(coffeeDrink||isoclearDrink){
      const powder=ingredientList.filter(item=>coffeeDrink
        ?/(protein coffee|maxpresso)/.test(normalized(item?.name))
        :/isoclear/.test(normalized(item?.name)));
      const liquid=ingredientList.filter(item=>coffeeDrink
        ?/milch/.test(normalized(item?.name))
        :isWater(item));
      const powderAmount=powder.reduce((sum,item)=>sum+(Number(item?.quantity)||0),0);
      const liquidAmount=liquid.reduce((sum,item)=>sum+(Number(item?.quantity)||0),0);
      const target=coffeeDrink?250:500;
      if(powderAmount!==30||liquidAmount!==target)
        errors.push((coffeeDrink?'Protein Coffee':'Isoclear')+
          ': als Getränk genau 30 g Pulver und '+target+' ml '+
          (coffeeDrink?'Milch':'Wasser')+' einplanen.');
      if(powderAmount===30&&liquidAmount===target &&
        (!/\b30\s*g\b/i.test(clean)||!statedMl.some(n=>n===target)))
        warnings.push('Das feste Getränkemischverhältnis (30 g / '+target+' ml) ausdrücklich in den Kochschritten nennen.');
    }
    const eggs=ingredientList.filter(item=>/^(ei|eier)(?: |$)/.test(normalized(item?.name)))
      .reduce((sum,item)=>sum+(Number(item?.quantity)||0),0);
    if(eggs>0&&eggs<2&&/\b(?:zweites|zweiten|zweite)\s+ei\b/i.test(clean))
      errors.push('Die Zubereitung verlangt ein zweites Ei, eingeplant ist aber nur eines.');
    const aliases=[
      [/^eier?\b/,['ei','eier']],
      [/^naturreis|^langkornreis|^basmati|^parboiled/,['reis']],
      [/^rinderhack|^hackfleisch/,['hack','rindfleisch']],
      [/^hahnchen|^haehnchen/,['hahnchen','haehnchen','huhner','huhn']],
      [/^olivenol/,['olivenol','ol']],
      [/^feta|^hirtenkase/,['feta','hirtenkase','kase']],
      [/^frischkase/,['frischkase','frischk']],
      [/^passierte tomaten/,['passierte tomaten','passata','tomatensauce','tomatensosse','tomatensose']],
      [/^rote linsen/,['linsen','linse']],
      [/^wasser|^leitungswasser/,['wasser','kochflussigkeit']],
      [/^h milch/,['milch']],
      [/^protein coffee/,['protein coffee','protein kaffe','maxpresso']],
      [/^zarte haferflocken/,['hafer']],
      [/^pfeffer/,['pfeffer']],
      [/^salz/,['salz']],
      [/^blattsalat/,['salat']]
    ];
    for(const item of ingredientList){
      const name=normalized(item?.name),alias=aliases.find(([rx])=>rx.test(name));
      const words=alias?alias[1]:[name.split(' ')[0]];
      const found=words.some(word=>joined.includes(word)||joined.includes(word.slice(0,Math.min(word.length,5))));
      if(!found)warnings.push('Zutat „'+String(item?.name||'?')+'“ wird in der Zubereitung nicht eindeutig erwähnt.');
    }
    return {
      instructions:steps.map((step,index)=>(index+1)+'. '+step).join('\n'),
      errors:[...new Set(errors)],
      warnings:[...new Set(warnings)]
    };
  }

  function checkedFoodRecipeInstructions(instructions,ingredients,recipeTitle){
    const audit=auditFoodRecipeBeforeSave(instructions,ingredients,recipeTitle);
    if(audit.errors.length)throw new Error('Rezept vor dem Speichern korrigieren:\n• '+audit.errors.join('\n• '));
    if(audit.warnings.length&&!confirm(
      'Rezept-Zutatenabgleich prüfen:\n• '+audit.warnings.slice(0,8).join('\n• ')+
      (audit.warnings.length>8?'\n• … und '+(audit.warnings.length-8)+' weitere Hinweise':'')+
      '\n\nTrotz dieser Hinweise speichern?'
    ))return null;
    return audit.instructions;
  }

  const recipeInventoryOptionLabel=item=>{
    const family=String(item?.family_name||'').trim();
    if(!family)return String(item?.name||'Vorrat').trim();
    const variant=String(item?.variant_label||item?.name||'Variante').trim();
    return family+' → '+variant;
  };

  function recipeIngredientRow(index){
    const options=sourceIsReal('inventory')
      ?(state?.inventory||[]).filter(item=>item.is_active!==false).map(item=>'<option value="'+esc(item.id)+'">'+esc(recipeInventoryOptionLabel(item))+'</option>').join('')
      :'';
    return '<div class="food-recipe-ingredient-row-v549" data-food-recipe-row>'+
      '<div class="food-recipe-row-head-v549"><strong>Zutat '+(index+1)+'</strong><button type="button" data-food-recipe-remove aria-label="Zutat entfernen">×</button></div>'+
      '<label>Aus Vorrat wählen<select data-food-recipe-inventory><option value="">Eigene Zutat eingeben</option>'+options+'</select></label>'+
      '<label>Name<input data-food-recipe-name placeholder="z. B. Paprika" required></label>'+
      '<div class="food-form-grid-v544"><label>Menge<input data-food-recipe-quantity type="number" min="0.01" step="0.01" inputmode="decimal" required></label><label>Einheit<input data-food-recipe-unit value="g" placeholder="g, ml, Stück …" required></label></div>'+
      '<small data-food-recipe-spice-hint hidden>Gewürz nach Belieben, keine Gramm nötig. Kräftige Gewürze am besten zuerst sparsam dosieren und abschmecken.</small>'+
      '</div>';
  }

  function wireRecipeIngredientRow(row){
    const select=row.querySelector('[data-food-recipe-inventory]');
    const name=row.querySelector('[data-food-recipe-name]');
    const unit=row.querySelector('[data-food-recipe-unit]');
    const qty=row.querySelector('[data-food-recipe-quantity]');
    const hint=row.querySelector('[data-food-recipe-spice-hint]');
    const updateSpice=()=>{
      const spice=seasoningByTaste({name:name?.value||''});
      row.dataset.foodSeasoning=String(spice);
      if(spice){
        if(qty){qty.value='';qty.disabled=true;qty.required=false;qty.placeholder='';}
        if(unit){unit.value='nach Belieben';unit.readOnly=true;}
      }else{
        if(qty){qty.disabled=false;qty.required=true;qty.placeholder='';}
        if(unit){
          if(unit.value==='nach Belieben')unit.value=String((state?.inventory||[]).find(i=>i.id===select?.value)?.unit||'g');
          unit.readOnly=Boolean(select?.value);
        }
      }
      if(hint)hint.hidden=!spice;
    };
    const sync=()=>{
      const item=(state?.inventory||[]).find(entry=>entry.id===select?.value);
      if(item){
        name.value=String(item.family_name||'').trim()||item.name;
        name.readOnly=true;
        if(item.unit)unit.value=item.unit;
        unit.readOnly=true;
      }else{
        name.readOnly=false;unit.readOnly=false;
        if(select?.value==='')name.value='';
      }
      updateSpice();
    };
    select?.addEventListener('change',sync);
    name?.addEventListener('input',updateSpice);
    updateSpice();
  }

  function addRecipeModal(){
    let modal;
    const body='<form class="food-recipe-form-v549">'+
      '<label>Rezeptname<input name="title" placeholder="z. B. Hähnchen-Brokkoli-Pfanne" required></label>'+
      '<div class="food-form-grid-v544"><label>Kategorie<select name="meal_type">'+recipeCategoryOptions('dinner')+'</select></label><label>Basis-Portionen<input name="servings" type="number" min="1" max="99" step="1" inputmode="numeric" value="1" required></label></div>'+
      '<div class="food-form-grid-v544"><label>Vorbereitung / Kochen in Min.<input name="prep_minutes" type="number" min="0" max="1440" step="1" inputmode="numeric" placeholder="z. B. 30"></label><label>Kurzinfo<input name="description" placeholder="z. B. schnell, sättigend, Meal Prep"></label></div>'+
      '<label>Zubereitung<textarea name="instructions" rows="5" placeholder="Jeden Schritt in eine neue Zeile.\nHack anbraten\nGemüse dazugeben\n10 Minuten köcheln"></textarea></label>'+
      '<div class="food-recipe-builder-v549"><div class="food-recipe-builder-head-v549"><strong>Zutaten</strong><button type="button" data-food-recipe-add-ingredient>+ Zutat</button></div><div data-food-recipe-rows>'+recipeIngredientRow(0)+'</div></div>'+
      '<button class="food-action-v544" type="submit">Rezept speichern</button>'+
      '</form>';

    modal=addModal('Rezept hinzufügen',body,async form=>{
      if(!sourceIsReal('recipes'))throw new Error('Die Rezeptdaten sind gerade nicht sicher mit der Cloud synchronisiert. Bitte zuerst „Erneut laden“ verwenden.');
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const session=await withTimeout(supabase.auth.getSession(),'Anmeldung',2500);
      const user=session?.data?.session?.user;
      if(session?.error||!user?.id)throw new Error('Nicht angemeldet.');

      const title=String(form.get('title')||'').trim();
      const mealType=String(form.get('meal_type')||'dinner');
      const servings=Number(form.get('servings')||1);
      if(!RECIPE_CATEGORY_ORDER.includes(mealType))throw new Error('Bitte eine gültige Rezeptkategorie wählen.');
      const prepMinutes=form.get('prep_minutes')?Number(form.get('prep_minutes')):null;
      const description=String(form.get('description')||'').trim()||null;
      const instructions=String(form.get('instructions')||'').trim()||null;
      if(!title)throw new Error('Bitte einen Rezeptnamen eingeben.');
      if(!Number.isInteger(servings)||servings<1||servings>99)throw new Error('Bitte eine gültige Portionszahl zwischen 1 und 99 eingeben.');
      if(prepMinutes!==null&&(!Number.isFinite(prepMinutes)||prepMinutes<0||prepMinutes>1440))throw new Error('Die Zeitangabe ist ungültig.');

      const ingredientRows=Array.from(modal.querySelectorAll('[data-food-recipe-row]'));
      if(!ingredientRows.length)throw new Error('Bitte mindestens eine Zutat hinzufügen.');
      const ingredients=ingredientRows.map((row,index)=>{
        const inventoryId=String(row.querySelector('[data-food-recipe-inventory]')?.value||'')||null;
        const inventoryItem=inventoryId?(state?.inventory||[]).find(item=>item.id===inventoryId):null;
        const name=String(row.querySelector('[data-food-recipe-name]')?.value||'').trim();
        if(!name)throw new Error('Bei Zutat '+(index+1)+' fehlt der Name.');
        if(inventoryId&&!inventoryItem)throw new Error('Die ausgewählte Vorratszutat ist nicht mehr verfügbar.');
        const family=String(inventoryItem?.family_name||'').trim();
        const storedName=family||name;
        const spice=seasoningByTaste({name:storedName});
        const rawQuantity=String(row.querySelector('[data-food-recipe-quantity]')?.value||'').trim();
        const quantity=spice?null:Number(rawQuantity);
        const unit=spice?'nach Belieben':String(row.querySelector('[data-food-recipe-unit]')?.value||'').trim();
        if(!spice&&(!rawQuantity||!Number.isFinite(quantity)||quantity<=0))throw new Error('Bei Zutat '+(index+1)+' fehlt eine gültige Menge.');
        if(!unit)throw new Error('Bei Zutat '+(index+1)+' fehlt die Einheit.');
        return {user_id:user.id,inventory_id:family?null:inventoryId,name:storedName,label:spice?storedName:fmtQty(quantity,unit)+' '+storedName,quantity,unit,sort_order:index+1};
      });

      const validatedInstructions=checkedFoodRecipeInstructions(spiceInstructionsByTaste(String(instructions||'').split('\n')).join('\n'),ingredients,title);
      if(validatedInstructions===null)return false;

      let recipe=null;
      const recipeResult=await withTimeout(
        supabase.from('food_recipes').insert({user_id:user.id,title,meal_type:mealType,description,servings,prep_minutes:prepMinutes,instructions:validatedInstructions,active:true}).select('id,title,meal_type,description,servings,prep_minutes,instructions,active,created_at').single(),
        'Rezept speichern',
        8000
      );
      if(recipeResult?.error){
        if(recipeResult.error.code==='23505')throw new Error('Ein Rezept mit diesem Namen gibt es bereits.');
        throw recipeResult.error;
      }
      recipe=recipeResult.data;

      const ingredientPayload=ingredients.map(item=>({...item,recipe_id:recipe.id}));
      const ingredientResult=await withTimeout(
        supabase.from('food_recipe_ingredients').insert(ingredientPayload).select('id,recipe_id,inventory_id,name,label,quantity,unit,sort_order'),
        'Rezeptzutaten speichern',
        8000
      );
      if(ingredientResult?.error){
        try{await supabase.from('food_recipes').delete().eq('id',recipe.id);}catch(_){}
        throw ingredientResult.error;
      }

      const created={...recipe,food_recipe_ingredients:ingredientResult.data||[]};
      state.recipes=[created,...(state?.recipes||[]).filter(item=>item.id!==recipe.id)];
      sourceState.recipes='cloud';
      renderState();
      return created;
    });

    const rows=modal.querySelector('[data-food-recipe-rows]');
    Array.from(rows.querySelectorAll('[data-food-recipe-row]')).forEach(wireRecipeIngredientRow);
    modal.querySelector('[data-food-recipe-add-ingredient]')?.addEventListener('click',()=>{
      const index=rows.querySelectorAll('[data-food-recipe-row]').length;
      rows.insertAdjacentHTML('beforeend',recipeIngredientRow(index));
      const row=rows.lastElementChild;
      wireRecipeIngredientRow(row);
      row.querySelector('[data-food-recipe-name]')?.focus();
    });
    rows.addEventListener('click',event=>{
      const remove=event.target?.closest?.('[data-food-recipe-remove]');
      if(!remove)return;
      const all=rows.querySelectorAll('[data-food-recipe-row]');
      if(all.length<=1){alert('Ein Rezept braucht mindestens eine Zutat.');return;}
      remove.closest('[data-food-recipe-row]')?.remove();
      rows.querySelectorAll('[data-food-recipe-row]').forEach((row,index)=>{
        const strong=row.querySelector('.food-recipe-row-head-v549 strong');
        if(strong)strong.textContent='Zutat '+(index+1);
      });
    });
  }

  function editRecipeModal(recipeId){
    const recipe=(state?.recipes||[]).find(item=>String(item.id)===String(recipeId));
    if(!recipe){alert('Rezept nicht gefunden.');return;}
    const items=recipe.food_recipe_ingredients||recipe.ingredients||[];
    let modal;
    const rowsHtml=(items.length?items:[{}]).map((_,index)=>recipeIngredientRow(index)).join('');
    const body='<form class="food-recipe-form-v549">'+
      '<label>Rezeptname<input name="title" value="'+esc(recipe.title||'')+'" required></label>'+
      '<div class="food-form-grid-v544"><label>Kategorie<select name="meal_type">'+recipeCategoryOptions(recipe.meal_type||'dinner')+'</select></label><label>Basis-Portionen<input name="servings" type="number" min="1" max="99" step="1" inputmode="numeric" value="'+esc(recipe.servings||1)+'" required></label></div>'+
      '<div class="food-form-grid-v544"><label>Vorbereitung / Kochen in Min.<input name="prep_minutes" type="number" min="0" max="1440" step="1" inputmode="numeric" value="'+esc(recipe.prep_minutes??'')+'"></label><label>Kurzinfo<input name="description" value="'+esc(recipe.description||'')+'"></label></div>'+
      '<label>Zubereitung<textarea name="instructions" rows="5">'+esc(recipeInstructions(recipe).join('\n'))+'</textarea></label>'+
      '<div class="food-recipe-builder-v549"><div class="food-recipe-builder-head-v549"><strong>Zutaten</strong><button type="button" data-food-recipe-add-ingredient>+ Zutat</button></div><div data-food-recipe-rows>'+rowsHtml+'</div></div>'+
      '<button class="food-action-v544" type="submit">Änderungen speichern</button>'+
      '</form>';

    modal=addModal('Rezept bearbeiten',body,async form=>{
      if(!sourceIsReal('recipes'))throw new Error('Die Rezeptdaten sind gerade nicht sicher mit der Cloud synchronisiert. Bitte zuerst „Erneut laden“ verwenden.');
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');

      const title=String(form.get('title')||'').trim();
      const mealType=String(form.get('meal_type')||'dinner');
      const servings=Number(form.get('servings')||1);
      if(!RECIPE_CATEGORY_ORDER.includes(mealType))throw new Error('Bitte eine gültige Rezeptkategorie wählen.');
      const prepMinutes=form.get('prep_minutes')?Number(form.get('prep_minutes')):null;
      const description=String(form.get('description')||'').trim()||null;
      const instructions=String(form.get('instructions')||'').trim()||null;
      if(!title)throw new Error('Bitte einen Rezeptnamen eingeben.');
      if(!Number.isInteger(servings)||servings<1||servings>99)throw new Error('Bitte eine gültige Portionszahl zwischen 1 und 99 eingeben.');
      if(prepMinutes!==null&&(!Number.isFinite(prepMinutes)||prepMinutes<0||prepMinutes>1440))throw new Error('Die Zeitangabe ist ungültig.');

      const ingredientRows=Array.from(modal.querySelectorAll('[data-food-recipe-row]'));
      if(!ingredientRows.length)throw new Error('Bitte mindestens eine Zutat hinzufügen.');
      const ingredients=ingredientRows.map((row,index)=>{
        const inventoryId=String(row.querySelector('[data-food-recipe-inventory]')?.value||'')||null;
        const inventoryItem=inventoryId?(state?.inventory||[]).find(item=>item.id===inventoryId):null;
        const name=String(row.querySelector('[data-food-recipe-name]')?.value||'').trim();
        if(!name)throw new Error('Bei Zutat '+(index+1)+' fehlt der Name.');
        if(inventoryId&&!inventoryItem)throw new Error('Die ausgewählte Vorratszutat ist nicht mehr verfügbar.');
        const family=String(inventoryItem?.family_name||'').trim();
        const storedName=family||name;
        const spice=seasoningByTaste({name:storedName});
        const rawQuantity=String(row.querySelector('[data-food-recipe-quantity]')?.value||'').trim();
        const quantity=spice?null:Number(rawQuantity);
        const unit=spice?'nach Belieben':String(row.querySelector('[data-food-recipe-unit]')?.value||'').trim();
        if(!spice&&(!rawQuantity||!Number.isFinite(quantity)||quantity<=0))throw new Error('Bei Zutat '+(index+1)+' fehlt eine gültige Menge.');
        if(!unit)throw new Error('Bei Zutat '+(index+1)+' fehlt die Einheit.');
        return {inventory_id:family?null:inventoryId,name:storedName,label:spice?storedName:fmtQty(quantity,unit)+' '+storedName,quantity,unit};
      });

      const validatedInstructions=checkedFoodRecipeInstructions(spiceInstructionsByTaste(String(instructions||'').split('\n')).join('\n'),ingredients,title);
      if(validatedInstructions===null)return false;

      const result=await withTimeout(
        supabase.rpc('update_food_recipe',{
          p_recipe_id:recipeId,
          p_title:title,
          p_meal_type:mealType,
          p_servings:servings,
          p_prep_minutes:prepMinutes,
          p_description:description,
          p_instructions:validatedInstructions,
          p_ingredients:ingredients
        }),
        'Rezept aktualisieren',
        10000
      );
      if(result.error)throw result.error;
      await mutate(()=>result.data);
    });

    const rows=modal.querySelector('[data-food-recipe-rows]');
    Array.from(rows.querySelectorAll('[data-food-recipe-row]')).forEach((row,index)=>{
      const item=items[index];
      const select=row.querySelector('[data-food-recipe-inventory]');
      const name=row.querySelector('[data-food-recipe-name]');
      const quantity=row.querySelector('[data-food-recipe-quantity]');
      const unit=row.querySelector('[data-food-recipe-unit]');
      if(item){
        if(select&&item.inventory_id)select.value=String(item.inventory_id);
        if(name)name.value=String(item.name||'');
        if(quantity)quantity.value=String(item.quantity??'');
        if(unit)unit.value=String(item.unit||'g');
        if(item.inventory_id){if(name)name.readOnly=true;if(unit)unit.readOnly=true;}
      }
      wireRecipeIngredientRow(row);
    });
    modal.querySelector('[data-food-recipe-add-ingredient]')?.addEventListener('click',()=>{
      const index=rows.querySelectorAll('[data-food-recipe-row]').length;
      rows.insertAdjacentHTML('beforeend',recipeIngredientRow(index));
      const row=rows.lastElementChild;
      wireRecipeIngredientRow(row);
      row.querySelector('[data-food-recipe-name]')?.focus();
    });
    rows.addEventListener('click',event=>{
      const remove=event.target?.closest?.('[data-food-recipe-remove]');
      if(!remove)return;
      const all=rows.querySelectorAll('[data-food-recipe-row]');
      if(all.length<=1){alert('Ein Rezept braucht mindestens eine Zutat.');return;}
      remove.closest('[data-food-recipe-row]')?.remove();
      rows.querySelectorAll('[data-food-recipe-row]').forEach((row,index)=>{
        const strong=row.querySelector('.food-recipe-row-head-v549 strong');
        if(strong)strong.textContent='Zutat '+(index+1);
      });
    });
  }

  function garlicStockModal(){
    const garlic=garlicParts();
    addModal('Knoblauchbestand','<form><p class="food-modal-copy-v544">Knoblauch wird als eine Zutat angezeigt. Ganze Knollen und lose Zehen bleiben intern getrennt.</p><div class="food-form-grid-v544"><label>Ganze Knollen<input name="bulbs" type="number" min="0" step="1" inputmode="numeric" value="'+esc(garlic.bulbs)+'" required></label><label>Lose Zehen<input name="cloves" type="number" min="0" step="1" inputmode="numeric" value="'+esc(garlic.cloves)+'" required></label></div><button class="food-action-v544" type="submit">Knoblauch speichern</button></form>',async form=>{
      const bulbs=Number(form.get('bulbs'));
      const cloves=Number(form.get('cloves'));
      if(!Number.isInteger(bulbs)||bulbs<0||!Number.isInteger(cloves)||cloves<0)throw new Error('Knollen und Zehen bitte als ganze Zahlen eingeben.');
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const result=await supabase.rpc('set_food_garlic_stock',{p_bulbs:bulbs,p_cloves:cloves});
      if(result.error)throw result.error;
      await mutate(()=>result.data);
    });
  }

  function addInventoryModal(){
    let modal;
    const body='<form><label>Bezeichnung<input name="name" placeholder="z. B. Zucchini oder Knoblauch" required></label>'+
      '<div data-food-generic-stock><div class="food-form-grid-v544"><label>Menge<input name="quantity" type="number" min="0" step="0.01" required></label><label>Einheit<input name="unit" value="g" required></label></div><label><input name="opened" type="checkbox"> bereits geöffnet</label><label>Verwenden<select name="priority"><option value="tomorrow">morgen</option><option value="three_days">in den nächsten 3 Tagen</option><option value="later" selected>später</option></select></label></div>'+
      '<div data-food-garlic-stock hidden><p class="food-modal-copy-v544">Knoblauch ist ein Sonderfall: ganze Knollen und lose Zehen werden gemeinsam angezeigt.</p><div class="food-form-grid-v544"><label>Ganze Knollen<input name="garlic_bulbs" type="number" min="0" step="1" inputmode="numeric" value="0"></label><label>Lose Zehen<input name="garlic_cloves" type="number" min="0" step="1" inputmode="numeric" value="0"></label></div></div>'+
      '<button class="food-action-v544" type="submit">Vorrat speichern</button></form>';
    modal=addModal('Vorrat ergänzen',body,async form=>{
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const session=await supabase.auth.getSession();const user=session?.data?.session?.user;if(!user?.id)throw new Error('Nicht angemeldet.');
      const name=String(form.get('name')||'').trim();
      const normalized=name.toLocaleLowerCase('de-DE');
      if(normalized.startsWith('knoblauch')){
        const bulbs=Number(form.get('garlic_bulbs')||0);
        const cloves=Number(form.get('garlic_cloves')||0);
        if(!Number.isInteger(bulbs)||bulbs<0||!Number.isInteger(cloves)||cloves<0)throw new Error('Knollen und Zehen bitte als ganze Zahlen eingeben.');
        const result=await supabase.rpc('set_food_garlic_stock',{p_bulbs:bulbs,p_cloves:cloves});
        if(result.error)throw result.error;
        await mutate(()=>result.data);
        return;
      }
      const quantity=Number(form.get('quantity'));const unit=String(form.get('unit')||'g');
      const result=await supabase.from('food_inventory').insert({user_id:user.id,name,quantity,unit,quantity_label:fmtQty(quantity,unit),forecast_label:null,tone:quantity>0?'stock':'empty',note:'Manuell ergänzt',sort_order:999,opened:form.get('opened')==='on',use_priority:String(form.get('priority')||'later')});
      if(result.error)throw result.error;
      await mutate(()=>result.data);
    });
    const nameInput=modal?.querySelector('[name="name"]');
    const generic=modal?.querySelector('[data-food-generic-stock]');
    const garlic=modal?.querySelector('[data-food-garlic-stock]');
    const genericRequired=Array.from(generic?.querySelectorAll('[required]')||[]);
    const sync=()=>{
      const special=String(nameInput?.value||'').trim().toLocaleLowerCase('de-DE').startsWith('knoblauch');
      if(generic)generic.hidden=special;
      if(garlic)garlic.hidden=!special;
      genericRequired.forEach(input=>input.required=!special);
    };
    nameInput?.addEventListener('input',sync);
    sync();
  }

  // V848: all changes to actual lots use one transaction in Supabase.
  // Never invoke the family-level FIFO quantity-adjustment for a specific lot.
  const editableLot=(id)=>(state?.lots||[]).find(lot=>String(lot.id)===String(id))||null;
  function requireFreshLotStock(){
    if(sourceState.inventory!=='cloud'||sourceState.lots!=='cloud')
      throw new Error('Chargen und Gesamtbestand müssen aktuell aus der Cloud geladen sein. Bitte FOOD neu laden.');
  }
  async function saveLotAction(payload){
    requireFreshLotStock();
    const supabase=client();
    if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
    const result=await withTimeout(supabase.rpc('manage_food_inventory_lot_v848',payload),'Einzelcharge speichern',18000);
    if(result?.error)throw result.error;
    await mutate(()=>result.data);
    return result.data;
  }
  const lotProductTitle=p=>[p?.brand,p?.product_name,p?.variant].filter(Boolean).join(' · ');

  function addInventoryLotModal(inventoryId){
    const item=(state?.inventory||[]).find(row=>String(row.id)===String(inventoryId));
    if(!item)return;
    try{requireFreshLotStock();}catch(error){alert(error.message);return;}
    // Archived catalogue entries remain resolvable for old lots but cannot be selected for a new one.
    const products=(state?.products||[]).filter(p=>p.active!==false&&String(p.inventory_id||'')===String(item.id));
    const existing=(state?.lots||[]).find(l=>String(l.inventory_id)===String(item.id)&&
      Number(l.package_quantity)>0&&String(l.package_unit||item.unit)===String(item.unit));
    // 16 g per Päckchen means ONE Päckchen, not 16 Päckchen per lot.
    const countedUnit=/^(päckchen|stück|scheibe[n]?|riegel|stick[s]?|kapsel[n]?|tablette[n]?|portion[en]?|beutel)$/i.test(String(item.unit||'').trim());
    const packageSize=Number(existing?.package_quantity)||(countedUnit?1:Number(item.usage_content_quantity)||0);
    const productSelect=products.length
      ?'<label>Produkt<select name="product_id" required><option value="">Produkt auswählen</option>'+
        products.map(p=>'<option value="'+esc(p.id)+'" '+(products.length===1?'selected':'')+'>'+esc(lotProductTitle(p)||item.name)+'</option>').join('')+
        '</select></label>'
      :'';
    const html='<form><p class="food-modal-copy-v544">Neue physische Charge von <strong>'+esc(item.name)+'</strong> anlegen. Bestehende Chargen bleiben unverändert.</p>'+
      productSelect+
      (!products.length?'<p class="food-modal-copy-v544">⚠ Produktstamm fehlt. Die neue Charge bleibt bis zur Produktzuordnung ausdrücklich unvollständig.</p>':'')+
      '<label>Packungsgröße ('+esc(item.unit||'Einheit')+')<input name="package_quantity" type="number" min="0.001" step="any" inputmode="decimal" value="'+esc(packageSize||'')+'" required></label>'+
      '<label>Anzahl ungeöffneter Packungen<input name="unopened" type="number" min="0" step="1" value="1" required></label>'+
      '<label>Restmenge angebrochen ('+esc(item.unit||'Einheit')+')<input name="opened_remaining" type="number" min="0" step="any" inputmode="decimal" value="0" required></label>'+
      '<label>MHD (z. B. 0827 = 08/2027)<input name="best_before_label" placeholder="MM/JJJJ oder TT.MM.JJJJ"></label>'+
      '<label><input type="checkbox" name="mhd_unknown"> MHD unbekannt / nicht lesbar, bewusst offen lassen</label>'+
      '<label>Lagerort<input name="storage_location" placeholder="z. B. Vorratsschrank, Kühlschrank"></label>'+
      '<label>Notiz<input name="note" placeholder="optional"></label>'+
      '<p class="food-modal-copy-v544">Für eine angebrochene Dose: ungeöffnet = 0 und die tatsächliche Restmenge eintragen.</p>'+
      '<button class="food-action-v544" type="submit">Diese Charge hinzufügen</button></form>';
    addModal('Charge hinzufügen',html,async form=>{
      const unopened=Number(form.get('unopened')),opened=Number(form.get('opened_remaining'));
      const pack=Number(form.get('package_quantity'));
      if(!Number.isInteger(unopened)||unopened<0||!Number.isFinite(opened)||opened<0||!Number.isFinite(pack)||pack<=0)
        throw new Error('Bitte gültige Chargenmengen eingeben.');
      if(products.length&&!String(form.get('product_id')||'').trim())
        throw new Error('Bitte das bekannte Produkt zuordnen.');
      const expiry=normalizeInventoryMhdLabel(form.get('best_before_label'));
      if(!expiry&&form.get('mhd_unknown')!=='on')
        throw new Error('MHD eingeben oder ausdrücklich als unbekannt markieren.');
      return saveLotAction({
        p_action:'create',p_inventory_id:item.id,p_lot_id:null,p_expected_updated_at:null,
        p_unopened:unopened,p_opened_remaining:opened,p_package_quantity:pack,
        p_product_id:String(form.get('product_id')||'')||null,
        p_best_before_label:expiry,
        p_storage_location:String(form.get('storage_location')||''),
        p_note:String(form.get('note')||''),p_reason:'Neue Charge einzeln hinzugefügt'
      });
    });
  }

  function editInventoryLotModal(lotId){
    const lot=editableLot(lotId);if(!lot)return;
    const item=(state?.inventory||[]).find(row=>String(row.id)===String(lot.inventory_id));if(!item)return;
    try{requireFreshLotStock();}catch(error){alert(error.message);return;}
    const product=(state?.products||[]).find(p=>String(p.id)===String(lot.product_id))||null;
    const title=lotProductTitle(product)||item.name;
    const packUnit=String(lot.package_unit||item.unit||'');
    const openUnit=String(lot.opened_remaining_unit||packUnit);
    const html='<form><p class="food-modal-copy-v544"><strong>'+esc(title)+'</strong><br>Nur diese Charge ändern. Alle anderen Chargen bleiben unverändert.</p>'+
      '<label>Packungsgröße ('+esc(packUnit)+')<input name="package_quantity" type="number" min="0.001" step="any" inputmode="decimal" value="'+esc(lot.package_quantity||'')+'" required></label>'+
      '<label>Ungeöffnete Packungen<input name="unopened" type="number" min="0" step="1" value="'+esc(lot.unopened_packages||0)+'" required></label>'+
      '<label>Angebrochene Restmenge ('+esc(openUnit)+')<input name="opened_remaining" type="number" min="0" step="any" inputmode="decimal" value="'+esc(lot.opened_remaining_quantity||0)+'" required></label>'+
      '<label>MHD<input name="best_before_label" value="'+esc(lot.best_before_label||'')+'" placeholder="MM/JJJJ (0827 möglich)"></label>'+
      '<label><input type="checkbox" name="mhd_unknown"> MHD unbekannt / nicht lesbar, bewusst offen lassen</label>'+
      '<label>Lagerort<input name="storage_location" value="'+esc(lot.storage_location||'')+'" placeholder="z. B. Kühlschrank"></label>'+
      '<label>Notiz<input name="note" value="'+esc(lot.note||'')+'"></label>'+
      '<p class="food-modal-copy-v544">Packung geöffnet? Anzahl ungeöffneter Packungen entsprechend reduzieren und tatsächliche Restmenge eintragen.</p>'+
      '<button class="food-action-v544" type="submit">Nur diese Charge speichern</button></form>';
    addModal('Charge bearbeiten',html,async form=>{
      const unopened=Number(form.get('unopened')),opened=Number(form.get('opened_remaining')),pack=Number(form.get('package_quantity'));
      if(!Number.isInteger(unopened)||unopened<0||!Number.isFinite(opened)||opened<0||!Number.isFinite(pack)||pack<=0)
        throw new Error('Bitte gültige Chargenmengen eintragen.');
      const expiry=normalizeInventoryMhdLabel(form.get('best_before_label'));
      if(!expiry&&form.get('mhd_unknown')!=='on')
        throw new Error('MHD eingeben oder ausdrücklich als unbekannt markieren.');
      return saveLotAction({
        p_action:'update',p_inventory_id:item.id,p_lot_id:lot.id,p_expected_updated_at:lot.updated_at,
        p_unopened:unopened,p_opened_remaining:opened,p_package_quantity:pack,
        p_product_id:lot.product_id||null,p_best_before_label:expiry,
        p_storage_location:String(form.get('storage_location')||''),
        p_note:String(form.get('note')||''),p_reason:'Charge manuell bearbeitet'
      });
    });
  }

  function openedDateInventoryLotModal(lotId){
    const lot=editableLot(lotId);if(!lot||!(Number(lot.opened_remaining_quantity)>0))return;
    try{requireFreshLotStock();}catch(error){alert(error.message);return;}
    const original=String(lot.batch_data?.opened_on||lot.batch_data?.opened_at||'').slice(0,10);
    const html='<form><p class="food-modal-copy-v544">Trage das tatsächliche Datum ein, an dem du diese Packung geöffnet hast. Wenn du es nicht weißt, abbrechen. Die App erfindet kein Datum.</p>'
      +'<label>Öffnungsdatum<input name="opened_on" type="date" max="'+esc(todayIso())+'" value="'+esc(original)+'" required></label>'
      +'<button class="food-action-v544" type="submit">Öffnungsdatum speichern</button></form>';
    addModal('Öffnungsdatum erfassen',html,async form=>{
      const openedOn=String(form.get('opened_on')||'').trim();
      if(!/^\d{4}-\d{2}-\d{2}$/.test(openedOn)||openedOn>todayIso())
        throw new Error('Bitte das tatsächliche, nicht zukünftige Öffnungsdatum eintragen.');
      if(lot.purchased_on&&openedOn<String(lot.purchased_on).slice(0,10))
        throw new Error('Das Öffnungsdatum kann nicht vor dem bestätigten Kaufdatum liegen.');
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const metadata={...(lot.batch_data||{}),opened_on:openedOn};
      const result=await withTimeout(supabase.from('food_inventory_lots')
        .update({batch_data:metadata,updated_at:new Date().toISOString()})
        .eq('id',lot.id).eq('inventory_id',lot.inventory_id)
        .eq('updated_at',lot.updated_at)
        .gt('opened_remaining_quantity',0)
        .select('id,batch_data').maybeSingle(),'Öffnungsdatum speichern',15000);
      if(result?.error)throw result.error;
      if(!result?.data)throw new Error('Charge wurde inzwischen verändert. Bitte FOOD neu laden.');
      await mutate(()=>result.data);
      return result.data;
    });
  }

  function discardInventoryLotModal(lotId){
    const lot=editableLot(lotId);if(!lot)return;
    const item=(state?.inventory||[]).find(row=>String(row.id)===String(lot.inventory_id));if(!item)return;
    try{requireFreshLotStock();}catch(error){alert(error.message);return;}
    const qty=lotQuantityForInventory(lot,item);
    const product=(state?.products||[]).find(p=>String(p.id)===String(lot.product_id))||null;
    const label=lotProductTitle(product)||item.name;
    const html='<form><p class="food-modal-copy-v544"><strong>'+esc(label)+'</strong><br>'+
      esc(qty===null?'Menge nicht eindeutig berechenbar':fmtQty(qty,item.unit))+
      ' aus genau dieser Charge entfernen. Andere Chargen bleiben unangetastet. Der Vorgang bleibt im Bestandsprotokoll nachvollziehbar.</p>'+
      '<label>Grund<select name="reason"><option value="Verdorben">Verdorben / wegwerfen</option>'+
      '<option value="Entsorgt">Entsorgt</option><option value="Bestand korrigiert">Bestand korrigiert</option></select></label>'+
      '<button class="food-action-v544 food-lot-discard-confirm-v848" type="submit">Nur diese Charge entfernen</button></form>';
    addModal('Einzelcharge entfernen',html,async form=>saveLotAction({
      p_action:'discard',p_inventory_id:item.id,p_lot_id:lot.id,p_expected_updated_at:lot.updated_at,
      p_unopened:0,p_opened_remaining:0,p_package_quantity:lot.package_quantity,
      p_product_id:null,p_best_before_label:null,p_storage_location:null,p_note:null,
      p_reason:String(form.get('reason')||'Entsorgt')
    }));
  }

  function adjustModal(id){
    const item=state?.inventory.find(row=>row.id===id);if(!item)return;
    addModal('Menge ändern','<form><p class="food-modal-copy-v544">'+esc(item.name)+'</p><label>Neue Menge<input name="quantity" type="number" min="0" step="0.01" value="'+esc(item.quantity??0)+'" required></label><label>Notiz (optional)<input name="note" placeholder="z. B. verschüttet"></label><button class="food-action-v544" type="submit">Menge speichern</button></form>',async form=>{
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const result=await supabase.rpc('adjust_food_inventory',{p_inventory_id:id,p_new_quantity:Number(form.get('quantity')),p_reason:'Menge manuell geändert',p_note:String(form.get('note')||'')||null});
      if(result.error)throw result.error;
      if(item.pending_weighing===true){
        const clearPending=await supabase.from('food_inventory').update({pending_weighing:false}).eq('id',id);
        if(clearPending.error)throw clearPending.error;
      }
      await mutate(()=>result.data);
    });
  }


  function weighPendingModal(id){
    const item=state?.inventory.find(row=>row.id===id);if(!item||item.pending_weighing!==true)return;
    const known=Math.max(0,num(item.quantity)||0);
    addModal('Einkauf abwiegen','<form><p class="food-modal-copy-v544"><strong>'+esc(item.name)+'</strong><br>'+(known>0?'Schon sicher im Vorrat: '+esc(fmtQty(known,item.unit))+'. ':'')+'Wiege nur die neu eingekaufte Menge.</p><label>Gewogene Einkaufsmenge ('+esc(item.unit||'g')+')<input name="quantity" type="number" min="0.01" step="0.01" inputmode="decimal" required autofocus></label><button class="food-action-v544" type="submit">Gewicht übernehmen</button></form>',async form=>{
      const measured=Number(form.get('quantity'));
      if(!Number.isFinite(measured)||measured<=0)throw new Error('Bitte eine gültige gewogene Menge eintragen.');
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const newQuantity=known+measured;
      const result=await supabase.rpc('adjust_food_inventory',{p_inventory_id:id,p_new_quantity:newQuantity,p_reason:'Einkauf nachträglich abgewogen',p_note:null});
      if(result.error)throw result.error;
      const clearPending=await supabase.from('food_inventory').update({
        pending_weighing:false,
        quantity_label:fmtQty(newQuantity,item.unit),
        note:null
      }).eq('id',id);
      if(clearPending.error)throw clearPending.error;
      await mutate(()=>result.data);
    });
  }

  function storageModal(id){
    const item=state?.inventory.find(row=>row.id===id);if(!item)return;
    addModal('Zustand &amp; Verwendung','<form><p class="food-modal-copy-v544">'+esc(item.name)+'</p><label>Zustand<select name="opened"><option value="false" '+(!item.opened?'selected':'')+'>Unangebrochen</option><option value="true" '+(item.opened?'selected':'')+'>Angebrochen</option></select></label><label>Einplanen<select name="priority">'+['tomorrow','three_days','later'].map(value=>'<option value="'+value+'" '+(item.use_priority===value?'selected':'')+'>'+priorityLabel(value)+'</option>').join('')+'</select></label><button class="food-action-v544" type="submit">Speichern</button></form>',async form=>{
      if(!sourceIsReal('inventory'))throw new Error('Der Vorrat wird gerade nur aus Notfalldaten gezeigt. Bitte die Cloud-Verbindung erneut laden.');
      const opened=form.get('opened')==='true';
      const usePriority=String(form.get('priority')||'later');
      const previous={opened:item.opened,use_priority:item.use_priority};

      item.opened=opened;
      item.use_priority=usePriority;
      renderState();

      try{
        const saved=await saveInventoryStorage(id,opened,usePriority);
        item.opened=saved.opened;
        item.use_priority=saved.use_priority;
        sourceState.inventory='cloud';
        cloudIssues=cloudIssues.filter(issue=>!String(issue).startsWith('inventory:'));
        renderState();
        return saved;
      }catch(error){
        item.opened=previous.opened;
        item.use_priority=previous.use_priority;
        renderState();
        const message=error?.message||'Unbekannter Cloud-Fehler';
        throw new Error('Speichern konnte nicht bestätigt werden. Der vorige Zustand wurde wiederhergestellt. '+message);
      }
    });
  }

  function consumeModal(id){
    const item=state?.inventory.find(row=>row.id===id);if(!item)return;
    if(num(item.quantity)===null){alert('Bitte zuerst die vorhandene Menge eintragen.');return;}
    const pieces=inventoryCountedPieces(item);
    const bottle=item.name==='Pepsi Zero Cherry'&&item.unit==='l';
    const amount=bottle?1.25:1;
    const isCounted=Boolean(pieces);
    const inputLabel=isCounted?'Verbrauchte '+pieces.unitLabel+' (Stück)':'Verbrauchte Menge ('+item.unit+')';
    const balance=isCounted
      ?pieces.remaining+' von '+pieces.total+' '+pieces.unitLabel
        +' · '+fmtQty(pieces.stockGrams,'g')+' Rest'
      :fmtQty(item.quantity,item.unit);
    const step=isCounted?'1':'0.01';
    const max=isCounted?pieces.remaining:item.quantity;
    const dialog=addModal('Verbrauch eintragen',
      '<form><p class="food-modal-copy-v544">'+esc(item.name)+' · vorhanden: '+esc(balance)+'</p>'
      +(bottle?'<p class="food-modal-copy-v544">1 Flasche = 1,25 l</p>':'')
      +(isCounted?'<p class="food-modal-copy-v544">1 Stück = '+esc(fmtQty(pieces.weight,'g'))
        +'. Die Gramm werden automatisch für Vorrat und Nährwerte umgerechnet.</p>':'')
      +'<label>'+esc(inputLabel)+'<input name="quantity" type="number" min="'+(isCounted?'1':'0.01')
      +'" max="'+esc(max)+'" step="'+step+'" value="'+amount+'" required></label>'
      +(isCounted?'<p class="food-modal-copy-v544" data-food-piece-preview></p>':'')
      +'<button class="food-action-v544" type="submit">Vom Vorrat abziehen</button></form>',
    async form=>{
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const entered=Number(form.get('quantity'));
      if(!Number.isFinite(entered)||entered<=0)throw new Error('Bitte eine positive Menge eingeben.');
      if(isCounted&&(!Number.isInteger(entered)||entered>pieces.remaining))
        throw new Error('Bitte eine ganze, verfügbare Stückzahl eingeben.');
      const quantity=isCounted?Number((entered*pieces.weight).toFixed(5)):entered;
      if(quantity>Number(item.quantity)+0.00001)
        throw new Error('So viel ist nicht mehr im Vorrat.');
      const result=await supabase.rpc('consume_food_inventory',{
        p_inventory_id:id,p_quantity:quantity,p_unit:item.unit,
        p_expected_quantity:Number(item.quantity)
      });
      if(result.error)throw result.error;
      await mutate(()=>result.data);
    });
    if(isCounted){
      const input=dialog?.querySelector('input[name="quantity"]');
      const preview=dialog?.querySelector('[data-food-piece-preview]');
      const sync=()=>{
        const count=Number(input?.value)||0;
        if(preview)preview.textContent=(Number.isInteger(count)&&count>=0
          ?count+' '+(pieces.unitLabel==='Pralinen'?(count===1?'Praline':'Pralinen'):'Stück')
            +' = '+fmtQty(Number((count*pieces.weight).toFixed(5)),'g')
          :'Bitte ganze Stückzahl wählen.');
      };
      input?.addEventListener('input',sync);
      sync();
    }
  }

  async function archiveInventory(id){
    const item=state?.inventory.find(row=>row.id===id);if(!item)return;
    if(!confirm('Vorrat "'+item.name+'" entfernen? Du kannst ihn später neu anlegen.'))return;
    const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
    const result=await supabase.rpc('archive_food_inventory',{p_inventory_id:id,p_reason:'Manuell entfernt'});
    if(result.error)throw result.error;
    await mutate(()=>result.data);
  }

  function shoppingModal(){
    addModal('Einkauf ergänzen','<form><label>Was fehlt?<input name="label" placeholder="z. B. Zucchini" required></label><div class="food-form-grid-v544"><label>Menge<input name="quantity" type="number" min="0" step="0.01"></label><label>Einheit<input name="unit" value="Stück"></label></div><button class="food-action-v544" type="submit">Zur Einkaufsliste</button></form>',async form=>{
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const session=await supabase.auth.getSession();const user=session?.data?.session?.user;if(!user?.id)throw new Error('Nicht angemeldet.');
      const result=await supabase.from('food_shopping_items').insert({user_id:user.id,label:String(form.get('label')).trim(),quantity:form.get('quantity')?Number(form.get('quantity')):null,unit:String(form.get('unit')||'')||null});
      if(result.error)throw result.error;
      await mutate(()=>result.data);
    });
  }

  function editShoppingModal(id){
    const item=(state?.shopping||[]).find(row=>String(row.id)===String(id));
    if(!item)return;
    addModal('Einkauf bearbeiten','<form><label>Bezeichnung<input name="label" value="'+esc(item.label||'')+'" required></label><div class="food-form-grid-v544"><label>Menge<input name="quantity" type="number" min="0" step="0.01" inputmode="decimal" value="'+esc(item.quantity??'')+'"></label><label>Einheit<input name="unit" value="'+esc(item.unit||'')+'" placeholder="g, ml, Stück …"></label></div><p class="food-modal-copy-v544">Die Änderung gilt nur für diesen Einkaufszettel-Eintrag. Ein zugrunde liegendes Rezept oder eine geplante Mahlzeit wird dadurch nicht verändert.</p><button class="food-action-v544" type="submit">Änderung speichern</button></form>',async form=>{
      const label=String(form.get('label')||'').trim();
      const raw=String(form.get('quantity')||'').trim();
      const quantity=raw===''?null:Number(raw);
      const unit=String(form.get('unit')||'').trim()||null;
      if(!label)throw new Error('Bitte eine Bezeichnung eingeben.');
      if(quantity!==null&&(!Number.isFinite(quantity)||quantity<0))throw new Error('Bitte eine gültige Menge eingeben.');
      if(quantity!==null&&quantity>0&&!unit)throw new Error('Bitte eine Einheit zur Menge eingeben.');
      const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
      const result=await supabase.from('food_shopping_items').update({
        label,
        quantity,
        unit:quantity===null?unit:unit
      }).eq('id',id);
      if(result.error)throw result.error;
      await mutate(()=>result.data);
    });
  }

  async function deleteShopping(id){
    const item=(state?.shopping||[]).find(row=>String(row.id)===String(id));
    if(!item)return;
    if(!confirm('Einkauf "'+item.label+'" wirklich entfernen?'))return;
    const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
    const result=await supabase.from('food_shopping_items').delete().eq('id',id);
    if(result.error)throw result.error;
    await mutate(()=>result.data);
  }

  async function checkShopping(id){
    const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
    const result=await supabase.from('food_shopping_items').update({checked:true}).eq('id',id);
    if(result.error)throw result.error;
    await mutate(()=>result.data);
  }

  async function togglePrepCheck(ingredientId,mealId,checked){
    if(!sourceIsReal('prepChecks')||!sourceIsReal('meals'))
      throw new Error('Die Zubereitungs-Checkliste ist nicht sicher mit V1 synchronisiert.');
    const meal=(state?.meals||[]).find(m=>String(m.id)===String(mealId));
    if(!meal||normalizedStatus(meal.status)!=='planned'
      ||!(meal.ingredients||[]).some(i=>String(i.id)===String(ingredientId)))
      throw new Error('Die Zutat gehört nicht mehr zu einer offenen geplanten Mahlzeit.');
    const supabase=client();
    if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
    const session=await withTimeout(supabase.auth.getSession(),'Anmeldung',3500);
    const user=session?.data?.session?.user;
    if(!user?.id)throw new Error('Nicht angemeldet.');
    const result=checked
      ?await withTimeout(supabase.from('food_meal_ingredient_prep_checks')
        .upsert({user_id:user.id,ingredient_id:ingredientId,checked_at:new Date().toISOString()},
          {onConflict:'user_id,ingredient_id'}),'Zutat abhaken',9000)
      :await withTimeout(supabase.from('food_meal_ingredient_prep_checks')
        .delete().eq('ingredient_id',ingredientId).eq('user_id',user.id),'Zutat zurücksetzen',9000);
    if(result.error)throw result.error;
    const old=state.prepChecks||[];
    state.prepChecks=checked
      ?[...old.filter(x=>String(x.ingredient_id)!==String(ingredientId)),{ingredient_id:ingredientId,checked_at:new Date().toISOString()}]
      :old.filter(x=>String(x.ingredient_id)!==String(ingredientId));
    prepDoneSet=new Set(state.prepChecks.map(x=>String(x.ingredient_id)));
  }

  function wireInventorySearch(root){
    const input=root.querySelector('[data-food-inventory-search]');
    const results=root.querySelector('[data-food-inventory-results]');
    const context=inventorySearchContext;
    if(!input||!results||!context)return;
    let timer,composing=false,displayed=inventorySearch.trim().toLocaleLowerCase('de-DE');
    const redraw=()=>{
      if(composing||!input.isConnected||!results.isConnected||activeTab!=='inventory'||
         !document.body.classList.contains(BODY_CLASS)||inventorySearchContext!==context)return;
      const normalized=inventorySearch.trim().toLocaleLowerCase('de-DE');
      if(normalized===displayed)return;
      results.innerHTML=inventoryResults(context);
      displayed=normalized;
      decorateCards(results);
      wire(results);
    };
    const schedule=()=>{
      inventorySearch=String(input.value||'');
      clearTimeout(timer);
      timer=setTimeout(redraw,100);
    };
    input.addEventListener('compositionstart',()=>{composing=true;clearTimeout(timer);});
    input.addEventListener('compositionend',()=>{composing=false;schedule();});
    input.addEventListener('input',event=>{if(!composing&&!event.isComposing)schedule();});
  }

  function wire(root){
    root.querySelectorAll('[data-food-inventory-mode]').forEach(button=>button.addEventListener('click',()=>{
      inventoryLocationTab=String(button.dataset.foodInventoryMode||'alle');
      renderState();
    }));
    root.querySelector('[data-food-freezer-add]')?.addEventListener('click',freezerPlanModal);
    root.querySelectorAll('[data-food-freezer-due]').forEach(button=>button.addEventListener('click',()=>freezerDueModal(button.dataset.foodFreezerDue)));
    root.querySelectorAll('[data-food-freezer-plan-hint]').forEach(button=>button.addEventListener('click',()=>{
      freezerPlanHintModal(button.dataset.foodFreezerPlanHint);
    }));
    root.querySelectorAll('[data-food-freezer-split]').forEach(button=>button.addEventListener('click',()=>{
      freezerPrepareModal(button.dataset.foodFreezerSplit);
    }));
    root.querySelectorAll('[data-food-freezer-track]').forEach(button=>button.addEventListener('click',async()=>{
      button.disabled=true;
      try{await freezerTrackLot(button.dataset.foodFreezerTrack);}
      catch(error){alert(error?.message||'Die TK-Charge konnte nicht übernommen werden.');button.disabled=false;}
    }));
    root.querySelectorAll('[data-food-freezer-prepare-lot]').forEach(button=>button.addEventListener('click',()=>{
      freezerPrepareModal(String(button.dataset.foodFreezerPrepareLot||''));
    }));
    root.querySelectorAll('[data-food-freezer-weight]').forEach(button=>button.addEventListener('click',()=>{
      freezerMeasuredQuantityModal(String(button.dataset.foodFreezerWeight||''));
    }));
    root.querySelectorAll('[data-food-freezer-action]').forEach(button=>button.addEventListener('click',async()=>{
      const action=String(button.dataset.foodFreezerAction||'');
      const id=String(button.dataset.freezerId||'');
      button.disabled=true;
      try{await freezerTransition(id,action);}
      catch(error){alert(error?.message||'Die Aktion konnte nicht gespeichert werden.');button.disabled=false;}
    }));

    root.querySelectorAll('[data-food-mealprep-action]').forEach(button=>button.addEventListener('click',async()=>{
      const operation=String(button.dataset.foodMealprepAction||'');
      if(!sourceIsReal('mealPrepFreezer'))return alert('Bitte zuerst die aktuellen Meal-Prep-TK-Daten laden.');
      button.disabled=true;
      try{
        const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
        const response=operation==='register'
          ?await supabase.rpc('register_food_mealprep_frozen',{
              p_leftover_id:button.dataset.leftoverId,
              p_servings:Number(button.dataset.servings)||1,
              p_meal_id:button.dataset.mealprepMealId||null,p_needed_on:button.dataset.mealprepNeededOn||null})
          :await supabase.rpc('advance_food_mealprep_freezer',{
              p_portion_id:button.dataset.mealprepId,p_action:operation});
        if(response.error)throw response.error;
        invalidateLoad();await render();
      }catch(error){alert(error?.message||'Der Meal-Prep-TK-Status konnte nicht gespeichert werden.');button.disabled=false;}
    }));
    wireInventorySearch(root);
    root.querySelector('[data-food-empty-group]')?.addEventListener('toggle',event=>{
      if(String(inventorySearch||'').trim())return;
      unavailableInventoryOpen=event.currentTarget.open;
    });
    root.querySelectorAll('[data-food-stock-card]').forEach(card=>card.addEventListener('click',event=>{
      if(event.target?.closest?.('button,input,select,textarea,label'))return;
      const id=String(card.dataset.foodStockCard);
      if(expandedInventory.has(id))expandedInventory.delete(id);else expandedInventory.add(id);
      renderState();
    }));
    root.querySelectorAll('[data-food-plan-day]').forEach(day=>day.addEventListener('toggle',()=>{
      const date=String(day.dataset.foodPlanDay||'');
      if(!date)return;
      if(day.open){expandedPlanDays.add(date);mountDayItems(day,date,false);}else expandedPlanDays.delete(date);
    }));
    root.querySelectorAll('[data-food-history-day]').forEach(day=>day.addEventListener('toggle',()=>{
      const date=String(day.dataset.foodHistoryDay||'');
      if(!date)return;
      if(day.open){expandedHistoryDays.add(date);mountDayItems(day,date,true);}else expandedHistoryDays.delete(date);
    }));
    root.querySelectorAll('[data-food-weigh]').forEach(button=>button.addEventListener('click',()=>weighPendingModal(button.dataset.foodWeigh)));
    root.querySelectorAll('[data-food-creatine-choice]').forEach(choice=>choice.addEventListener('change',()=>{
      const stock=creatineStockChoices(todayIso()).find(item=>String(item.id)===String(choice.value));
      const description=choice.closest('.food-creatine-reminder-v768')?.querySelector('.food-creatine-main-v773 span');
      if(stock&&description)description.textContent=stock.label+' · '+stock.variant+creatineStockNutrition(stock);
    }));
    root.querySelectorAll('[data-food-creatine-confirm]').forEach(button=>button.addEventListener('click',async event=>{
      event.stopPropagation();
      const date=String(button.dataset.foodCreatineConfirm||'');
      const choice=button.closest('.food-creatine-reminder-v768')?.querySelector('[data-food-creatine-choice]');
      const inventoryId=String(choice?.value||button.dataset.foodCreatineInventory||'');
      ensureRoot()?.querySelectorAll('[data-food-creatine-confirm]').forEach(btn=>{
        if(btn.dataset.foodCreatineConfirm===date)btn.disabled=true;
      });
      button.textContent='Wird gebucht …';
      try{await confirmCreatineIntake(date,inventoryId);}
      catch(error){
        alert(error?.message||'Kreatin konnte nicht gebucht werden.');
        ensureRoot()?.querySelectorAll('[data-food-creatine-confirm]').forEach(btn=>{
          if(btn.dataset.foodCreatineConfirm===date){btn.disabled=false;btn.textContent='Einnehmen';}
        });
      }
    }));
    root.querySelectorAll('[data-food-meal-toggle]').forEach(button=>button.addEventListener('click',event=>{event.stopPropagation();toggleMealCard(String(button.dataset.foodMealToggle));}));
    root.querySelectorAll('[data-food-meal-card]').forEach(card=>card.addEventListener('click',event=>{
      // Inner controls, especially the native Anmerkung <details>/<summary>,
      // must never collapse the whole meal card or destroy the textarea.
      if(event.target?.closest?.('button,input,select,textarea,label,details,summary,.food-rating-note-v887'))return;
      const id=String(card.dataset.foodMealCard);
      toggleMealCard(id);
    }));
    root.querySelectorAll('[data-food-cart-toggle]').forEach(button=>button.addEventListener('click',async event=>{
      event.stopPropagation();
      button.disabled=true;
      try{await toggleShoppingCart(button.dataset.foodCartToggle,button.getAttribute('aria-pressed')==='true');}
      catch(error){alert(error?.message||'Einkaufswagen konnte nicht aktualisiert werden.');button.disabled=false;}
    }));
    root.querySelectorAll('[data-food-stock-gap]').forEach(button=>button.addEventListener('click',()=>stockGapModal(button)));
    root.querySelectorAll('[data-food-open-garlic]').forEach(button=>button.addEventListener('click',()=>openGarlicModal(button.dataset.foodOpenGarlic)));
    root.querySelectorAll('[data-food-garlic-adjust]').forEach(button=>button.addEventListener('click',()=>garlicStockModal()));
    root.querySelectorAll('[data-food-storage]').forEach(button=>button.addEventListener('click',()=>storageModal(button.dataset.foodStorage)));
    wireTabs(root);
    root.querySelectorAll('[data-food-recipe-category]').forEach(button=>button.addEventListener('click',()=>{
      activeRecipeCategory=String(button.dataset.foodRecipeCategory||'breakfast');
      expandedRecipes.clear();
      renderState();
    }));
    root.querySelectorAll('[data-food-mealprep-weight]').forEach(button=>button.addEventListener('click',()=>{
      const meal=(state?.meals||[]).find(row=>String(row.id)===String(button.dataset.foodMealprepWeight));
      const source=meal&&mealPrepSource(meal);
      if(!meal||!source||normalizedStatus(source.status)!=='completed'){
        alert('Bitte erst die ursprüngliche Mahlzeit zubereiten und abschließen.');return;
      }
      const current=meal.prepared_sources_snapshot?.nutrition_portion||{};
      const excluded=new Set((current.exclude_ingredient_ids||[]).map(String));
      const options=(source.ingredients||[]).filter(row=>Number(row.quantity)>0)
        .map(row=>'<label style="display:block"><input type="checkbox" name="exclude" value="'+esc(row.id)+'"'+
          (excluded.has(String(row.id))?' checked':'')+'> '+esc(String(row.name||'Zutat')+
          ' · '+fmtQty(row.quantity,row.unit))+'</label>').join('');
      addModal('⚖️ Meal Prep exakt aufteilen',
        '<form><p class="food-modal-copy-v544">Gewicht des fertigen HAUPTGERICHTS und dieser Restportion eintragen. Zutaten einer separat gegessenen Beilage unten ausschließen. Keine erneute Vorratsbuchung.</p>'
        +'<label>Gesamtes fertiges Hauptgericht (g)<input name="total" type="number" min="1" step="0.01" required value="'+esc(current.source_total_weight_g||'')+'"></label>'
        +'<label>Gewicht dieser Portion (g)<input name="portion" type="number" min="1" step="0.01" required value="'+esc(current.portion_weight_g||'')+'"></label>'
        +'<p class="food-modal-copy-v544"><strong>Nur separat gegessene Beilagen ausschließen:</strong></p>'
        +'<div style="max-height:220px;overflow:auto">'+options+'</div>'
        +'<button type="submit" class="food-action-v544">Gewichte &amp; Nährwertverteilung speichern</button></form>',
        async form=>{
          const total=Number(form.get('total')),portion=Number(form.get('portion'));
          if(!Number.isFinite(total)||!Number.isFinite(portion)||total<=0||portion<=0||portion>total)
            throw new Error('Portionsgewicht muss positiv und höchstens so groß wie das Gesamtgewicht sein.');
          const fraction=portion/total;
          const next={...(meal.prepared_sources_snapshot||{}),nutrition_portion:{
            source_meal_id:String(source.id),source_total_weight_g:total,
            portion_weight_g:portion,fraction,basis:'measured_prepared_weight',
            exclude_ingredient_ids:form.getAll('exclude').map(String)
          }};
          const sb=client();if(!sb)throw new Error('Cloud-Verbindung fehlt.');
          const result=await sb.from('food_meals')
            .update({prepared_sources_snapshot:next,calories_kcal_per_serving_override:null})
            .eq('id',meal.id).eq('status','planned')
            .select('id,prepared_sources_snapshot,calories_kcal_per_serving_override').single();
          if(result.error)throw result.error;
          meal.prepared_sources_snapshot=result.data.prepared_sources_snapshot;
          meal.calories_kcal_per_serving_override=null;
          await mutate(()=>result.data);
        });
    }));
    root.querySelectorAll('[data-food-complete]').forEach(button=>button.addEventListener('click',async()=>{button.disabled=true;try{await completeMeal(button.dataset.foodComplete);}catch(error){alert(error?.message||'Mahlzeit konnte nicht abgeschlossen werden.');button.disabled=false;}}));
    root.querySelectorAll('[data-food-reopen-skipped]').forEach(button=>button.addEventListener('click',async event=>{
      event.preventDefault();event.stopPropagation();
      button.disabled=true;
      try{await reopenSkippedMeal(String(button.dataset.foodReopenSkipped||''));}
      catch(error){alert(error?.message||'Mahlzeit konnte nicht wieder geöffnet werden.');button.disabled=false;}
    }));
    root.querySelectorAll('[data-food-skip]').forEach(button=>button.addEventListener('click',async event=>{
      event.preventDefault();event.stopPropagation();
      const id=String(button.dataset.foodSkip||'');
      const meal=(state?.meals||[]).find(item=>String(item.id)===id);
      const isMealPrep=Boolean(meal?.leftover_id||meal?.source_meal_id);
      if(!confirm(isMealPrep?'Diese Meal-Prep-Portion als NICHT GEGESSEN markieren? Keine erneute Zutatenbuchung.':'Diese Mahlzeit als NICHT ZUBEREITET markieren? Keine Zutaten abbuchen und keine Kalorien als gegessen zählen.'))return;
      button.disabled=true;
      try{await skipMeal(id);}catch(error){alert(error?.message||'Ausfall konnte nicht gespeichert werden.');button.disabled=false;}
    }));
    root.querySelectorAll('[data-food-thaw-start]').forEach(button=>button.addEventListener('click',async event=>{
      event.stopPropagation();
      const mode=button.dataset.foodThawAction;
      if(button.disabled||button.getAttribute('aria-busy')==='true'||(mode!=='start'&&mode!=='undo'))return;
      const id=String(button.dataset.foodThawStart);
      const task=mode==='undo'?plannedThawTasks().find(item=>item.dueDate===todayIso()&&item.ingredientId===id):null;
      const undo=task&&todayThawUndoAction(task);
      if(mode==='undo'&&!undo)return;
      button.setAttribute('aria-busy','true');
      try{
        if(undo)await changeTodayThaw(id,undo.portionId,undo.stamp);
        else await startThawing(id);
      }catch(error){alert(error?.message||(mode==='undo'?'Auftauen konnte nicht rückgängig gemacht werden.':'Auftaustatus konnte nicht gespeichert werden.'));}
      finally{if(button.isConnected)button.removeAttribute('aria-busy');}
    }));
    root.querySelectorAll('[data-food-edit-free-meal]').forEach(button=>button.addEventListener('click',event=>{event.stopPropagation();editFreeMealModal(button.dataset.foodEditFreeMeal);}));
    root.querySelectorAll('[data-food-edit-planned-meal]').forEach(button=>button.addEventListener('click',event=>{event.stopPropagation();editPlannedMealQuantitiesModal(button.dataset.foodEditPlannedMeal);}));
    root.querySelectorAll('[data-food-allocation-edit]').forEach(button=>button.addEventListener('click',event=>{
      event.stopPropagation();
      allocationQuantityModal(button.dataset.foodAllocationEdit,button.dataset.foodAllocationIndex);
    }));
    root.querySelectorAll('[data-food-prep-check]').forEach(button=>button.addEventListener('click',async event=>{
      event.preventDefault();event.stopPropagation();
      const checked=button.getAttribute('aria-pressed')!=='true';
      button.disabled=true;
      try{
        await togglePrepCheck(button.dataset.foodPrepCheck,button.dataset.foodPrepMeal,checked);
        button.setAttribute('aria-pressed',String(checked));
        button.textContent=checked?'✓':'○';
        button.closest('li')?.classList.toggle('food-prep-checked-v915',checked);
      }catch(error){alert(error?.message||'Zutaten-Haken konnte nicht gespeichert werden.');}
      finally{button.disabled=false;}
    }));
    root.querySelectorAll('[data-food-freshness-audit-details]').forEach(details=>details.addEventListener('toggle',()=>{
      freshnessAuditExpanded=details.open;
    }));
    root.querySelectorAll('[data-food-remove-meal-ingredient]').forEach(button=>button.addEventListener('click',async event=>{
      event.stopPropagation();
      button.disabled=true;
      try{await removeMealIngredient(button.dataset.foodRemoveMealIngredient);}
      catch(error){alert(error?.message||'Zutat konnte nicht entfernt werden.');button.disabled=false;}
    }));
    root.querySelectorAll('[data-food-rate-recipe]').forEach(button=>button.addEventListener('click',async event=>{
      event.stopPropagation();
      button.disabled=true;
      try{await setRecipeRating(button.dataset.foodRateRecipe,Number(button.dataset.foodRating));}
      catch(error){alert(error?.message||'Bewertung konnte nicht gespeichert werden.');button.disabled=false;}
    }));
    root.querySelectorAll('[data-food-rate-meal]').forEach(button=>button.addEventListener('click',async event=>{
      event.stopPropagation();
      button.disabled=true;
      try{await setMealRating(button.dataset.foodRateMeal,Number(button.dataset.foodRating));}
      catch(error){alert(error?.message||'Mahlzeitenbewertung konnte nicht gespeichert werden.');button.disabled=false;}
    }));
    root.querySelectorAll('[data-food-rating-note-details]').forEach(details=>{
      // Do not bubble native details clicks to the surrounding clickable card.
      details.addEventListener('click',event=>event.stopPropagation());
      details.addEventListener('toggle',()=>{
        const form=details.querySelector('[data-food-rating-note-form]');
        if(!form)return;
        const key=String(form.dataset.foodNoteKind||'')+':'+String(form.dataset.foodNoteId||'');
        if(details.open)expandedRatingNotes.add(key);
        else expandedRatingNotes.delete(key);
      });
    });
    root.querySelectorAll('[data-food-rating-note-form]').forEach(form=>form.addEventListener('submit',async event=>{
      event.preventDefault();event.stopPropagation();
      const button=form.querySelector('button[type=submit]');
      if(button)button.disabled=true;
      try{await saveRatingNote(form.dataset.foodNoteKind,form.dataset.foodNoteId,form.elements.rating_note.value);}
      catch(error){alert(error?.message||'Anmerkung konnte nicht gespeichert werden.');if(button)button.disabled=false;}
    }));
    root.querySelectorAll('[data-food-taste-feedback]').forEach(button=>button.addEventListener('click',event=>{
      event.preventDefault();event.stopPropagation();tasteFeedbackModal(button.dataset.foodTasteFeedback);
    }));
    root.querySelectorAll('[data-food-edit-recipe]').forEach(button=>button.addEventListener('click',event=>{event.stopPropagation();editRecipeModal(button.dataset.foodEditRecipe);}));
    root.querySelectorAll('[data-food-schedule]').forEach(button=>button.addEventListener('click',event=>{event.stopPropagation();scheduleModal(button.dataset.foodSchedule);}));
    root.querySelectorAll('[data-food-schedule-leftover]').forEach(button=>button.addEventListener('click',()=>scheduleLeftoverModal(button.dataset.foodScheduleLeftover)));
    root.querySelectorAll('[data-food-recipe-toggle]').forEach(button=>button.addEventListener('click',event=>{
      event.stopPropagation();
      const id=String(button.dataset.foodRecipeToggle);
      if(expandedRecipes.has(id))expandedRecipes.delete(id);else expandedRecipes.add(id);
      renderState();
    }));
    root.querySelectorAll('[data-food-recipe-card]').forEach(card=>card.addEventListener('click',event=>{
      if(event.target?.closest?.('button,input,select,textarea,label,details,summary,.food-rating-note-v887'))return;
      const id=String(card.dataset.foodRecipeCard);
      if(expandedRecipes.has(id))expandedRecipes.delete(id);else expandedRecipes.add(id);
      renderState();
    }));
    root.querySelectorAll('[data-food-add-lot]').forEach(button=>button.addEventListener('click',event=>{
      event.stopPropagation();addInventoryLotModal(button.dataset.foodAddLot);
    }));
    root.querySelectorAll('[data-food-edit-lot]').forEach(button=>button.addEventListener('click',event=>{
      event.stopPropagation();editInventoryLotModal(button.dataset.foodEditLot);
    }));
    root.querySelectorAll('[data-food-opened-date-lot]').forEach(button=>button.addEventListener('click',event=>{
      event.stopPropagation();openedDateInventoryLotModal(button.dataset.foodOpenedDateLot);
    }));
    root.querySelectorAll('[data-food-discard-lot]').forEach(button=>button.addEventListener('click',event=>{
      event.stopPropagation();discardInventoryLotModal(button.dataset.foodDiscardLot);
    }));
    root.querySelectorAll('[data-food-piece-consume]').forEach(button=>button.addEventListener('click',event=>{
      event.stopPropagation();
      consumeModal(button.dataset.foodPieceConsume);
    }));
    root.querySelectorAll('[data-food-adjust]').forEach(button=>button.addEventListener('click',()=>adjustModal(button.dataset.foodAdjust)));
    root.querySelector('[data-food-add-inventory]')?.addEventListener('click',addInventoryModal);
    root.querySelector('[data-food-add-shopping]')?.addEventListener('click',shoppingModal);
    root.querySelector('[data-food-add-recipe]')?.addEventListener('click',addRecipeModal);
    root.querySelectorAll('[data-shopping-check]').forEach(button=>button.addEventListener('click',()=>checkShopping(button.dataset.shoppingCheck).catch(error=>alert(error?.message||'Eintrag konnte nicht geändert werden.'))));
    root.querySelectorAll('[data-food-jump]').forEach(button=>button.addEventListener('click',()=>{activeTab=button.dataset.foodJump;render();}));
    root.querySelector('[data-food-retry]')?.addEventListener('click',()=>{invalidateLoad();render();});
  }

  function paint(root,data){
    prepDoneSet=new Set((data.prepChecks||[]).map(x=>String(x.ingredient_id)));
    const target=root.querySelector('.food-content-v544');
    if(target)target.innerHTML=cloudNotice()+content(data);
    root.querySelectorAll('.food-section-head-v544>div>span').forEach(label=>label.remove());
    if(activeTab==='plan')root.querySelector('.food-section-head-v544 small')?.remove();
    decorateCards(root);
    wire(root);
    for(const [key,{kind,id}] of bookedAwaitingRead)if(BOOKING_REFRESH_KEYS[kind].every(source=>sourceState[source]==='cloud')&&bookingVerified(kind,id))bookedAwaitingRead.delete(key);
    showBookingReadWarning(root);
    return true;
  }

  function renderState(){
    ++renderSerial;
    const root=ensureRoot();if(!root||!state)return false;
    // V830: Beim Aufklappen nicht das gesamte App-Shell mit Header,
    // Navigation und Scroll-Kontext zerstören. Nur den Inhaltsbereich erneuern.
    if(!root.querySelector('.food-content-v544'))root.innerHTML=shell();
    root.dispatchEvent(new CustomEvent('mod-food-nutrition-invalidate-v973',{bubbles:true}));
    root.dataset.foodLoadRender=String(renderSerial);
    return paint(root,state);
  }

  function toggleMealCard(id){
    const meal=(state?.meals||[]).find(row=>String(row.id)===id);
    if(!meal)return;
    const root=ensureRoot();
    const card=[...(root?.querySelectorAll('[data-food-meal-card]')||[])]
      .find(node=>String(node.dataset.foodMealCard)===id);
    const button=card?.querySelector('[data-food-meal-toggle]');
    const details=card?.querySelector('[data-food-meal-details-slot]');
    if(!button||!details)return;
    const expanded=!expandedMeals.has(id);
    if(expanded){
      expandedMeals.add(id);
      try{
        const template=document.createElement('template');
        template.innerHTML=mealCard(meal);
        const next=template.content.querySelector('[data-food-meal-details-slot]');
        if(!next)throw new Error('FOOD meal details slot missing');
        wire(next);
        details.replaceChildren(...next.childNodes);
      }catch(error){
        expandedMeals.delete(id);
        console.error('Mahlzeit konnte nicht aufgeklappt werden.',error);
        return;
      }
    }else{
      expandedMeals.delete(id);
      details.replaceChildren();
    }
    card.classList.toggle(card.matches('.food-recipe-card-v544')?'is-expanded-v572':'is-expanded-v573',expanded);
    button.setAttribute('aria-expanded',String(expanded));
    const icon=button.querySelector('b[aria-hidden]');
    if(icon)icon.textContent=expanded?'−':'+';
    if(expanded)card.dispatchEvent(new CustomEvent('mod-food-meal-details-opened-v1',{bubbles:true}));
  }

  // V884: Eine fehlerhafte Datenantwort oder einzelne kaputte Karte darf FOOD
  // nicht mehr dauerhaft bei "FOOD wird gedeckt" stehen lassen.
  // Notfallanzeige bleibt read-only, damit kein falscher Vorrat gebucht wird.
  function renderFailure(root,error){
    console.error('V884 FOOD Ansicht konnte nicht aufgebaut werden.',error);
    const target=root?.querySelector('.food-content-v544');
    if(!target)return;
    const meals=sourceIsReal('meals')&&Array.isArray(state?.meals)
      ?state.meals.filter(meal=>meal.meal_date===todayIso())
        .sort((a,b)=>Number(a.sort_order||0)-Number(b.sort_order||0))
      :[];
    const list=meals.map(meal=>'<article class="food-meal-card-v544">'
      +'<small>'+esc(MEAL_LABELS[meal.meal_type]||meal.meal_type)+'</small>'
      +'<h4>'+esc(meal.title||'Mahlzeit')+'</h4>'
      +((meal.ingredients||[]).length
        ?'<ul>'+(meal.ingredients||[]).map(item=>'<li>'+esc(fmtQty(item.quantity,item.unit)+' '+canonicalIngredientName(item))+'</li>').join('')+'</ul>'
        :'')
      +'</article>').join('');
    target.innerHTML='<section class="food-cloud-warning-v548" role="alert">'
      +'<div><strong>FOOD-Anzeige vorübergehend gestört</strong>'
      +'<span>Der Ladebildschirm wurde beendet. '+esc(error?.message||'Ansicht konnte nicht aufgebaut werden.')+'</span>'
      +'<span>Keine Mahlzeiten oder Vorräte wurden verändert.</span></div>'
      +'<button type="button" data-food-retry>Erneut laden</button></section>'
      +(meals.length?'<div class="food-section-head-v544"><div><h3>Heute · Notfallansicht (nur lesen)</h3></div></div>'
        +'<div class="food-meal-list-v544">'+list+'</div>'
        :'<p>Keine sicher aus der Cloud geladenen Tagesdaten verfügbar. Bitte erneut laden.</p>');
    root.querySelector('[data-food-retry]')?.addEventListener('click',()=>{invalidateLoad();render();});
  }

  function todayPreviewMarkup(meals){
    const labels={planned:'Geplant',completed:'Erledigt',skipped:'Übersprungen'};
    return '<div class="food-section-head-v544"><div><h3>Dein Tagesplan</h3></div></div>'+
      '<p class="food-loading-v544" role="status">Mahlzeiten geladen. Details und Vorrat werden noch geladen …</p>'+
      '<div class="food-meal-list-v544">'+(meals.length?meals.map(meal=>
        '<article class="food-meal-card-v544"><small>'+esc(MEAL_LABELS[meal.meal_type]||'Mahlzeit')+
        '</small><h4>'+esc(meal.title||'Mahlzeit')+'</h4><em>'+esc(labels[meal.status]||'')+'</em></article>'
      ).join(''):'<p>Heute ist nichts eingeplant.</p>')+'</div>';
  }

  async function render(){
    const serial=++renderSerial;
    const root=ensureRoot();if(!root)return false;
    const tab=activeTab;
    for(const entry of tabProgress.values())if(entry.pending&&entry!==tabProgress.get(tab)){
      entry.pending=false;
      entry.cancelNutrition?.();
    }
    const previous=tabProgress.get(tab);
    const progress={loaded:new Set(previous?.loaded||[]),pending:true,ready:false,error:false,phase:0};
    tabProgress.set(tab,progress);
    root.dataset.foodLoadRender='loading';
    root.setAttribute('aria-busy','true');
    root.innerHTML=shell();
    wireTabs(root);
    let pending=true;
    const showToday=tab==='today'?meals=>{
      if(!pending||serial!==renderSerial||activeTab!=='today'||root.getAttribute('aria-hidden')==='true')return;
      const target=root.querySelector('.food-content-v544');
      if(target)target.innerHTML=todayPreviewMarkup(meals);
    }:null;
    const epoch=loadEpoch;
    try{
      const data=await withTimeout(load(showToday,tab,key=>{
        if(loadEpoch!==epoch||tabProgress.get(tab)!==progress)return;
        progress.loaded.add(key);
        syncProgress(root,tab);
      }),'FOOD-Daten',FOOD_LOAD_TIMEOUT_MS);
      pending=false;
      if(epoch!==loadEpoch||tabProgress.get(tab)!==progress)return false;
      progress.error=FOOD_TAB_SOURCES[tab].some(key=>sourceState[key]!=='cloud');
      if(serial!==renderSerial){
        progress.pending=false;
        syncProgress(root,tab);
        return false;
      }
      progress.phase=5;
      syncProgress(root,tab);
      root.dataset.foodLoadRender=String(serial);
      const nutrition=FOOD_NUTRITION_TABS.has(tab)&&!progress.error?waitForFoodNutrition(root,serial,progress):Promise.resolve(true);
      const painted=paint(root,data);
      await foodNextPaint();
      if(serial!==renderSerial||epoch!==loadEpoch)return false;
      progress.phase=10;
      syncProgress(root,tab);
      const nutritionReady=await nutrition;
      if(serial!==renderSerial||epoch!==loadEpoch)return false;
      progress.pending=false;
      progress.error=progress.error||!nutritionReady;
      progress.ready=painted&&!progress.error;
      root.setAttribute('aria-busy','false');
      if(!nutritionReady){
        const target=root.querySelector('.food-content-v544');
        target?.insertAdjacentHTML('afterbegin','<div class="food-cloud-warning-v548" role="status"><div><strong>Nährwerte noch nicht vollständig geladen</strong></div><button type="button" data-food-nutrition-retry>Erneut laden</button></div>');
        target?.querySelector('[data-food-nutrition-retry]')?.addEventListener('click',()=>render());
      }
      syncProgress(root,tab);
      return painted;
    }catch(error){
      pending=false;
      if(epoch!==loadEpoch||tabProgress.get(tab)!==progress)return false;
      progress.pending=false;
      progress.ready=false;
      progress.error=true;
      syncProgress(root,tab);
      if(serial!==renderSerial)return false;
      root.setAttribute('aria-busy','false');
      renderFailure(root,error);
      return false;
    }
  }

  function setSurface(active){
    const html=document.documentElement;
    const meta=document.querySelector('meta[name="theme-color"]');
    if(active){
      document.body.classList.add(BODY_CLASS);
      html.classList.add(SURFACE_CLASS);
      document.body.dataset.modAppSurfaceV515='food';
      if(meta)meta.setAttribute('content','#eef3e8');
    }else{
      document.body.classList.remove(BODY_CLASS);
      html.classList.remove(SURFACE_CLASS);
      if(document.body.dataset.modAppSurfaceV515==='food')delete document.body.dataset.modAppSurfaceV515;
      if(meta)meta.setAttribute('content','#0b0d0f');
    }
  }

  function open(){
    cardArcs.clear();
    frostDecor.clear();
    expandedPlanDays.clear();
    expandedInventory.clear();
    inventorySearch='';
    inventoryLocationTab='alle';
    window.__modAppHubV515?.hide?.();
    document.body.classList.remove('mod-backstage-v530');
    setSurface(true);
    ensureRoot()?.setAttribute('aria-hidden','false');
    invalidateLoad();
    render();
    window.scrollTo?.({top:0,left:0,behavior:'instant'});
    return 'food';
  }

  function close(){
    setSurface(false);
    ensureRoot()?.setAttribute('aria-hidden','true');
  }

  function patchHub(){
    const hub=window.__modAppHubV515;
    if(hub&&!hub.__foodPatchedV544){
      const originalShow=hub.show?.bind(hub);
      hub.show=function(){close();return originalShow?.();};
      hub.__foodPatchedV544=true;
    }
    const launcher=window.__modHubLauncherV517||window.__modHubLauncherV540;
    const item=launcher?.modules?.find?.(entry=>entry.id==='food');
    if(item)item.active=true;
    document.querySelectorAll('[data-mod-hub-launch-v517="food"],[data-mod-hub-open="food"]').forEach(button=>{
      button.removeAttribute('aria-disabled');
      button.setAttribute('aria-label','Food öffnen');
    });
  }

  document.addEventListener('click',event=>{
    const button=event.target?.closest?.('[data-mod-hub-launch-v517="food"],[data-mod-hub-open="food"]');
    if(!button)return;
    event.preventDefault();
    event.stopImmediatePropagation();
    open();
  },true);

  async function getShoppingSnapshot({refresh=false,pendingShoppingKeys=[]}={}){
    if(refresh)invalidateLoad();
    const data=await load();
    const stockReviews=[];
    const gaps=deriveShopping({...data,pendingShoppingKeys},stockReviews);
    const manualFood=(data.shopping||[]).filter(item=>!item.checked);
    const cartKeys=(data.cart||[]).map(item=>String(item.shopping_key||'')).filter(Boolean);
    const overdueMeals=(data.meals||[])
      .filter(meal=>normalizedStatus(meal.status)==='planned'&&String(meal.meal_date||'')<todayIso())
      .sort((a,b)=>String(a.meal_date||'').localeCompare(String(b.meal_date||''))||Number(a.sort_order||0)-Number(b.sort_order||0))
      .map(meal=>({
        id:String(meal.id||''),
        meal_date:meal.meal_date||null,
        meal_type:meal.meal_type||null,
        title:meal.title||'Mahlzeit',
        ingredient_count:Array.isArray(meal.ingredients)?meal.ingredients.length:0
      }));
    // V782: lightweight, bounded-by-date meal demand for pack-specific freezer suggestions.
    // Only planned meals and exact mass units qualify; no inventory is consumed here.
    const freezerWindowStart=todayIso();
    const freezerWindowEnd=plusDays(freezerWindowStart,21);
    const plannedIngredientUses=(data.meals||[])
      .filter(meal=>normalizedStatus(meal.status)==='planned'
        &&String(meal.meal_date||'')>=freezerWindowStart
        &&String(meal.meal_date||'')<=freezerWindowEnd)
      .flatMap(meal=>(meal.ingredients||[])
        .filter(ingredient=>ingredient.inventory_id&&Number(ingredient.quantity)>0
          &&['g','kg','stück','stk','stk.','scheibe','scheiben'].includes(String(ingredient.unit||'').trim().toLocaleLowerCase('de-DE')))
        .map(ingredient=>({
          inventory_id:String(ingredient.inventory_id),
          meal_date:String(meal.meal_date),
          meal_title:String(meal.title||'Geplante Mahlzeit'),
          quantity:Number(ingredient.quantity),
          unit:String(ingredient.unit)
        })));
    // V865: Compact grocery first-use index across the planned food horizon.
    // Shopping needs dates without inventing new gaps or mutating inventory.
    const plannedShoppingUses=(data.meals||[])
      .filter(meal=>normalizedStatus(meal.status)==='planned'
        &&String(meal.meal_date||'')>=todayIso())
      .flatMap(meal=>(meal.ingredients||[])
        .filter(ingredient=>(!(meal.leftover_id||meal.source_meal_id)||ingredient.eaten_only_extra===true)&&Number(ingredient.quantity)>0
          &&String(ingredient.name||ingredient.label||'').trim())
        .map(ingredient=>({
          name:String(ingredient.name||ingredient.label||'').trim(),
          date:String(meal.meal_date),
          mealType:String(meal.meal_type||''),
          quantity:Number(ingredient.quantity),
          unit:String(ingredient.unit||'')
        })));
    return {
      plannedShoppingUses,
      plannedIngredientUses,
      stockReviews,
      christmasShopping2026:christmasShopping2026(data.extraShoppingDays),
      extraShoppingDays:(data.extraShoppingDays||[]).map(({shopping_date,first_meal})=>({shopping_date,first_meal})),
      mealPlanVerified:sourceIsReal('meals'),
      gaps:gaps.map(item=>({...item,canonicalLabel:((state?.ingredientIdentities||[]).length||canonicalIngredientName({name:item.label,inventory_id:item.inventory_id})!==item.label)?canonicalIngredientName({name:item.label,inventory_id:item.inventory_id}):null,uses:Array.isArray(item.uses)?item.uses.map(use=>({...use})):[]})),
      manualFood:manualFood.map(item=>({...item})),
      cartKeys:[...cartKeys],
      inventory:(data.inventory||[]).map(item=>({...item})),
      inventoryLots:(data.lots||[]).map(lot=>({id:lot.id,inventory_id:lot.inventory_id,updated_at:lot.updated_at,opened_remaining_unit:lot.opened_remaining_unit,batch_data:lot.batch_data||{},package_quantity:lot.package_quantity,package_unit:lot.package_unit,opened_remaining_quantity:lot.opened_remaining_quantity,unopened_packages:lot.unopened_packages,best_before_date:lot.best_before_date,purchased_on:lot.purchased_on,storage_location:lot.storage_location})),
      inventoryAliases:(data.aliases||[]).map(item=>({...item})),
      overdueMeals
    };
  }

  async function reviewShoppingStockLot(lotId,expectedUpdatedAt,action,remaining=null){
    requireFreshLotStock();
    const lot=editableLot(lotId);
    if(!lot||String(lot.updated_at)!==String(expectedUpdatedAt))throw new Error('Charge wurde inzwischen verändert. Bitte Einkauf neu laden.');
    if(!['good','discard'].includes(action))throw new Error('Ungültige Prüfaktion.');
    const supabase=client();if(!supabase)throw new Error('Cloud-Verbindung fehlt.');
    const result=await withTimeout(supabase.rpc('review_food_stock_lot_v960',{
      p_lot_id:lot.id,p_expected_updated_at:lot.updated_at,p_action:action,p_remaining_g:remaining
    }),'Vorratsprüfung speichern',18000);
    if(result?.error)throw result.error;
    await mutate(()=>result.data);
    return result.data;
  }

  function openShoppingReviewDiscard(lotId,expectedUpdatedAt,onSaved=null){
    requireFreshLotStock();
    const lot=editableLot(lotId);
    const item=(state?.inventory||[]).find(row=>String(row.id)===String(lot?.inventory_id));
    if(!item||!lot||String(lot.updated_at)!==String(expectedUpdatedAt))throw new Error('Charge wurde inzwischen verändert. Bitte Einkauf neu laden.');
    const quantity=lotQuantityForInventory(lot,item);
    if(!(quantity>0))throw new Error('Chargenmenge nicht eindeutig. Bitte im Vorrat abgleichen.');
    const partial=item.unit==='g'&&lot.package_unit==='g'&&String(lot.opened_remaining_unit||'g')==='g'
      &&(Number(lot.unopened_packages||0)+(Number(lot.opened_remaining_quantity)>0?1:0))===1;
    return shoppingReviewDiscardDialog({item,lot,quantity,partial,onSaved,save:remaining=>reviewShoppingStockLot(lot.id,expectedUpdatedAt,'discard',remaining)});
  }

  // Shared dialog: the simulation cannot access the real stock mutation path.
  function openShoppingReviewTestDiscard(quantity,onTestSaved){
    if(!Number.isFinite(quantity)||quantity<=0||typeof onTestSaved!=='function')throw new Error('Testcharge nicht verfügbar.');
    return shoppingReviewDiscardDialog({
      item:{name:'TEST · Testgemüse',unit:'g'},lot:{purchased_on:null},
      quantity,partial:true,simulation:true,save:async remaining=>onTestSaved(remaining)
    });
  }

  function shoppingReviewDiscardDialog({item,lot,quantity,partial,onSaved,save,simulation=false}){
    const modal=addModal((simulation?'TEST · ':'')+'Hat ein Eigenleben entwickelt 🦠',
      '<form><p class="food-modal-copy-v544"><strong>'+esc(item.name)+'</strong><br>'+esc(fmtQty(quantity,item.unit))+
      ' · Kauf '+esc(lot.purchased_on?fmtDate(lot.purchased_on):'unbekannt')+
      '<br>'+ (simulation?'Nur Testsimulation. Kein echter Vorrat, kein Kauf und keine Kalorienbuchung.':'Nur diese Charge korrigieren. Nicht als gegessen buchen. Der Einkauf wird neu berechnet.')+'</p>'+
      (partial?'<label>Geeigneter Rest in g (0 = alles verdorben)<input name="remaining" type="number" min="0" max="'+esc(quantity)+'" step="any" value="0" required></label><p class="food-modal-copy-v544">Nur bei sicher geeignetem Rest eine Teilmenge behalten. Bei Schimmel oder ungeeigneter Ware alles Betroffene entsorgen.</p>':'<p class="food-modal-copy-v544">Die gesamte angezeigte Charge wird aus dem Vorrat entfernt. Für einzelne betroffene Stücke bitte den Vorrat separat abgleichen.</p>')+
      '<button class="food-action-v544 food-lot-discard-confirm-v848" type="submit">Verderb bestätigen</button></form>',
      async form=>{
        const remaining=partial?Number(form.get('remaining')):0;
        if(!Number.isFinite(remaining)||remaining<0||remaining>=quantity)throw new Error('Bitte die tatsächlich noch geeignete Restmenge unter dem bisherigen Bestand eingeben.');
        const result=await save(remaining);
        // Only a committed change refreshes Shopping, not cancelling a modal.
        try{await onSaved?.();}catch(error){console.error('Einkauf nach Verderbbuchung aktualisieren:',error);alert('Verderb gespeichert. Bitte Einkauf neu laden.');}
        return result;
      });
    if(modal&&document.body.classList.contains('mod-shopping-v643'))document.body.appendChild(modal);
    return modal||null;
  }

  function openShoppingStockModal(details={}){
    const dataset={
      foodStockName:String(details.stockName||details.name||''),
      foodStockQuantity:String(details.stockQuantity??details.quantity??''),
      foodStockUnit:String(details.stockUnit||details.unit||''),
      foodStockId:String(details.stockId||details.inventoryId||''),
      shoppingId:String(details.shoppingId||''),
      shoppingRequired:String(details.shoppingRequired??''),
      foodCartKey:String(details.cartKey||'')
    };
    stockGapModal({dataset});
    const modal=document.querySelector('#'+ROOT_ID+' .food-modal-v544');
    if(modal&&document.body.classList.contains('mod-shopping-v643'))document.body.appendChild(modal);
    return modal||null;
  }

  function resolveIngredientStock(details={}){
    const shared=window.__modFoodStockResolverV746;
    if(!shared?.resolve)return null;
    return shared.resolve({
      item:{
        inventory_id:details.inventory_id||details.inventoryId||null,
        name:details.name||details.label||'',
        label:details.label||details.name||'',
        unit:details.unit||''
      },
      inventoryRows:Array.isArray(details.inventoryRows)?details.inventoryRows:(state?.inventory||[]),
      inventoryAliases:Array.isArray(details.inventoryAliases)?details.inventoryAliases:(state?.aliases||[])
    });
  }

  const api={
    version:VERSION,open,close,render,
    reload(){invalidateLoad();return render();},
    fallbackData:fallback,planningDoesNotConsume:true,receiptExcluded:true,
    getDataSources(){return {...sourceState};},
    getCloudIssues(){return [...cloudIssues];},
    getShoppingSnapshot,
    resolveIngredientStock,
    seasoningByTaste,
    toggleShoppingCart,
    openShoppingStockModal,
    reviewShoppingStockLot,
    openShoppingReviewDiscard,
    openShoppingReviewTestDiscard,
    checkShopping
  };
  window.__modFoodV544=api;
  window.__modFoodV543=api;
  const observer=new MutationObserver(patchHub);
  function init(){ensureRoot()?.setAttribute('aria-hidden','true');patchHub();observer.observe(document.documentElement,{subtree:true,childList:true});}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();

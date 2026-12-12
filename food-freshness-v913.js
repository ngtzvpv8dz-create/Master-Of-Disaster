/* V913 · FOOD freshness policy for V1.
   Read-only audit. Never invents opening dates, purchases, MHD or stock.
   Inconclusive evidence is a warning, not a phantom consumption.
*/
(function(root,factory){
  'use strict';
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.ModFoodFreshnessV913=api;
})(typeof window!=='undefined'?window:globalThis,function(){
  'use strict';
  const iso=value=>/^\d{4}-\d{2}-\d{2}$/.test(String(value||'').slice(0,10))?String(value).slice(0,10):null;
  const shift=(value,days)=>{
    const day=iso(value);if(!day)return null;
    const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);
    return d.toISOString().slice(0,10);
  };
  const norm=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .toLocaleLowerCase('de-DE').replace(/[^a-z0-9]+/g,' ').trim();
  const textName=item=>norm([item?.name||item?.label||'',item?.variant||''].join(' '));
  function classify(item){
    const n=textName(item);
    if(!n||/^(beutel|teebeutel)$/i.test(String(item?.unit||''))||/\b(tee|teebeutel)\b/.test(n))return null;
    if(/\b(holy|hydration|isoclear|protein|energy drink|eistee|fruchtpulver|aroma)\b/.test(n))return null;
    // Flavor names and dry pantry goods must never become fresh produce.
    if(/cola|pepsi|kaffeekapsel|nimm2|paprikapulver|krauter der provence|salatkernmix|kurbiskerne|im topf/.test(n))return null;
    if(/\b(tk|tiefkuhl|tiefgekuhlt|gefroren|tiefgefroren|frozen|getrocknet|trocken|pulver)\b/.test(n))return null;
    if(/wrap|tortilla/.test(n))return 'wrap';
    if(/brot|brotchen|toast|pita|pide|baguette/.test(n))return 'bread';
    if(/hahnchen|pute|rind|schwein|mett|hackfleisch|huhner|geflugel/.test(n))return 'meat';
    if(/^(?:h milch|haltbare milch|haltbarmilch)\b/.test(n))return 'shelf_milk';
    if(/kokosmilch|kokosnussmilch|baked beans|thunfisch.*(saft|dose)|ananasstucke.*(eigenen saft|dose)/.test(n))return 'canned';
    if(/quark|skyr|joghurt|yoghurt|frischkase|huttenkase|hirtenkase|feta|mozzarella|ricotta|milch|kefir|ayran|schmand|sahne/.test(n))return 'dairy';
    if(/\b(dose|konserve|glas)\b/.test(n)&&/mais|bohnen|kichererbsen|erbsen|ananas|tomaten|salsa|passata/.test(n))return 'canned';
    if(/ananasstucke.*(eigenen saft|dose)|sonnenmais konserve/.test(n))return 'canned';
    if(/glasnudel|susskartoffel.*nudel|sußkartoffel.*nudel/.test(n))return null;
    if(/passierte tomaten|passata|tomatenmark|kichererbsen abgetropft/.test(n))return 'canned';
    if(/batate|su(?:ss|ß)kartoffel/.test(n))return 'vegetable';
    if(/kartoffel|zwiebel|knoblauch/.test(n))return 'durable';
    if(/apfel|birne|kiwi|mango|maracuja|passionsfrucht|passion fruit|kaki|avocado|banane|orange|mandarine|clementine|limette|zitrone|ananas|beere|himbeere|erdbeere|traube|pfirsich|nektarine|pflaume|melone/.test(n))return 'fruit';
    if(/tomate|paprika|gurke|karotte|mohre|zucchini|aubergine|brokkoli|salat|champignon|pilz|radieschen|kohl|spinat|sellerie|kurbis|lauch|krauter|petersilie|schnittlauch/.test(n))return 'vegetable';
    return null;
  }
  // #525: purchase date is not the opening date of shelf-stable dairy.
  // #496: cans have a seven-day ceiling, overridden by a shorter product rule.
  // Milk has a distinct flexible 14-day planning window; safety review is separate.
  function openLimit(kind,item={},product={}){
    const n=textName(item),data=product?.product_data||{};
    const fallback=kind==='shelf_milk'?14:kind==='dairy'?(/feta|hirtenkase|mozzarella/.test(n)?3:7):kind==='canned'?7:null;
    const inclusive=Number(data.max_calendar_days_from_open_including_opening_day);
    const explicit=Number(data.after_open_use_within_days);
    const shorter=[Number.isInteger(inclusive)&&inclusive>0?inclusive-1:null,
      Number.isInteger(explicit)&&explicit>0?explicit:null].filter(v=>v!==null);
    if(fallback===null)return shorter.length?Math.min(...shorter):null;
    return Math.min(fallback,...shorter);
  }
  function deadline(purchaseDate,kind,{openedOn=null,mhd=null,item={},product={}}={}){
    const purchased=iso(purchaseDate),open=iso(openedOn),bestBefore=iso(mhd);
    const constraints=[];
    if(purchased&&['fruit','vegetable'].includes(kind)){
      const regular=kind==='fruit'?(new Date(purchased+'T12:00:00Z').getUTCDay()===3?3:2):7;
      const explicit=Number(product?.product_data?.fresh_use_within_days);
      constraints.push(shift(purchased,Number.isInteger(explicit)&&explicit>0?Math.min(regular,explicit):regular));
    }
    if(purchased&&kind==='bread')constraints.push(shift(purchased,14));
    if(purchased&&kind==='meat')constraints.push(shift(purchased,2));
    const limit=openLimit(kind,item,product);
    if(open&&limit!==null)constraints.push(shift(open,limit));
    if(bestBefore)constraints.push(bestBefore);
    return constraints.sort()[0]||null;
  }
  function purchaseAllowed(purchaseDate,mealDate,mealType,extraShoppingDays=[]){
    const purchase=iso(purchaseDate),meal=iso(mealDate);
    if(!purchase||!meal)return false;
    if(meal<purchase)return false;
    if(meal>purchase)return true;
    const order=['breakfast','lunch','snack','dinner'];
    const override=(extraShoppingDays||[]).find(row=>iso(row.shopping_date)===purchase&&order.includes(row.first_meal));
    if(override)return order.indexOf(mealType)>=order.indexOf(override.first_meal);
    const weekday=new Date(purchase+'T12:00:00Z').getUTCDay();
    if(weekday===6)return mealType!=='breakfast'; // Sa-Einkauf nach Frühstück.
    if(weekday===3)return mealType==='dinner'; // Mi-Einkauf nach Snack.
    return true; // Sonder-/Zwischeneinkauf: Uhrzeit ungeklärt.
  }
  function afterDeadline(purchaseDate,kind,mealDate,mealType,extras={}){
    const end=deadline(purchaseDate,kind,extras);
    if(!end||!iso(mealDate))return false;
    if(mealDate>end)return true;
    return false;
  }
  const makeIssue=(type,subject,message,block=false)=>({type,subject:String(subject||''),message,block});
  function gapIssues(gap,products=[],extraShoppingDays=[]){
    const issues=[],kind=classify(gap),buy=iso(gap?.buyFrom);
    if(gap?.perishableUnverified)issues.push(makeIssue('unknown',gap.label,'Geöffneter Bestand oder Chargenmenge noch ungeklärt. Vor zusätzlichem Kauf Zustand und Menge abgleichen.',true));
    if(!kind||!buy)return issues;
    // Only the uncovered demand needs a new purchase. Covered existing stock
    // is reviewed separately; it must not block an unrelated new purchase.
    const uses=Array.isArray(gap.missingUses)&&gap.missingUses.length?gap.missingUses:(Array.isArray(gap.uses)?gap.uses:[]);
    for(const use of uses){
      const date=iso(use?.date);
      if(!date)continue;
      if(!purchaseAllowed(buy,date,use?.mealType,extraShoppingDays)){
        issues.push(makeIssue('slot',gap.label,'Einkaufszeitpunkt '+buy+' liegt nach der geplanten '+date+'-Mahlzeit. Erst Einkaufsslot oder Rezept korrigieren.',true));
      }else if(afterDeadline(buy,kind,date,use?.mealType,{item:gap})){
        const frozenOption=kind==='meat';
        issues.push(makeIssue(frozenOption?'freeze':'window',gap.label,
          frozenOption
            ?'Fleisch für '+date+' ist länger als zwei Tage ab geplantem Einkauf '+buy+' eingeteilt: sofort portionieren und einfrieren oder später frisch kaufen.'
            :'Verbrauch am '+date+' liegt außerhalb der zulässigen Frischefrist ab '+buy+'. Kauf aufteilen oder Mahlzeit verschieben.',
          !frozenOption));
      }
    }
    if(['fruit','vegetable','dairy','bread'].includes(kind)){
      const quantity=Number(gap?.missing);
      const unit=norm(gap?.unit);
      const matching=(products||[]).filter(p=>p.active!==false&&gap?.inventory_id
        &&String(p.inventory_id||'')===String(gap.inventory_id));
      const capacities=matching.map(p=>{
        const data=p.product_data||{};
        const q=Number(p.package_quantity??data.package_quantity??data.pieces_per_pack);
        const u=norm(p.package_unit||data.package_unit||(data.pieces_per_pack?'Stück':''));
        return Number.isFinite(q)&&q>0&&u===unit?q:null;
      }).filter(q=>q!==null);
      if(quantity>0&&capacities.length){
        const smallest=Math.min(...capacities);
        const packs=Math.ceil((quantity-1e-8)/smallest);
        const surplus=packs*smallest-quantity;
        if(surplus>0.0001){
          issues.push(makeIssue('pack',gap.label,'Kleinste bekannte Packung: '+smallest+' '+(gap.unit||'')+'; geplanter Bedarf nur '+quantity+' '+(gap.unit||'')+'. Rest '+Number(surplus.toFixed(2))+' nicht verplant. Kleinere Packung/Einzelware wählen oder Restverbrauch innerhalb der Frist einplanen.',true));
        }
      }
    }
    return issues;
  }
  function plannedUses(meals,today){
    const result=[];
    for(const meal of meals||[]){
      if(meal.status==='skipped'||meal.status==='completed'||meal.status==='prepared'||meal.status==='consumed'||meal.inventory_booked_at)continue;
      const date=iso(meal.meal_date);
      if(!date||date<today)continue;
      for(const ingredient of meal.ingredients||[]){
        if(!(Number(ingredient.quantity)>0))continue;
        if((meal.leftover_id||meal.source_meal_id)&&ingredient.eaten_only_extra!==true)continue;
        result.push({name:ingredient.name||ingredient.label||'',label:ingredient.label||ingredient.name||'',ingredientId:ingredient.id||null,explicit_stock_selection:ingredient.explicit_stock_selection===true,inventory_id:ingredient.inventory_id||null,
          date,mealType:meal.meal_type||'',quantity:Number(ingredient.quantity),unit:ingredient.unit||''});
      }
    }
    return result;
  }
  const restKinds=new Set(['dairy','canned','shelf_milk']);
  const quantityIn=(qty,unit,target)=>{
    const q=Number(qty);
    if(!Number.isFinite(q)||q<0)return null;
    const u=String(unit||target||'').trim(),t=String(target||'').trim();
    if(u===t)return q;
    if(u==='kg'&&t==='g'||u==='l'&&t==='ml')return q*1000;
    if(u==='g'&&t==='kg'||u==='ml'&&t==='l')return q/1000;
    return null;
  };
  const orderMeal=type=>({breakfast:0,lunch:1,snack:2,dinner:3}[type]??4);
  const useOrder=(a,b)=>a.date.localeCompare(b.date)||orderMeal(a.mealType)-orderMeal(b.mealType);
  const roundQty=q=>Number(q.toFixed(3));
  // Read-only, chronological physical-lot projection. Closed packs remain closed
  // until the first projected withdrawal; open remainders cannot be allocated twice.
  // Do not guess missing dates, units, compatibility or opening times.
  // #542: the shopping forecast can conditionally reserve actual old stock.
  // The strict recipe/rest audit stays unchanged unless explicitly requested.
  function projectRestUsage({meals=[],inventory=[],lots=[],products=[],today=null,resolveStock=null,conditionalExisting=false}={}){
    const from=iso(today)||new Date().toISOString().slice(0,10);
    const uses=plannedUses(meals,from).sort(useOrder);
    const horizon=uses.reduce((m,u)=>u.date>m?u.date:m,from);
    const issues=[],allocations=[],shortages=[],coverage=[],restSuggestions=[],byStock=new Map(),productsById=new Map(products.map(p=>[String(p.id),p]));
    const allStocks=new Map(inventory.filter(i=>i.is_active!==false).map(i=>[String(i.id),i]));
    const add=(type,stock,message,block=true)=>issues.push(makeIssue(type,stock.name,message,block));
    for(const stock of allStocks.values()){
      const kind=classify(stock);
      if(!restKinds.has(kind)||!(Number(stock.quantity)>0))continue;
      const rows=lots.filter(l=>String(l.inventory_id)===String(stock.id)&&(Number(l.unopened_packages)>0||Number(l.opened_remaining_quantity)>0||Number(l.opened_packages)>0));
      const state={stock,kind,rows:[],segments:[],used:0};
      byStock.set(String(stock.id),state);
      if(!rows.length){
        add('unknown',stock,'Bestand vorhanden, aber keine auswertbare Charge. Öffnungsdatum und MHD vor Verwendung klären.');
        continue;
      }
      let total=0,ambiguous=false;
      for(const lot of rows){
        const id=String(lot.id||stock.id+'|'+state.rows.length);
        const product=productsById.get(String(lot.product_id))||{};
        const frozen=/tk|tiefkuhl|tiefkühl|gefrier|freezer|frozen/i.test(String(lot.storage_location||''));
        const count=Number(lot.unopened_packages)||0;
        const pack=quantityIn(lot.package_quantity,lot.package_unit,stock.unit);
        const open=quantityIn(lot.opened_remaining_quantity||0,lot.opened_remaining_unit||lot.package_unit,stock.unit);
        const bought=iso(lot.purchased_on),mhd=iso(lot.best_before_date);
        const opened=iso(lot.batch_data?.opened_on||lot.batch_data?.opened_at||lot.opened_at);
        const limit=openLimit(kind,stock,product);
        const dateType=String(lot.batch_data?.date_type||lot.batch_data?.expiry_type||'');
        const hardDate=[iso(lot.batch_data?.use_by),iso(lot.batch_data?.use_by_current_lot),
          /use.by|verbrauchsdatum/i.test(dateType)?mhd:null].filter(Boolean).sort()[0]||null;
        const row={id,lot,stock,kind,product,count,pack,bought,mhd,limit,frozen,hardDate};
        if(frozen){
          // Frozen portions and thaw reservations are handled by the dedicated
          // freezer allocator; do not turn their old fridge MHD into a disposal warning.
          if(pack!==null&&open!==null)total+=count*pack+open;
          else ambiguous=true;
          continue;
        }
        if((count>0&&!(pack>0))||open===null||(Number(lot.opened_packages)>0&&!(open>0))){
          ambiguous=true;
          add('unknown',stock,'Packungsgröße oder offene Restmenge der Charge ist nicht eindeutig. Keine sichere Mengenfreigabe.');
          if(mhd&&mhd<from)add('lot',stock,'MHD der Charge '+mhd+' ist überschritten. Nicht ungeprüft verplanen.');
          continue;
        }
        total+=count*(pack||0)+open;
        state.rows.push(row);
        if(open>0){
          const end=deadline(bought,kind,{openedOn:opened,mhd,item:stock,product});
          state.segments.push({row,amount:open,opened,end,known:Boolean(opened),actual:true});
          if(!opened)add('unknown',stock,roundQty(open)+' '+stock.unit+' geöffnet, Öffnungsdatum unbekannt. Rest vor weiterer Planung prüfen.');
          if(end&&end<from)add('lot',stock,roundQty(open)+' '+stock.unit+' geöffnet, Frist '+end+' bereits überschritten. Zustand klären, nicht automatisch entsorgen.');
          if(kind==='shelf_milk'&&opened&&shift(opened,4)<from&&end>=from)
            add('milk-review',stock,'H-Milch seit '+opened+' geöffnet. Flexible Planungsfrist ist keine Haltbarkeitsgarantie; Herstellerhinweis und Lagerung prüfen.',false);
        }
        if(count>0&&!mhd&&kind!=='canned')add('unknown',stock,'Ungeöffnete Charge ohne eindeutiges MHD. Datum vor Freigabe prüfen.');
        if(count>0&&mhd&&mhd<from)add('lot',stock,'Ungeöffnete Charge mit MHD '+mhd+' liegt außerhalb der Planungsfrist. Keine automatische Entsorgung.');
      }
      if(ambiguous||Math.abs(total-Number(stock.quantity))>0.001){
        // A disagreement never becomes additional available stock.
        add('unknown',stock,'Chargenmengen erklären den Gesamtbestand nicht vollständig; Bestandsabgleich erforderlich.');
        state.invalid=true;
      }
    }
    function candidates(use){
      const resolved=typeof resolveStock==='function'?resolveStock(use):null;
      const rows=resolved?.stock?[resolved.stock]:Array.isArray(resolved?.rows)?resolved.rows:[];
      if(resolved&&rows.length)return rows.map(x=>byStock.get(String(x.id))).filter(Boolean);
      if(use.inventory_id)return [byStock.get(String(use.inventory_id))].filter(Boolean);
      return [...byStock.values()].filter(s=>norm(s.stock.name)===norm(use.name));
    }
    for(const use of uses){
      const states=[...new Set(candidates(use))];
      if(!states.length)continue;
      const applicable=states.filter(s=>quantityIn(use.quantity,use.unit,s.stock.unit)!==null&&quantityIn(1,s.stock.unit,use.unit)!==null);
      if(!applicable.length){
        for(const s of states)add('unknown',s.stock,'Einheit für die Verwendung am '+use.date+' ist nicht eindeutig umrechenbar.');
        continue;
      }
      let remaining=use.quantity,reviewQuantity=0;
      const uncertain=applicable.some(s=>s.invalid||s.segments.some(seg=>seg.amount>0&&!seg.known&&(!seg.end||seg.end>=use.date))||s.rows.some(row=>row.count>0&&!row.mhd&&s.kind!=='canned'));
      const take=(state,row,amount,review=false)=>{
        const inUse=quantityIn(amount,state.stock.unit,use.unit);
        if(!(inUse>0))return;
        remaining=Math.max(0,remaining-inUse);
        state.used+=amount;
        if(review)reviewQuantity+=inUse;
        allocations.push({ingredientId:use.ingredientId,date:use.date,mealType:use.mealType,inventoryId:state.stock.id,lotId:row.id,quantity:amount,unit:state.stock.unit,...(review?{requiresReview:true}:{})});
      };
      // Only real dates or explicit product instructions form hard safety
      // bounds. Default personal planning windows remain review conditions.
      const safetyEnd=(row,opened)=>{
        const d=row.product?.product_data||{},b=row.lot?.batch_data||{};
        const inclusive=[Number(d.max_calendar_days_from_open_including_opening_day),
          Number(b.opened_use_within_calendar_days_including_opening_day),
          Number(b.open_can_max_calendar_days_including_open_day)].filter(x=>Number.isInteger(x)&&x>0);
        const explicit=[Number(d.after_open_use_within_days),Number(d.after_open_max_days),
          Number(d.after_opening_days),Number(b.after_open_max_days),Number(b.after_open_days)].filter(x=>Number.isInteger(x)&&x>0);
        const hours=[Number(d.use_within_hours_after_opening),Number(b.use_after_opening_hours)].filter(x=>Number.isFinite(x)&&x>0);
        const limits=[...inclusive.map(x=>x-1),...explicit,...hours.map(x=>Math.floor(x/24))];
        return [row.hardDate,opened&&limits.length?shift(opened,Math.min(...limits)):null].filter(Boolean).sort()[0]||null;
      };
      const segmentOrder=(a,b)=>(a.seg.end||'9999-12-31').localeCompare(b.seg.end||'9999-12-31')||(a.seg.opened||'9999-12-31').localeCompare(b.seg.opened||'9999-12-31');
      const available=applicable.flatMap(state=>state.invalid?[]:state.segments.map(seg=>({state,seg}))).sort(segmentOrder);
      for(const {state,seg} of available){
        if(remaining<=1e-8)break;
        if(!(seg.amount>0)||(seg.opened&&seg.opened>use.date))continue;
        const inWindow=seg.known&&seg.end&&seg.end>=use.date;
        const hardEnd=conditionalExisting?safetyEnd(seg.row,seg.opened):null;
        if(hardEnd&&hardEnd<use.date)continue;
        // Never extend a newly projected open pack's own planning window.
        // Old *actual* remainder may only be reserved subject to review.
        if(!inWindow&&!(conditionalExisting&&seg.actual))continue;
        const used=Math.min(seg.amount,quantityIn(remaining,use.unit,state.stock.unit));
        seg.amount-=used;take(state,seg.row,used,Boolean(conditionalExisting&&(!inWindow||seg.reviewRequired)));
      }
      const unopened=applicable.flatMap(state=>state.invalid?[]:state.rows.map(row=>({state,row}))).sort((a,b)=>(a.row.mhd||'9999-12-31').localeCompare(b.row.mhd||'9999-12-31')||(a.row.bought||'9999-12-31').localeCompare(b.row.bought||'9999-12-31'));
      for(const {state,row} of unopened){
        if(remaining<=1e-8)break;
        if(!(row.count>0)||!(row.pack>0)||(row.bought&&row.bought>use.date))continue;
        const review=Boolean((row.mhd&&row.mhd<use.date)||(!row.mhd&&state.kind!=='canned'));
        if(review&&!conditionalExisting)continue;
        if(conditionalExisting&&row.hardDate&&row.hardDate<use.date)continue;
        const needed=quantityIn(remaining,use.unit,state.stock.unit);
        const full=Math.min(row.count,Math.floor((needed+1e-8)/row.pack));
        if(full>0){row.count-=full;take(state,row,full*row.pack,conditionalExisting&&review);}
        if(remaining<=1e-8||row.count<=0)continue;
        const used=Math.min(row.pack,quantityIn(remaining,use.unit,state.stock.unit));
        row.count--;take(state,row,used,conditionalExisting&&review);
        // If an existing sealed MHD item needs checking at opening, its
        // projected remainder still obeys the full new opening window and
        // any hard safety date; the check remains attached to every use.
        const end=deadline(row.bought,state.kind,{openedOn:use.date,mhd:conditionalExisting&&review?null:row.mhd,item:state.stock,product:row.product});
        if(row.pack-used>1e-8)state.segments.push({row,amount:row.pack-used,opened:use.date,end,known:true,actual:false,reviewRequired:conditionalExisting&&review});
      }
      coverage.push({ingredientId:use.ingredientId,date:use.date,unit:use.unit,requested:use.quantity,supplied:roundQty(use.quantity-remaining),uncertain,...(conditionalExisting?{reviewQuantity:roundQty(reviewQuantity)}:{})});
      if(remaining>1e-8){
        shortages.push({ingredientId:use.ingredientId,date:use.date,quantity:roundQty(remaining),unit:use.unit});
        add('lot',states[0].stock,'Am '+use.date+' fehlen nach chronologischer Chargenprüfung '+roundQty(remaining)+' '+use.unit+' aus bestätigtem Bestand. Einkauf oder Rezept und offene Chargen prüfen.');
      }
    }
    for(const state of byStock.values()){
      const {stock,kind}=state;
      for(const seg of state.segments){
        if(!(seg.amount>1e-8))continue;
        if(kind!=='shelf_milk'&&seg.known&&seg.end>=from){
          const date=restTarget({kind,bought:seg.row.bought,availableFrom:seg.opened,until:seg.end,today:from,horizon});
          if(date)restSuggestions.push({source:seg.actual?'actual-open':'projected-open',inventoryId:stock.id,lotId:seg.row.id,subject:stock.name,quantity:roundQty(seg.amount),unit:stock.unit,date,until:seg.end});
        }
        add('rest',stock,roundQty(seg.amount)+' '+stock.unit+(seg.actual?' vorhandener offener Rest':' Rest nach geplanter Öffnung am '+seg.opened)+' ohne fristgerechte weitere Verwendung'+(seg.end?' (spätestens '+seg.end+')':' (Öffnungsfrist unbekannt)')+'. Verbrauch rechtzeitig einplanen oder geeignete Konservierung prüfen; überalterte Ware nicht neu verplanen.',kind!=='shelf_milk');
      }
      if(kind==='dairy'){
        for(const row of state.rows){
          if(row.count>0){
            const overdue=Boolean(row.mhd&&row.mhd<=horizon);
            add('rest',stock,roundQty(row.count*row.pack)+' '+stock.unit+' ungeöffnet, im aktuellen Plan nicht vollständig verplant'+(row.mhd?' (MHD '+row.mhd+')':' (MHD unbekannt)')+'. Vor einem weiteren Kauf Verbrauch planen.',overdue||!row.mhd);
          }
        }
      }
    }
    return {issues,allocations,shortages,coverage,restSuggestions,horizon,ready:!issues.some(i=>i.block)};
  }
  // #517 and #525: choose the preferred weekly catch-up date, never after the
  // individual deadline. Already reserved regular needs are not part of surplus.
  function restTarget({kind,bought=null,availableFrom=null,until=null,today=null,horizon=null}={}){
    const from=[iso(availableFrom)||iso(bought),iso(today)].filter(Boolean).sort().pop();
    const end=iso(until),cap=iso(horizon);
    if(!from||!end||from>end)return null;
    const weekday=d=>new Date(d+'T12:00:00Z').getUTCDay();
    let preferred=5;
    if(kind==='fruit'&&iso(bought)&&weekday(iso(bought))===6)preferred=0;
    const next=shift(from,(preferred-weekday(from)+7)%7);
    const target=next<=end?next:(kind==='fruit'&&preferred===0?end:from);
    if(cap&&target>cap)return null;
    return target;
  }
  function packageAmount(product,unit){
    const data=product?.product_data||{};
    const drained=Number(data.drained_weight_g);
    if(unit==='g'&&Number.isFinite(drained)&&drained>0)return drained;
    return quantityIn(product?.package_quantity,product?.package_unit,unit);
  }
  // Future pack sizes are a forecast, not an actual purchase. Use only a
  // uniquely compatible, known pack size. Do not mix families or guess a weight.
  function projectPurchaseRests({gaps=[],products=[],today=null,horizon=null,extraShoppingDays=[]}={}){
    const result=[],unknown=[],groups=new Map();
    for(const gap of gaps){
      const kind=classify(gap),buy=iso(gap.buyFrom),amount=Number(gap.missing),unit=gap.unit;
      if(!['fruit','vegetable','dairy','canned'].includes(kind)||!buy||!(amount>0)||gap.perishableUnverified)continue;
      const candidateIds=new Set([gap.inventory_id,...(gap.purchaseInventoryIds||[])].filter(Boolean).map(String));
      if(!candidateIds.size){unknown.push(gap.label);continue;}
      const matches=products.filter(p=>p.active!==false&&candidateIds.has(String(p.inventory_id)));
      const known=matches.map(product=>({product,pack:packageAmount(product,unit)})).filter(x=>x.pack>0);
      if(!known.length){unknown.push(gap.label);continue;}
      // Prefer a verified pack that exactly covers this shopping window.
      // Otherwise retain the smallest known pack as the conditional recommendation.
      // A 285 g need must not suggest two 235 g cans if a 285 g can exists.
      const exact=x=>Math.abs(Math.ceil((amount-1e-8)/x.pack)*x.pack-amount)<1e-8;
      known.sort((a,b)=>Number(exact(b))-Number(exact(a))||a.pack-b.pack);
      const {product,pack}=known[0];
      const uses=(Array.isArray(gap.missingUses)?gap.missingUses:
        Math.abs(Number(gap.required)-amount)<1e-8?(gap.uses||[]):
        (gap.uses||[]).length===1?[{...gap.uses[0],quantity:amount}]:[]).filter(u=>Number(u.quantity)>0&&iso(u.date));
      if(!uses.length||Math.abs(uses.reduce((s,u)=>s+Number(u.quantity),0)-amount)>0.001){unknown.push(gap.label);continue;}
      const key=String(gap.inventory_id||gap.canonical||gap.label)+'|'+unit+'|'+String(product.id||pack);
      const group=groups.get(key)||{kind,product,pack,unit,subject:gap.label,inventoryId:product.inventory_id,windows:[]};
      group.windows.push({buy,uses});groups.set(key,group);
    }
    for(const group of groups.values()){
      const {kind,product,pack,unit,subject,inventoryId}=group;
      const segments=[];
      for(const window of group.windows.sort((a,b)=>a.buy.localeCompare(b.buy))){
        for(const use of [...window.uses].sort(useOrder)){
          let missing=Number(use.quantity);
          if(!purchaseAllowed(window.buy,use.date,use.mealType,extraShoppingDays)){unknown.push(subject);continue;}
          for(const s of segments){
            if(missing<=1e-8)break;
            if(s.bought>use.date||s.until<use.date||s.remaining<=0)continue;
            const take=Math.min(missing,s.remaining);s.remaining-=take;missing-=take;
          }
          if(missing<=1e-8)continue;
          const until=deadline(window.buy,kind,{openedOn:['dairy','canned'].includes(kind)?use.date:null,item:{name:subject},product});
          if(!until||until<use.date){unknown.push(subject);continue;}
          const packages=Math.ceil((missing-1e-8)/pack);
          const remainder=packages*pack-missing;
          if(remainder>1e-8)segments.push({bought:window.buy,availableFrom:['dairy','canned'].includes(kind)?use.date:window.buy,until,remaining:remainder,packageCount:packages});
        }
      }
      for(const s of segments){
        if(!(s.remaining>1e-8))continue;
        const target=restTarget({kind,bought:s.bought,availableFrom:s.availableFrom,until:s.until,today,horizon});
        if(target)result.push({source:'purchase-forecast',inventoryId,subject,quantity:roundQty(s.remaining),unit,date:target,until:s.until,bought:s.bought,packageQuantity:pack,productId:product.id||null});
      }
    }
    return {suggestions:result.sort((a,b)=>a.date.localeCompare(b.date)||a.subject.localeCompare(b.subject)),unknown:[...new Set(unknown)]};
  }
  // Project only verified physical fresh lots, using the existing canonical
  // resolver and exact comparable units. Opening a bag does not mean cutting
  // every individual vegetable. An actual cut date, when present, is separate.
  function projectProduceRests({meals=[],inventory=[],lots=[],products=[],today=null,resolveStock=null}={}){
    const from=iso(today)||new Date().toISOString().slice(0,10);
    const uses=plannedUses(meals,from).sort(useOrder);
    const horizon=uses.reduce((m,u)=>u.date>m?u.date:m,from);
    const states=new Map(),suggestions=[],issues=[],byProduct=new Map(products.map(p=>[String(p.id),p]));
    for(const stock of inventory){
      const kind=classify(stock);
      if(stock.is_active===false||!['fruit','vegetable'].includes(kind)||!(Number(stock.quantity)>0))continue;
      const entries=[];
      let ambiguous=false,total=0;
      const activeLots=lots.filter(l=>String(l.inventory_id)===String(stock.id)&&(Number(l.unopened_packages)>0||Number(l.opened_remaining_quantity)>0));
      const frozen=lot=>/\b(tk|tiefkuhl\w*|tiefgefro\w*|gefrier\w*|freezer|frozen)\b/.test(norm([lot.storage_location,byProduct.get(String(lot.product_id))?.variant,byProduct.get(String(lot.product_id))?.product_data?.storage].filter(Boolean).join(' ')));
      if(activeLots.length&&activeLots.every(frozen))continue;
      for(const lot of activeLots){
        if(frozen(lot))continue;
        const pack=quantityIn(lot.package_quantity,lot.package_unit,stock.unit);
        const open=quantityIn(lot.opened_remaining_quantity||0,lot.opened_remaining_unit||lot.package_unit,stock.unit);
        const count=Number(lot.unopened_packages)||0;
        if((count>0&&!(pack>0))||open===null){ambiguous=true;continue;}
        const amount=count*(pack||0)+open;
        const bought=iso(lot.purchased_on),product=byProduct.get(String(lot.product_id))||{};
        const cut=iso(lot.batch_data?.cut_on||lot.batch_data?.first_cut_at||lot.batch_data?.cut_at);
        const calculated=deadline(bought,kind,{mhd:lot.best_before_date,item:stock,product});
        const until=[calculated,iso(lot.batch_data?.planning_fresh_until),cut?shift(cut,2):null].filter(Boolean).sort()[0];
        total+=amount;
        if(!bought||!until){ambiguous=true;continue;}
        entries.push({id:lot.id,bought,until,remaining:amount});
      }
      if(ambiguous||Math.abs(total-Number(stock.quantity))>0.001||!entries.length){
        issues.push(makeIssue('produce-unknown',stock.name,'Frischebestand nicht vollständig chargengenau auswertbar. Restmenge und Zustand vor weiterer Planung prüfen.',false));
        continue;
      }
      states.set(String(stock.id),{stock,kind,entries,uncertain:false});
    }
    for(const use of uses){
      const r=typeof resolveStock==='function'?resolveStock(use):null;
      const rows=r?.stock?[r.stock]:Array.isArray(r?.rows)?r.rows:[];
      const ids=rows.length?rows.map(x=>String(x.id)):use.inventory_id?[String(use.inventory_id)]:[...states.values()].filter(s=>norm(s.stock.name)===norm(use.name)).map(s=>String(s.stock.id));
      const possible=[...new Set(ids)].map(id=>states.get(id)).filter(Boolean);
      let need=Number(use.quantity);
      for(const s of possible)if(quantityIn(need,use.unit,s.stock.unit)===null||quantityIn(1,s.stock.unit,use.unit)===null)s.uncertain=true;
      const candidates=possible.flatMap(s=>s.uncertain?[]:s.entries.map(e=>({s,e}))).sort((a,b)=>a.e.until.localeCompare(b.e.until)||a.e.bought.localeCompare(b.e.bought));
      for(const {s,e} of candidates){
        if(need<=1e-8)break;
        if(e.bought>use.date||e.until<use.date||e.remaining<=0)continue;
        const take=Math.min(e.remaining,quantityIn(need,use.unit,s.stock.unit));
        e.remaining-=take;need=Math.max(0,need-quantityIn(take,s.stock.unit,use.unit));
      }
    }
    for(const s of states.values()){
      if(s.uncertain){issues.push(makeIssue('produce-unknown',s.stock.name,'Stück- und Grammbedarf nicht eindeutig umrechenbar; keine automatische Restzuweisung.',false));continue;}
      for(const e of s.entries){
        if(!(e.remaining>1e-8))continue;
        if(e.until<from){
          issues.push(makeIssue('produce-expired',s.stock.name,roundQty(e.remaining)+' '+s.stock.unit+' außerhalb des Planungsfensters seit '+e.until+'. Nicht ungeprüft verplanen.',false));continue;
        }
        const date=restTarget({kind:s.kind,bought:e.bought,availableFrom:e.bought,until:e.until,today:from,horizon});
        if(date)suggestions.push({source:'actual-produce',inventoryId:s.stock.id,lotId:e.id,subject:s.stock.name,quantity:roundQty(e.remaining),unit:s.stock.unit,date,until:e.until});
      }
    }
    return {suggestions,issues};
  }
  function planIssues({meals=[],inventory=[],lots=[],products=[],today=null,resolveStock=null,extraShoppingDays=[]}={}){
    const from=iso(today)||new Date().toISOString().slice(0,10);
    const uses=plannedUses(meals,from),issues=[],stocks=new Map(inventory.map(i=>[String(i.id),i]));
    const emitted=new Set();
    // V916: A legacy opened remainder is NOT proof the user has failed to
    // review that product. Opening and purchase metadata may exist in notes,
    // prior user decisions, or pre-tracking stock; do not re-open a blanket
    // missing-date warning for every old lot. Future opening transitions are
    // dated at write time. Known MHD / time conflicts remain checked below.
    for(const use of uses){
      const candidates=(use.inventory_id?[stocks.get(String(use.inventory_id))]:(typeof resolveStock==='function'?resolveStock(use)?.rows||[]:[])).filter(row=>row&&Number(row.quantity)>0);
      const stock=candidates[0];
      if(!stock)continue;
      const kind=classify(stock)||classify(use);
      if(!kind||kind==='durable'||kind==='wrap'||restKinds.has(kind))continue;
      const candidateIds=new Set(candidates.map(row=>String(row.id)));
      const relevant=lots.filter(l=>candidateIds.has(String(l.inventory_id))
        &&((Number(l.unopened_packages)>0)||(Number(l.opened_remaining_quantity)>0)));
      if(!relevant.length)continue;
      const eligibility=relevant.map(lot=>{
        const frozen=/tk|tiefkuhl|gefrier|freezer/i.test(String(lot.storage_location||''));
        if(frozen)return {safe:true,known:true};
        const open=lot.batch_data?.opened_at||lot.batch_data?.opened_on||lot.opened_at||null;
        const bought=lot.purchased_on||null;
        const mhd=lot.best_before_date||null;
        const end=deadline(bought,kind,{openedOn:open,mhd});
        if(!end)return {safe:false,known:false};
        return {safe:!afterDeadline(bought,kind,use.date,use.mealType,{openedOn:open,mhd})
          &&(!iso(bought)||purchaseAllowed(bought,use.date,use.mealType,extraShoppingDays)),known:true};
      });
      if(eligibility.some(x=>x.safe)||eligibility.some(x=>!x.known))continue;
      const key=(use.inventory_id||stock.id)+'|'+use.date;
      if(emitted.has(key))continue;
      emitted.add(key);
      const produce=['fruit','vegetable'].includes(kind);
      issues.push(makeIssue('lot',stock.name||use.name,produce
        ?'Am '+use.date+' geplant; vorhandene Frischware liegt außerhalb der Einkaufs-Planungsfrist oder des MHD. Vor Verwendung Zustand prüfen; die Planungsfrist ist kein Verfallsdatum.'
        :'Am '+use.date+' geplant, aber alle datierten vorhandenen Chargen überschreiten Frischefrist/MHD oder wurden erst später gekauft. Charge und Einkauf vor der Zubereitung prüfen.',!produce));
    }
    return [...issues,...projectRestUsage({meals,inventory,lots,products,today,resolveStock}).issues];
  }
  function stockupIssues(row,uses,familyKey,extraShoppingDays=[]){
    const general=row?.general||{};
    if(general.source!=='food-stockup')return [];
    const kind=classify(row);
    // Confirmed shelf-stable staples / frozen reserve are a separate long-term stock policy (#200).
    if(!['fruit','vegetable','dairy','bread','meat','canned'].includes(kind))return [];
    const label=norm(row.label),original=norm(general.label),future=(uses||[]).filter(u=>u.date&&u.date>=(iso(general.needed_by)||'0000-00-00'));
    // Use the canonical grocery identity, not only the formatted display label.
    // The persisted original label is authoritative for exact name matches.
    const keys=typeof familyKey==='function'?[familyKey(general.label),familyKey(row.label)].filter(Boolean):[];
    const comparable=future.filter(use=>{
      const n=norm(use.name);
      if(!n)return false;
      if(n===original||n===label)return true;
      if(typeof familyKey==='function')return keys.includes(familyKey(use.name));
      return label.includes(n)&&n.length>=5||n.includes(label)&&label.length>=5;
    });
    if(comparable.length){
      const purchase=iso(general.needed_by);
      if(purchase&&['fruit','vegetable'].includes(kind)&&!comparable.some(use=>!afterDeadline(purchase,kind,use.date,use.mealType)&&(!use.mealType||purchaseAllowed(purchase,use.date,use.mealType,extraShoppingDays))))
        return [makeIssue('window',row.label,'Geplanter Frischwarenkauf liegt außerhalb des Verbrauchsfensters. Einkauf oder Mahlzeit neu einplanen.',true)];
      return [];
    }
    return [makeIssue('unused',row.label,'Dieser automatische Vorratskauf hat keinen nachgewiesenen zukünftigen Rezeptbedarf. Nicht in den Wagen legen, bis ein passender Verbrauch eingeplant ist.',true)];
  }
  function auditPlan(data){
    const issues=planIssues(data);
    const gaps=Array.isArray(data.gaps)?data.gaps:[];
    for(const gap of gaps)issues.push(...gapIssues(gap,data.products||[],data.extraShoppingDays||[]));
    const from=iso(data.today)||new Date().toISOString().slice(0,10);
    const horizon=plannedUses(data.meals,from).reduce((max,u)=>u.date>max?u.date:max,from);
    const physicalRests=projectProduceRests(data);
    issues.push(...physicalRests.issues);
    const openedRests=projectRestUsage(data).restSuggestions;
    for(const row of [...physicalRests.suggestions,...openedRests])issues.push(makeIssue('rest-date',row.subject,roundQty(row.quantity)+' '+row.unit+' nicht anderweitig verplanter Rest → '+row.date+' (Frist '+row.until+'). Geeignete Mahlzeit einplanen; Bestand nicht vorab abbuchen.',true));
    const restForecast=projectPurchaseRests({gaps,products:data.products||[],today:from,horizon,extraShoppingDays:data.extraShoppingDays||[]});
    for(const row of restForecast.suggestions)issues.push(makeIssue('rest-date',row.subject,roundQty(row.quantity)+' '+row.unit+' prognostizierter Packungsüberschuss → '+row.date+' zur Resteverwertung (Frist '+row.until+'). Regulärer Bedarf ist bereits berücksichtigt. Kaufgröße und Rezept vor Freigabe bestätigen.',true));
    for(const subject of restForecast.unknown)issues.push(makeIssue('rest-unknown',subject,'Packungsüberschuss nicht zuverlässig berechenbar. Kaufgröße bzw. datierten Fehlbedarf prüfen.',false));
    const unique=new Map();
    for(const issue of issues)unique.set([issue.type,issue.subject,issue.message].join('|'),issue);
    return [...unique.values()];
  }
  return Object.freeze({classify,deadline,purchaseAllowed,afterDeadline,gapIssues,
    plannedUses,planIssues,stockupIssues,auditPlan,shift,openLimit,projectRestUsage,restTarget,projectPurchaseRests,projectProduceRests});
});

/* V746 · FOOD STOCK RESOLVER
   Gemeinsame Vorratsauflösung für FOOD und SHOPPING.
   Trennt semantisch austauschbare family_name-Gruppen von reinen Katalog-Hierarchien.
*/
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.__modFoodStockResolverV746=api;
})(typeof window!=='undefined'?window:globalThis,function(){
  'use strict';

  const VERSION='V956';
  const FRESH=new Set(['frisch','frische','frischer','frisches','bio']);
  const FROZEN=new Set(['tk','tiefkühl','tiefgekühlt','tiefgefroren','gefroren']);

  const text=value=>String(value??'')
    .trim()
    .toLocaleLowerCase('de-DE')
    .replace(/[·_]+/g,' ')
    .replace(/\s+/g,' ');

  const ingredientKey=value=>text(value)
    .replace(/[–—-]+/g,' ')
    .replace(/\s+/g,' ')
    .trim();

  const unique=values=>[...new Set(values.filter(Boolean))];

  function familyForms(value){
    const raw=String(value??'').trim();
    if(!raw)return [];
    const rawText=text(raw);
    const joined=text(raw.replace(/\s*[/|]\s*/g,' '));
    const parts=raw.split(/\s*[/|]\s*/).map(text).filter(Boolean);
    return unique([rawText,joined,...parts]);
  }

  function qualifierMode(value){
    const tokens=text(value).split(/\s+/).filter(Boolean);
    if(tokens.some(token=>FROZEN.has(token)))return 'frozen';
    if(tokens.some(token=>FRESH.has(token)))return 'fresh';
    return 'generic';
  }

  function qualifierOnly(value){
    const tokens=text(value).split(/\s+/).filter(Boolean);
    return tokens.length>0&&tokens.every(token=>FRESH.has(token)||FROZEN.has(token));
  }

  function familyNeedMatch(name,familyName){
    const spinach=ingredientKey(name).replace(/[,()]/g,' ').replace(/\s+/g,' ').trim();
    if(['spinat','blattspinat'].includes(text(familyName))){
      if(/^(?:tk |tiefgekühlt )?(?:blattspinat|spinat)(?: tk| tiefgekühlt| tiefkühl| gefroren| tiefgefroren)?$/.test(spinach)&&/(?:^| )(?:tk|tiefgekühlt|tiefkühl|gefroren|tiefgefroren)(?: |$)/.test(spinach))return {matched:true,mode:'frozen',alias:text(familyName)};
      if(/^(?:frisch )?(?:blattspinat|spinat)(?: frisch)?$/.test(spinach)&&/\bfrisch\b/.test(spinach))return {matched:true,mode:'fresh',alias:text(familyName)};
    }
    if(text(familyName)==='mango'&&/^(?:mango frisch|mango essbar)$/.test(spinach))return {matched:true,mode:'fresh',alias:'mango'};
    const needs=familyForms(name);
    const families=familyForms(familyName);
    if(!needs.length||!families.length)return null;

    for(const need of needs){
      for(const family of families){
        if(need===family)return {matched:true,mode:'generic',alias:family};
        // ESN Isoclear flavours are interchangeable for protein-shake
        // availability. Keep each flavour's own nutrition and lot metadata.
        if(family==='esn isoclear whey protein isolate'
           && need.startsWith(family+' '))
          return {matched:true,mode:'generic',alias:family};
      }
    }

    for(const need of needs){
      for(const family of families){
        const prefix=need.startsWith(family+' ')?need.slice(family.length).trim():'';
        const suffix=need.endsWith(' '+family)?need.slice(0,need.length-family.length).trim():'';
        const remainder=prefix||suffix;
        if(!remainder||!qualifierOnly(remainder))continue;
        return {matched:true,mode:qualifierMode(remainder),alias:family};
      }
    }
    return null;
  }

  function rowMode(item){
    const value=text([
      item?.name,
      item?.variant_label,
      item?.catalog_variant_label,
      item?.catalog_group_label
    ].filter(Boolean).join(' '));
    if(/(?:^|\s)(?:tk|tiefkühl|tiefgekühlt|tiefgefroren|gefroren)(?:\s|$)/.test(value))return 'frozen';
    if(/(?:^|\s)(?:frisch|frische|frischer|frisches)(?:\s|$)/.test(value))return 'fresh';
    return 'neutral';
  }

  function quantityInUnit(stock,targetUnit){
    if(!stock)return {available:0,unitMismatch:false,converted:false};
    const quantity=Math.max(0,Number(stock.quantity)||0);
    const source=String(stock.unit||'').trim();
    const target=String(targetUnit||'').trim();
    if(!target||source===target)return {available:quantity,unitMismatch:false,converted:false};
    if(source==='kg'&&target==='g')return {available:quantity*1000,unitMismatch:false,converted:true};
    if(source==='g'&&target==='kg')return {available:quantity/1000,unitMismatch:false,converted:true};
    if(source==='l'&&target==='ml')return {available:quantity*1000,unitMismatch:false,converted:true};
    // Shopping-only mass equivalence: a counted sample of 8 dry lasagne sheets weighs 139 g.
    // This is NOT used for nutrition or actual recipe consumption.
    if(source==='Stück'&&target==='g'&&/lasagneplatten/i.test(String(stock.name||''))){
      const sample=String(stock.note||'').match(/8\s+(?:gezaehlte|gezählte)?\s*(?:Platten|Lasagneplatten)[^\n]{0,120}?139\s*g/i)
        || String(stock.note||'').match(/8\s+Platten\s*\/\s*139\s*g/i);
      if(sample)return {available:quantity*(139/8),unitMismatch:false,converted:true};
    }
    if(source==='ml'&&target==='l')return {available:quantity/1000,unitMismatch:false,converted:true};
    if(source==='Stück'&&target==='g'&&text(stock.name).startsWith('knusperbrot')){
      const m=String(stock.quantity_label||'').match(/(\d+(?:[.,]\d+)?)\s*g\s*[·/]\s*(\d+)\s*Stück/i);
      if(m&&Number(m[2])>0)return {available:quantity*Number(m[1].replace(',','.'))/Number(m[2]),unitMismatch:false,converted:true};
    }
    if(target==='g'&&/^(Päckchen|Packung)$/i.test(source)){
      const match=String(stock.note||'').match(/([0-9]+(?:[.,][0-9]+)?)\s*g\s+pro\s+(?:Päckchen|Packung)/i);
      if(match){
        const grams=Number(match[1].replace(',','.'));
        if(Number.isFinite(grams)&&grams>0)return {available:quantity*grams,unitMismatch:false,converted:true};
      }
    }
    return {available:0,unitMismatch:true,converted:false};
  }

  function sumRows(rows,targetUnit,mode='generic'){
    let matches=(rows||[]).filter(row=>row?.is_active!==false);
    if(mode==='fresh'){
      const explicit=matches.filter(row=>rowMode(row)==='fresh');
      matches=explicit.length?explicit:matches.filter(row=>rowMode(row)!=='frozen');
    }else if(mode==='frozen'){
      matches=matches.filter(row=>rowMode(row)==='frozen');
    }
    let available=0;
    let compatible=0;
    let converted=false;
    for(const row of matches){
      const info=quantityInUnit(row,targetUnit);
      if(info.unitMismatch)continue;
      available+=Math.max(0,info.available||0);
      compatible++;
      converted=converted||info.converted;
    }
    return {
      available,
      converted,
      unitMismatch:matches.length>0&&compatible===0,
      rows:matches
    };
  }

  function familyRows(familyName,inventoryRows,targetUnit,mode='generic'){
    const familyKey=text(familyName);
    // V747: Cooking onions may use genuine fresh and TK stock in priority
    // order. A specifically fresh request keeps the frozen stock excluded.
    const onionCookingFallback=familyKey==='zwiebel'&&mode==='generic';
    const matches=(inventoryRows||[]).filter(row=>
      row?.is_active!==false&&row?.family_name&&(
        text(row.family_name)===familyKey
        ||(onionCookingFallback&&text(row.family_name)==='zwiebeln tk')
      )
    );
    return {
      ...sumRows(matches,targetUnit,mode),
      family:true,
      familyName,
      familyMode:mode,
      stock:null,
      resolution:'family'
    };
  }

  function exactRow(row,targetUnit,resolution='exact'){
    const info=quantityInUnit(row,targetUnit);
    return {
      ...info,
      family:false,
      rows:row?[row]:[],
      stock:row||null,
      resolution
    };
  }

  function semanticFamily(name,inventoryRows,targetUnit){
    const families=new Map();
    for(const row of inventoryRows||[]){
      if(row?.is_active===false||!row?.family_name)continue;
      const key=text(row.family_name);
      if(!families.has(key))families.set(key,row.family_name);
    }
    for(const familyName of families.values()){
      const match=familyNeedMatch(name,familyName);
      if(match)return familyRows(familyName,inventoryRows,targetUnit,match.mode);
    }
    return null;
  }

  function aliasRow(name,inventoryRows,inventoryAliases,targetUnit){
    const need=text(name);
    if(!need)return null;
    const byId=new Map((inventoryRows||[]).filter(row=>row?.is_active!==false).map(row=>[String(row.id),row]));
    const matches=unique((inventoryAliases||[])
      .filter(alias=>text(alias?.alias)===need)
      .map(alias=>String(alias.inventory_id||'')))
      .map(id=>byId.get(id))
      .filter(Boolean);
    if(matches.length!==1)return null;
    const row=matches[0];
    if(row.family_name){
      const familyMatch=familyNeedMatch(name,row.family_name);
      if(familyMatch)return familyRows(row.family_name,inventoryRows,targetUnit,familyMatch.mode);
    }
    return exactRow(row,targetUnit,'alias');
  }

  function catalogForms(row){
    const family=text(row?.catalog_family_name);
    const group=text(row?.catalog_group_label);
    const variant=text(row?.catalog_variant_label);
    return unique([
      [family,group,variant].filter(Boolean).join(' '),
      [family,variant].filter(Boolean).join(' '),
      [group,variant].filter(Boolean).join(' '),
      [variant,group,family].filter(Boolean).join(' ')
    ]);
  }

  function catalogRow(name,inventoryRows,targetUnit){
    const need=ingredientKey(name);
    if(!need)return null;
    const matches=(inventoryRows||[]).filter(row=>
      row?.is_active!==false&&catalogForms(row).some(form=>ingredientKey(form)===need)
    );
    if(matches.length!==1)return null;
    return exactRow(matches[0],targetUnit,'catalog');
  }

  // Same narrow explicit-variant contract as the database write trigger.
  // Do not turn a general MHD-based choice into an arbitrary fixed SKU.
  function explicitVariantStockName(item={}){
    const name=String(item.name||'').trim().toLocaleLowerCase('de-DE');
    const evidence=[item.name,item.label].filter(Boolean).join(' ');
    if(['wraps','tortilla wraps vollkorn','tortilla-wraps vollkorn','wraps, vollkorn','karotten-wraps · edeka herzstücke','rote-bete-wraps · edeka herzstücke','wraps, karotte','wraps, rote bete'].includes(name)){
      if(/nach MHD|Sorte aus Vorrat/i.test(evidence))return null;
      if(/vollkorn/i.test(evidence))return 'Tortilla Wraps Vollkorn';
      if(/karotten|wraps, karotte/i.test(evidence))return 'Karotten-Wraps · EDEKA Herzstücke';
      if(/rote.bete/i.test(evidence))return 'Rote-Bete-Wraps · EDEKA Herzstücke';
    }
    if(['mais','mais dose','mais, konserve','sonnenmais konserve'].includes(name)&&/konserve|dose/i.test(evidence))return 'Sonnenmais Konserve';
    if(['champignons','champignons braun','champignons, braun, frisch','champignons, braun'].includes(name)&&/braun/i.test(evidence))return 'Champignons braun';
    if(['chio dip salsa','chio dip mild salsa','chio dip hot salsa','salsa mild','salsa scharf','salsa, mild','salsa, scharf'].includes(name)){
      if(/mild/i.test(evidence))return 'Chio Dip Mild Salsa';
      if(/scharf|hot/i.test(evidence))return 'Chio Dip Hot Salsa';
    }
    if(['feta / hirtenkäse','feta / hirtenkäse leicht','hirtenkäse','hirtenkäse leicht','hirtenkäse, leicht','hirtenkäse normal','hirtenkäse, normal'].includes(name)){
      if(/leicht|light|fettreduziert|27 %/i.test(evidence))return 'Hirtenkäse';
      if(/normal|45 %/i.test(evidence))return 'Hirtenkäse normal';
    }
    if(['schnittkäse','käseaufschnitt leicht','schnittkäse, fettreduziert'].includes(name)&&/leicht|fettreduziert/i.test(evidence))return 'Käseaufschnitt leicht';
    return null;
  }

  // A product family's name alone is not proof of variant compatibility.
  // Match only the evidenced natural tofu and onion storage forms; keep
  // smoked/marinated tofu, spring onions and raw/frozen variants separate.
  function confirmedVariant(name,rows,unit,label=''){
    const n=ingredientKey(name).replace(/[,()]/g,' ').replace(/\s+/g,' ').trim();
    const evidence=row=>ingredientKey([row.name,row.variant_label,row.catalog_variant_label].filter(Boolean).join(' ')).replace(/[,()]/g,' ');
    if(/^tofu natur$/.test(n)){
      const matches=rows.filter(row=>text(row.family_name)==='tofu'||text(row.catalog_family_name)==='tofu'||text(row.family_name)==='tofu natur')
        .filter(row=>/\b(?:tofu natur|natur tofu)\b/.test(evidence(row))&&!/geräuchert|räucher|mariniert|seidentofu|kichererbsen/.test(evidence(row)));
      return {...sumRows(matches,unit),family:true,familyName:'Tofu natur',familyMode:'generic',stock:null,resolution:'confirmed-variant'};
    }
    const onion=/^(?:(tk|tiefgekühlt|tiefgefroren|gefroren|frisch|roh) )?(?:(rote|gelbe) )?(?:zwiebel|zwiebeln|speisezwiebel|speisezwiebeln)(?: (frisch|roh|tk|tiefkühl|tiefgekühlt|tiefgefroren|gefroren|tk gewürfelt))?$/.exec(n);
    if(onion){
      const qualifiers=[onion[1],onion[3]].filter(Boolean).join(' ');
      const labelKey=ingredientKey(label).replace(/[,()]/g,' ');
      const frozen=/(?:^|\s)(?:tk|tiefkühl|tiefgekühlt|tiefgefroren|gefroren)(?:\s|$)/;
      const fresh=/(?:^|\s)(?:frisch|roh)(?:\s|$)/;
      const mode=frozen.test(qualifiers)?'frozen':fresh.test(qualifiers)||onion[2]?'fresh':frozen.test(labelKey)?'frozen':fresh.test(labelKey)?'fresh':'generic';
      const matches=rows.filter(row=>/^(?:zwiebel|zwiebeln)(?: tk(?: gewürfelt)?)?$/.test(text(row.family_name))||/^(?:zwiebel|zwiebeln)$/.test(text(row.catalog_family_name)))
        .filter(row=>!/(?:lauchzwiebel|frühlingszwiebel|fruehlingszwiebel|zwiebelpulver|röstzwiebel|roestzwiebel|silberzwiebel|zwiebelmett|schalott|zwiebelgranulat|zwiebelpaste|zwiebelsauce)/.test(evidence(row)));
      const eligible=matches.filter(row=>mode==='fresh'?rowMode(row)!=='frozen':mode==='frozen'?rowMode(row)==='frozen':true)
        .filter(row=>!onion[2]||(onion[2]==='rote'?/(?:\brot\b|\brote\b|\broten\b)/.test(evidence(row)):/(?:\bgelb\b|\bgelbe\b|\bgelben\b)/.test(evidence(row))));
      // Piece-count stock is never treated as grams without a measured allocation.
      const totals=sumRows(eligible,unit);
      const unconverted=eligible.some(row=>Number(row.quantity)>0&&quantityInUnit(row,unit).unitMismatch);
      return {...totals,unitMismatch:totals.unitMismatch||(totals.available<=0&&unconverted),family:true,familyName:mode==='frozen'?'Zwiebeln TK':mode==='fresh'?'Zwiebeln frisch':'Zwiebel',onionColor:onion[2]||null,familyMode:mode,stock:null,resolution:'confirmed-variant'};
    }
    return null;
  }

  function resolve({item={},inventoryRows=[],inventoryAliases=[]}={}){
    const rows=(inventoryRows||[]).filter(row=>row?.is_active!==false);
    const name=String(item?.name||item?.label||'').trim();
    const unit=String(item?.unit||'').trim();
    const byId=new Map(rows.map(row=>[String(row.id),row]));

    if(item?.explicit_stock_selection===true&&item.inventory_id){
      return exactRow(byId.get(String(item.inventory_id))||null,unit,'explicit-stock-selection');
    }
    const explicit=explicitVariantStockName(item);
    if(explicit){
      const candidates=rows.filter(row=>text(row.name)===text(explicit));
      const pinned=candidates.find(row=>String(row.id)===String(item.inventory_id));
      const compatible=candidates.filter(row=>!quantityInUnit(row,unit).unitMismatch);
      return exactRow(pinned||(compatible.length===1?compatible[0]:null),unit,pinned?'inventory_id':'explicit-variant');
    }
    const eggNeed=ingredientKey(name);
    if(/^(ei|eier)(\s|$)/.test(eggNeed)&&/\bgröße\s*m\b/.test(eggNeed)){
      const matches=rows.filter(row=>text(row.name)==='eier'
        &&/größe\s*m/.test(text(row.catalog_variant_label||row.variant_label||'')));
      if(matches.length===1)return exactRow(matches[0],unit,'egg-size-m');
    }
    if(!item?.inventory_id&&ingredientKey(name)==='knusperbrot'){
      const matches=rows.filter(row=>text(row.catalog_family_name)==='knusperbrot');
      if(matches.length===1)return exactRow(matches[0],unit,'crispbread-package');
    }

    const variant=confirmedVariant(name,rows,unit,item.label);
    // Explicit IDs remain authoritative, but generic family links may point
    // to an empty former variant. Never let them suppress compatible stock.
    if(variant?.familyName?.startsWith('Zwiebel'))return variant;
    if(item?.inventory_id){
      const row=byId.get(String(item.inventory_id))||null;
      if(row?.family_name){
        const match=familyNeedMatch(name,row.family_name);
        if(match)return familyRows(row.family_name,rows,unit,match.mode);
      }
      return exactRow(row,unit,'inventory_id');
    }

    if(variant)return variant;
    const family=semanticFamily(name,rows,unit);
    if(family)return family;

    const exact=rows.filter(row=>ingredientKey(row?.name)===ingredientKey(name));
    if(exact.length===1){
      const row=exact[0];
      if(row.family_name){
        const match=familyNeedMatch(name,row.family_name);
        if(match)return familyRows(row.family_name,rows,unit,match.mode);
      }
      return exactRow(row,unit,'exact');
    }

    const alias=aliasRow(name,rows,inventoryAliases,unit);
    if(alias)return alias;

    const catalog=catalogRow(name,rows,unit);
    if(catalog)return catalog;

    return {
      available:0,converted:false,unitMismatch:false,family:false,
      familyName:null,familyMode:'generic',rows:[],stock:null,resolution:'none'
    };
  }

  // Presence-only recipes never convert an unknown weight into zero stock.
  // Only an explicitly confirmed existing unweighed item is known present.
  function presenceStatus(info){
    const rows=info?.stock?[info.stock]:(info?.rows||[]);
    if(Number(info?.available)>0||rows.some(row=>Number(row.quantity)>0))return 'present';
    if(rows.some(row=>row.quantity===null&&row.pending_weighing===true&&/Nutzer bestätigt[^.\n]{0,100}\bvorhanden\b/i.test(String(row.note||''))))return 'present';
    return rows.some(row=>row.quantity===null||row.pending_weighing===true)?'unknown':'missing';
  }
  return {
    version:VERSION,
    resolve,
    presenceStatus,
    familyNeedMatch,
    familyForms,
    quantityInUnit,
    explicitVariantStockName,
    rowMode
  };
});

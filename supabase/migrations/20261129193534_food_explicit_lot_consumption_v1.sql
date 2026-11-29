CREATE OR REPLACE FUNCTION public.consume_food_inventory_exact_lot_v1(p_inventory_id uuid, p_quantity numeric, p_unit text, p_lot_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user uuid:=auth.uid();
  v_remaining numeric:=p_quantity;
  v_take numeric;
  v_full integer;
  v_available integer;
  v_lot record;
  v_inventory_total numeric:=0;
  v_tracked_total numeric:=0;
  v_untracked_available numeric:=0;
  v_untracked_consumed numeric:=0;
  v_inventory_name text:='';
  v_meat_oldest boolean:=false;
begin
  if v_user is null then raise exception 'Nicht angemeldet'; end if;
  if p_lot_id is null or p_quantity is null or p_quantity<=0 or p_quantity::text in ('NaN','Infinity','-Infinity') then raise exception 'Ungültige chargengenaue Menge'; end if;
  if p_quantity is null or p_quantity<=0 then
    if v_remaining>0.000001 and exists(select 1 from public.food_freezer_portions f where f.user_id=v_user and f.inventory_id=p_inventory_id and f.frozen_lot_id is not null and f.meal_ingredient_id is not null and f.status in ('frozen','thawing','thawed')) then raise exception 'Nicht genug freier Vorrat: andere Mahlzeit hat eine Portion reserviert';end if;
  return jsonb_build_object('tracked_consumed',0,'untracked_consumed',0);
  end if;

  select coalesce(quantity,0),coalesce(name,'')
    into v_inventory_total,v_inventory_name
  from public.food_inventory
  where id=p_inventory_id
    and user_id=v_user
    and is_active=true;

  v_meat_oldest:=lower(v_inventory_name) ~ '(hähnchen|huhn|hackfleisch|(^|[[:space:]])hack([[:space:]]|$)|rind|schwein|pute|fleisch)';

  select coalesce(sum(
      case
        when lower(coalesce(package_unit,''))=lower(coalesce(p_unit,''))
          then coalesce(unopened_packages,0)*coalesce(package_quantity,0)
        else 0
      end
      +
      case
        when lower(coalesce(opened_remaining_unit,''))=lower(coalesce(p_unit,''))
          then coalesce(opened_remaining_quantity,0)
        else 0
      end
    ),0)
    into v_tracked_total
  from public.food_inventory_lots
  where user_id=v_user
    and inventory_id=p_inventory_id;

  -- Legacy / noch nicht chargengenau erfasster Bestand gilt als älter
  -- als später sauber erfasste Einkäufe und wird deshalb zuerst verbraucht.
  v_untracked_available:=0; -- A selected physical lot never consumes untracked stock.
  v_untracked_consumed:=least(v_remaining,v_untracked_available);
  v_remaining:=v_remaining-v_untracked_consumed;

  for v_lot in
    select *
    from public.food_inventory_lots
    where user_id=v_user
      and inventory_id=p_inventory_id
      and id=p_lot_id
      and (
        (
          coalesce(opened_remaining_quantity,0)>0
          and lower(coalesce(opened_remaining_unit,''))=lower(coalesce(p_unit,''))
        )
        or (
          coalesce(unopened_packages,0)>0
          and coalesce(package_quantity,0)>0
          and lower(coalesce(package_unit,''))=lower(coalesce(p_unit,''))
        )
      )
      and not exists(select 1 from public.food_freezer_portions f where f.frozen_lot_id=food_inventory_lots.id and f.meal_ingredient_id is not null and f.status in ('frozen','thawing','thawed'))
    order by
      -- Respect frozen portion explicitly reserved for a different meal.
      case when lower(coalesce(storage_location,'')) ~ '(gefrier|tiefkühl|freezer|frozen)'
             and exists (
                select 1 from public.food_freezer_portions f
                where f.user_id=v_user and f.frozen_lot_id=food_inventory_lots.id
                  and f.status='frozen' and f.meal_ingredient_id is not null
             ) then 1 else 0 end,
      -- Meat always follows actual older purchase lots first; the original
      -- printed expiry date is not a valid comparison for frozen meat.
      case when v_meat_oldest
        then coalesce(purchased_on,created_at::date) end nulls last,
      -- For other foods finish an already opened pack before opening another.
      case when not v_meat_oldest
        then case when coalesce(opened_remaining_quantity,0)>0 then 0 else 1 end end,
      -- Expiry matters only for nonfrozen packs; freezer stock retains its
      -- original label for reference but is not made urgently due by it.
      case when not v_meat_oldest
         and lower(coalesce(storage_location,'')) !~ '(gefrier|tiefkühl|freezer|frozen)'
        then best_before_date end nulls last,
      case when not v_meat_oldest then purchased_on end nulls last,
      created_at,id
    for update
  loop
    exit when v_remaining<=0;

    if coalesce(v_lot.opened_remaining_quantity,0)>0
       and lower(coalesce(v_lot.opened_remaining_unit,''))=lower(coalesce(p_unit,'')) then
      v_take:=least(v_remaining,v_lot.opened_remaining_quantity);

      if v_lot.opened_remaining_quantity-v_take<=0
         and coalesce(v_lot.unopened_packages,0)<=0 then
        UPDATE public.food_inventory_lots
          SET unopened_packages=0,
              opened_packages=0,
              opened_remaining_quantity=NULL,
              opened_remaining_unit=NULL,
              updated_at=now()
          WHERE id=v_lot.id;
      else
        update public.food_inventory_lots
        set opened_remaining_quantity=case
              when opened_remaining_quantity-v_take<=0 then null
              else opened_remaining_quantity-v_take
            end,
            opened_remaining_unit=case
              when opened_remaining_quantity-v_take<=0 then null
              else opened_remaining_unit
            end,
            opened_packages=case
              when opened_remaining_quantity-v_take<=0 then 0
              else greatest(opened_packages,1)
            end,
            updated_at=now()
        where id=v_lot.id;
      end if;

      v_remaining:=v_remaining-v_take;
      if v_remaining<=0 then continue; end if;

      v_lot.opened_remaining_quantity:=greatest(v_lot.opened_remaining_quantity-v_take,0);
      if coalesce(v_lot.unopened_packages,0)<=0 then continue; end if;
    end if;

    v_available:=coalesce(v_lot.unopened_packages,0);
    if v_available<=0 or coalesce(v_lot.package_quantity,0)<=0 then
      continue;
    end if;

    v_full:=least(v_available,floor(v_remaining/v_lot.package_quantity)::integer);

    if v_full>0 then
      if v_full>=v_available
         and coalesce(v_lot.opened_packages,0)<=0
         and coalesce(v_lot.opened_remaining_quantity,0)<=0 then
        UPDATE public.food_inventory_lots
          SET unopened_packages=0,
              opened_packages=0,
              opened_remaining_quantity=NULL,
              opened_remaining_unit=NULL,
              updated_at=now()
          WHERE id=v_lot.id;
      else
        update public.food_inventory_lots
        set unopened_packages=unopened_packages-v_full,
            updated_at=now()
        where id=v_lot.id;
      end if;

      v_remaining:=v_remaining-(v_full*v_lot.package_quantity);
      v_available:=v_available-v_full;
    end if;

    if v_remaining>0 and v_available>0 then
      v_take:=least(v_remaining,v_lot.package_quantity);

      if v_take>=v_lot.package_quantity then
        if v_available<=1
           and coalesce(v_lot.opened_packages,0)<=0
           and coalesce(v_lot.opened_remaining_quantity,0)<=0 then
          UPDATE public.food_inventory_lots
          SET unopened_packages=0,
              opened_packages=0,
              opened_remaining_quantity=NULL,
              opened_remaining_unit=NULL,
              updated_at=now()
          WHERE id=v_lot.id;
        else
          update public.food_inventory_lots
          set unopened_packages=unopened_packages-1,
              updated_at=now()
          where id=v_lot.id;
        end if;
      else
        update public.food_inventory_lots
        set unopened_packages=unopened_packages-1,
            opened_packages=1,
            opened_remaining_quantity=v_lot.package_quantity-v_take,
            opened_remaining_unit=p_unit,
            updated_at=now()
        where id=v_lot.id;
      end if;

      v_remaining:=v_remaining-v_take;
    end if;
  end loop;

  if v_remaining>0.000001 and exists(select 1 from public.food_freezer_portions f where f.user_id=v_user and f.inventory_id=p_inventory_id and f.frozen_lot_id is not null and f.meal_ingredient_id is not null and f.status in ('frozen','thawing','thawed')) then raise exception 'Nicht genug freier Vorrat: andere Mahlzeit hat eine Portion reserviert';end if;
  if v_remaining>0.000001 then raise exception 'Ausgewählte Charge hat nicht genug verfügbaren Bestand'; end if;
  return jsonb_build_object(
    'tracked_consumed',greatest(p_quantity-v_untracked_consumed-greatest(v_remaining,0),0),
    'untracked_consumed',v_untracked_consumed+greatest(v_remaining,0)
  );
end;
$function$;
CREATE OR REPLACE FUNCTION public.consume_food_inventory_exact_lot_for_meal_v1(p_inventory_id uuid, p_quantity numeric, p_unit text, p_ingredient_id uuid, p_lot_id uuid, p_product_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE x record; pending numeric:=p_quantity; remainder numeric; extra jsonb:='{}'::jsonb;
  v_owner uuid:=auth.uid(); v_meal_id uuid; v_before jsonb:='[]'::jsonb;
  v_sources jsonb:='[]'::jsonb; v_tracked numeric:=0; v_result jsonb;
  v_unit text:=lower(btrim(coalesce(p_unit,''))); v_expected numeric;
  v_capture boolean:=false; v_reserved numeric:=0;

BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Nicht angemeldet';END IF;
 IF p_lot_id IS NULL OR p_ingredient_id IS NULL OR p_quantity IS NULL OR p_quantity<=0 OR p_quantity::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'Ungültige Chargenzuordnung'; END IF;
 PERFORM 1 FROM public.food_inventory WHERE id=p_inventory_id AND user_id=v_owner AND is_active FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Vorratsquelle nicht gefunden'; END IF;
 PERFORM 1 FROM public.food_inventory_lots WHERE id=p_lot_id AND inventory_id=p_inventory_id AND user_id=v_owner AND (p_product_id IS NULL OR product_id=p_product_id) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ausgewählte Charge oder Produktzuordnung nicht mehr vorhanden'; END IF;
 
  IF p_ingredient_id IS NOT NULL AND p_quantity>0 AND v_unit<>'' THEN
    SELECT i.meal_id INTO v_meal_id FROM public.food_meal_ingredients i
      JOIN public.food_meals m ON m.id=i.meal_id AND m.user_id=i.user_id
      WHERE i.id=p_ingredient_id AND i.user_id=v_owner
      AND m.status='planned' AND m.inventory_booked_at IS NULL;
    v_capture:=FOUND;
    IF NOT v_capture THEN RAISE EXCEPTION 'Nur ungebaute geplante Mahlzeiten können chargengenau gebucht werden'; END IF;
  END IF;
  IF v_capture THEN
    -- The existing completion routine holds the inventory lock. Use the
    -- same lock before inspecting lots; no FIFO or freezer rules changed.
    PERFORM 1 FROM public.food_inventory WHERE id=p_inventory_id AND user_id=v_owner FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Vorratsquelle nicht gefunden'; END IF;
    PERFORM l.id FROM public.food_inventory_lots l
      WHERE l.inventory_id=p_inventory_id AND l.user_id=v_owner ORDER BY l.id FOR UPDATE;
    SELECT coalesce(jsonb_agg(jsonb_build_object(
       'lot_id',l.id,'product_id',l.product_id,
       'quantity',case when lower(coalesce(l.package_unit,''))=v_unit then coalesce(l.unopened_packages,0)*coalesce(l.package_quantity,0) else 0 end
         +case when lower(coalesce(l.opened_remaining_unit,''))=v_unit then coalesce(l.opened_remaining_quantity,0) else 0 end,
       'nutrition_per_100',case when measured.ok then r.nutrition_per_100 else p.nutrition_per_100 end,
       'nutrition_reference_only',case when measured.ok then 'true'::jsonb else coalesce(p.product_data->'nutrition_reference_only','false'::jsonb) end,
       'nutrition_reference_pending_edible_weight',case when measured.ok then 'false'::jsonb else coalesce(p.product_data->'nutrition_reference_pending_edible_weight','false'::jsonb) end,
       'nutrition_reference_source',case when measured.ok then r.source_name else p.product_data->>'nutrition_source' end,
       'nutrition_reference_url',case when measured.ok then r.source_url else p.product_data->>'nutrition_source_url' end,
       'derived_from_lot_id',case when measured.ok then l.batch_data->>'derived_from_lot_id' else null end,
       'product_name',p.product_name,'brand',p.brand,
       'package_unit',p.package_unit,
       'gross_weight_per_piece_g',case when v_unit='stück' AND l.package_unit='Stück' AND l.package_quantity=1
        AND l.unopened_packages+coalesce(l.opened_remaining_quantity,0)=1
        AND l.batch_data->>'weight_kind' IN ('gross_including_peel','gross_including_peel_stone','gross_including_core')
        AND coalesce(l.batch_data->>'reported_weight_gross_g','') ~ '^[0-9]+([.][0-9]+)?$'
        AND p.product_data->>'nutrition_weight_basis'='gross_conservative'
        THEN (l.batch_data->>'reported_weight_gross_g')::numeric ELSE NULL END,
       'nutrition_weight_basis',p.product_data->>'nutrition_weight_basis',
       'product_variant',p.variant,
       'lot_purchased_on',l.purchased_on
      ) ORDER BY l.id),'[]'::jsonb) INTO v_before
      FROM public.food_inventory_lots l
      LEFT JOIN public.shopping_products p ON p.id=l.product_id AND p.user_id=v_owner
      LEFT JOIN public.food_standard_nutrition_references r ON r.family_key=p.product_data->>'nutrition_reference_family_key'
       AND lower(r.eligible_product_name)=lower(p.product_name)
      CROSS JOIN LATERAL (SELECT coalesce(v_unit='g' AND lower(l.package_unit)='g' AND l.batch_data->>'weight_kind'='measured_edible'
       AND l.batch_data->>'derived_from_lot_id' IS NOT NULL AND r.nutrition_per_100 IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.food_inventory_lots origin WHERE origin.id::text=l.batch_data->>'derived_from_lot_id' AND origin.user_id=v_owner AND origin.product_id=l.product_id AND origin.batch_data->>'converted_edible_lot_id'=l.id::text),false) AS ok) measured
      WHERE l.inventory_id=p_inventory_id AND l.user_id=v_owner;
  END IF;
  IF EXISTS(SELECT 1 FROM public.food_freezer_portions f WHERE f.user_id=v_owner AND f.frozen_lot_id=p_lot_id AND f.meal_ingredient_id IS NOT NULL AND f.status IN ('frozen','thawing','thawed')) THEN
    IF (SELECT count(*) FROM public.food_freezer_portions f WHERE f.user_id=v_owner AND f.inventory_id=p_inventory_id AND f.meal_ingredient_id=p_ingredient_id AND f.status IN ('frozen','thawing','thawed'))=1
       AND EXISTS(SELECT 1 FROM public.food_freezer_portions f WHERE f.user_id=v_owner AND f.frozen_lot_id=p_lot_id AND f.meal_ingredient_id=p_ingredient_id AND f.quantity=p_quantity AND f.unit=p_unit AND f.status IN ('thawing','thawed')) THEN
      RETURN public.consume_food_inventory_lots_for_meal(p_inventory_id,p_quantity,p_unit,p_ingredient_id);
    ELSE RAISE EXCEPTION 'Ausgewählte TK-Charge ist noch eingefroren oder anderweitig reserviert'; END IF;
  END IF;
  v_result:=public.consume_food_inventory_exact_lot_v1(p_inventory_id,p_quantity,p_unit,p_lot_id);
  IF NOT v_capture THEN RAISE EXCEPTION 'Mahlzeit nicht mehr für Buchung offen'; END IF;
  IF v_capture THEN
    WITH previous AS (
      SELECT b.value AS item,(b.value->>'quantity')::numeric AS before_qty
      FROM jsonb_array_elements(v_before) b
    ), diffs AS (
      SELECT b.item,b.before_qty-coalesce(
        case when lower(coalesce(l.package_unit,''))=v_unit then coalesce(l.unopened_packages,0)*coalesce(l.package_quantity,0) else 0 end+
        case when lower(coalesce(l.opened_remaining_unit,''))=v_unit then coalesce(l.opened_remaining_quantity,0) else 0 end,0) AS used
      FROM previous b LEFT JOIN public.food_inventory_lots l
        ON l.id::text=b.item->>'lot_id' AND l.user_id=v_owner AND l.inventory_id=p_inventory_id
    )
    SELECT coalesce(sum(used),0),coalesce(jsonb_agg(
      (item-'quantity')||jsonb_build_object('quantity',used,'unit',p_unit,
       'resolution',case when item->>'product_id' is null or item->>'product_name' is null then 'missing_product'
        when item->'nutrition_per_100' is null or item->'nutrition_per_100' in ('null'::jsonb,'{}'::jsonb) then 'missing_nutrition'
        when item->'nutrition_reference_pending_edible_weight'='true'::jsonb then 'edible_weight_required'
        else 'profile_captured' end)
      ORDER BY item->>'lot_id'),'[]'::jsonb)
    INTO v_tracked,v_sources FROM diffs WHERE used>0;
    IF v_tracked>p_quantity+0.000001 THEN
      -- Do not change legacy booking behaviour; explicitly identify a
      -- discrepancy rather than report a verified nutrition assignment.
      v_sources:=v_sources||jsonb_build_array(jsonb_build_object('resolution','quantity_mismatch','quantity',v_tracked-p_quantity,'unit',p_unit));
    ELSIF p_quantity-v_tracked>0.000001 THEN
      v_sources:=v_sources||jsonb_build_array(jsonb_build_object('resolution','untracked_stock','quantity',p_quantity-v_tracked,'unit',p_unit));
    END IF;
    INSERT INTO public.food_meal_consumption_evidence(user_id,meal_id,ingredient_id,inventory_id,stock_quantity,stock_unit,tracked_quantity,lot_sources)
      VALUES(v_owner,v_meal_id,p_ingredient_id,p_inventory_id,p_quantity,p_unit,v_tracked,v_sources);
  END IF;
  RETURN v_result;
END $function$;
CREATE OR REPLACE FUNCTION public.complete_food_meal_core_wholepack(p_meal_id uuid)
 RETURNS food_meals
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user uuid:=auth.uid();
  v_meal public.food_meals%rowtype;
  v_source public.food_meals%rowtype;
  v_ing record;
  v_stock public.food_inventory%rowtype;
  v_family_stock public.food_inventory%rowtype;
  v_before numeric;
  v_after numeric;
  v_leftover numeric;
  v_reserved numeric:=0;
  v_available numeric:=0;
  v_leftover_id uuid;
  v_remaining numeric;
  v_take numeric;
  v_family_found boolean;
  v_override jsonb;
  v_override_inventory_id uuid;
  v_override_quantity numeric;
  v_override_unit text;
  v_override_sum numeric;
  v_effective_quantity numeric;
  v_piece_weight_g numeric;
  v_isoclear_family_fallback boolean:=false;
  v_isoclear_family_name text;
  v_requested_family text;
  v_requested_mode text;
begin
  if v_user is null then raise exception 'Nicht angemeldet'; end if;

  select * into v_meal
  from public.food_meals
  where id=p_meal_id and user_id=v_user
  for update;

  if not found then raise exception 'Mahlzeit nicht gefunden'; end if;

  if v_meal.inventory_booked_at is not null or v_meal.status='completed' then
    if v_meal.prepared_at is null then
      update public.food_meals
      set prepared_at=coalesce(v_meal.inventory_booked_at,now()),
          updated_at=now()
      where id=v_meal.id
      returning * into v_meal;
    end if;
    return v_meal;
  end if;

  if v_meal.source_meal_id is not null then
    select * into v_source
    from public.food_meals
    where id=v_meal.source_meal_id and user_id=v_user;

    if not found then raise exception 'Meal-Prep-Quelle nicht gefunden'; end if;
    if v_source.status <> 'completed' or v_source.prepared_at is null then
      raise exception 'Die Meal-Prep-Portion wurde noch nicht zubereitet';
    end if;
  end if;

  for v_ing in
    select * from public.food_meal_ingredients

    where meal_id=v_meal.id and user_id=v_user
      and quantity is not null
      and quantity_confirmed=true
      -- Explicitly pre-booked physical ingredients must never be deducted twice
      -- when their source meal is finally marked as prepared.
      and not exists (
        select 1
        from public.food_inventory_movements b
        where b.user_id=v_user
          and b.meal_id=v_meal.id
          and b.kind='consume'
          and b.note like ('FOOD_PREBOOKED_INGREDIENT:'||food_meal_ingredients.id::text||':%')
        group by b.meal_id
        having sum(-b.delta)=food_meal_ingredients.quantity
      )
    order by sort_order
  loop
    v_stock:=null;
    v_isoclear_family_fallback:=false;
    -- Lebende Kräuterpflanzen: geerntete Blattgramm pro Mahlzeit erfassen,
    -- den Topf selbst NICHT in Gramm umrechnen oder abbuchen.
    -- Ausschließlich ausdrücklich als living_plant markierte Töpfe.
    IF v_ing.unit = 'g'
       AND v_ing.quantity > 0
       AND v_ing.allocation_override IS NULL
       AND EXISTS (
         SELECT 1
         FROM public.food_inventory f
         JOIN public.food_inventory_lots l ON l.inventory_id=f.id AND l.user_id=v_user
         WHERE f.user_id=v_user AND f.is_active=true AND f.unit='Topf' AND f.quantity>=1
           AND l.batch_data->>'living_plant' = 'true'
           AND lower(f.name) LIKE '%'||lower(btrim(v_ing.name))||'%'
       )
    THEN
      UPDATE public.food_inventory_lots plant_lot
      SET batch_data=jsonb_set(
            coalesce(plant_lot.batch_data,'{}'::jsonb),
            '{harvest_events}',
            coalesce(plant_lot.batch_data->'harvest_events','[]'::jsonb)
              || jsonb_build_array(jsonb_build_object(
                   'meal_id',v_meal.id::text,
                   'ingredient_id',v_ing.id::text,
                   'quantity_g',v_ing.quantity,
                   'meal_date',v_meal.meal_date::text,
                   'recorded_at',now()::text)),
            true),
          updated_at=now()
      WHERE plant_lot.id=(
        SELECT l.id
        FROM public.food_inventory_lots l
        JOIN public.food_inventory f ON f.id=l.inventory_id
        WHERE f.user_id=v_user AND l.user_id=v_user
          AND f.is_active=true AND f.unit='Topf' AND f.quantity>=1
          AND l.batch_data->>'living_plant' = 'true'
          AND lower(f.name) LIKE '%'||lower(btrim(v_ing.name))||'%'
        ORDER BY l.purchased_on DESC NULLS LAST,l.created_at DESC
        LIMIT 1)
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(coalesce(plant_lot.batch_data->'harvest_events','[]'::jsonb)) previous
          WHERE previous->>'meal_id'=v_meal.id::text
            AND previous->>'ingredient_id'=v_ing.id::text
        );
      CONTINUE;
    END IF;

    v_isoclear_family_name:=null;
    v_requested_family:=btrim(coalesce(v_ing.name,''));
    v_requested_mode:='generic';
    if lower(v_requested_family) in ('spinat tk','paprika rot tk') then
      v_requested_family:=regexp_replace(v_requested_family,'[[:space:]]+TK$','','i');
      v_requested_mode:='frozen';
    elsif lower(v_requested_family)='spinat frisch' then
      v_requested_family:='Spinat';
      v_requested_mode:='fresh';
    elsif lower(v_requested_family) in ('eier größe m','eier größe l') then
      v_requested_family:='Eier';
    elsif lower(v_requested_family)='feta / hirtenkäse leicht' then
      v_requested_family:='Feta / Hirtenkäse';
    end if;

    if v_ing.allocation_override is not null
       and jsonb_typeof(v_ing.allocation_override)='array'
       and jsonb_array_length(v_ing.allocation_override)>0 then
      v_override_sum:=0;

      for v_override in
        select value from jsonb_array_elements(v_ing.allocation_override)
      loop
        v_override_inventory_id:=nullif(v_override->>'inventory_id','')::uuid;
        v_override_quantity:=nullif(v_override->>'quantity','')::numeric;
        v_override_unit:=coalesce(nullif(v_override->>'unit',''),v_ing.unit);

        if v_override_inventory_id is null
           or v_override_quantity is null
           or v_override_quantity<=0 then
          raise exception 'Ungültige gespeicherte Zutatenaufteilung für "%"',v_ing.name;
        end if;

        select * into v_family_stock
        from public.food_inventory
        where id=v_override_inventory_id
          and user_id=v_user
          and is_active=true
        for update;

        if not found then
          raise exception 'Vorratsquelle für "%" wurde nicht gefunden',v_ing.name;
        end if;
        if v_family_stock.quantity is null then
          raise exception 'Menge von "%" ist offen',v_family_stock.name;
        end if;
        if v_family_stock.unit is distinct from v_override_unit
           or v_override_unit is distinct from v_ing.unit then
          raise exception 'Einheit von "%" passt nicht',v_family_stock.name;
        end if;
        if v_family_stock.quantity<v_override_quantity then
          raise exception 'Nicht genug "%" vorhanden',v_family_stock.name;
        end if;

        v_before:=v_family_stock.quantity;
        v_after:=v_family_stock.quantity-v_override_quantity;

        if nullif(v_override->>'lot_id','') is not null then
          perform public.consume_food_inventory_exact_lot_for_meal_v1(v_family_stock.id,v_override_quantity,v_family_stock.unit,v_ing.id,(v_override->>'lot_id')::uuid,nullif(v_override->>'product_id','')::uuid);
        else
          perform public.consume_food_inventory_lots_for_meal(v_family_stock.id,v_override_quantity,v_family_stock.unit,v_ing.id);
        end if;

        update public.food_inventory
        set quantity=v_after,
            quantity_label=public.food_inventory_lot_label(id,v_after,unit),
            forecast_label=null,
            tone=case when v_after<=0 then 'empty' else v_family_stock.tone end,
            opened=true,
            updated_at=now()
        where id=v_family_stock.id;

        insert into public.food_inventory_movements(
          user_id,inventory_id,meal_id,kind,delta,quantity_before,quantity_after,note
        )
        values(
          v_user,v_family_stock.id,v_meal.id,'consume',-v_override_quantity,
          v_before,v_after,'Mahlzeit als zubereitet markiert · manuelle Zutatenaufteilung '||coalesce(v_ing.name,'')
        );

        v_override_sum:=v_override_sum+v_override_quantity;
      end loop;

      if abs(v_override_sum-v_ing.quantity)>0.001 then
        raise exception 'Gesamtmenge der gespeicherten Zutatenaufteilung stimmt bei "%" nicht',v_ing.name;
      end if;

      continue;
    end if;

    if v_ing.inventory_id is not null then
      select * into v_stock
      from public.food_inventory
      where id=v_ing.inventory_id and user_id=v_user and is_active=true
      for update;
    elsif v_ing.name is not null then
      select * into v_stock
      from public.food_inventory
      where user_id=v_user
        and is_active=true
        and lower(btrim(name))=lower(btrim(v_ing.name))
        and not exists (
          select 1 from public.food_inventory by_family
          where by_family.user_id=v_user and by_family.is_active=true
            and lower(btrim(coalesce(by_family.family_name,'')))=lower(btrim(v_requested_family))
            and by_family.unit is not distinct from v_ing.unit
        )
      order by sort_order
      limit 1
      for update;

      if v_stock.id is not null then
        update public.food_meal_ingredients
        set inventory_id=v_stock.id
        where id=v_ing.id and user_id=v_user;
      end if;
    end if;

    -- Isoclear flavours are interchangeable for a mixed powder serving.
    -- Prefer the existing (possibly partly used) flavour before taking
    -- the balance from another flavour; do not silently skip 25 g of an
    -- older opened flavour just because another jar contains >= 30 g.
    -- User-confirmed explicit allocation_override still takes precedence.
    if v_stock.id is not null
       and lower(btrim(coalesce(v_stock.family_name,'')))='esn isoclear whey protein isolate'
       and v_stock.unit is not distinct from v_ing.unit
       and v_stock.quantity is not null
       and v_stock.quantity < v_ing.quantity
    then
      v_isoclear_family_name:=v_stock.family_name;
      v_isoclear_family_fallback:=true;
      v_stock:=null;
    end if;

    -- Generische Zutatenfamilie, z. B. "Tomaten":
    -- passende Varianten werden nach Verbrauchspriorität aufgeteilt.
    if v_stock.id is null
       and (v_ing.inventory_id is null or v_isoclear_family_fallback)
       and v_ing.name is not null then
      v_remaining:=v_ing.quantity;
      v_family_found:=false;

      for v_family_stock in
        select *
        from public.food_inventory
        where user_id=v_user
          and is_active=true
          and (
            lower(btrim(coalesce(family_name,'')))=lower(btrim(coalesce(v_isoclear_family_name,v_requested_family)))
            OR (
              lower(btrim(coalesce(v_requested_family,'')))='zwiebel'
              AND lower(btrim(coalesce(v_ing.name,'')))='zwiebel'
              AND lower(btrim(coalesce(family_name,'')))='zwiebeln tk'
              AND v_requested_mode<>'fresh'
            )
          )
          and unit is not distinct from v_ing.unit
          and (v_requested_mode<>'frozen' or lower(coalesce(name,'')||' '||coalesce(variant_label,''))~'(tk|tiefkühl|tiefgefroren|gefroren)')
          and (v_requested_mode<>'fresh' or lower(coalesce(name,'')||' '||coalesce(variant_label,''))!~'(tk|tiefkühl|tiefgefroren|gefroren)')
          and quantity is not null
          and quantity>0

        order by
          -- mod_reis_single_variety_20261026: bevorzugt eine ausreichende
          -- einzelne Sorte, um unterschiedliche Kochzeiten nicht zu mischen.
          case
            when lower(btrim(coalesce(v_requested_family,'')))='reis'
             and food_inventory.quantity<v_ing.quantity then 1
            else 0
          end,
          -- Original-Reissorte nur bevorzugen, falls sie allein genügt.
          case
            when lower(btrim(coalesce(v_requested_family,'')))='reis'
             and (
               (lower(coalesce(v_ing.label,'')) like '%naturreis%' and lower(food_inventory.name) not like '%naturreis%')
               or (lower(coalesce(v_ing.label,'')) like '%langkorn%' and lower(food_inventory.name) not like '%langkorn%')
               or (lower(coalesce(v_ing.label,'')) like '%parboiled%' and lower(food_inventory.name) not like '%parboiled%')
               or (lower(coalesce(v_ing.label,'')) like '%basmati%' and lower(food_inventory.name) not like '%basmati%')
               or (lower(coalesce(v_ing.label,'')) like '%jasmin%' and lower(food_inventory.name) not like '%jasmin%')
             ) then 1
            else 0
          end,
          -- Only suitable fresh produce is used before frozen alternatives.

          case when lower(coalesce(name,'')||' '||coalesce(variant_label,'')) ~
             '(^|[[:space:]])(tk|tiefkühl|tiefgekühlt|tiefgefroren|gefroren)([[:space:]]|$)'
             then 1 else 0 end,
          -- Opened matching product variants are used before another pack.
          case when exists (
              select 1 from public.food_inventory_lots l
              where l.inventory_id=food_inventory.id
                and coalesce(l.opened_remaining_quantity,0)>0
            ) then 0 else 1 end,
          -- For non-frozen food, use earliest known expiration before purchase.
          (
            select min(l.best_before_date)
            from public.food_inventory_lots l
            where l.inventory_id=food_inventory.id
              and (coalesce(l.unopened_packages,0)>0 or coalesce(l.opened_remaining_quantity,0)>0)
              and lower(coalesce(l.storage_location,'')) !~ '(gefrier|tiefkühl|freezer|frozen)'
          ) nulls last,
          coalesce(
            (select min(l.purchased_on) from public.food_inventory_lots l
              where l.inventory_id=food_inventory.id
                and (coalesce(l.unopened_packages,0)>0 or coalesce(l.opened_remaining_quantity,0)>0)),
            food_inventory.created_at::date,
            date '9999-12-31'
          ),
          sort_order,id
        for update
      loop
        v_family_found:=true;
        exit when v_remaining<=0;

        v_take:=least(v_family_stock.quantity,v_remaining);
        v_before:=v_family_stock.quantity;
        v_after:=v_family_stock.quantity-v_take;

        perform public.consume_food_inventory_lots_for_meal(v_family_stock.id,v_take,v_family_stock.unit,v_ing.id);

        update public.food_inventory
        set quantity=v_after,
            quantity_label=public.food_inventory_lot_label(id,v_after,unit),
            forecast_label=null,
            tone=case when v_after<=0 then 'empty' else v_family_stock.tone end,
            opened=true,
            updated_at=now()
        where id=v_family_stock.id;

        insert into public.food_inventory_movements(
          user_id,inventory_id,meal_id,kind,delta,quantity_before,quantity_after,note
        )
        values(
          v_user,v_family_stock.id,v_meal.id,'consume',-v_take,
          v_before,v_after,'Mahlzeit als zubereitet markiert · Zutatenfamilie '||v_ing.name
        );

        v_remaining:=v_remaining-v_take;
      end loop;

      if v_family_found then
        if v_remaining>0 then
          raise exception 'Nicht genug "%" vorhanden',v_ing.name;
        end if;
        continue;
      end if;
    end if;

    -- Only after the existing exact-name and operational-family lookup has
    -- failed: a unique, same-unit, explicit alias corroborated by the new
    -- ingredient catalogue. Never substitute a different fresh/frozen mode,
    -- an explicit inventory allocation, or an ambiguous alias.
    if v_stock.id is null and v_ing.inventory_id is null
       and not v_isoclear_family_fallback and v_requested_mode='generic'
       and v_ing.name is not null then
      select f.* into v_stock
      from public.food_inventory f
      where f.id=(
        select (array_agg(distinct candidate.id))[1]
        from public.food_inventory_aliases al
        join public.food_inventory candidate
          on candidate.id=al.inventory_id and candidate.user_id=al.user_id
        where al.user_id=v_user and candidate.is_active
          and lower(btrim(al.alias))=lower(btrim(v_ing.name))
          and candidate.unit is not distinct from v_ing.unit
        having count(distinct candidate.id)=1
      )
      and f.user_id=v_user and f.is_active
      and f.quantity>=v_ing.quantity
      and exists (
        select 1 from public.shopping_products p
        join public.food_catalog_product_links cl on cl.product_id=p.id and cl.user_id=p.user_id
        join public.food_catalog_ingredients ci on ci.id=cl.catalog_ingredient_id and ci.user_id=cl.user_id
        where p.inventory_id=f.id and p.user_id=v_user and cl.review_status='assigned'
          and (lower(btrim(ci.name))=lower(btrim(v_ing.name))
            or lower(btrim(ci.family_name))=lower(btrim(v_ing.name)))
      )
      and not exists (
        select 1 from public.food_inventory_lots lo
        left join public.food_catalog_product_links ll on ll.product_id=lo.product_id and ll.user_id=lo.user_id
        left join public.food_catalog_ingredients cc on cc.id=ll.catalog_ingredient_id and cc.user_id=ll.user_id
        where lo.inventory_id=f.id and lo.user_id=v_user
          and (coalesce(lo.unopened_packages,0)>0 or coalesce(lo.opened_remaining_quantity,0)>0)
          and (ll.review_status is distinct from 'assigned' or cc.id is null
           or not (lower(btrim(cc.name))=lower(btrim(v_ing.name))
             or lower(btrim(cc.family_name))=lower(btrim(v_ing.name))))
      )
      and exists (
        select 1 from public.food_inventory_lots lo where lo.inventory_id=f.id and lo.user_id=v_user
          and (coalesce(lo.unopened_packages,0)>0 or coalesce(lo.opened_remaining_quantity,0)>0)
      )
      for update of f;
    end if;

    if v_stock.id is null then
      if lower(btrim(coalesce(v_ing.name,''))) in ('wasser','leitungswasser') then continue; end if;
      raise exception 'Keine verfügbare Vorratsfamilie für "%" (% %). Bitte erst den passenden Artikel erfassen oder den Bedarf korrigieren.',v_ing.name,v_ing.quantity,v_ing.unit;
    end if;
    v_effective_quantity:=v_ing.quantity;
    v_piece_weight_g:=null;
    if v_stock.unit='Stück' and v_ing.unit='g' then
      v_piece_weight_g:=public.food_piece_weight_g(v_stock.id);
      if v_piece_weight_g>0 then
        v_effective_quantity:=round(v_ing.quantity/v_piece_weight_g,6);
      end if;
    end if;
    if v_stock.quantity is null then raise exception 'Menge von "%" ist offen',v_stock.name; end if;
    if v_stock.unit is distinct from v_ing.unit and v_piece_weight_g is null then raise exception 'Einheit von "%" passt nicht',v_stock.name; end if;
    if v_stock.quantity<v_effective_quantity then raise exception 'Nicht genug "%" vorhanden',v_stock.name; end if;

    v_before:=v_stock.quantity;
    v_after:=v_stock.quantity-v_effective_quantity;

    perform public.consume_food_inventory_lots_for_meal(v_stock.id,v_effective_quantity,v_stock.unit,v_ing.id);

    update public.food_inventory
    set quantity=v_after,
        quantity_label=public.food_inventory_lot_label(id,v_after,unit),
        forecast_label=null,
        tone=case when v_after<=0 then 'empty' else v_stock.tone end,
        opened=true,
        updated_at=now()
    where id=v_stock.id;

    insert into public.food_inventory_movements(
      user_id,inventory_id,meal_id,kind,delta,quantity_before,quantity_after,note
    )
    values(
      v_user,v_stock.id,v_meal.id,'consume',-v_effective_quantity,
      v_before,v_after,
      case when v_ing.inventory_id is not null and v_stock.id<>v_ing.inventory_id
         then 'Mahlzeit als zubereitet markiert · gleichwertige Isoclear-Sorte: '||v_stock.name
         else 'Mahlzeit als zubereitet markiert' end
    );
  end loop;

  v_leftover:=greatest(v_meal.prepared_servings-v_meal.eaten_servings,0);

  if v_leftover>0
     and v_meal.recipe_id is not null
     and v_meal.leftover_id is null
     and v_meal.source_meal_id is null then

    select coalesce(sum(eaten_servings),0)
      into v_reserved
    from public.food_meals
    where user_id=v_user
      and source_meal_id=v_meal.id
      and status='planned';

    if v_reserved>v_leftover then
      raise exception 'Mehr Meal-Prep-Portionen eingeplant (%) als beim Kochen entstehen (%)',v_reserved,v_leftover;
    end if;

    v_available:=v_leftover-v_reserved;

    insert into public.food_leftovers(
      user_id,recipe_id,source_meal_id,available_servings,original_servings,status,note
    )
    values(
      v_user,v_meal.recipe_id,v_meal.id,v_available,v_leftover,
      case when v_available<=0 then 'exhausted' else 'available' end,
      case when v_reserved>0
        then 'Beim Zubereiten entstanden · '||v_reserved||' Portion(en) bereits im Plan reserviert'
        else 'Beim Zubereiten der Mahlzeit entstanden'
      end
    )
    on conflict (source_meal_id)
    do update set
      available_servings=excluded.available_servings,
      original_servings=excluded.original_servings,
      status=excluded.status,
      note=excluded.note,
      updated_at=now()
    returning id into v_leftover_id;

    update public.food_meals
    set leftover_id=v_leftover_id,
        updated_at=now()
    where user_id=v_user
      and source_meal_id=v_meal.id
      and status='planned';
  end if;

  update public.food_meals
  set status='completed',
      inventory_booked_at=now(),
      prepared_at=now(),
      updated_at=now()
  where id=v_meal.id
  returning * into v_meal;

  return v_meal;
end;
$function$;
revoke all on function public.consume_food_inventory_exact_lot_v1(uuid,numeric,text,uuid) from public, anon;
revoke all on function public.consume_food_inventory_exact_lot_for_meal_v1(uuid,numeric,text,uuid,uuid,uuid) from public, anon;
grant execute on function public.consume_food_inventory_exact_lot_v1(uuid,numeric,text,uuid) to authenticated;
grant execute on function public.consume_food_inventory_exact_lot_for_meal_v1(uuid,numeric,text,uuid,uuid,uuid) to authenticated;

-- V966: exact measured whole-unit reservations. Planning never consumes stock.
-- Existing explicit selections win. No pack average becomes a physical weight.
create or replace function public.food_assign_measured_plan_v1()
returns jsonb
language plpgsql
set search_path to public, pg_temp
as $$
declare
  owner_id uuid:=auth.uid();
  l record; r record; p record; a jsonb; part jsonb;
  req numeric; req_unit text; req_label text; n integer;
  result_parts jsonb; result_qty numeric; result_unit text; result_label text;
  picked uuid[]; chosen_count integer; assigned integer:=0; imported integer:=0;
  normalized integer:=0; unresolved integer:=0;
  is_bread boolean; target_g numeric; lot_qty numeric; measured_qty numeric; remaining_numbers jsonb;
begin
  if owner_id is null then raise exception 'Nicht angemeldet'; end if;
  -- Serialize automatic planning for this owner; actual stock updates use row locks.
  perform pg_advisory_xact_lock(hashtextextended('food-measured-plan:'||owner_id::text,0));
  perform id from public.food_meals where user_id=owner_id and status='planned'
    and inventory_booked_at is null order by id for update;
  perform i.id from public.food_meal_ingredients i join public.food_meals m on m.id=i.meal_id
    where i.user_id=owner_id and m.user_id=owner_id and m.status='planned'
    and m.inventory_booked_at is null order by i.id for update of i;
  perform id from public.food_inventory where user_id=owner_id and is_active
    and quantity>0 and lower(unit) in ('g','stück') order by id for update;
  perform l0.id from public.food_inventory_lots l0 join public.food_inventory f on f.id=l0.inventory_id
    where l0.user_id=owner_id and f.user_id=owner_id and f.is_active and f.quantity>0
    and lower(f.unit) in ('g','stück') order by l0.id for update of l0;
  perform id from public.food_inventory_pieces where user_id=owner_id order by id for update;

  -- Normalize only verified, complete legacy numbered-slice lots to the already
  -- existing physical piece table. The gram balance and purchase data never change.
  for l in
    select fl.*, f.unit stock_unit, f.name stock_name, f.family_name
    from public.food_inventory_lots fl join public.food_inventory f on f.id=fl.inventory_id
    where fl.user_id=owner_id and f.user_id=owner_id and f.is_active and f.quantity>0
      and f.unit='g' and fl.package_unit='g'
      and (coalesce(fl.opened_remaining_quantity,0)=0 or fl.opened_remaining_unit='g')
      and lower(coalesce(f.family_name,f.name)) in ('vollkornbrot','toastbrot, vollkorn')
      and fl.product_id is not null
      and jsonb_typeof(fl.batch_data->'numbered_slices')='array'
      and jsonb_typeof(fl.batch_data->'remaining_slice_numbers')='array'
      and fl.batch_data->>'weight_measured'='true'
      and fl.batch_data->>'measurement_date' ~ '^\d{4}-\d{2}-\d{2}$'
      and not exists(select 1 from public.food_inventory_pieces x where x.lot_id=fl.id)
      and (fl.unopened_packages>0 or fl.opened_remaining_quantity>0)
  loop
    lot_qty:=l.unopened_packages*l.package_quantity+coalesce(l.opened_remaining_quantity,0);
    if exists(select 1 from jsonb_array_elements(l.batch_data->'numbered_slices') s
      where coalesce(s->>'slice_number','') !~ '^[1-9][0-9]*$'
         or coalesce(s->>'gross_weight_g','') !~ '^[0-9]+(\.[0-9]+)?$')
      or exists(select 1 from jsonb_array_elements_text(l.batch_data->'remaining_slice_numbers') s
        where s !~ '^[1-9][0-9]*$') then continue; end if;
    -- Old clients reduced grams but did not remove the consumed slice number.
    -- Recover only from a completed ingredient's matching, verified lot evidence.
    with consumed_parts as (
      select i.id ingredient_id,a.value part
      from public.food_meal_ingredients i join public.food_meals m on m.id=i.meal_id
      cross join lateral jsonb_array_elements(case when jsonb_typeof(i.allocation_override)='array'
        then i.allocation_override else '[]'::jsonb end) a
      where i.user_id=owner_id and m.user_id=owner_id and m.status='completed'
        and m.inventory_booked_at is not null and a.value->>'lot_id'=l.id::text
    ), verified as (
      select cp.ingredient_id from consumed_parts cp
      group by cp.ingredient_id
      having bool_and(cp.part->>'unit'='g' and jsonb_typeof(cp.part->'selected_slice_numbers')='array')
        and abs(sum((cp.part->>'quantity')::numeric)-coalesce((
          select sum((j->>'quantity')::numeric)
          from public.food_meal_consumption_evidence e
          cross join lateral jsonb_array_elements(e.lot_sources) j
          where e.user_id=owner_id and e.ingredient_id=cp.ingredient_id
            and j->>'lot_id'=l.id::text and j->>'unit'='g'
        ),0))<0.000001
    ), consumed_numbers as (
      select distinct v from consumed_parts cp join verified using(ingredient_id)
      cross join lateral jsonb_array_elements_text(cp.part->'selected_slice_numbers') v
    )
    select coalesce(jsonb_agg(rem.v::integer order by rem.v::integer),'[]'::jsonb) into remaining_numbers
      from jsonb_array_elements_text(l.batch_data->'remaining_slice_numbers') rem(v)
      where not exists(select 1 from consumed_numbers c where c.v=rem.v);
    select count(*),coalesce(sum((s->>'gross_weight_g')::numeric),0) into n,measured_qty
      from jsonb_array_elements(l.batch_data->'numbered_slices') s
      where (s->>'slice_number')::integer in
        (select v::integer from jsonb_array_elements_text(remaining_numbers) v)
        and (s->>'gross_weight_g')::numeric>0;
    if n<>jsonb_array_length(remaining_numbers)
      or n<>(select count(distinct v) from jsonb_array_elements_text(remaining_numbers) v)
      or n<>(select count(distinct (s->>'slice_number')::integer)
        from jsonb_array_elements(l.batch_data->'numbered_slices') s
        where (s->>'slice_number')::integer in (select v::integer from jsonb_array_elements_text(remaining_numbers) v))
      or abs(measured_qty-lot_qty)>0.000001 then continue; end if;
    insert into public.food_inventory_pieces(user_id,inventory_id,lot_id,piece_index,produce_kind,color,
      weight_g,status,remaining_weight_g,weight_source,measured_on,note)
    select owner_id,l.inventory_id,l.id,(s->>'slice_number')::integer,'bread_slice','nicht erfasst',
      (s->>'gross_weight_g')::numeric,'whole',(s->>'gross_weight_g')::numeric,'user_scale',
      (l.batch_data->>'measurement_date')::date,'V966: verified numbered_slices from existing measured lot'
    from jsonb_array_elements(l.batch_data->'numbered_slices') s
    where (s->>'slice_number')::integer in (select v::integer from jsonb_array_elements_text(remaining_numbers) v);
    update public.food_inventory_lots set batch_data=jsonb_set(batch_data,'{remaining_slice_numbers}',remaining_numbers,true)
      where id=l.id and user_id=owner_id and batch_data->'remaining_slice_numbers' is distinct from remaining_numbers;
    imported:=imported+n;
  end loop;

  -- A verified single fruit with a stored gross weighing is also a real piece.
  -- Only use the single-lot case: never divide an aggregate weight into guessed pieces.
  for l in
    select fl.*,f.unit stock_unit,f.name stock_name,f.family_name
    from public.food_inventory_lots fl join public.food_inventory f on f.id=fl.inventory_id
    where fl.user_id=owner_id and f.user_id=owner_id and f.is_active and f.quantity>0
      and lower(coalesce(f.family_name,f.name)) in ('apfel','birne','kiwi','banane','avocado','mango',
        'orange','zitrone','limette','mandarinen/clementinen','mandarine','clementine','kaki','granatapfel')
      and fl.product_id is not null and fl.batch_data->>'weight_kind' in ('gross_including_peel','gross_including_peel_stone','gross_including_core')
      and coalesce(fl.batch_data->>'reported_weight_gross_g','') ~ '^[0-9]+(\.[0-9]+)?$'
      and (fl.batch_data->>'verified_photograph'='true' or fl.batch_data->>'weight_measured'='true')
      and not exists(select 1 from public.food_inventory_pieces x where x.lot_id=fl.id)
      and fl.unopened_packages=1 and coalesce(fl.opened_remaining_quantity,0)=0
      and ((f.unit='Stück' and fl.package_unit='Stück' and fl.package_quantity=1)
        or (f.unit='g' and fl.package_unit='g'
          and fl.package_quantity=(fl.batch_data->>'reported_weight_gross_g')::numeric))
  loop
    if (l.batch_data->>'reported_weight_gross_g')::numeric<=0 then continue; end if;
    insert into public.food_inventory_pieces(user_id,inventory_id,lot_id,piece_index,produce_kind,color,
      weight_g,status,remaining_weight_g,weight_source,measured_on,note)
    values(owner_id,l.inventory_id,l.id,1,lower(coalesce(l.family_name,l.stock_name)),'nicht erfasst',
      (l.batch_data->>'reported_weight_gross_g')::numeric,'whole',(l.batch_data->>'reported_weight_gross_g')::numeric,
      case when l.batch_data->>'weight_measured'='true' then 'user_scale' else 'store_scale' end,
      l.purchased_on,'V966: verified single weighed whole fruit from existing lot');
    imported:=imported+1;
  end loop;

  create temporary table if not exists pg_temp.food_v966_candidates(
    piece_id uuid primary key, inventory_id uuid, lot_id uuid, product_id uuid, piece_index integer,
    weight_g numeric, stock_unit text, stock_name text, family_name text, kind text,
    purchased_on date, best_before date, opened boolean, hard_end date, reserved boolean default false
  ) on commit drop;
  truncate pg_temp.food_v966_candidates;
  -- Require the measured pieces, lot quantity and inventory quantity to agree.
  -- Reject stale records from consumed packages and unsupported/inconsistent units.
  insert into pg_temp.food_v966_candidates(piece_id,inventory_id,lot_id,product_id,piece_index,weight_g,
      stock_unit,stock_name,family_name,kind,purchased_on,best_before,opened,hard_end)
  with active_lots as (
    select fl.*,f.unit stock_unit,f.name stock_name,f.family_name,f.quantity stock_qty,
      case when fl.package_unit=f.unit then fl.unopened_packages*coalesce(fl.package_quantity,0) else 0 end+
      case when fl.opened_remaining_unit=f.unit then coalesce(fl.opened_remaining_quantity,0) else 0 end as qty,
      ((fl.unopened_packages=0 or fl.package_unit=f.unit)
        and (coalesce(fl.opened_remaining_quantity,0)=0 or fl.opened_remaining_unit=f.unit)) as valid_units
    from public.food_inventory_lots fl join public.food_inventory f on f.id=fl.inventory_id
    where fl.user_id=owner_id and f.user_id=owner_id and f.is_active and f.quantity>0
      and not f.pending_weighing and f.unit in ('g','Stück')
      and (fl.unopened_packages>0 or fl.opened_remaining_quantity>0)
  ), balanced as (
    select inventory_id from active_lots group by inventory_id
    having bool_and(valid_units) and abs(sum(qty)-max(stock_qty))<0.000001
  ), measured_lots as (
    select al.id from active_lots al join balanced b on b.inventory_id=al.inventory_id
    join public.food_inventory_pieces x on x.lot_id=al.id and x.inventory_id=al.inventory_id and x.user_id=owner_id
    where al.product_id is not null and al.qty>0 and x.remaining_weight_g>0
      and coalesce(al.storage_location,'') !~* '(tk|tiefkühl|gefrier|freezer|frozen)'
    group by al.id,al.stock_unit,al.qty
    having bool_and(x.status='whole' and x.remaining_weight_g=x.weight_g
      and x.weight_source in ('user_scale','store_scale') and x.weight_g>0)
      and abs(al.qty-case when al.stock_unit='g' then sum(x.remaining_weight_g) else count(*)::numeric end)<0.000001
  )
  select x.id,al.inventory_id,al.id,al.product_id,x.piece_index,x.weight_g,
    al.stock_unit,al.stock_name,al.family_name,x.produce_kind,al.purchased_on,al.best_before_date,
    coalesce(al.opened_remaining_quantity,0)>0,
    case when coalesce(al.batch_data->>'date_type',al.batch_data->>'expiry_type','') ~* '(use.by|verbrauchsdatum)'
      then al.best_before_date else null end
  from active_lots al join measured_lots ml on ml.id=al.id
  join public.food_inventory_pieces x on x.lot_id=al.id and x.inventory_id=al.inventory_id and x.user_id=owner_id
  join public.shopping_products sp on sp.id=al.product_id and sp.user_id=owner_id and sp.inventory_id=al.inventory_id
  where x.status='whole' and x.remaining_weight_g=x.weight_g and x.remaining_weight_g>0;

  -- Existing slice selections: attach exact piece IDs without changing their
  -- chosen slices or amounts. Multi-slice legacy reservations become one part per slice.
  for r in select i.* from public.food_meal_ingredients i join public.food_meals m on m.id=i.meal_id
    where i.user_id=owner_id and m.user_id=owner_id and m.status='planned' and m.inventory_booked_at is null
      and jsonb_typeof(i.allocation_override)='array'
      and exists(select 1 from jsonb_array_elements(i.allocation_override) j
        where j->>'piece_id' is null and jsonb_typeof(j->'selected_slice_numbers')='array')
  loop
    result_parts:='[]'::jsonb;
    for a in select value from jsonb_array_elements(r.allocation_override) loop
      if a->>'piece_id' is not null or jsonb_typeof(a->'selected_slice_numbers') is distinct from 'array'
        or a->>'unit'<>'g' then result_parts:=result_parts||jsonb_build_array(a);continue;end if;
      select count(*),coalesce(sum(c.weight_g),0) into n,measured_qty
      from pg_temp.food_v966_candidates c
      where c.lot_id::text=a->>'lot_id' and c.inventory_id::text=a->>'inventory_id' and c.kind='bread_slice'
        and c.piece_index::text in (select value from jsonb_array_elements_text(a->'selected_slice_numbers'));
      if n<>jsonb_array_length(a->'selected_slice_numbers') or n=0
        or abs(measured_qty-(a->>'quantity')::numeric)>0.000001 then
        result_parts:=result_parts||jsonb_build_array(a);continue;
      end if;
      for p in select * from pg_temp.food_v966_candidates c
        where c.lot_id::text=a->>'lot_id' and c.inventory_id::text=a->>'inventory_id' and c.kind='bread_slice'
          and c.piece_index::text in (select value from jsonb_array_elements_text(a->'selected_slice_numbers'))
        order by c.piece_index
      loop
        result_parts:=result_parts||jsonb_build_array(a||jsonb_build_object(
          'piece_id',p.piece_id,'piece_index',p.piece_index,'quantity',p.weight_g,
          'gross_weight_g',p.weight_g,'actual_weight_g',p.weight_g,'total_measured_g',p.weight_g,
          'selected_slice_numbers',jsonb_build_array(p.piece_index),'individual_slice_weights_g',jsonb_build_array(p.weight_g),
          'label',p.stock_name||' · Scheibe Nr. '||p.piece_index||' · '||p.weight_g||' g'));
      end loop;
    end loop;
    if result_parts is distinct from r.allocation_override then
      update public.food_meal_ingredients set allocation_override=result_parts where id=r.id and user_id=owner_id;
      normalized:=normalized+1;
    end if;
  end loop;

  -- All explicitly selected pieces have priority, including later dates.
  -- Ambiguous existing gram allocations block their lot instead of guessing.
  for a in
    select j.value from public.food_meal_ingredients i join public.food_meals m on m.id=i.meal_id
    cross join lateral jsonb_array_elements(case when jsonb_typeof(i.allocation_override)='array'
      then i.allocation_override else '[]'::jsonb end) j
    where i.user_id=owner_id and m.user_id=owner_id and m.status='planned' and m.inventory_booked_at is null
      and coalesce(j.value->>'auto_measured_v1','false')<>'true'
  loop
    update pg_temp.food_v966_candidates c set reserved=true
    where c.inventory_id::text=a->>'inventory_id' and (
      (a->>'piece_id' is not null and c.piece_id::text=a->>'piece_id')
      or (a->>'piece_id' is null and a->>'lot_id' is not null and c.lot_id::text=a->>'lot_id'
        and (case when jsonb_typeof(a->'selected_slice_numbers')='array' then
          c.piece_index::text in (select value from jsonb_array_elements_text(a->'selected_slice_numbers'))
          when a->>'piece_index' is not null then c.piece_index::text=a->>'piece_index' else true end))
      or (a->>'piece_id' is null and a->>'lot_id' is null)
    );
  end loop;

  for r in select i.*,m.meal_date,m.meal_type
    from public.food_meal_ingredients i join public.food_meals m on m.id=i.meal_id
    where i.user_id=owner_id and m.user_id=owner_id and m.status='planned' and m.inventory_booked_at is null
      and (m.leftover_id is null and m.source_meal_id is null or i.eaten_only_extra)
      and i.quantity>0
      and (i.allocation_override is null or i.allocation_override='[]'::jsonb
        or i.allocation_override->0->>'auto_measured_v1'='true')
    order by m.meal_date,case m.meal_type when 'breakfast' then 1 when 'lunch' then 2 when 'snack' then 3 when 'dinner' then 4 else 5 end,
      m.sort_order,i.sort_order,i.id
  loop
    req:=coalesce((r.allocation_override->0->>'requested_quantity')::numeric,r.quantity);
    req_unit:=coalesce(r.allocation_override->0->>'requested_unit',r.unit);
    req_label:=coalesce(r.allocation_override->0->>'requested_label',r.label);
    is_bread:=lower(req_unit) in ('scheibe','scheiben') and
      lower(coalesce(r.name,'')) in ('vollkornbrot','roggen-vollkornbrot','toastbrot, vollkorn','harry vital+fit brot');
    target_g:=null;
    if is_bread or (lower(req_unit)='stück' and lower(coalesce(r.name,'')) in
      ('apfel','äpfel','birne','kiwi','banane','avocado','mango','orange','zitrone','limette','mandarine','clementine','mandarinen/clementinen','kaki','granatapfel','süßkartoffeln','paprika rot','paprika grün','paprika gelb'))
    then
      if req<>trunc(req) or req<=0 or req>100 then continue; end if;
      n:=req::integer;
      -- A target explicitly marked as gross may inform selection. Juice/peel
      -- recipe yields are not interchangeable with gross fruit mass.
      if n=1 and req_label ~* '([0-9]+([.,][0-9]+)?)\s*g\s*brutto' then
        target_g:=replace((regexp_match(req_label,'([0-9]+([.,][0-9]+)?)\s*g\s*brutto','i'))[1],',','.')::numeric;
      end if;
    elsif lower(req_unit)='g' and lower(coalesce(r.name,'')) in
      ('apfel','äpfel','birne','kiwi','banane','avocado','mango','orange','zitrone','limette','mandarine','clementine','mandarinen/clementinen','kaki','granatapfel')
      and req_label !~* '(saft|abrieb|fruchtfleisch|essbar|geschält)' then
      -- Gram-target whole fruit: exact single-piece match only. An ambiguous
      -- change to the recipe's amount needs an explicit whole-piece request.
      n:=1; target_g:=req;
    else continue;
    end if;
    picked:=null; result_unit:=null;
    -- The current booking RPC requires a common stock unit. Never mix g and
    -- Stück in an override. Prefer the group that has enough compatible pieces.
    for p in select c.stock_unit u,min(c.purchased_on) first_date,min(case when target_g is not null then abs(c.weight_g-target_g) else 0 end) best_distance
      from pg_temp.food_v966_candidates c
      where not c.reserved and (c.purchased_on is null or c.purchased_on<=r.meal_date)
        and (c.hard_end is null or c.hard_end>=r.meal_date)
        and (case when is_bread then c.kind='bread_slice' else c.kind<>'bread_slice' end)
        and (target_g is null or abs(c.weight_g-target_g)<0.000001 or (lower(req_unit)='stück' and c.weight_g between target_g*0.75 and target_g*1.25))
        and public.food_allocation_source_compatible_v1(r.name,req_label,r.inventory_id,r.explicit_stock_selection,c.inventory_id,c.stock_name,c.family_name)
      group by c.stock_unit having count(*)>=n
      order by min(case when target_g is not null then abs(c.weight_g-target_g) else 0 end),min(c.purchased_on) nulls last,c.stock_unit
    loop
      result_unit:=p.u;
      select array_agg(q.piece_id order by q.ord) into picked from (
        select c.piece_id,row_number() over(order by case when target_g is not null then abs(c.weight_g-target_g) else 0 end,
          c.opened desc,c.best_before nulls last,c.purchased_on nulls last,c.piece_index,c.piece_id) ord
        from pg_temp.food_v966_candidates c where not c.reserved and c.stock_unit=result_unit
          and (c.purchased_on is null or c.purchased_on<=r.meal_date) and (c.hard_end is null or c.hard_end>=r.meal_date)
          and (case when is_bread then c.kind='bread_slice' else c.kind<>'bread_slice' end)
          and (target_g is null or abs(c.weight_g-target_g)<0.000001 or (lower(req_unit)='stück' and c.weight_g between target_g*0.75 and target_g*1.25))
          and public.food_allocation_source_compatible_v1(r.name,req_label,r.inventory_id,r.explicit_stock_selection,c.inventory_id,c.stock_name,c.family_name)
        order by case when target_g is not null then abs(c.weight_g-target_g) else 0 end,
          c.opened desc,c.best_before nulls last,c.purchased_on nulls last,c.piece_index,c.piece_id limit n
      ) q;
      exit when cardinality(picked)=n;
    end loop;
    if coalesce(cardinality(picked),0)<>n then
      unresolved:=unresolved+1;
      if r.allocation_override->0->>'auto_measured_v1'='true' then
        update public.food_meal_ingredients set quantity=req,unit=req_unit,label=req_label,
          allocation_override=null where id=r.id and user_id=owner_id;
        update public.food_meals m set updated_at=now(),
          cooking_instructions_override=case when jsonb_typeof(m.cooking_instructions_override->'ingredients')='array'
            then jsonb_set(m.cooking_instructions_override,'{ingredients}',(select jsonb_agg(case when x->>'id'=r.id::text
              then x||jsonb_build_object('quantity',req,'unit',req_unit,'label',req_label) else x end order by ord)
              from jsonb_array_elements(m.cooking_instructions_override->'ingredients') with ordinality t(x,ord)))
            else m.cooking_instructions_override end
          where m.id=r.meal_id and m.user_id=owner_id;
      end if;
      continue;
    end if;
    result_parts:='[]'::jsonb;result_qty:=0;
    for p in select * from pg_temp.food_v966_candidates c where c.piece_id=any(picked) order by array_position(picked,c.piece_id)
    loop
      part:=jsonb_build_object('inventory_id',p.inventory_id,'lot_id',p.lot_id,'product_id',p.product_id,
        'piece_id',p.piece_id,'piece_index',p.piece_index,'gross_weight_g',p.weight_g,'piece_weight_g',p.weight_g,
        'actual_weight_g',p.weight_g,'unit',result_unit,'quantity',case when result_unit='g' then p.weight_g else 1 end,
        'label',p.stock_name||' · '||(case when is_bread then 'Scheibe' else 'Stück' end)||' Nr. '||p.piece_index||' · '||p.weight_g||' g brutto',
        'auto_measured_v1',true,'requested_quantity',req,'requested_unit',req_unit,'requested_label',req_label);
      if is_bread then part:=part||jsonb_build_object('selected_slice_numbers',jsonb_build_array(p.piece_index),
        'individual_slice_weights_g',jsonb_build_array(p.weight_g),'slice_weights_g',jsonb_build_array(p.weight_g));end if;
      result_parts:=result_parts||jsonb_build_array(part);
      result_qty:=result_qty+case when result_unit='g' then p.weight_g else 1 end;
    end loop;
    -- Keep original recipe label as the semantic authority; append actual
    -- numbers only in allocation parts, where V965 already renders them.
    result_label:=req_label;
    if r.allocation_override is distinct from result_parts or r.quantity is distinct from result_qty
      or r.unit is distinct from result_unit or r.label is distinct from result_label then
      update public.food_meal_ingredients set quantity=result_qty,unit=result_unit,
        label=result_label,quantity_confirmed=true,allocation_override=result_parts
        where id=r.id and user_id=owner_id;
      update public.food_meals m set updated_at=now(),
        cooking_instructions_override=case when jsonb_typeof(m.cooking_instructions_override->'ingredients')='array'
          then jsonb_set(m.cooking_instructions_override,'{ingredients}',(select jsonb_agg(case when x->>'id'=r.id::text
            then x||jsonb_build_object('quantity',result_qty,'unit',result_unit,'label',result_label) else x end order by ord)
            from jsonb_array_elements(m.cooking_instructions_override->'ingredients') with ordinality t(x,ord)))
          else m.cooking_instructions_override end
        where m.id=r.meal_id and m.user_id=owner_id;
      assigned:=assigned+1;
    end if;
    update pg_temp.food_v966_candidates set reserved=true where piece_id=any(picked);
  end loop;
  return jsonb_build_object('assigned',assigned,'imported_pieces',imported,'normalized',normalized,'unresolved',unresolved);
end;
$$;
revoke all on function public.food_assign_measured_plan_v1() from public, anon;
grant execute on function public.food_assign_measured_plan_v1() to authenticated;

-- Keep the existing lot JSON slice ledger in sync with canonical piece rows
-- after the atomic measured-piece consumption trigger updates those rows.
create or replace function public.food_sync_numbered_slice_metadata_v966()
returns trigger language plpgsql set search_path to public, pg_temp as $$
begin
  if new.produce_kind<>'bread_slice' or new.lot_id is null
    or old.remaining_weight_g is not distinct from new.remaining_weight_g then return new; end if;
  update public.food_inventory_lots l set batch_data=jsonb_set(l.batch_data,'{remaining_slice_numbers}',
    coalesce((select jsonb_agg(p.piece_index order by p.piece_index)
      from public.food_inventory_pieces p where p.lot_id=l.id and p.inventory_id=l.inventory_id
        and p.user_id=l.user_id and p.produce_kind='bread_slice' and p.remaining_weight_g>0),'[]'::jsonb),true)
  where l.id=new.lot_id and l.inventory_id=new.inventory_id and l.user_id=new.user_id
    and jsonb_typeof(l.batch_data->'numbered_slices')='array';
  return new;
end $$;
drop trigger if exists food_sync_numbered_slice_metadata_v966 on public.food_inventory_pieces;
create trigger food_sync_numbered_slice_metadata_v966 after update of remaining_weight_g
on public.food_inventory_pieces for each row execute function public.food_sync_numbered_slice_metadata_v966();

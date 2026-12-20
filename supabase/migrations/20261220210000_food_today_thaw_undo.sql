-- Additive, so V970 and V971 retain their existing actions.
create or replace function public.set_food_today_thaw(
  p_meal_ingredient_id uuid,p_portion_id uuid,p_undo_started_at timestamptz
) returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare
  v_user uuid:=auth.uid();
  v_i public.food_meal_ingredients%rowtype;
  v_m public.food_meals%rowtype;
  v_p public.food_freezer_portions%rowtype;
  v_l public.food_inventory_lots%rowtype;
  v_result jsonb:='{}';
  v_at timestamptz:=now();
  v_ingredient_at timestamptz;
  v_location text;
  v_original jsonb;
  v_key constant text:='today_thaw_undo_v971';
begin
  if v_user is null then raise exception 'Nicht angemeldet'; end if;
  select * into v_i from public.food_meal_ingredients where id=p_meal_ingredient_id and user_id=v_user;
  if not found then raise exception 'Zutat nicht gefunden'; end if;
  select * into v_m from public.food_meals where id=v_i.meal_id and user_id=v_user and status='planned' and inventory_booked_at is null for update;
  if not found then raise exception 'Die Mahlzeit wurde inzwischen geändert oder abgeschlossen.'; end if;
  if p_portion_id is not null then
    select * into v_p from public.food_freezer_portions where id=p_portion_id and user_id=v_user and meal_ingredient_id=v_i.id and inventory_id=v_i.inventory_id for update;
    if not found then raise exception 'Diese TK-Portion gehört nicht mehr zur Zutat.'; end if;
    select * into v_l from public.food_inventory_lots where id=v_p.frozen_lot_id and user_id=v_user and inventory_id=v_p.inventory_id for update;
    if not found then raise exception 'TK-Portion nicht mehr im Vorrat.'; end if;
  end if;
  select * into v_i from public.food_meal_ingredients where id=p_meal_ingredient_id and user_id=v_user and meal_id=v_m.id for update;
  if not found or (p_portion_id is not null and v_i.inventory_id is distinct from v_p.inventory_id) then raise exception 'Zutat wurde inzwischen geändert.'; end if;
  if p_portion_id is null then
    if exists(select 1 from public.food_freezer_portions where meal_ingredient_id=v_i.id and user_id=v_user and status in ('frozen','thawing','thawed')) then raise exception 'Portionszuordnung wurde inzwischen geändert. Bitte den Status neu öffnen.'; end if;
    if p_undo_started_at is null then
      if v_i.thaw_started_at is not null then raise exception 'Auftauen wurde bereits gestartet.'; end if;
      v_ingredient_at:=v_at;
    else
      if v_i.thaw_started_at is distinct from p_undo_started_at then raise exception 'Der Auftaustatus wurde inzwischen geändert.'; end if;
      v_ingredient_at:=null;
    end if;
    update public.food_meal_ingredients set thaw_started_at=v_ingredient_at where id=v_i.id and user_id=v_user;
    return jsonb_build_object('ingredient_thaw_started_at',v_ingredient_at,'thaw_started_at',v_ingredient_at);
  end if;

  if p_undo_started_at is null then
    v_original:=jsonb_build_object('location',v_l.storage_location,'lot_thaw',v_l.batch_data->'thaw_started_at','had_lot_thaw',coalesce(v_l.batch_data?'thaw_started_at',false),'batch_was_null',v_l.batch_data is null);
    v_result:=public.advance_food_freezer_portion(v_p.id,'start_thaw');
    update public.food_inventory_lots set batch_data=coalesce(batch_data,'{}'::jsonb)||jsonb_build_object(v_key,v_original,'thaw_started_at',v_at) where id=v_l.id and user_id=v_user returning * into v_l;
    v_ingredient_at:=coalesce(v_i.thaw_started_at,v_at);
  else
    v_original:=v_l.batch_data->v_key;
    v_location:=v_original->>'location';
    if v_p.status<>'thawing' or v_p.thaw_started_at is distinct from p_undo_started_at or v_p.thawed_at is not null or v_p.updated_at is distinct from p_undo_started_at or v_l.updated_at is distinct from p_undo_started_at or v_l.storage_location is distinct from 'Kühlschrank' or v_location is null or lower(v_location) !~ '(gefrier|tiefkühl|freezer|frozen)' or (v_l.batch_data->>'thaw_started_at')::timestamptz is distinct from p_undo_started_at then raise exception 'Die Portion wurde inzwischen verändert. Auftauen wurde nicht zurückgenommen.'; end if;
    update public.food_inventory_lots set storage_location=v_location,updated_at=v_at,
      batch_data=case when (v_original->>'had_lot_thaw')::boolean then (batch_data-v_key)||jsonb_build_object('thaw_started_at',v_original->'lot_thaw')
        when (v_original->>'batch_was_null')::boolean and (batch_data-v_key-'thaw_started_at')='{}'::jsonb then null else batch_data-v_key-'thaw_started_at' end
      where id=v_l.id and user_id=v_user returning * into v_l;
    update public.food_freezer_portions set status='frozen',thaw_started_at=null,updated_at=v_at where id=v_p.id and user_id=v_user;
    v_ingredient_at:=v_i.thaw_started_at;
    if v_ingredient_at is not distinct from p_undo_started_at then
      select min(thaw_started_at) into v_ingredient_at from public.food_freezer_portions where user_id=v_user and meal_ingredient_id=v_i.id and status in ('thawing','thawed');
      update public.food_meal_ingredients set thaw_started_at=v_ingredient_at where id=v_i.id and user_id=v_user;
    end if;
    v_result:=jsonb_build_object('id',v_p.id,'status','frozen','thaw_started_at',null,'frozen_lot_id',v_l.id);
  end if;
  return v_result||jsonb_build_object('ingredient_thaw_started_at',v_ingredient_at,'storage_location',v_l.storage_location,'batch_data',v_l.batch_data,'updated_at',v_at);
end;
$$;
revoke all on function public.set_food_today_thaw(uuid,uuid,timestamptz) from public,anon;
grant execute on function public.set_food_today_thaw(uuid,uuid,timestamptz) to authenticated;

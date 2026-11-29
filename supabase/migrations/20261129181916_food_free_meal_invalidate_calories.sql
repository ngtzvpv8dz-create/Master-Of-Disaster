CREATE OR REPLACE FUNCTION public.update_food_free_meal_ingredients(p_meal_id uuid, p_ingredients jsonb)
 RETURNS food_meals
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user uuid := auth.uid();
  v_meal public.food_meals%rowtype;
  v_item jsonb;
  v_inventory public.food_inventory%rowtype;
  v_inventory_id uuid;
  v_name text;
  v_unit text;
  v_quantity numeric;
  v_confirmed boolean;
  v_order integer := 0;
begin
  if v_user is null then raise exception 'Nicht angemeldet'; end if;

  select * into v_meal
  from public.food_meals
  where id = p_meal_id
    and user_id = v_user
  for update;

  if not found then raise exception 'Mahlzeit nicht gefunden'; end if;
  if v_meal.recipe_id is not null then raise exception 'Rezept-Mahlzeiten bitte über das Rezept bearbeiten'; end if;
  if v_meal.leftover_id is not null then raise exception 'Restportionen können hier nicht geändert werden'; end if;
  if v_meal.status = 'completed' or v_meal.inventory_booked_at is not null then
    raise exception 'Bereits gebuchte Mahlzeiten können nicht nachträglich über diese Funktion geändert werden';
  end if;
  if p_ingredients is null or jsonb_typeof(p_ingredients) <> 'array' then
    raise exception 'Zutaten müssen als Liste übergeben werden';
  end if;

  delete from public.food_meal_ingredients
  where meal_id = p_meal_id
    and user_id = v_user;

  for v_item in select value from jsonb_array_elements(p_ingredients)
  loop
    v_order := v_order + 1;
    v_name := nullif(btrim(v_item->>'name'),'');
    v_unit := nullif(btrim(v_item->>'unit'),'');
    v_quantity := case
      when nullif(v_item->>'quantity','') is null then null
      else (v_item->>'quantity')::numeric
    end;
    v_confirmed := coalesce((v_item->>'quantity_confirmed')::boolean, v_quantity is not null);
    v_inventory_id := case
      when nullif(v_item->>'inventory_id','') is null then null
      else (v_item->>'inventory_id')::uuid
    end;

    if v_quantity is not null and v_quantity <= 0 then
      raise exception 'Zutatenmengen müssen größer als 0 sein';
    end if;

    v_inventory := null;
    if v_inventory_id is not null then
      select * into v_inventory
      from public.food_inventory
      where id = v_inventory_id
        and user_id = v_user
        and is_active = true;
      if not found then raise exception 'Ausgewählter Vorratsartikel ist nicht verfügbar'; end if;
      if v_unit is not null and v_inventory.unit is distinct from v_unit then
        raise exception 'Einheit von "%" passt nicht zum Vorrat', v_inventory.name;
      end if;
      v_name := v_inventory.name;
      v_unit := v_inventory.unit;
    elsif v_name is not null then
      v_inventory_id := public.resolve_food_inventory_id(v_user, v_name, v_unit);
      if v_inventory_id is not null then
        select * into v_inventory from public.food_inventory where id = v_inventory_id;
        v_name := v_inventory.name;
        v_unit := coalesce(v_unit, v_inventory.unit);
      end if;
    end if;

    if v_name is null then raise exception 'Zutat % braucht einen Namen', v_order; end if;

    insert into public.food_meal_ingredients(
      user_id, meal_id, inventory_id, name, label, quantity, unit, quantity_confirmed, sort_order
    ) values (
      v_user,
      p_meal_id,
      v_inventory_id,
      v_name,
      case
        when v_quantity is null then v_name
        else public.food_quantity_label(v_quantity, v_unit) || ' ' || v_name
      end,
      v_quantity,
      v_unit,
      v_confirmed,
      v_order
    );
  end loop;

  update public.food_meals
  set calories_kcal_per_serving_override = null,
      updated_at = now()
  where id = p_meal_id
  returning * into v_meal;

  return v_meal;
end;
$function$;

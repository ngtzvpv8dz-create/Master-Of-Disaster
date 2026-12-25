-- V976: one daily creatine confirmation across sticks, gummies and powder.
-- Existing stick rows are unchanged. Only authenticated users can call the RPC.
ALTER TABLE public.food_creatine_intakes
  DROP CONSTRAINT food_creatine_intakes_quantity_g_check,
  DROP CONSTRAINT food_creatine_intakes_supplement_code_check,
  ADD CONSTRAINT food_creatine_intakes_form_quantity_check CHECK (
    (supplement_code IN ('esn_creatine_stick','esn_creatine_powder') AND quantity_g=4)
    OR (supplement_code='esn_creatine_gummies' AND quantity_g=20)
  ),
  ADD CONSTRAINT food_creatine_intakes_one_per_day_key UNIQUE (user_id,intake_date),
  ADD COLUMN nutrition_snapshot jsonb;

CREATE OR REPLACE FUNCTION public.confirm_daily_creatine_intake(p_intake_date date, p_inventory_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user uuid:=auth.uid();
  v_today date:=(now() AT TIME ZONE 'Europe/Berlin')::date;
  v_prior public.food_creatine_intakes%ROWTYPE;
  v_stock public.food_inventory%ROWTYPE;
  v_intake_id uuid;
  v_movement uuid;
  v_variant text;
  v_code text;
  v_label text;
  v_dose numeric;
  v_after numeric;
  v_nutrition jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Nicht angemeldet'; END IF;
  IF p_intake_date IS NULL OR p_intake_date<date '2026-10-11' OR p_intake_date>v_today
  THEN RAISE EXCEPTION 'Kreatin kann nur für bereits erreichte Tage ab dem 11.10.2026 bestätigt werden'; END IF;
  IF p_inventory_id IS NULL THEN RAISE EXCEPTION 'Bitte Kreatin-Sorte wählen'; END IF;

  -- Serialize this user's chosen date across different products and devices.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_user::text||':'||p_intake_date::text,0));
  SELECT * INTO v_prior FROM public.food_creatine_intakes
  WHERE user_id=v_user AND intake_date=p_intake_date;
  IF FOUND THEN
    RETURN jsonb_build_object('already_confirmed',true,'intake_date',v_prior.intake_date,
      'variant',v_prior.variant_label,'supplement_code',v_prior.supplement_code,
      'quantity_g',v_prior.quantity_g,'remaining_g',NULL,'confirmed_at',v_prior.confirmed_at);
  END IF;

  SELECT * INTO v_stock FROM public.food_inventory
  WHERE id=p_inventory_id AND user_id=v_user AND is_active=true FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kreatin-Vorrat nicht gefunden'; END IF;
  IF lower(btrim(coalesce(v_stock.unit,'')))<>'g' THEN RAISE EXCEPTION 'Kreatin muss im Vorrat in Gramm geführt werden'; END IF;

  -- The three explicitly verified ESN product forms, with fixed label portions.
  IF lower(btrim(v_stock.name))='creatine gummies mango' AND EXISTS (
    SELECT 1 FROM public.shopping_products p WHERE p.user_id=v_user AND p.inventory_id=v_stock.id
      AND p.active AND lower(coalesce(p.brand,''))='esn' AND p.serving_quantity=20
      AND lower(coalesce(p.serving_unit,''))='g' AND p.product_data->>'gummies_per_serving'='4'
  ) THEN
    v_code:='esn_creatine_gummies'; v_dose:=20; v_label:='4 Gummies';
    SELECT p.nutrition_per_100 INTO v_nutrition
    FROM public.shopping_products p WHERE p.user_id=v_user AND p.inventory_id=v_stock.id
      AND p.active AND lower(coalesce(p.brand,''))='esn' AND p.serving_quantity=20
      AND p.product_data->>'gummies_per_serving'='4'
    ORDER BY p.updated_at DESC,p.id LIMIT 1;
  ELSIF lower(btrim(v_stock.name))='ultrapure creatine fresh cherry pulver' AND EXISTS (
    SELECT 1 FROM public.shopping_products p WHERE p.user_id=v_user AND p.inventory_id=v_stock.id
      AND p.active AND lower(coalesce(p.brand,''))='esn' AND p.serving_quantity=4
      AND lower(coalesce(p.serving_unit,''))='g' AND p.product_data->>'scoops_per_serving'='2'
  ) THEN
    v_code:='esn_creatine_powder'; v_dose:=4; v_label:='2 Messlöffel';
  ELSIF lower(coalesce(v_stock.name,'')) ~ '^esn .* (creatine|kreatin).*sticks' THEN
    v_code:='esn_creatine_stick'; v_dose:=4; v_label:='1 Stick';
  ELSE RAISE EXCEPTION 'Ausgewählter Vorrat ist keine unterstützte ESN-Kreatinvariante';
  END IF;

  IF v_stock.quantity IS NULL OR v_stock.quantity<v_dose THEN
    RAISE EXCEPTION 'Nicht genügend Kreatin auf Vorrat: % g nötig',v_dose;
  END IF;

  v_variant:=coalesce(nullif(btrim(v_stock.variant_label),''),v_stock.name);
  v_after:=v_stock.quantity-v_dose;
  INSERT INTO public.food_creatine_intakes
    (user_id,intake_date,supplement_code,inventory_id,quantity_g,creatine_g,nutrition_snapshot)
  VALUES(v_user,p_intake_date,v_code,p_inventory_id,v_dose,3,v_nutrition)
  RETURNING id INTO v_intake_id;

  PERFORM public.consume_food_inventory_lots(v_stock.id,v_dose,'g');
  -- Keep count metadata in sync with the nominal gram-based source, without
  -- describing the calculated remainder as a new physical count.
  IF v_code='esn_creatine_gummies' THEN
    UPDATE public.food_inventory_lots
    SET batch_data=jsonb_set(coalesce(batch_data,'{}'::jsonb),'{remaining_gummies_count}',
        to_jsonb((coalesce(unopened_packages,0)*coalesce(package_quantity,0)+coalesce(opened_remaining_quantity,0))/5),true)
    WHERE user_id=v_user AND inventory_id=v_stock.id AND package_unit='g'
      AND batch_data ? 'remaining_gummies_count';
  END IF;

  UPDATE public.food_inventory SET quantity=v_after,
      quantity_label=public.food_inventory_lot_label(v_stock.id,v_after,'g'),
      forecast_label=NULL,tone=CASE WHEN v_after=0 THEN 'empty'
        WHEN tone='empty' THEN 'stock' ELSE tone END,opened=true,updated_at=now()
  WHERE id=v_stock.id AND user_id=v_user;

  INSERT INTO public.food_inventory_movements
    (user_id,inventory_id,kind,delta,quantity_before,quantity_after,note)
  VALUES(v_user,v_stock.id,'consume',-v_dose,v_stock.quantity,v_after,
    'ESN-Kreatin · '||v_label||' · bestätigt für '||to_char(p_intake_date,'DD.MM.YYYY'))
  RETURNING id INTO v_movement;
  UPDATE public.food_creatine_intakes SET inventory_name=v_stock.name,variant_label=v_variant,
    movement_id=v_movement,confirmed_at=now() WHERE id=v_intake_id AND user_id=v_user;

  RETURN jsonb_build_object('already_confirmed',false,'intake_date',p_intake_date,
    'variant',v_variant,'supplement_code',v_code,'quantity_g',v_dose,
    'remaining_g',v_after,'confirmed_at',now());
END
$function$;
REVOKE ALL ON FUNCTION public.confirm_daily_creatine_intake(date,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.confirm_daily_creatine_intake(date,uuid) TO authenticated;

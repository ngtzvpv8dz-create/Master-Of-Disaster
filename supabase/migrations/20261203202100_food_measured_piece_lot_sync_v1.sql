-- Food V1: keep real, measured pieces synchronized with the exact lot reduced.
-- Only the existing consumption RPCs activate this hook. No piece records are
-- manufactured for ordinary bulk goods; no historical rows are rewritten.
-- The old whole-block-pepper movement hook stays authoritative for that family.
CREATE OR REPLACE FUNCTION public.food_sync_measured_pieces_after_lot_consumption_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO public, pg_temp
AS $function$
DECLARE
  stock_unit text;
  stock_name text;
  before_qty numeric;
  after_qty numeric;
  needed numeric;
  take_qty numeric;
  remaining_g numeric;
  measured_qty numeric;
  active_count bigint;
  linked_count bigint;
  selected_piece text := nullif(current_setting('mod.food_piece_selection_id',true),'');
  reduction_reason text := coalesce(nullif(current_setting('mod.food_piece_stock_reason',true),''),'consume');
  legacy_partial boolean := false;
  p public.food_inventory_pieces%rowtype;
  epsilon constant numeric := 0.000001;
BEGIN
  IF current_setting('mod.food_piece_stock_consume',true) IS DISTINCT FROM 'on' THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM NEW.user_id
     OR OLD.user_id IS DISTINCT FROM NEW.user_id
     OR OLD.inventory_id IS DISTINCT FROM NEW.inventory_id THEN
    RAISE EXCEPTION 'Ungültige Einzelstück-Chargenzuordnung';
  END IF;
  SELECT lower(btrim(i.unit)),lower(btrim(i.name))
  INTO stock_unit,stock_name FROM public.food_inventory i
  WHERE i.id=NEW.inventory_id AND i.user_id=NEW.user_id;
  IF stock_unit IS NULL OR stock_unit NOT IN ('g','stück')
     OR stock_name IN ('blockpaprika rot','blockpaprika gelb','blockpaprika grün') THEN
    RETURN NEW;
  END IF;

  before_qty :=
    CASE WHEN lower(btrim(coalesce(OLD.package_unit,'')))=stock_unit
      THEN OLD.unopened_packages*coalesce(OLD.package_quantity,0) ELSE 0 END
    + CASE WHEN lower(btrim(coalesce(OLD.opened_remaining_unit,'')))=stock_unit
      THEN coalesce(OLD.opened_remaining_quantity,0) ELSE 0 END;
  after_qty :=
    CASE WHEN lower(btrim(coalesce(NEW.package_unit,'')))=stock_unit
      THEN NEW.unopened_packages*coalesce(NEW.package_quantity,0) ELSE 0 END
    + CASE WHEN lower(btrim(coalesce(NEW.opened_remaining_unit,'')))=stock_unit
      THEN coalesce(NEW.opened_remaining_quantity,0) ELSE 0 END;
  needed:=before_qty-after_qty;
  IF needed<=epsilon THEN RETURN NEW; END IF;

  -- Same lot, same owner. Stable lock order and transaction rollback on a
  -- mismatch ensure a piece is never deducted separately from its lot.
  PERFORM id FROM public.food_inventory_pieces
  WHERE lot_id=NEW.id AND inventory_id=NEW.inventory_id AND user_id=NEW.user_id
  ORDER BY id FOR UPDATE;
  SELECT count(*), count(*) FILTER(WHERE remaining_weight_g>0),
    coalesce(sum(CASE WHEN stock_unit='g' THEN remaining_weight_g
      WHEN remaining_weight_g>0 THEN 1 ELSE 0 END),0)
  INTO linked_count,active_count,measured_qty
  FROM public.food_inventory_pieces
  WHERE lot_id=NEW.id AND inventory_id=NEW.inventory_id AND user_id=NEW.user_id;

  IF linked_count=0 THEN
    IF selected_piece IS NOT NULL OR EXISTS(
      SELECT 1 FROM public.food_inventory_pieces x
      WHERE x.inventory_id=NEW.inventory_id AND x.user_id=NEW.user_id
        AND x.lot_id IS NULL AND x.remaining_weight_g>0
    ) THEN
      RAISE EXCEPTION 'Einzelstück von "%" hat keine eindeutige Charge; bitte Bestand abgleichen',stock_name;
    END IF;
    RETURN NEW; -- ordinary unmeasured bulk stock is not piece-counted
  END IF;

  -- A historical partly consumed fruit can have a fractional piece balance.
  -- Allow finishing that one existing remainder, never create new fractions.
  IF stock_unit='stück' AND active_count=1 AND before_qty>0 AND before_qty<1
     AND abs(needed-before_qty)<=epsilon AND EXISTS(
       SELECT 1 FROM public.food_inventory_pieces x WHERE x.lot_id=NEW.id
       AND x.inventory_id=NEW.inventory_id AND x.user_id=NEW.user_id AND x.status='partial'
     ) THEN
    legacy_partial:=true;
  ELSIF abs(measured_qty-before_qty)>epsilon THEN
    RAISE EXCEPTION 'Einzelstückbestand von "%" stimmt nicht mit Charge überein (%, %); bitte Bestand abgleichen',
      stock_name,measured_qty,before_qty;
  END IF;
  IF stock_unit='stück' AND NOT legacy_partial AND needed<>trunc(needed) THEN
    RAISE EXCEPTION 'Einzeln erfasste Stückware "%" nur als ganze Stücke verbuchen',stock_name;
  END IF;

  -- An explicitly selected physical piece always wins. No spillover into
  -- another piece is permitted; a mismatched selection rolls back the lot.
  IF selected_piece IS NOT NULL THEN
    SELECT * INTO p FROM public.food_inventory_pieces
    WHERE id::text=selected_piece AND lot_id=NEW.id AND inventory_id=NEW.inventory_id
      AND user_id=NEW.user_id AND remaining_weight_g>0 FOR UPDATE;
    IF NOT FOUND OR (stock_unit='g' AND needed>p.remaining_weight_g+epsilon)
       OR (stock_unit='stück' AND needed>1) THEN
      RAISE EXCEPTION 'Ausgewähltes Einzelstück von "%" nicht ausreichend verfügbar',stock_name;
    END IF;
  ELSIF reduction_reason<>'consume' AND active_count>1 AND after_qty>epsilon THEN
    RAISE EXCEPTION 'Mehrere gewogene Stücke von "%": Mengenänderung bitte am konkreten Stück vornehmen',stock_name;
  END IF;

  FOR p IN SELECT * FROM public.food_inventory_pieces
    WHERE lot_id=NEW.id AND inventory_id=NEW.inventory_id AND user_id=NEW.user_id
      AND remaining_weight_g>0 AND (selected_piece IS NULL OR id::text=selected_piece)
    ORDER BY CASE WHEN status='partial' THEN 0 ELSE 1 END,piece_index,id
    FOR UPDATE
  LOOP
    EXIT WHEN needed<=epsilon;
    IF stock_unit='g' THEN
      take_qty:=least(needed,p.remaining_weight_g);
      remaining_g:=p.remaining_weight_g-take_qty;
    ELSE
      take_qty:=CASE WHEN legacy_partial THEN needed ELSE 1 END;
      remaining_g:=0;
    END IF;
    UPDATE public.food_inventory_pieces
    SET remaining_weight_g=remaining_g,
        status=CASE WHEN remaining_g=0 THEN 'consumed' ELSE 'partial' END,
        consumed_at=CASE WHEN remaining_g=0 AND reduction_reason='consume' THEN now() ELSE NULL END,
        updated_at=now(),
        note=concat_ws(E'\n',note,CASE WHEN reduction_reason='consume'
          THEN 'Chargengenauer bestätigter Verbrauch: ' ELSE 'Chargengenaue Bestandskorrektur (kein neuer Verzehr): ' END
          ||take_qty::text||' '||stock_unit||'; Rest '||remaining_g::text||' g.')
    WHERE id=p.id AND user_id=NEW.user_id AND inventory_id=NEW.inventory_id AND lot_id=NEW.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Einzelstück konnte nicht aktualisiert werden'; END IF;
    needed:=needed-take_qty;
  END LOOP;
  IF abs(needed)>epsilon THEN RAISE EXCEPTION 'Einzelstückabbuchung unvollständig'; END IF;
  SELECT coalesce(sum(CASE WHEN stock_unit='g' THEN remaining_weight_g
      WHEN remaining_weight_g>0 THEN 1 ELSE 0 END),0)
  INTO measured_qty FROM public.food_inventory_pieces
  WHERE lot_id=NEW.id AND inventory_id=NEW.inventory_id AND user_id=NEW.user_id;
  IF abs(measured_qty-after_qty)>epsilon THEN
    RAISE EXCEPTION 'Einzelstück- und Chargenrest nach Buchung nicht identisch';
  END IF;
  RETURN NEW;
END;
$function$;

-- No direct RPC invocation needed. Trigger executes with caller privileges.
REVOKE EXECUTE ON FUNCTION public.food_sync_measured_pieces_after_lot_consumption_v1() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS food_sync_measured_pieces_after_lot_consumption_v1 ON public.food_inventory_lots;
CREATE TRIGGER food_sync_measured_pieces_after_lot_consumption_v1
AFTER UPDATE OF unopened_packages,opened_packages,opened_remaining_quantity,opened_remaining_unit,package_quantity,package_unit
ON public.food_inventory_lots FOR EACH ROW
EXECUTE FUNCTION public.food_sync_measured_pieces_after_lot_consumption_v1();

-- Preserve the installed FIFO/FEFO and freezer logic. Exact anchors are
-- required; fail the migration rather than patch a changed function blindly.
DO $patch$
DECLARE
  fn regprocedure;
  d text;
  a text;
  b text;
BEGIN
  FOR fn IN SELECT unnest(ARRAY[
    'public.consume_food_inventory_lots(uuid,numeric,text)'::regprocedure,
    'public.consume_food_inventory_exact_lot_v1(uuid,numeric,text,uuid)'::regprocedure
  ]) LOOP
    d:=pg_get_functiondef(fn);
    IF position('mod.food_piece_stock_consume' IN d)>0 THEN CONTINUE; END IF;

    a:='  v_meat_oldest boolean:=false;';
    IF (length(d)-length(replace(d,a,'')))/length(a)<>1 THEN RAISE EXCEPTION 'Declaration anchor changed: %',fn; END IF;
    d:=replace(d,a,a||E'\n  v_piece_prev_context text:=current_setting(''mod.food_piece_stock_consume'',true);');

    a:='  for v_lot in';
    IF (length(d)-length(replace(d,a,'')))/length(a)<>1 THEN RAISE EXCEPTION 'Loop anchor changed: %',fn; END IF;
    b:=$body$  IF lower(btrim(coalesce(v_inventory_name,''))) NOT IN ('blockpaprika rot','blockpaprika gelb','blockpaprika grün')
     AND lower(btrim(coalesce(p_unit,''))) IN ('g','stück')
     AND v_untracked_consumed>0 AND EXISTS(
      SELECT 1 FROM public.food_inventory_pieces p WHERE p.user_id=v_user
      AND p.inventory_id=p_inventory_id AND p.lot_id IS NULL AND p.remaining_weight_g>0
    ) THEN RAISE EXCEPTION 'Ungeklärter Einzelstück-Altbestand: bitte zuerst Charge zuordnen'; END IF;
  PERFORM set_config('mod.food_piece_stock_consume','on',true);

$body$;
    d:=replace(d,a,b||a);

    a:='  return jsonb_build_object('||E'\n'||'    ''tracked_consumed'',greatest(';
    IF (length(d)-length(replace(d,a,'')))/length(a)<>1 THEN RAISE EXCEPTION 'Return anchor changed: %',fn; END IF;
    d:=replace(d,a,'  PERFORM set_config(''mod.food_piece_stock_consume'',coalesce(v_piece_prev_context,''''),true);'||E'\n'||a);
    EXECUTE d;
  END LOOP;

  -- The complete-meal override loop already routes to the exact lot. Pass
  -- its explicit physical piece to the common hook without changing the
  -- existing food movement, snapshot, freezer or paprika behavior.
  fn:='public.complete_food_meal_core_wholepack(uuid)'::regprocedure;
  d:=pg_get_functiondef(fn);
  IF position('mod.food_piece_selection_id' IN d)=0 THEN
    a:='  v_piece_weight_g numeric;';
    IF (length(d)-length(replace(d,a,'')))/length(a)<>1 THEN RAISE EXCEPTION 'Meal declaration anchor changed'; END IF;
    d:=replace(d,a,a||E'\n  v_selected_piece_lot uuid;\n  v_prev_piece_selection text;');
    a:='        if nullif(v_override->>''lot_id'','''') is not null then';
    IF (length(d)-length(replace(d,a,'')))/length(a)<>1 THEN RAISE EXCEPTION 'Meal override anchor changed'; END IF;
    b:=$body$        v_prev_piece_selection:=current_setting('mod.food_piece_selection_id',true);
        IF nullif(v_override->>'piece_id','') IS NOT NULL
           AND lower(btrim(v_family_stock.name)) NOT IN ('blockpaprika rot','blockpaprika gelb','blockpaprika grün') THEN
          SELECT p.lot_id INTO v_selected_piece_lot FROM public.food_inventory_pieces p
          WHERE p.id::text=v_override->>'piece_id' AND p.user_id=v_user
            AND p.inventory_id=v_family_stock.id AND p.remaining_weight_g>0;
          IF NOT FOUND OR v_selected_piece_lot IS NULL OR
             (nullif(v_override->>'lot_id','') IS NOT NULL AND v_override->>'lot_id'<>v_selected_piece_lot::text) THEN
            RAISE EXCEPTION 'Ausgewähltes Einzelstück hat keine passende verfügbare Charge';
          END IF;
          v_override:=v_override||jsonb_build_object('lot_id',v_selected_piece_lot);
        END IF;
        PERFORM set_config('mod.food_piece_selection_id',coalesce(v_override->>'piece_id',''),true);
$body$;
    d:=replace(d,a,b||a);
    a:='          perform public.consume_food_inventory_lots_for_meal(v_family_stock.id,v_override_quantity,v_family_stock.unit,v_ing.id);'||E'\n        end if;';
    IF (length(d)-length(replace(d,a,'')))/length(a)<>1 THEN RAISE EXCEPTION 'Meal override exit anchor changed'; END IF;
    d:=replace(d,a,a||E'\n        PERFORM set_config(''mod.food_piece_selection_id'',coalesce(v_prev_piece_selection,''''),true);');
    EXECUTE d;
  END IF;

  -- Inventory corrections and spoilage use the same lot reduction routine.
  -- Update remaining stock without inventing a consumption time.
  fn:='public.adjust_food_inventory(uuid,numeric,text,text)'::regprocedure;
  d:=pg_get_functiondef(fn);
  IF position('mod.food_piece_stock_reason' IN d)=0 THEN
    a:='  v_new public.food_inventory%rowtype;';
    IF (length(d)-length(replace(d,a,'')))/length(a)<>1 THEN RAISE EXCEPTION 'Adjustment declaration anchor changed'; END IF;
    d:=replace(d,a,a||E'\n  v_prev_piece_reason text:=current_setting(''mod.food_piece_stock_reason'',true);');
    a:='    perform public.consume_food_inventory_lots(';
    IF (length(d)-length(replace(d,a,'')))/length(a)<>1 THEN RAISE EXCEPTION 'Adjustment call anchor changed'; END IF;
    d:=replace(d,a,'    PERFORM set_config(''mod.food_piece_stock_reason'',''adjustment'',true);'||E'\n'||a);
    a:='      v_old.unit'||E'\n    );';
    IF (length(d)-length(replace(d,a,'')))/length(a)<>1 THEN RAISE EXCEPTION 'Adjustment call exit anchor changed'; END IF;
    d:=replace(d,a,a||E'\n    PERFORM set_config(''mod.food_piece_stock_reason'',coalesce(v_prev_piece_reason,''''),true);');
    EXECUTE d;
  END IF;

  fn:='public.archive_food_inventory(uuid,text)'::regprocedure;
  d:=pg_get_functiondef(fn);
  IF position('mod.food_piece_stock_reason' IN d)=0 THEN
    a:='v_spoil boolean:=';
    IF (length(d)-length(replace(d,a,'')))/length(a)<>1 THEN RAISE EXCEPTION 'Archive declaration anchor changed'; END IF;
    d:=replace(d,a,'v_prev_piece_reason text:=current_setting(''mod.food_piece_stock_reason'',true); '||a);
    a:='   if v_old.quantity>0 then perform public.consume_food_inventory_lots(p_inventory_id,v_old.quantity,v_old.unit); end if;';
    IF (length(d)-length(replace(d,a,'')))/length(a)<>1 THEN RAISE EXCEPTION 'Archive call anchor changed'; END IF;
    b:=$body$   if v_old.quantity>0 then
     perform set_config('mod.food_piece_stock_reason','spoilage',true);
     perform public.consume_food_inventory_lots(p_inventory_id,v_old.quantity,v_old.unit);
     perform set_config('mod.food_piece_stock_reason',coalesce(v_prev_piece_reason,''),true);
   end if;$body$;
    d:=replace(d,a,b);
    EXECUTE d;
  END IF;
END;
$patch$;

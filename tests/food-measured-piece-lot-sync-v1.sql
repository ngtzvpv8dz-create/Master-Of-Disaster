-- Run after the migration, in a transaction with an authenticated test user.
-- All fixture data is rolled back; never run outside a rollback transaction.
DO $test$
DECLARE
  u uuid:=auth.uid();
  a uuid; b uuid; c uuid; d uuid; e uuid; f uuid;
  l1 uuid; l2 uuid; l3 uuid; l4 uuid; l5 uuid; l6 uuid;
  p1 uuid; p2 uuid; p3 uuid; p4 uuid; p5 uuid; p6 uuid;
  prod uuid; meal uuid; meal_bad uuid;
  n integer;
BEGIN
  IF u IS NULL THEN RAISE EXCEPTION 'Test requires an authenticated user'; END IF;
  SELECT coalesce(max(sort_order),0)+1 INTO n FROM public.food_inventory WHERE user_id=u;

  -- Two lots: opened piece first, then the next exact lot; repeat and verify.
  INSERT INTO public.food_inventory(user_id,name,family_name,quantity,unit,quantity_label,tone,sort_order)
    VALUES(u,'__mod_piece_sync_g','__mod_piece_sync_g',638,'g','638 g','stock',n) RETURNING id INTO a;
  INSERT INTO public.food_inventory_lots(user_id,inventory_id,package_quantity,package_unit,opened_packages,opened_remaining_quantity,opened_remaining_unit,purchased_on)
    VALUES(u,a,468,'g',1,256,'g','2026-01-01') RETURNING id INTO l1;
  INSERT INTO public.food_inventory_lots(user_id,inventory_id,package_quantity,package_unit,unopened_packages,purchased_on)
    VALUES(u,a,382,'g',1,'2026-01-02') RETURNING id INTO l2;
  INSERT INTO public.food_inventory_pieces(user_id,inventory_id,lot_id,piece_index,produce_kind,color,weight_g,remaining_weight_g,status)
    VALUES(u,a,l1,1,'test','grün',468,256,'partial') RETURNING id INTO p1;
  INSERT INTO public.food_inventory_pieces(user_id,inventory_id,lot_id,piece_index,produce_kind,color,weight_g,remaining_weight_g)
    VALUES(u,a,l2,1,'test','grün',382,382) RETURNING id INTO p2;
  PERFORM public.consume_food_inventory(a,100,'g',638);
  IF (SELECT quantity FROM public.food_inventory WHERE id=a)<>538
     OR (SELECT remaining_weight_g FROM public.food_inventory_pieces WHERE id=p1)<>156
     OR (SELECT remaining_weight_g FROM public.food_inventory_pieces WHERE id=p2)<>382
     OR (SELECT opened_remaining_quantity FROM public.food_inventory_lots WHERE id=l1)<>156 THEN
    RAISE EXCEPTION 'FAIL: single-piece partial lot consumption';
  END IF;
  PERFORM public.consume_food_inventory(a,206,'g',538);
  IF (SELECT quantity FROM public.food_inventory WHERE id=a)<>332
     OR (SELECT status FROM public.food_inventory_pieces WHERE id=p1)<>'consumed'
     OR (SELECT consumed_at FROM public.food_inventory_pieces WHERE id=p1) IS NULL
     OR (SELECT remaining_weight_g FROM public.food_inventory_pieces WHERE id=p2)<>332
     OR (SELECT opened_remaining_quantity FROM public.food_inventory_lots WHERE id=l2)<>332
     OR (SELECT count(*) FROM public.food_inventory_movements WHERE inventory_id=a AND kind='consume')<>2 THEN
    RAISE EXCEPTION 'FAIL: cross-lot consumption';
  END IF;
  PERFORM public.adjust_food_inventory(a,300,'Test-Korrektur',NULL);
  IF (SELECT remaining_weight_g FROM public.food_inventory_pieces WHERE id=p2)<>300
     OR (SELECT consumed_at FROM public.food_inventory_pieces WHERE id=p2) IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: adjustment';
  END IF;

  -- Three measured pieces sharing a single lot. The selected second piece
  -- must be used even though the first is older in piece order.
  INSERT INTO public.food_inventory(user_id,name,family_name,quantity,unit,quantity_label,tone,sort_order)
    VALUES(u,'__mod_piece_sync_multi','__mod_piece_sync_multi',598,'g','598 g','stock',n+1) RETURNING id INTO b;
  INSERT INTO public.shopping_products(user_id,product_name,inventory_id,category,ingredient_family_name,nutrition_per_100)
    VALUES(u,'__mod_piece_sync_multi',b,'Gemüse','__mod_piece_sync_multi',
    '{"basis":"per_100_g","energy_kcal":86,"protein_g":1.5,"fat_g":0.1,"carbohydrates_g":17}')
    RETURNING id INTO prod;
  INSERT INTO public.food_inventory_lots(user_id,inventory_id,product_id,package_quantity,package_unit,unopened_packages)
    VALUES(u,b,prod,598,'g',1) RETURNING id INTO l3;
  INSERT INTO public.food_inventory_pieces(user_id,inventory_id,lot_id,piece_index,produce_kind,color,weight_g,remaining_weight_g)
    VALUES(u,b,l3,1,'test','orange',155,155) RETURNING id INTO p3;
  INSERT INTO public.food_inventory_pieces(user_id,inventory_id,lot_id,piece_index,produce_kind,color,weight_g,remaining_weight_g)
    VALUES(u,b,l3,2,'test','orange',257,257) RETURNING id INTO p4;
  INSERT INTO public.food_inventory_pieces(user_id,inventory_id,lot_id,piece_index,produce_kind,color,weight_g,remaining_weight_g)
    VALUES(u,b,l3,3,'test','orange',186,186) RETURNING id INTO p5;
  INSERT INTO public.food_meals(user_id,meal_date,meal_type,title,status,sort_order)
    VALUES(u,'2099-12-03','dinner','__mod_piece_sync_meal','planned',1) RETURNING id INTO meal;
  INSERT INTO public.food_meal_ingredients(user_id,meal_id,label,name,quantity,unit,sort_order,inventory_id,allocation_override,explicit_stock_selection)
    VALUES(u,meal,'100 g __mod_piece_sync_multi','__mod_piece_sync_multi',100,'g',1,b,
      jsonb_build_array(jsonb_build_object('inventory_id',b,'lot_id',l3,'product_id',prod,'piece_id',p4,'quantity',100,'unit','g')),true);
  PERFORM public.complete_food_meal(meal);
  PERFORM public.complete_food_meal(meal); -- idempotent
  IF (SELECT quantity FROM public.food_inventory WHERE id=b)<>498
     OR (SELECT remaining_weight_g FROM public.food_inventory_pieces WHERE id=p3)<>155
     OR (SELECT remaining_weight_g FROM public.food_inventory_pieces WHERE id=p4)<>157
     OR (SELECT remaining_weight_g FROM public.food_inventory_pieces WHERE id=p5)<>186
     OR (SELECT count(*) FROM public.food_inventory_movements WHERE inventory_id=b AND kind='consume')<>1
     OR (SELECT status FROM public.food_meals WHERE id=meal)<>'completed' THEN
    RAISE EXCEPTION 'FAIL: explicit meal piece and idempotence';
  END IF;
  -- A piece overdraw must fail even though the lot has ample total stock.
  INSERT INTO public.food_meals(user_id,meal_date,meal_type,title,status,sort_order)
    VALUES(u,'2099-12-04','dinner','__mod_piece_sync_bad_meal','planned',1) RETURNING id INTO meal_bad;
  INSERT INTO public.food_meal_ingredients(user_id,meal_id,label,name,quantity,unit,sort_order,inventory_id,allocation_override,explicit_stock_selection)
    VALUES(u,meal_bad,'200 g __mod_piece_sync_multi','__mod_piece_sync_multi',200,'g',1,b,
      jsonb_build_array(jsonb_build_object('inventory_id',b,'lot_id',l3,'product_id',prod,'piece_id',p4,'quantity',200,'unit','g')),true);
  BEGIN
    PERFORM public.complete_food_meal(meal_bad);
    RAISE EXCEPTION 'FAIL: overdraw unexpectedly accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Ausgewähltes Einzelstück%' THEN RAISE; END IF;
  END;
  IF (SELECT quantity FROM public.food_inventory WHERE id=b)<>498
     OR (SELECT remaining_weight_g FROM public.food_inventory_pieces WHERE id=p4)<>157
     OR (SELECT status FROM public.food_meals WHERE id=meal_bad)<>'planned' THEN
    RAISE EXCEPTION 'FAIL: overdraw rollback';
  END IF;
  PERFORM public.consume_food_inventory(b,157,'g',498);
  PERFORM public.consume_food_inventory(b,160,'g',341);
  IF (SELECT quantity FROM public.food_inventory WHERE id=b)<>181
     OR (SELECT remaining_weight_g FROM public.food_inventory_pieces WHERE id=p3)<>0
     OR (SELECT remaining_weight_g FROM public.food_inventory_pieces WHERE id=p4)<>0
     OR (SELECT remaining_weight_g FROM public.food_inventory_pieces WHERE id=p5)<>181 THEN
    RAISE EXCEPTION 'FAIL: partial-first within a multi-piece lot';
  END IF;

  -- Whole pieces: count in stock, grams remain specific to the actual piece.
  INSERT INTO public.food_inventory(user_id,name,family_name,quantity,unit,quantity_label,tone,sort_order)
    VALUES(u,'__mod_piece_sync_count','__mod_piece_sync_count',2,'Stück','2 Stück','stock',n+2) RETURNING id INTO c;
  INSERT INTO public.food_inventory_lots(user_id,inventory_id,package_quantity,package_unit,unopened_packages)
    VALUES(u,c,2,'Stück',1) RETURNING id INTO l4;
  INSERT INTO public.food_inventory_pieces(user_id,inventory_id,lot_id,piece_index,produce_kind,color,weight_g,remaining_weight_g)
    VALUES(u,c,l4,1,'test','grün',120,120) RETURNING id INTO p6;
  INSERT INTO public.food_inventory_pieces(user_id,inventory_id,lot_id,piece_index,produce_kind,color,weight_g,remaining_weight_g)
    VALUES(u,c,l4,2,'test','grün',140,140);
  PERFORM public.consume_food_inventory(c,1,'Stück',2);
  IF (SELECT quantity FROM public.food_inventory WHERE id=c)<>1
     OR (SELECT status FROM public.food_inventory_pieces WHERE id=p6)<>'consumed'
     OR (SELECT sum(remaining_weight_g) FROM public.food_inventory_pieces WHERE inventory_id=c)<>140 THEN
    RAISE EXCEPTION 'FAIL: whole-piece consumption';
  END IF;
  BEGIN
    PERFORM public.consume_food_inventory(c,0.5,'Stück',1);
    RAISE EXCEPTION 'FAIL: fractional piece unexpectedly accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%nur als ganze Stücke%' THEN RAISE; END IF;
  END;
  IF (SELECT quantity FROM public.food_inventory WHERE id=c)<>1 THEN RAISE EXCEPTION 'FAIL: fractional rollback'; END IF;

  -- Ordinary bulk goods: no fabricated piece records or new restrictions.
  INSERT INTO public.food_inventory(user_id,name,family_name,quantity,unit,quantity_label,tone,sort_order)
    VALUES(u,'__mod_piece_sync_bulk','__mod_piece_sync_bulk',300,'g','300 g','stock',n+3) RETURNING id INTO d;
  INSERT INTO public.food_inventory_lots(user_id,inventory_id,package_quantity,package_unit,unopened_packages)
    VALUES(u,d,300,'g',1);
  PERFORM public.consume_food_inventory(d,50,'g',300);
  IF (SELECT quantity FROM public.food_inventory WHERE id=d)<>250
     OR EXISTS(SELECT 1 FROM public.food_inventory_pieces WHERE inventory_id=d) THEN
    RAISE EXCEPTION 'FAIL: ordinary bulk stock';
  END IF;

  -- A stale lot and an unlinked historical piece must fail safely, not cause
  -- a silently fabricated piece allocation.
  INSERT INTO public.food_inventory(user_id,name,family_name,quantity,unit,quantity_label,tone,sort_order)
    VALUES(u,'__mod_piece_sync_stale','__mod_piece_sync_stale',100,'g','100 g','stock',n+4) RETURNING id INTO e;
  INSERT INTO public.food_inventory_lots(user_id,inventory_id,package_quantity,package_unit,unopened_packages)
    VALUES(u,e,100,'g',1) RETURNING id INTO l5;
  INSERT INTO public.food_inventory_pieces(user_id,inventory_id,lot_id,piece_index,produce_kind,color,weight_g,remaining_weight_g)
    VALUES(u,e,l5,1,'test','grün',90,90);
  BEGIN
    PERFORM public.consume_food_inventory(e,10,'g',100);
    RAISE EXCEPTION 'FAIL: mismatch unexpectedly accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%stimmt nicht mit Charge überein%' THEN RAISE; END IF;
  END;
  IF (SELECT quantity FROM public.food_inventory WHERE id=e)<>100
     OR (SELECT unopened_packages FROM public.food_inventory_lots WHERE id=l5)<>1 THEN
    RAISE EXCEPTION 'FAIL: mismatch rollback';
  END IF;
  INSERT INTO public.food_inventory(user_id,name,family_name,quantity,unit,quantity_label,tone,sort_order)
    VALUES(u,'__mod_piece_sync_unlinked','__mod_piece_sync_unlinked',100,'g','100 g','stock',n+5) RETURNING id INTO f;
  INSERT INTO public.food_inventory_pieces(user_id,inventory_id,piece_index,produce_kind,color,weight_g,remaining_weight_g)
    VALUES(u,f,1,'test','grün',100,100);
  BEGIN
    PERFORM public.consume_food_inventory(f,10,'g',100);
    RAISE EXCEPTION 'FAIL: unlinked piece unexpectedly accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Ungeklärter Einzelstück-Altbestand%' THEN RAISE; END IF;
  END;
  IF (SELECT quantity FROM public.food_inventory WHERE id=f)<>100 THEN RAISE EXCEPTION 'FAIL: unlinked rollback'; END IF;

  IF nullif(current_setting('mod.food_piece_stock_consume',true),'') IS NOT NULL
     OR nullif(current_setting('mod.food_piece_selection_id',true),'') IS NOT NULL
     OR nullif(current_setting('mod.food_piece_stock_reason',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: leaked transaction context';
  END IF;
END;
$test$;

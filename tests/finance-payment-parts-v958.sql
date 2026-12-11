-- Must be run on the isolated CI fixture (or in an explicit rollback transaction).
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
DO $test$
DECLARE
 u uuid:=auth.uid(); v uuid:='22222222-2222-4222-8222-222222222222';
 o uuid; a uuid; b uuid; other uuid; x uuid; p jsonb; fullp jsonb; blocked boolean;
BEGIN
 INSERT INTO public.finance_transactions(user_id,merchant,total_amount,transaction_type,category)
 VALUES(u,'Start',1000,'transfer','Anfangsbestand');
 INSERT INTO public.finance_transactions(user_id,merchant,total_amount,payment_method)
 VALUES(u,'Bar',20,'Bargeld – nicht Girokonto');
 INSERT INTO public.finance_transactions(user_id,merchant,total_amount,booking_status,bank_reference)
 VALUES(u,'Amazon',54.49,'not_visible','order1') RETURNING id INTO o;
 INSERT INTO public.finance_items(user_id,transaction_id,item_name,total_price) VALUES(u,o,'Mantel',26.59) RETURNING id INTO a;
 INSERT INTO public.finance_items(user_id,transaction_id,item_name,total_price) VALUES(u,o,'Tuch',27.90) RETURNING id INTO b;
 p:=jsonb_build_array(jsonb_build_object('id','p1','amount_cents',2659,'status','pending','bank_reference','bank1','allocations',jsonb_build_array(jsonb_build_object('item_id',a,'amount_cents',2659))));
 UPDATE public.finance_transactions SET bank_payment_parts=p WHERE id=o;
 IF public.finance_current_balance()<>1000 OR (SELECT booking_status FROM public.finance_transactions WHERE id=o)<>'not_visible' THEN RAISE EXCEPTION 'FAIL pending partial'; END IF;
 UPDATE public.finance_transactions SET bank_payment_parts=p WHERE id=o;
 IF public.finance_current_balance()<>1000 THEN RAISE EXCEPTION 'FAIL idempotency'; END IF;
 -- A status change must not mark the entire order paid.
 p:=jsonb_set(jsonb_set(p,'{0,status}','"booked"'),'{0,bank_booking_date}','"2026-12-12"');
 UPDATE public.finance_transactions SET bank_payment_parts=p,booking_status='booked' WHERE id=o;
 IF public.finance_current_balance()<>973.41 OR (SELECT booking_status FROM public.finance_transactions WHERE id=o)<>'not_visible' THEN RAISE EXCEPTION 'FAIL booked partial'; END IF;
 fullp:=p||jsonb_build_array(jsonb_build_object('id','p2','amount_cents',2790,'status','pending','bank_reference','bank2','allocations',jsonb_build_array(jsonb_build_object('item_id',b,'amount_cents',2790))));
 UPDATE public.finance_transactions SET bank_payment_parts=fullp WHERE id=o;
 IF public.finance_current_balance()<>973.41 OR (SELECT booking_status FROM public.finance_transactions WHERE id=o)<>'pending' THEN RAISE EXCEPTION 'FAIL fully visible'; END IF;
 fullp:=jsonb_set(jsonb_set(fullp,'{1,status}','"booked"'),'{1,bank_booking_date}','"2026-12-13"');
 UPDATE public.finance_transactions SET bank_payment_parts=fullp WHERE id=o;
 IF public.finance_current_balance()<>945.51 OR (SELECT booking_status FROM public.finance_transactions WHERE id=o)<>'booked' OR (SELECT bank_booking_date FROM public.finance_transactions WHERE id=o)<>date '2026-12-13' THEN RAISE EXCEPTION 'FAIL fully settled'; END IF;
 -- Stale pending snapshot must never overwrite booked evidence.
 blocked:=false; BEGIN UPDATE public.finance_transactions SET bank_payment_parts=p WHERE id=o; EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'FAIL booked part lost through stale update'; END IF;
 -- A duplicate screenshot or excess amount must be rejected.
 blocked:=false; BEGIN UPDATE public.finance_transactions SET bank_payment_parts=fullp||p WHERE id=o; EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'FAIL duplicate accepted'; END IF;
 blocked:=false; BEGIN UPDATE public.finance_transactions SET total_amount=50 WHERE id=o; EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'FAIL shrinking settled order'; END IF;
 blocked:=false; BEGIN UPDATE public.finance_items SET total_price=1 WHERE id=a; EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'FAIL shrinking allocated item'; END IF;
 blocked:=false; BEGIN DELETE FROM public.finance_items WHERE id=a; EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'FAIL allocated item deleted'; END IF;
 blocked:=false; BEGIN UPDATE public.finance_transactions SET bank_payment_parts='[]' WHERE id=o; EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'FAIL dropping paid evidence'; END IF;
 -- Cross-order references and foreign article allocations cannot be reused.
 INSERT INTO public.finance_transactions(user_id,merchant,total_amount,booking_status,bank_reference)
 VALUES(u,'Other',30,'not_visible','order2') RETURNING id INTO other;
 INSERT INTO public.finance_items(user_id,transaction_id,item_name,total_price) VALUES(u,other,'Other item',30) RETURNING id INTO x;
 blocked:=false; BEGIN UPDATE public.finance_transactions SET bank_payment_parts=p WHERE id=other; EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'FAIL reused bank reference'; END IF;
 blocked:=false; BEGIN INSERT INTO public.finance_transactions(user_id,merchant,total_amount,booking_status,bank_reference) VALUES(u,'Duplicate bank',26.59,'pending','bank1'); EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'FAIL duplicate legacy bank ref'; END IF;
 blocked:=false; BEGIN UPDATE public.finance_transactions SET bank_payment_parts=jsonb_set(p,'{0,bank_reference}','"unique-other"') WHERE id=other; EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'FAIL cross-order article'; END IF;
 -- Unknown allocation is allowed, but bank amount remains exact.
 UPDATE public.finance_transactions SET bank_payment_parts=jsonb_build_array(jsonb_build_object('id','p3','amount_cents',500,'status','booked','bank_reference','bank3','bank_booking_date','2026-12-13')) WHERE id=other;
 IF public.finance_current_balance()<>940.51 THEN RAISE EXCEPTION 'FAIL unallocated booked part'; END IF;
 -- RLS remains authoritative even for the new JSON field.
 PERFORM set_config('request.jwt.claim.sub',v::text,true);
 IF EXISTS(SELECT 1 FROM public.finance_transactions WHERE id=o) OR public.finance_current_balance()<>0 THEN RAISE EXCEPTION 'FAIL foreign data visible'; END IF;
 UPDATE public.finance_transactions SET bank_payment_parts='[]' WHERE id=o;
 IF FOUND THEN RAISE EXCEPTION 'FAIL foreign update'; END IF;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 IF public.finance_current_balance()<>940.51 THEN RAISE EXCEPTION 'FAIL regression balance'; END IF;
END $test$;
ROLLBACK;

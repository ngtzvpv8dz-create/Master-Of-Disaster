-- V958: one purchase, independently reconciled bank payments.
-- Empty arrays preserve the existing booking model. No historical data is rewritten.
-- Store integer cents and the evidence/allocations atomically on the existing
-- owner-protected, backup-audited purchase row; no second expense row is created.
ALTER TABLE public.finance_transactions
  ADD COLUMN IF NOT EXISTS bank_payment_parts jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE OR REPLACE FUNCTION public.finance_validate_bank_parts_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO public, pg_temp AS $$
DECLARE
  p jsonb; a jsonb; it record; ref text; part_key text;
  refs text[] := ARRAY[]::text[]; keys text[] := ARRAY[]::text[];
  seen numeric := 0; booked numeric := 0; amount numeric; allocated numeric;
  all_allocations jsonb := '[]'::jsonb; last_date date; d date;
BEGIN
  IF jsonb_typeof(NEW.bank_payment_parts) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Teilzahlungen müssen eine Liste sein';
  END IF;
  IF NEW.bank_payment_parts = '[]'::jsonb THEN
    IF nullif(btrim(NEW.bank_reference),'') IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('finance-bank-parts:'||NEW.user_id::text,0));
      IF EXISTS (
        SELECT 1 FROM public.finance_transactions t
        CROSS JOIN LATERAL jsonb_array_elements(t.bank_payment_parts) other
        WHERE t.user_id=NEW.user_id AND t.id<>NEW.id AND btrim(other->>'bank_reference')=btrim(NEW.bank_reference)
      ) THEN RAISE EXCEPTION 'Bankreferenz bereits als Teilzahlung erfasst'; END IF;
    END IF;
    IF TG_OP='UPDATE' THEN
      IF OLD.bank_payment_parts <> '[]'::jsonb
         AND EXISTS (SELECT 1 FROM jsonb_array_elements(OLD.bank_payment_parts) x WHERE x->>'status'='booked') THEN
        RAISE EXCEPTION 'Gebuchte Teilzahlungen nicht ungeprüft entfernen';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.transaction_type <> 'expense' OR NEW.currency <> 'EUR'
     OR coalesce(NEW.payment_method,'')='Bargeld – nicht Girokonto'
     OR NEW.total_amount <= 0 OR NEW.total_amount*100 <> trunc(NEW.total_amount*100) THEN
    RAISE EXCEPTION 'Teilzahlungen nur für positive EUR-Giroausgaben in Cent';
  END IF;
  -- Serializes bank reference checks per owner, including different orders.
  PERFORM pg_advisory_xact_lock(hashtextextended('finance-bank-parts:'||NEW.user_id::text,0));
  FOR p IN SELECT value FROM jsonb_array_elements(NEW.bank_payment_parts) LOOP
    IF jsonb_typeof(p) IS DISTINCT FROM 'object'
       OR jsonb_typeof(p->'amount_cents') IS DISTINCT FROM 'number'
       OR coalesce(p->>'amount_cents','') !~ '^[1-9][0-9]{0,14}$'
       OR coalesce(p->>'status','') NOT IN ('pending','booked') THEN
      RAISE EXCEPTION 'Ungültige Teilzahlung';
    END IF;
    part_key:=nullif(btrim(p->>'id'),''); ref:=nullif(btrim(p->>'bank_reference'),'');
    IF part_key IS NULL OR ref IS NULL OR part_key=ANY(keys) OR ref=ANY(refs) THEN
      RAISE EXCEPTION 'Teilzahlungs-ID oder Bankreferenz fehlt bzw. ist doppelt';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.finance_transactions t
      CROSS JOIN LATERAL jsonb_array_elements(t.bank_payment_parts) other
      WHERE t.user_id=NEW.user_id AND t.id<>NEW.id AND btrim(other->>'bank_reference')=ref
    ) OR EXISTS (
      SELECT 1 FROM public.finance_transactions t
      WHERE t.user_id=NEW.user_id AND t.id<>NEW.id AND btrim(t.bank_reference)=ref
    ) THEN RAISE EXCEPTION 'Bankreferenz bereits einem anderen Kauf zugeordnet'; END IF;
    keys:=array_append(keys,part_key); refs:=array_append(refs,ref);
    amount:=(p->>'amount_cents')::numeric; seen:=seen+amount;
    IF p->>'status'='booked' THEN
      IF coalesce(p->>'bank_booking_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
        RAISE EXCEPTION 'Gebuchte Teilzahlung benötigt Bankbuchungsdatum';
      END IF;
      d:=(p->>'bank_booking_date')::date;
      booked:=booked+amount; last_date:=greatest(last_date,d);
    ELSIF nullif(p->>'bank_booking_date','') IS NOT NULL THEN
      RAISE EXCEPTION 'Vormerkung besitzt noch kein endgültiges Buchungsdatum';
    END IF;
    IF jsonb_typeof(coalesce(p->'allocations','[]'::jsonb)) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Artikelzuordnungen müssen eine Liste sein';
    END IF;
    allocated:=0;
    FOR a IN SELECT value FROM jsonb_array_elements(coalesce(p->'allocations','[]'::jsonb)) LOOP
      IF jsonb_typeof(a) IS DISTINCT FROM 'object'
         OR nullif(a->>'item_id','') IS NULL
         OR jsonb_typeof(a->'amount_cents') IS DISTINCT FROM 'number'
         OR coalesce(a->>'amount_cents','') !~ '^[1-9][0-9]{0,14}$' THEN
        RAISE EXCEPTION 'Ungültige Artikelzuordnung';
      END IF;
      allocated:=allocated+(a->>'amount_cents')::numeric;
      all_allocations:=all_allocations||jsonb_build_array(a);
    END LOOP;
    IF allocated>amount THEN RAISE EXCEPTION 'Artikelzuordnung größer als Teilzahlung'; END IF;
  END LOOP;
  IF seen>NEW.total_amount*100 THEN RAISE EXCEPTION 'Teilzahlungen überschreiten Bestellsumme'; END IF;
  FOR it IN
    SELECT (a1->>'item_id')::uuid AS item_id, sum((a1->>'amount_cents')::numeric) AS cents
    FROM jsonb_array_elements(all_allocations) a1 GROUP BY 1
  LOOP
    IF NOT EXISTS(
      SELECT 1 FROM public.finance_items i
      WHERE i.id=it.item_id AND i.transaction_id=NEW.id AND i.user_id=NEW.user_id
      AND it.cents<=100*(i.total_price-coalesce(i.discount_amount,0)+coalesce(i.deposit_amount,0)-coalesce(i.deposit_return_amount,0))
    ) THEN RAISE EXCEPTION 'Artikel gehört nicht zum Kauf oder wurde überbezahlt'; END IF;
  END LOOP;
  IF TG_OP='UPDATE' THEN
    -- A stale pending screenshot must never downgrade or erase already booked
    -- bank evidence. Explicit monetary corrections need a separate workflow.
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(OLD.bank_payment_parts) old_part
      WHERE old_part->>'status'='booked'
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(NEW.bank_payment_parts) new_part
        WHERE new_part->>'id'=old_part->>'id'
          AND new_part->>'status'='booked'
          AND new_part->>'amount_cents'=old_part->>'amount_cents'
          AND new_part->>'bank_reference'=old_part->>'bank_reference'
          AND new_part->>'bank_booking_date'=old_part->>'bank_booking_date'
      )
    ) THEN RAISE EXCEPTION 'Bereits gebuchte Teilzahlung nicht ungeprüft verändern'; END IF;
    IF OLD.bank_payment_parts='[]'::jsonb AND OLD.booking_status='booked' AND booked<>NEW.total_amount*100 THEN
      RAISE EXCEPTION 'Historisch abgeschlossener Kauf: nur vollständig belegte Teilzahlungen übernehmen';
    END IF;
  END IF;
  NEW.booking_status:=CASE WHEN booked=NEW.total_amount*100 THEN 'booked'
    WHEN seen=NEW.total_amount*100 THEN 'pending' ELSE 'not_visible' END;
  NEW.bank_booking_date:=CASE WHEN NEW.booking_status='booked' THEN last_date ELSE NULL END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS finance_validate_bank_parts_v1 ON public.finance_transactions;
CREATE TRIGGER finance_validate_bank_parts_v1 BEFORE INSERT OR UPDATE OF bank_payment_parts,total_amount,transaction_type,currency,payment_method,booking_status,bank_booking_date,bank_reference,user_id
  ON public.finance_transactions FOR EACH ROW EXECUTE FUNCTION public.finance_validate_bank_parts_v1();

-- Guard edits to allocated item amounts or identities. Ordinary description and
-- category edits remain available. Deleting a parent (if explicitly authorized)
-- retains the existing cascade behavior.
CREATE OR REPLACE FUNCTION public.finance_guard_allocated_item_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO public, pg_temp AS $$
DECLARE parts jsonb; assigned numeric;
BEGIN
  SELECT bank_payment_parts INTO parts FROM public.finance_transactions
    WHERE id=OLD.transaction_id AND user_id=OLD.user_id FOR UPDATE;
  SELECT coalesce(sum((a->>'amount_cents')::numeric),0) INTO assigned
    FROM jsonb_array_elements(coalesce(parts,'[]'::jsonb)) p
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(p->'allocations','[]'::jsonb)) a
    WHERE (a->>'item_id')::uuid=OLD.id;
  IF assigned>0 THEN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Zuerst Teilzahlungszuordnung korrigieren'; END IF;
    IF NEW.id<>OLD.id OR NEW.user_id<>OLD.user_id OR NEW.transaction_id<>OLD.transaction_id
       OR 100*(NEW.total_price-coalesce(NEW.discount_amount,0)+coalesce(NEW.deposit_amount,0)-coalesce(NEW.deposit_return_amount,0))<assigned THEN
      RAISE EXCEPTION 'Artikeländerung widerspricht Teilzahlung';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS finance_guard_allocated_item_v1 ON public.finance_items;
CREATE TRIGGER finance_guard_allocated_item_v1 BEFORE UPDATE OF id,user_id,transaction_id,total_price,discount_amount,deposit_amount,deposit_return_amount OR DELETE
  ON public.finance_items FOR EACH ROW EXECUTE FUNCTION public.finance_guard_allocated_item_v1();

-- Legacy rows and cash separation retain the previous behavior. For a purchase
-- with bank evidence only the booked portion affects the actual bank balance.
CREATE OR REPLACE FUNCTION public.finance_current_balance()
RETURNS numeric LANGUAGE sql STABLE SET search_path TO public AS $$
  SELECT coalesce(sum(CASE
    WHEN transaction_type='expense' AND bank_payment_parts<>'[]'::jsonb THEN
      -(SELECT coalesce(sum((p->>'amount_cents')::numeric),0)/100
        FROM jsonb_array_elements(bank_payment_parts) p WHERE p->>'status'='booked')
    WHEN booking_status<>'booked' THEN 0
    WHEN transaction_type='income' THEN total_amount
    WHEN transaction_type='expense' THEN -total_amount
    WHEN transaction_type='transfer' AND category='Anfangsbestand' THEN total_amount
    ELSE 0 END),0)
  FROM public.finance_transactions
  WHERE user_id=auth.uid() AND coalesce(payment_method,'')<>'Bargeld – nicht Girokonto';
$$;

-- Rollback-only integration test; run as database admin on V1 with the movement migration present.
-- No real item is changed; generated fixtures and their audit records are rolled back.
begin;
do $test$
declare
 u uuid; id text:='TEST-KIST-'||gen_random_uuid(); b1 text:='TEST-KIST-'||gen_random_uuid();
 b2 text:='TEST-KIST-'||gen_random_uuid(); r jsonb; i mega_sortierung.items%rowtype;
 req uuid:=gen_random_uuid(); old_ts timestamptz;
begin
 select user_id into u from mega_sortierung.items where is_active limit 1;
 if u is null then raise exception 'Owner fixture unavailable'; end if;
 insert into mega_sortierung.containers(code,name,user_id) values(b1,'Test home',u),(b2,'Test destination',u);
 insert into mega_sortierung.items(inventory_id,designation,user_id,current_container_code,current_section,status,verified_at,verification_method,details)
 values(id,'Test fixture',u,b1,'A','eingelagert',now(),'physical','{"keep":"value"}');
 select * into i from mega_sortierung.items where inventory_id=id;
 old_ts:=i.updated_at;
 if has_function_privilege('anon','public.kistology_snapshot_v2()','EXECUTE') or
    has_function_privilege('anon','public.kistology_move_item_v1(text,text,uuid,timestamptz,text,text,text,text,text,text,timestamptz)','EXECUTE') then
   raise exception 'Anonymous execute grant'; end if;
 if has_table_privilege('authenticated','mega_sortierung.items','UPDATE') then raise exception 'Unexpected direct write grant'; end if;
 perform set_config('request.jwt.claim.sub',u::text,true);
 execute 'set local role authenticated';
 r:=public.kistology_move_item_v1(id,'checkout',req,old_ts,'purpose','location','recipient','note');
 if r->>'status'<>'entnommen' then raise exception 'Checkout failed'; end if;
 r:=public.kistology_move_item_v1(id,'checkout',req,old_ts);
 if r->>'duplicate'<>'true' then raise exception 'Retry not idempotent'; end if;
 select * into i from mega_sortierung.items where inventory_id=id;
 if i.current_container_code is not null or i.current_section is not null or not i.is_active or i.details->>'keep'<>'value'
    or i.details->'temporary_checkout'->>'home_container'<>b1 or i.details->'temporary_checkout'->>'current_location'<>'location'
    or i.details->'temporary_checkout'->>'recipient'<>'recipient' then raise exception 'Checkout state wrong'; end if;
 if not exists(select 1 from jsonb_array_elements(public.kistology_snapshot_v2()->'items') x where x->>'source_id'=id and x->>'status'='entnommen') then raise exception 'Outside item not searchable'; end if;
 begin
   perform public.kistology_move_item_v1(id,'return',gen_random_uuid(),old_ts);
   raise exception 'Unexpected stale write';
 exception when raise_exception then if sqlerrm='Unexpected stale write' then raise; end if;
 end;
 begin
   perform public.kistology_move_item_v1(id,'checkout',gen_random_uuid(),i.updated_at);
   raise exception 'Unexpected second checkout';
 exception when raise_exception then if sqlerrm='Unexpected second checkout' then raise; end if;
 end;
 r:=public.kistology_move_item_v1(id,'return',gen_random_uuid(),i.updated_at);
 select * into i from mega_sortierung.items where inventory_id=id;
 if i.current_container_code is distinct from b1 or i.current_section is distinct from 'A' or i.status<>'eingelagert' then raise exception 'Return failed'; end if;
 r:=public.kistology_move_item_v1(id,'loan',gen_random_uuid(),i.updated_at,null,null,'borrower');
 select * into i from mega_sortierung.items where inventory_id=id;
 if i.status<>'ausgeliehen' or i.current_container_code is not null then raise exception 'Loan failed'; end if;
 begin
   perform public.kistology_move_item_v1(id,'relocate',gen_random_uuid(),i.updated_at,null,null,null,null,'missing-test-container');
   raise exception 'Unexpected unknown destination';
 exception when raise_exception then if sqlerrm='Unexpected unknown destination' then raise; end if;
 end;
 r:=public.kistology_move_item_v1(id,'relocate',gen_random_uuid(),i.updated_at,null,null,null,null,b2,'B');
 select * into i from mega_sortierung.items where inventory_id=id;
 if i.current_container_code is distinct from b2 or i.current_section is distinct from 'B' then raise exception 'Relocation failed'; end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin
   perform public.kistology_move_item_v1(id,'retire',gen_random_uuid(),i.updated_at);
   raise exception 'Unexpected foreign write';
 exception when raise_exception then if sqlerrm='Unexpected foreign write' then raise; end if;
 end;
 if jsonb_array_length(public.kistology_snapshot_v2()->'items')<>0 then raise exception 'Foreign snapshot leak'; end if;
 perform set_config('request.jwt.claim.sub',u::text,true);
 r:=public.kistology_move_item_v1(id,'retire',gen_random_uuid(),i.updated_at);
 select * into i from mega_sortierung.items where inventory_id=id;
 if i.is_active or i.status<>'ausgebucht' or i.current_container_code is not null or jsonb_array_length(i.details->'movement_history')<>5 then raise exception 'Archive/history wrong'; end if;
 if not exists(select 1 from jsonb_array_elements(public.kistology_snapshot_v2()->'items') x where x->>'source_id'=id and x->>'status'='ausgebucht') then raise exception 'Archive item not searchable'; end if;
 execute 'reset role';
end $test$;
rollback;

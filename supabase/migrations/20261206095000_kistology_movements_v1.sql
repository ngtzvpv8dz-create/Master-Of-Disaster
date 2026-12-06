-- KIST-011: owner-scoped movement API; old snapshot remains compatible.
create schema if not exists kistology_private;
revoke all on schema kistology_private from public, anon, authenticated;
grant usage on schema kistology_private to authenticated;

create or replace function public.kistology_snapshot_v2()
returns jsonb language sql stable security invoker set search_path = '' as $$
 select jsonb_build_object(
   'schema_version',2,'mode','movements',
   'containers',coalesce((select jsonb_agg(jsonb_build_object(
      'code',c.code,'name',c.name,'container_type',c.container_type,'dimensions',c.dimensions,'notes',c.notes,'updated_at',c.updated_at) order by c.code)
      from mega_sortierung.containers c where c.is_active and c.user_id=auth.uid()),'[]'::jsonb),
   'items',coalesce((select jsonb_agg(jsonb_build_object(
      'source_id',i.inventory_id,'designation',i.designation,'category',i.category,
      'container_code',i.current_container_code,'section',i.current_section,'status',i.status,
      'details',i.details,'verified_at',i.verified_at,'updated_at',i.updated_at,'is_active',i.is_active) order by i.inventory_id)
      from mega_sortierung.items i where i.user_id=auth.uid() and
       ((i.is_active and ((i.verified_at is not null and i.verification_method in ('physical','physisch bestätigt','physisch geprüft')) or i.details->'temporary_checkout'->>'state'='out')) or
        (not i.is_active and i.status='ausgebucht'))),'[]'::jsonb));
$$;
revoke all on function public.kistology_snapshot_v2() from public, anon, authenticated;
grant execute on function public.kistology_snapshot_v2() to authenticated;

-- No direct table write grants. The private implementation enforces owner, state,
-- idempotency, stale-write protection and valid destination. One atomic row update
-- stores the movement history independently of the current location.
create or replace function kistology_private.move_item(
 p_id text,p_action text,p_request_id uuid,p_expected_updated_at timestamptz,
 p_purpose text,p_location text,p_recipient text,p_note text,
 p_container text,p_section text,p_event_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 u uuid := auth.uid();
 i mega_sortierung.items%rowtype;
 d jsonb;
 checkout jsonb;
 history jsonb;
 movement jsonb;
 home_code text;
 home_section text;
 target_code text;
 target_section text;
 new_status text;
 active boolean;
 was_out boolean;
 recorded timestamptz := clock_timestamp();
begin
 if u is null then raise exception 'Anmeldung erforderlich'; end if;
 if p_id is null or p_request_id is null or p_expected_updated_at is null or
    p_action is null or p_action not in ('checkout','loan','return','relocate','retire') then
    raise exception 'Ungültiger Bewegungsvorgang'; end if;
 if greatest(length(p_purpose),length(p_location),length(p_recipient),length(p_note),length(p_section))>2000 then
    raise exception 'Eingabe zu lang (maximal 2000 Zeichen)'; end if;
 if p_event_at>recorded then raise exception 'Bewegungszeit liegt in der Zukunft'; end if;
 select * into i from mega_sortierung.items where inventory_id=p_id and user_id=u for update;
 if not found then raise exception 'Gegenstand nicht verfügbar'; end if;
 d:=coalesce(i.details,'{}'::jsonb);
 history:=coalesce(d->'movement_history','[]'::jsonb);
 if jsonb_typeof(history)<>'array' then raise exception 'Ungültige vorhandene Bewegungshistorie'; end if;
 if exists(select 1 from jsonb_array_elements(history) h where h->>'request_id'=p_request_id::text) then
   return jsonb_build_object('ok',true,'duplicate',true,'id',i.inventory_id,'status',i.status);
 end if;
 if i.updated_at is distinct from p_expected_updated_at then raise exception 'Gegenstand wurde geändert. Bitte neu laden.'; end if;
 if not i.is_active or i.verified_at is null or coalesce(i.verification_method,'') not in ('physical','physisch bestätigt','physisch geprüft') then raise exception 'Gegenstand nicht aktiv oder nicht physisch bestätigt'; end if;
 checkout:=coalesce(d->'temporary_checkout','{}'::jsonb);
 was_out:=coalesce(checkout->>'state'='out',false) or coalesce(i.status in ('entnommen','ausgeliehen','mobil / meist im Auto'),false);
 home_code:=case when was_out then coalesce(checkout->>'home_container',i.current_container_code,d->'inventory_detail'->>'excluded_from_container') else i.current_container_code end;
 home_section:=case when was_out then coalesce(checkout->>'home_section',i.current_section) else i.current_section end;
 active:=true;
 if p_action in ('checkout','loan') then
   if was_out or i.current_container_code is null or i.status is distinct from 'eingelagert' then raise exception 'Gegenstand ist nicht eingelagert'; end if;
   new_status:=case when p_action='loan' then 'ausgeliehen' else 'entnommen' end;
   checkout:=jsonb_build_object('state','out','home_container',home_code,'home_section',home_section,
      'purpose',nullif(btrim(p_purpose),''),'current_location',nullif(btrim(p_location),''),
      'recipient',nullif(btrim(p_recipient),''),'note',nullif(btrim(p_note),''),
      'confirmed_at',recorded,'actual_checkout_at',p_event_at,'return_status','offen','source','PWA');
 elsif p_action in ('return','relocate') then
   if p_action='return' and not was_out then raise exception 'Gegenstand ist nicht entnommen'; end if;
   target_code:=coalesce(nullif(btrim(p_container),''),case when p_action='return' then home_code end);
   if not exists(select 1 from mega_sortierung.containers c where c.code=target_code and c.user_id=u and c.is_active) then
     raise exception 'Aktive eigene Zielkiste erforderlich'; end if;
   target_section:=coalesce(nullif(btrim(p_section),''),case when p_action='return' and target_code=home_code then home_section end);
   new_status:='eingelagert';
   if was_out then checkout:=checkout||jsonb_build_object('state','returned','returned_at',p_event_at,'return_recorded_at',recorded,'return_status','abgeschlossen'); end if;
 else
   new_status:='ausgebucht'; active:=false;
   if was_out then checkout:=checkout||jsonb_build_object('state','retired','return_status','dauerhaft ausgebucht'); end if;
 end if;
 movement:=jsonb_build_object('request_id',p_request_id,'action',p_action,'recorded_at',recorded,'event_at',p_event_at,
   'from_status',i.status,'from_container',case when not was_out then i.current_container_code end,
   'from_section',case when not was_out then i.current_section end,'home_container',home_code,'home_section',home_section,
   'to_status',new_status,'to_container',target_code,'to_section',target_section,
   'purpose',nullif(btrim(p_purpose),''),'location',nullif(btrim(p_location),''),'recipient',nullif(btrim(p_recipient),''),'note',nullif(btrim(p_note),''),
   'previous_checkout',case when was_out then d->'temporary_checkout' end);
 d:=jsonb_set(d,array['movement_history'],history||jsonb_build_array(movement),true);
 if p_action in ('checkout','loan') or (was_out and checkout<>'{}'::jsonb) then
   d:=jsonb_set(d,array['temporary_checkout'],checkout,true); end if;
 update mega_sortierung.items set current_container_code=target_code,current_section=target_section,
   status=new_status,is_active=active,details=d,updated_at=recorded
 where inventory_id=p_id and user_id=u;
 return jsonb_build_object('ok',true,'id',p_id,'status',new_status,'updated_at',recorded);
end; $$;
revoke all on function kistology_private.move_item(text,text,uuid,timestamptz,text,text,text,text,text,text,timestamptz) from public, anon, authenticated;
grant execute on function kistology_private.move_item(text,text,uuid,timestamptz,text,text,text,text,text,text,timestamptz) to authenticated;

create or replace function public.kistology_move_item_v1(
 p_id text,p_action text,p_request_id uuid,p_expected_updated_at timestamptz,
 p_purpose text default null,p_location text default null,p_recipient text default null,p_note text default null,
 p_container text default null,p_section text default null,p_event_at timestamptz default null)
returns jsonb language sql security invoker set search_path = '' as $$
 select kistology_private.move_item(p_id,p_action,p_request_id,p_expected_updated_at,p_purpose,p_location,p_recipient,p_note,p_container,p_section,p_event_at);
$$;
revoke all on function public.kistology_move_item_v1(text,text,uuid,timestamptz,text,text,text,text,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.kistology_move_item_v1(text,text,uuid,timestamptz,text,text,text,text,text,text,timestamptz) to authenticated;

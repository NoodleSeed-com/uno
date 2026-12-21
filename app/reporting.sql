-- These columns store classification only. Test text and user prompts are never logged here.
alter table uno.turns add column if not exists test_assistant uuid references uno.assistants(id);
alter table uno.turns add column if not exists outcome text;
create index if not exists test_report on uno.turns(test_assistant,created_at desc) where test_assistant is not null;
create table if not exists uno.report_start(singleton boolean primary key default true check(singleton),started_at timestamptz not null default now());
insert into uno.report_start(singleton) values(true) on conflict do nothing;
create table if not exists uno.alerts(
 id uuid primary key default gen_random_uuid(),assistant_id uuid not null references uno.assistants(id) on delete cascade,
 kind text not null, source_id text not null, created_at timestamptz not null default clock_timestamp(),
 delivery text not null default 'off',attempts int not null default 0,next_at timestamptz not null default clock_timestamp()
);
create index if not exists alert_feed on uno.alerts(assistant_id,created_at desc);
create index if not exists alert_queue on uno.alerts(next_at) where delivery='queued';
create index if not exists alert_subject on uno.alerts(source_id);
create table if not exists uno.alert_marks(
 event_id uuid references uno.alerts(id) on delete cascade, actor text not null,
 seen boolean not null default false,is_read boolean not null default false,archived boolean not null default false,
 primary key(event_id,actor)
);
create table if not exists uno.alert_preferences(
 assistant_id uuid references uno.assistants(id) on delete cascade,actor text not null,
 kinds text[] not null,primary key(assistant_id,actor)
);
create table if not exists uno.alert_delivery(
 assistant_id uuid primary key references uno.assistants(id) on delete cascade, kinds text[] not null, binding text not null
);
-- Transactional event creation. No customer message, phone, address or form data in the feed.
create or replace function uno.alert_event() returns trigger language plpgsql as $$
declare
 target uuid; source text; category text; embed uuid;
begin
 if tg_op='DELETE' then
  if tg_table_name='review_threads' then delete from uno.alerts where kind='handoff' and source_id=old.sid;
  elsif tg_table_name='wa_threads' then delete from uno.alerts where kind='phone' and source_id=old.id::text;
  else delete from uno.alerts where kind='request' and source_id=old.id::text; end if;
  return old;
 end if;
 case tg_table_name
 when 'contacts' then
  if new.payload is null then
   delete from uno.alerts where kind='request' and source_id=new.id::text;
   return new;
  end if;
  if tg_op<>'INSERT' then return new;end if;
  category:='request';source:=new.id::text;embed:=new.embed_id;
 when 'review_threads' then
  if new.mode<>'requested' or (tg_op='UPDATE' and old.mode='requested') then return new;end if;
  category:='handoff';source:=new.sid;embed:=new.embed_id;
 when 'wa_threads' then
  if new.mode<>'requested' or (tg_op='UPDATE' and old.mode='requested') then return new;end if;
  category:='phone';source:=new.id::text;embed:=new.embed_id;
 when 'assistants' then
  if old.data->>'activation' is not distinct from new.data->>'activation' then return new;end if;
  category:=case when new.data#>>'{live,id}' is null then 'disabled' else 'release' end;
  target:=new.id;source:=new.data->>'activation';
 else
  if new.state<>'failed' or old.state='failed' then return new;end if;
  target:=new.assistant_id;source:=new.id::text;category:='knowledge';
 end case;
 if target is null then select id into target from uno.assistants where data->>'embedId'=embed::text; end if;
 if target is not null and source is not null then
  insert into uno.alerts(assistant_id,kind,source_id,delivery) values(target,category,source,
   case when exists(select 1 from uno.alert_delivery where assistant_id=target and category=any(kinds)) then 'queued' else 'off' end);
 end if;
 return new;
end $$;
create or replace trigger alert_contacts after insert or update of payload or delete on uno.contacts for each row execute function uno.alert_event();
create or replace trigger alert_web after insert or update of mode or delete on uno.review_threads for each row execute function uno.alert_event();
create or replace trigger alert_phone after insert or update of mode or delete on uno.wa_threads for each row execute function uno.alert_event();
create or replace trigger alert_live after update of data on uno.assistants for each row execute function uno.alert_event();
create or replace trigger alert_knowledge after update of state on uno.knowledge_indexes for each row execute function uno.alert_event();
create or replace trigger alert_site after update of state on uno.crawls for each row execute function uno.alert_event();

-- Keep sessions, completed answers, local submissions and external handoffs distinct.
create or replace view uno.report_activity as
 select a.space_id,a.id as assistant,t.request_key as ref,t.created_at as at,'website' as channel,'live' as environment,
 'question' as kind,coalesce(t.outcome,t.state) as status,t.sid from uno.turns t join uno.assistants a on a.data->>'embedId'=t.embed_id::text
 union all
 select a.space_id,a.id,t.request_key,t.created_at,'website','test','question',coalesce(t.outcome,t.state),null
 from uno.turns t join uno.assistants a on a.id=t.test_assistant where t.embed_id is null
 union all
 select a.space_id,a.id,i.event_id,i.created_at,'whatsapp','live',case when i.kind='human' then 'team' else 'message' end,i.state,i.sender
 from uno.inbox i join uno.assistants a on a.data->>'embedId'=i.embed_id::text
 union all
 select a.space_id,a.id,c.id::text,c.created_at,'website','live','request',c.state,c.sid
 from uno.contacts c join uno.assistants a on a.data->>'embedId'=c.embed_id::text where c.payload is not null
 union all
 select a.space_id,a.id,t.request_key,t.created_at,'shopify','live',t.kind,t.state,null
 from uno.shop_operations t join uno.assistants a on a.data->>'embedId'=t.embed_id::text
 union all
 select a.space_id,a.id,e.request_id::text,e.created_at,'website','live','team','saved',t.sid
 from uno.review_events e join uno.review_threads t on t.sid=e.sid join uno.assistants a on a.data->>'embedId'=t.embed_id::text where e.kind='reply';

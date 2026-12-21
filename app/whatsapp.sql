-- One live assistant per operator-configured phone. Default preserves legacy bindings.
drop index if exists uno.one_live_number;
create unique index if not exists live_phone_binding on uno.assistants
  ((coalesce(data#>>'{live,snapshot,whatsappNumber}','default')))
  where data#>>'{live,snapshot,whatsapp}'='true';

create table if not exists uno.wa_threads(
 id uuid primary key default gen_random_uuid(), embed_id uuid not null, activation uuid not null,
 sender text not null, binding text not null, mode text not null check(mode in ('consent','assistant','requested','team')),
 address text, consented_at timestamptz, revision integer not null default 0,
 updated_at timestamptz not null default now(), received_at timestamptz not null,
 unique(embed_id,activation,sender)
);
create index if not exists wa_threads_recent on uno.wa_threads(embed_id,updated_at desc);
alter table uno.inbox add column if not exists kind text not null default 'bot';
alter table uno.inbox add column if not exists thread_id uuid references uno.wa_threads(id) on delete set null;
alter table uno.inbox add column if not exists phone_key text not null default 'default';
alter table uno.inbox add column if not exists fingerprint text;
create index if not exists wa_thread_inbox on uno.inbox(thread_id);
create index if not exists wa_sender on uno.inbox(sender);
create table if not exists uno.wa_exchanges(
 event_id text primary key references uno.inbox(event_id) on delete cascade,
 thread_id uuid not null references uno.wa_threads(id) on delete cascade,
 customer text,answer text,created_at timestamptz not null default clock_timestamp()
);
create index if not exists wa_thread_time on uno.wa_exchanges(thread_id,created_at desc);
alter table uno.inbox add column if not exists author uuid;
create table if not exists uno.wa_preferences(sender text primary key, at timestamptz not null, stop boolean not null);

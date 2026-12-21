-- Only the application owns this schema. Runtime receives immutable content over HTTP.
create schema if not exists uno;
create table if not exists uno.migrations(version integer primary key, applied_at timestamptz default now());
create table if not exists uno.workspace(singleton boolean primary key check(singleton), password_hash text, data jsonb not null);
create table if not exists uno.sessions(token text primary key, expires_at timestamptz not null);
create table if not exists uno.limits(bucket text primary key, until_at timestamptz not null,hits integer not null);
create table if not exists uno.visitors(
  sid text primary key, origin text not null, activation uuid not null, notice text not null,
  withdrawn boolean not null default false, changed_at timestamptz default now(), accepted_at timestamptz default now()
);
create table if not exists uno.turns(
  request_key text primary key, sid text not null, activation uuid not null,
  state text not null, created_at timestamptz default now()
);
create table if not exists uno.inbox(
  event_id text primary key, sender text not null, activation uuid not null, payload text, state text not null,
  provider_id text unique, lease_until timestamptz, created_at timestamptz default now()
);
create table if not exists uno.optout(sender text primary key);
create index if not exists inbox_work on uno.inbox(state,created_at);
insert into uno.migrations(version) values(1) on conflict do nothing;

-- A callback can arrive before the sender records its provider ID.
create table if not exists uno.delivery(
 provider_id text primary key, state text not null, rank integer not null, created_at timestamptz default now()
);
-- Existing installations keep their original embed and release identities.
create table if not exists uno.spaces(
 id uuid primary key default gen_random_uuid(),profile jsonb not null, onboarded boolean not null default false, created_at timestamptz default now()
);
create table if not exists uno.assistants(
 id uuid primary key default gen_random_uuid(),space_id uuid not null references uno.spaces(id), data jsonb not null, created_at timestamptz default now()
);
create unique index if not exists unique_embed on uno.assistants ((data->>'embedId'));
alter table uno.sessions add column if not exists assistant_id uuid references uno.assistants(id);
alter table uno.turns add column if not exists embed_id uuid;
alter table uno.turns add column if not exists transcript text;
alter table uno.inbox add column if not exists embed_id uuid;
create index if not exists uno_turns_by_assistant on uno.turns(embed_id,created_at desc);
create index if not exists uno_inbox_by_assistant on uno.inbox(embed_id,created_at desc);
create table if not exists uno.setup_progress(assistant_id uuid primary key references uno.assistants(id), progress jsonb not null, updated_at timestamptz default now());
insert into uno.migrations(version) values(2) on conflict do nothing;

-- The installation owner uses the original owner credential.
-- Every other session is bound to a local identity and explicit workspace access.
create table if not exists uno.members(
 id uuid primary key default gen_random_uuid(),email text unique not null,password_hash text not null
);
create table if not exists uno.access(
 member_id uuid references uno.members(id) not null,space_id uuid references uno.spaces(id) not null,primary key(member_id,space_id)
);
create table if not exists uno.invites(
 id uuid primary key default gen_random_uuid(),space_id uuid not null references uno.spaces(id),
 email text not null,secret text unique not null,expires_at timestamptz not null default now()+interval '48 hours',
 unique(space_id,email)
);
alter table uno.sessions add column if not exists member_id uuid references uno.members(id);
insert into uno.migrations(version) values(3) on conflict do nothing;

create table if not exists uno.contacts(
 id uuid primary key default gen_random_uuid(), request_key text unique not null, embed_id uuid not null,
 sid text not null, activation uuid not null, fingerprint text, payload text,
 state text not null default 'new', created_at timestamptz not null default now()
);
create index if not exists contacts_embed on uno.contacts(embed_id,created_at desc);
create index if not exists contacts_session on uno.contacts(sid);
insert into uno.migrations(version) values(4) on conflict do nothing;
-- Content-addressed release data and private worker state. Only the app can read them.
create table if not exists uno.knowledge_blobs (
 assistant_id uuid not null references uno.assistants(id), digest text not null, content text not null,
 primary key(assistant_id,digest)
);
create table if not exists uno.crawls(
 id uuid primary key default gen_random_uuid(), assistant_id uuid not null references uno.assistants(id),
 url text not null, page_limit integer not null, state text not null default 'queued', report jsonb,
 created_at timestamptz not null default now(), started_at timestamptz
);
create unique index if not exists one_crawl on uno.crawls (assistant_id) where state in ('queued','running');
create table if not exists uno.knowledge_indexes(
 id uuid primary key, assistant_id uuid not null references uno.assistants(id), revision integer not null,
 candidate jsonb not null, state text not null default 'queued', indexed integer not null default 0,
 total integer not null, resources jsonb not null default '{"files":[]}', message text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 claimed boolean not null default false, purge boolean not null default false
);
create index if not exists index_queue on uno.knowledge_indexes(state,updated_at);
create index if not exists indexes_assistant on uno.knowledge_indexes(assistant_id,created_at desc);
insert into uno.migrations(version) values(5) on conflict do nothing;

-- Background checks are scoped to one assistant and never write published content.
alter table uno.crawls add column if not exists refresh_generation integer;
alter table uno.crawls add column if not exists scope jsonb;
create table if not exists uno.refresh_plans(
 assistant_id uuid primary key references uno.assistants(id), generation integer not null,
 config jsonb not null, next_at timestamptz, last_job uuid
);
create index if not exists refresh_due on uno.refresh_plans(next_at) where next_at is not null;
-- Knowledge-only candidate. Snapshot text uses the existing assistant-scoped content store.
create table if not exists uno.knowledge_trials(
 assistant_id uuid primary key references uno.assistants(id), id uuid unique not null, activation uuid not null,
 mode text not null, knowledge_digest text not null, source_number integer,
 candidate jsonb not null, state text not null, previewed boolean not null default false
);

-- A retained turn bounds a thread's lifetime. Withdrawal removes the thread immediately.
create table if not exists uno.review_threads(
 sid text primary key, embed_id uuid not null, activation uuid not null,
 anchor text not null references uno.turns(request_key) on delete cascade,
 mode text not null default 'assistant' check (mode in ('assistant','requested','team')),
 revision integer not null default 0
);
create index if not exists review_assistant on uno.review_threads(embed_id);
create table if not exists uno.review_notes(
 sid text references uno.review_threads(sid) on delete cascade, actor text not null,
 note text, resolved boolean not null default false, revision integer not null default 0,
 primary key(sid,actor)
);
create table if not exists uno.review_events(
 seq bigint generated always as identity primary key, sid text not null references uno.review_threads(sid) on delete cascade,
 actor text not null, request_id uuid not null, kind text not null, fingerprint text not null, payload text,
 created_at timestamptz not null default now(),unique(sid,actor,request_id)
);
create index if not exists review_events_by_thread on uno.review_events(sid,seq);
-- Pre-handoff conversations may be reviewed but never reopened for human messages.
alter table uno.review_threads add column if not exists archived boolean not null default false;
insert into uno.review_threads(sid,embed_id,activation,anchor,archived)
select distinct on (t.sid) t.sid,t.embed_id,t.activation,t.request_key,true
from uno.turns t join uno.visitors v on v.sid=t.sid and not v.withdrawn and v.activation=t.activation
where not exists(select 1 from uno.migrations where version=6)
 and t.embed_id is not null and t.transcript is not null and t.created_at>now()-interval '30 days'
order by t.sid,t.created_at,t.request_key on conflict do nothing;
insert into uno.migrations(version) values(6) on conflict do nothing;

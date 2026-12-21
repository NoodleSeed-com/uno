-- Remote cart identifiers, checkout details and verification challenges never
-- enter conversation history. Each session belongs to one activated assistant.
create table if not exists uno.shop_sessions(
 sid text primary key references uno.visitors(sid) on delete cascade,
 activation uuid not null,
 sealed text not null,
 expires_at timestamptz not null
);
create index if not exists shop_sessions_expiry on uno.shop_sessions(expires_at);
-- A claim commits before sending a remote write. An uncertain outcome is never
-- automatically replayed. The receipt contains no provider or customer data.
create table if not exists uno.shop_operations(
 request_key text primary key,
 embed_id uuid not null,
 kind text not null,
 fingerprint text not null,
 state text not null check (state in ('started','completed','failed','unknown')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '30 days'
);
create index if not exists shop_operation_expiry on uno.shop_operations(expires_at);
create index if not exists shop_activity on uno.shop_operations(embed_id,created_at desc);

-- Only a digest is stored. Reinstating a version creates a different activation.
create table if not exists uno.mcp_keys(
 id uuid primary key default gen_random_uuid(),assistant_id uuid not null references uno.assistants(id) on delete cascade,
 activation uuid not null, label text not null, tools text[] not null,
 token_hash text unique not null, created_at timestamptz not null default now(),
 expires_at timestamptz not null, revoked_at timestamptz, last_used timestamptz
);
create index if not exists mcp_current on uno.mcp_keys(assistant_id,activation);

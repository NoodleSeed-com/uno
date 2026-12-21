-- Each workspace has one owner. A null reference designates the installation administrator.
alter table uno.spaces add column if not exists owner_id uuid references uno.members(id);
alter table uno.spaces add column if not exists access_revision integer not null default 1;
alter table uno.access add column if not exists role text not null default 'member' check (role in ('member','editor','reviewer','viewer'));
alter table uno.access add column if not exists can_invite boolean not null default false;
alter table uno.access add column if not exists revision uuid not null default gen_random_uuid();
alter table uno.invites add column if not exists role text not null default 'member' check (role in ('member','editor','reviewer','viewer'));
alter table uno.invites add column if not exists can_invite boolean not null default false;
alter table uno.invites add column if not exists inviter uuid references uno.members(id);
do $$
begin
 if not exists (select 1 from pg_constraint where conname='workspace_owner_must_have_access' and conrelid='uno.spaces'::regclass) then
  alter table uno.spaces add constraint workspace_owner_must_have_access foreign key (owner_id,id) references uno.access(member_id,space_id);
 end if;
end $$;
create table if not exists uno.ownership_changes(
 space_id uuid not null references uno.spaces(id), operation uuid not null,
 actor uuid references uno.members(id), target uuid references uno.members(id), fingerprint text not null,
 changed_at timestamptz not null default now(), primary key(space_id,operation)
);

alter table uno.invites add column if not exists delivery_attempted_at timestamptz;
create table if not exists uno.member_identities(
 issuer text not null, subject text not null,
 member_id uuid not null unique references uno.members(id),
 primary key(issuer,subject)
);
create table if not exists uno.signin_attempts(
 proof text primary key, binding text not null, invite_secret text, link_session text,
 expires_at timestamptz not null default now()+interval '10 minutes'
);
create index if not exists signin_timeout on uno.signin_attempts(expires_at);

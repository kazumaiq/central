-- CXRNER CENTRAL 2.0 — Isolated Personal Workspace Schema (Personal Supabase Project)
-- Run this migration ONLY inside your Personal Supabase SQL Editor (NOT in CXRNER Label DB).

create extension if not exists pgcrypto;

create table if not exists public.personal_items (
  id text primary key,
  owner_telegram_id text not null default '881379104',
  category text not null check (category in ('projects', 'tasks', 'notes', 'ideas', 'plans', 'reminders', 'workflows')),
  title text not null,
  details text not null default '',
  status text not null default 'active' check (status in ('active', 'done', 'archived')),
  priority text not null default 'normal',
  due_at text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_personal_items_owner_cat
  on public.personal_items (owner_telegram_id, category, created_at desc);

create table if not exists public.central_kv (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.central_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id text not null,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.personal_items enable row level security;
alter table public.central_kv enable row level security;
alter table public.central_audit_log enable row level security;

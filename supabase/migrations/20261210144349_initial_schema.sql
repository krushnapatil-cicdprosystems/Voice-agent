-- Initial private, version-aware schema for the IndianOil report copilot.
-- Apply via the Supabase migration runner; never expose the service-role key.
create extension if not exists vector with schema extensions;
create extension if not exists pgcrypto with schema extensions;

create type public.ingestion_status as enum
  ('pending','extracting','chunking','embedding','validating','ready','partial_success','failed');
create type public.evidence_status as enum
  ('verified','partially_supported','conflicting_evidence','insufficient_evidence','extraction_uncertain');

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  report_year text not null,
  version text not null default '1',
  title text not null,
  content_hash text not null unique check (content_hash ~ '^[a-f0-9]{64}$'),
  storage_path text not null,
  media_type text not null default 'application/pdf',
  byte_size bigint not null check (byte_size > 0),
  page_count integer check (page_count > 0),
  status public.ingestion_status not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(report_year, version)
);

create table public.document_pages (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  physical_page integer not null check (physical_page > 0),
  printed_page text,
  raw_text text not null default '',
  geometry jsonb not null default '{}',
  structured_content jsonb not null default '{}',
  extraction_method text not null,
  validation_status text not null default 'pending',
  extraction_error text,
  unique(document_id, physical_page)
);
create index document_pages_printed on public.document_pages(document_id, printed_page);

create table public.document_sections (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  parent_id uuid references public.document_sections(id) on delete cascade,
  title text not null,
  start_page integer not null,
  end_page integer not null,
  hierarchy jsonb not null default '[]',
  check (start_page > 0 and end_page >= start_page)
);

create table public.document_tables (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  table_key text not null,
  title text,
  headers jsonb not null default '[]',
  cells jsonb not null default '[]',
  units text,
  reporting_period text,
  reporting_basis text,
  footnotes jsonb not null default '[]',
  bounding_box jsonb,
  unique(document_id, table_key)
);

create table public.document_images (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  physical_page integer not null,
  storage_path text not null,
  description text,
  bounding_box jsonb,
  extraction_status text not null default 'pending',
  unique(document_id, storage_path)
);

create table public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  content text not null,
  content_type text not null,
  section_id uuid references public.document_sections(id) on delete set null,
  section_title text,
  reporting_basis text,
  metadata jsonb not null default '{}',
  embedding extensions.vector(1536),
  embedding_model text,
  search_vector tsvector generated always as (to_tsvector('english', content)) stored,
  created_at timestamptz not null default now()
);
create index document_chunks_vec on public.document_chunks using hnsw (embedding extensions.vector_cosine_ops);
create index document_chunks_fts on public.document_chunks using gin(search_vector);
create index document_chunks_document on public.document_chunks(document_id);
create index document_chunks_meta on public.document_chunks using gin(metadata);

create table public.chunk_sources (
  chunk_id uuid not null references public.document_chunks(id) on delete cascade,
  page_id uuid not null references public.document_pages(id) on delete cascade,
  source_element_id text,
  printed_page text,
  bounding_box jsonb,
  primary key(chunk_id, page_id, source_element_id)
);

create table public.ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  status public.ingestion_status not null default 'pending',
  progress jsonb not null default '{}',
  failed_pages integer[] not null default '{}',
  errors jsonb not null default '[]',
  attempts integer not null default 0,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.chat_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  title text,
  selected_document_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.chat_sessions(id) on delete cascade,
  role text not null check (role in ('user','assistant','tool')),
  content text not null,
  evidence_status public.evidence_status,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create table public.answer_citations (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  page_id uuid not null references public.document_pages(id) on delete cascade,
  chunk_id uuid references public.document_chunks(id) on delete set null,
  source_element_id text,
  evidence_text text not null,
  content_type text not null,
  bounding_box jsonb,
  created_at timestamptz not null default now()
);
create table public.query_logs (
  id uuid primary key default gen_random_uuid(),
  session_id uuid references public.chat_sessions(id) on delete set null,
  question_hash text not null,
  selected_document_ids uuid[] not null default '{}',
  retrieval_metadata jsonb not null default '{}',
  evidence_status public.evidence_status,
  duration_ms integer,
  created_at timestamptz not null default now()
);

-- Deny direct client access by default. A future authenticated policy migration
-- must scope documents to an authorized tenant/user before exposing reads.
do $$ declare t text; begin
  foreach t in array array['documents','document_pages','document_sections','document_tables',
    'document_images','document_chunks','chunk_sources','ingestion_jobs','chat_sessions',
    'chat_messages','answer_citations','query_logs'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- These records are backend-only. The server uses a secret key; no browser role
-- receives table privileges. RLS remains enabled as defense in depth.
grant usage on schema public to service_role;



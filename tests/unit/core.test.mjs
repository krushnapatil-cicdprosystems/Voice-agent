import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);

test('environment template does not contain populated credentials', async () => {
  const env = await readFile(new URL('.env.example', root), 'utf8');
  for (const key of ['SUPABASE_SERVICE_ROLE_KEY', 'OPENAI_API_KEY', 'DATABASE_URL']) {
    assert.match(env, new RegExp(`^${key}=$`, 'm'));
  }
});

test('database schema preserves page provenance and versioned report identity', async () => {
  const sql = await readFile(new URL('supabase/migrations/20261210144349_initial_schema.sql', root), 'utf8');
  for (const token of ['create table public.documents', 'content_hash', 'physical_page', 'printed_page', 'chunk_sources', 'vector(1536)', 'search_vector']) {
    assert.ok(sql.includes(token), `schema missing ${token}`);
  }
});

test('database tables remain inaccessible to browser roles and buckets use Storage API', async () => {
  const sql = await readFile(new URL('supabase/migrations/20261210144349_initial_schema.sql', root), 'utf8');
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /grant select, insert, update, delete on public\.%I to service_role/i);
  assert.doesNotMatch(sql, /grant .* to (anon|authenticated)/i);
  assert.doesNotMatch(sql, /insert into storage\.buckets/i);
});


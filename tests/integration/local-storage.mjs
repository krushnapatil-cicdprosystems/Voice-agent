import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const url = process.env.SUPABASE_URL;
assert(['localhost', '127.0.0.1'].includes(new URL(url).hostname));
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY);
const guest = createClient(url, process.env.SUPABASE_ANON_KEY);
for (const [bucket, mime] of [['annual-reports', 'application/pdf'], ['report-images', 'image/png']]) {
  const info = await admin.storage.getBucket(bucket);
  assert.ifError(info.error);
  assert.equal(info.data.public, false);
  const name = 'verification/' + randomUUID();
  const storage = admin.storage.from(bucket);
  const payload = Buffer.from(randomUUID());
  assert.ifError((await storage.upload(name, payload, { contentType: mime })).error);
  try {
    const result = await storage.download(name);
    assert.ifError(result.error);
    assert.deepEqual(Buffer.from(await result.data.arrayBuffer()), payload);
    assert.ok((await guest.storage.from(bucket).download(name)).error);
    assert.equal((await fetch(storage.getPublicUrl(name).data.publicUrl)).ok, false);
  } finally {
    assert.ifError((await storage.remove([name])).error);
  }
  console.log(bucket + ' private object access passed');
}

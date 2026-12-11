import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');

const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function ensurePrivateBucket(
  id: string,
  options: { fileSizeLimit: string; allowedMimeTypes: string[] },
) {
  const { data, error } = await supabase.storage.getBucket(id);
  if (data && !error) {
    if (data.public) throw new Error(`Bucket ${id} already exists as public; refusing to change it implicitly`);
    return;
  }
  if (error && !/not found|does not exist/i.test(error.message)) throw error;
  const created = await supabase.storage.createBucket(id, { ...options, public: false });
  if (created.error) throw created.error;
}

await ensurePrivateBucket('annual-reports', {
  fileSizeLimit: '100MB', allowedMimeTypes: ['application/pdf'],
});
await ensurePrivateBucket('report-images', {
  fileSizeLimit: '20MB', allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
});
console.info('Private report storage buckets are configured.');

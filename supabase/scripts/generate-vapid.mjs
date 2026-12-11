import { webcrypto } from 'node:crypto';
import { pathToFileURL } from 'node:url';

/**
 * Генерирует пару VAPID ключей P-256 (ECDSA) и CRON_SECRET для Supabase Edge Function.
 */
export async function generateSecrets() {
  const keyPair = await webcrypto.subtle.generateKey(
    {
      name: 'ECDSA',
      namedCurve: 'P-256',
    },
    true,
    ['sign', 'verify'],
  );

  const rawPublicKey = new Uint8Array(
    await webcrypto.subtle.exportKey('raw', keyPair.publicKey),
  );
  const privateJwk = await webcrypto.subtle.exportKey('jwk', keyPair.privateKey);

  if (!privateJwk.d) {
    throw new Error('Failed to export private VAPID scalar (jwk.d)');
  }

  const cronRandom = webcrypto.getRandomValues(new Uint8Array(32));
  const cronSecret = Buffer.from(cronRandom).toString('hex');

  return {
    publicKey: Buffer.from(rawPublicKey).toString('base64url'),
    privateKey: privateJwk.d,
    cronSecret,
  };
}

const isCliEntry =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isCliEntry) {
  const { publicKey, privateKey, cronSecret } = await generateSecrets();

  console.log('\n=== Сгенерированы секреты для Supabase Push Relay ===\n');
  console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
  console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
  console.log(`CRON_SECRET=${cronSecret}\n`);
  console.log('1. Команда для загрузки секретов в Supabase CLI:');
  console.log(
    `npx supabase secrets set VAPID_PUBLIC_KEY="${publicKey}" VAPID_PRIVATE_KEY="${privateKey}" CRON_SECRET="${cronSecret}" VAPID_SUBJECT="https://rest.vsoznanie.ru"\n`,
  );
  console.log('2. Вставьте эти же значения <CRON_SECRET> и <PROJECT_REF> в supabase/setup_cron.sql (SQL Editor).\n');
  console.log('3. Для GitHub Actions Variables (Settings -> Secrets and variables -> Actions -> Variables):');
  console.log('REACT_APP_PUSH_RELAY_URL = https://<PROJECT_REF>.supabase.co/functions/v1/push-relay');
  console.log(`REACT_APP_VAPID_PUBLIC_KEY = ${publicKey}\n`);
}

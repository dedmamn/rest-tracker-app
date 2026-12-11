import { handlePushRelayRequest, type PushRelayEnv } from './handler.ts';

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

declare const EdgeRuntime:
  | {
      waitUntil(promise: Promise<unknown>): void;
    }
  | undefined;

function getEnv(): PushRelayEnv {
  return {
    SUPABASE_URL: Deno.env.get('SUPABASE_URL') ?? '',
    SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    VAPID_PUBLIC_KEY: Deno.env.get('VAPID_PUBLIC_KEY') ?? '',
    VAPID_PRIVATE_KEY: Deno.env.get('VAPID_PRIVATE_KEY') ?? '',
    VAPID_SUBJECT: Deno.env.get('VAPID_SUBJECT'),
    CRON_SECRET: Deno.env.get('CRON_SECRET'),
    ALLOWED_ORIGIN: Deno.env.get('ALLOWED_ORIGIN'),
    EXTRA_PUSH_HOSTS: Deno.env.get('EXTRA_PUSH_HOSTS'),
  };
}

Deno.serve((request: Request) => {
  return handlePushRelayRequest(request, getEnv(), {
    waitUntil:
      typeof EdgeRuntime !== 'undefined' && typeof EdgeRuntime.waitUntil === 'function'
        ? (promise) => EdgeRuntime.waitUntil(promise)
        : undefined,
  });
});

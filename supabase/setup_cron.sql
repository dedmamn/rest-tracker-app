-- Выполните этот скрипт один раз в Supabase SQL Editor после применения миграции и деплоя Edge Function push-relay.
-- Замените <PROJECT_REF> и <CRON_SECRET> на реальные значения из вывода `npm run generate-vapid`.

DO $$
DECLARE
    v_secret_id UUID;
BEGIN
    SELECT id INTO v_secret_id FROM vault.secrets WHERE name = 'project_url' LIMIT 1;
    IF v_secret_id IS NOT NULL THEN
        PERFORM vault.update_secret(v_secret_id, 'https://<PROJECT_REF>.supabase.co', 'project_url');
    ELSE
        PERFORM vault.create_secret('https://<PROJECT_REF>.supabase.co', 'project_url');
    END IF;

    SELECT id INTO v_secret_id FROM vault.secrets WHERE name = 'push_cron_secret' LIMIT 1;
    IF v_secret_id IS NOT NULL THEN
        PERFORM vault.update_secret(v_secret_id, '<CRON_SECRET>', 'push_cron_secret');
    ELSE
        PERFORM vault.create_secret('<CRON_SECRET>', 'push_cron_secret');
    END IF;
END;
$$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'rest-tracker-web-push-every-minute') THEN
        PERFORM cron.unschedule('rest-tracker-web-push-every-minute');
    END IF;
END;
$$;

SELECT cron.schedule(
    'rest-tracker-web-push-every-minute',
    '* * * * *',
    $$SELECT public.trigger_due_web_pushes();$$
);

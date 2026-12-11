-- Миграция для обезличенного Web Push планировщика в Supabase
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
    id TEXT PRIMARY KEY,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    reminder_time TEXT NOT NULL CHECK (reminder_time ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'),
    timezone TEXT NOT NULL,
    days_of_week JSONB NOT NULL DEFAULT '[0,1,2,3,4,5,6]'::jsonb,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    last_sent_local_date TEXT,
    fail_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_enabled
    ON public.push_subscriptions (enabled)
    WHERE enabled = TRUE;

-- Закрываем прямой доступ к подпискам через публичный PostgREST API
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.push_subscriptions FROM PUBLIC, anon, authenticated;

-- Атомарный upsert подписки с сохранением last_sent_local_date, если время не изменилось
CREATE OR REPLACE FUNCTION public.upsert_push_subscription(
    p_id TEXT,
    p_endpoint TEXT,
    p_p256dh TEXT,
    p_auth TEXT,
    p_reminder_time TEXT,
    p_timezone TEXT,
    p_days_of_week JSONB,
    p_enabled BOOLEAN
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_id TEXT;
BEGIN
    INSERT INTO public.push_subscriptions (
        id,
        endpoint,
        p256dh,
        auth,
        reminder_time,
        timezone,
        days_of_week,
        enabled,
        last_sent_local_date,
        fail_count,
        created_at,
        updated_at
    ) VALUES (
        p_id,
        p_endpoint,
        p_p256dh,
        p_auth,
        p_reminder_time,
        p_timezone,
        COALESCE(p_days_of_week, '[0,1,2,3,4,5,6]'::jsonb),
        COALESCE(p_enabled, TRUE),
        NULL,
        0,
        now(),
        now()
    )
    ON CONFLICT (endpoint) DO UPDATE SET
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        reminder_time = EXCLUDED.reminder_time,
        timezone = EXCLUDED.timezone,
        days_of_week = EXCLUDED.days_of_week,
        enabled = EXCLUDED.enabled,
        last_sent_local_date = CASE
            WHEN public.push_subscriptions.reminder_time <> EXCLUDED.reminder_time THEN NULL
            ELSE public.push_subscriptions.last_sent_local_date
        END,
        fail_count = 0,
        updated_at = now()
    RETURNING id INTO v_id;

    RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN) TO service_role;

-- Экономная проверка наличия активных подписок к отправке в текущую минуту (чтобы не дёргать Edge Function впустую)
CREATE OR REPLACE FUNCTION public.has_due_push_subscriptions(p_now TIMESTAMPTZ DEFAULT now())
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    rec RECORD;
    local_ts TIMESTAMP;
    local_date TEXT;
    local_dow INTEGER;
    current_minutes INTEGER;
    target_minutes INTEGER;
BEGIN
    FOR rec IN
        SELECT reminder_time, timezone, days_of_week, last_sent_local_date
        FROM public.push_subscriptions
        WHERE enabled = TRUE
    LOOP
        BEGIN
            local_ts := p_now AT TIME ZONE rec.timezone;
            local_date := to_char(local_ts, 'YYYY-MM-DD');

            IF rec.last_sent_local_date IS NOT NULL AND rec.last_sent_local_date = local_date THEN
                CONTINUE;
            END IF;

            local_dow := EXTRACT(DOW FROM local_ts)::INTEGER;
            IF NOT (rec.days_of_week @> to_jsonb(local_dow)) THEN
                CONTINUE;
            END IF;

            current_minutes := EXTRACT(HOUR FROM local_ts)::INTEGER * 60 + EXTRACT(MINUTE FROM local_ts)::INTEGER;
            target_minutes := split_part(rec.reminder_time, ':', 1)::INTEGER * 60 + split_part(rec.reminder_time, ':', 2)::INTEGER;

            IF current_minutes >= target_minutes - 1 AND current_minutes <= target_minutes + 16 THEN
                RETURN TRUE;
            END IF;
        EXCEPTION WHEN OTHERS THEN
            CONTINUE;
        END;
    END LOOP;

    RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.has_due_push_subscriptions(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_due_push_subscriptions(TIMESTAMPTZ) TO service_role;

-- Триггер для pg_cron: вызывает Edge Function /api/dispatch только если есть хотя бы один кандидат
CREATE OR REPLACE FUNCTION public.trigger_due_web_pushes()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_project_url TEXT;
    v_cron_secret TEXT;
BEGIN
    IF NOT public.has_due_push_subscriptions(now()) THEN
        RETURN;
    END IF;

    SELECT decrypted_secret
    INTO v_project_url
    FROM vault.decrypted_secrets
    WHERE name = 'project_url'
    LIMIT 1;

    SELECT decrypted_secret
    INTO v_cron_secret
    FROM vault.decrypted_secrets
    WHERE name = 'push_cron_secret'
    LIMIT 1;

    IF v_project_url IS NULL OR v_cron_secret IS NULL THEN
        RAISE NOTICE 'push-relay cron skipped: project_url or push_cron_secret not set in vault';
        RETURN;
    END IF;

    PERFORM net.http_post(
        url := rtrim(v_project_url, '/') || '/functions/v1/push-relay/api/dispatch',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-cron-secret', v_cron_secret
        ),
        body := '{"source":"pg_cron"}'::jsonb
    );
END;
$$;

REVOKE ALL ON FUNCTION public.trigger_due_web_pushes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_due_web_pushes() TO service_role;

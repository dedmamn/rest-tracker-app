# Обезличенный Web Push планировщик на Supabase (бесплатный тариф)

Этот сервис работает полностью **без Cloudflare** на инфраструктуре **Supabase** (Edge Functions + PostgreSQL + `pg_cron` + `pg_net` + Supabase Vault).

## Приватность (Zero-Knowledge)
Сервер **не хранит** и не получает:
- списки ваших активностей,
- историю выполнения и заметки,
- результаты тестов усталости.

В таблице `public.push_subscriptions` (защищённой строгим RLS от публичного доступа) хранятся только:
- зашифрованный `PushSubscription` браузера (`endpoint`, `p256dh`, `auth`),
- время напоминания (`HH:MM`), IANA таймзона и дни недели,
- локальная дата последней отправки (для защиты от дублей).

Персонализированный текст уведомления собирается **локально на устройстве** внутри [service-worker.js](../public/service-worker.js) из `IndexedDB`.

> **Экономия лимитов Free Tier:** каждую минуту в Postgres запускается быстрая SQL-функция `public.has_due_push_subscriptions()`. Если в текущую минуту нет ни одного будильника к отправке, Edge Function даже не вызывается.

---

## Вариант А: Быстрый деплой через Supabase CLI

### 1. Генерация VAPID-ключей и секрета крона
```bash
cd supabase
npm install
npm run generate-vapid
```
Сохраните выведенные `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` и `CRON_SECRET`.

### 2. Создание проекта и привязка CLI
1. Создайте бесплатный проект на [supabase.com](https://supabase.com) (сохраните `Project Reference`, например `abcdefghijklmnop`).
2. Привяжите проект и примените SQL-миграцию:
```bash
npx supabase login
npx supabase link --project-ref <PROJECT_REF>
npx supabase db push --remote
```
*(В Supabase CLI v3+ `db push` по умолчанию целится в локальный Docker-стек, поэтому для облачного проекта нужен флаг `--remote`.)*

### 3. Установка секретов и деплой Edge Function
```bash
npx supabase secrets set \
  VAPID_PUBLIC_KEY="<VAPID_PUBLIC_KEY>" \
  VAPID_PRIVATE_KEY="<VAPID_PRIVATE_KEY>" \
  CRON_SECRET="<CRON_SECRET>" \
  VAPID_SUBJECT="https://rest.vsoznanie.ru"

npx supabase functions deploy push-relay --no-verify-jwt --use-api
```
*(Флаг `--use-api` собирает функцию на сервере Supabase и не требует локального Docker.)*

### 4. Активация минутного расписания (`pg_cron` + `Vault`)
Откройте в панели Supabase **SQL Editor**, скопируйте содержимое [setup_cron.sql](./setup_cron.sql), подставьте свой `<PROJECT_REF>` и `<CRON_SECRET>`, и выполните запрос.

---

## Вариант Б: Настройка через веб-панель Supabase (без CLI)
1. **Database → Extensions:** включите `pg_cron` и `pg_net` (если ещё не включены).
2. **SQL Editor:** выполните скрипт из [20261212000000_push_subscriptions.sql](./migrations/20261212000000_push_subscriptions.sql), затем [setup_cron.sql](./setup_cron.sql) со своими `<PROJECT_REF>` и `<CRON_SECRET>`.
3. **Edge Functions:** создайте функцию с именем `push-relay`, отключите **Enforce JWT Verification** (`verify_jwt = false`), загрузите файлы из `supabase/functions/push-relay/` (`index.ts`, `handler.ts`, `scheduler.ts`, `deno.json`) и добавьте секреты `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `CRON_SECRET`, `VAPID_SUBJECT`.

---

## Подключение к PWA (https://rest.vsoznanie.ru/ или Настройки)
1. **Автоматически при сборке / CI:**
   Передайте переменные окружения при сборке (или в CI Variables):
   - `REACT_APP_PUSH_RELAY_URL` = `https://`lrtxjozjpmfviyauyckz`.supabase.co/functions/v1/push-relay`
   - `REACT_APP_VAPID_PUBLIC_KEY` = ваш `VAPID_PUBLIC_KEY`
2. **Без пересборки сайта:**
   Откройте в PWA **Настройки → Уведомления и напоминания → Настройка Push-сервера** и вставьте URL проекта `https://<PROJECT_REF>.supabase.co` (или полный URL функции).

---

## Проверка и тесты
```bash
cd supabase
npm run typecheck
npm test
```
Проверить работу уже задеплоенной функции можно запросом:
```bash
curl https://<PROJECT_REF>.supabase.co/functions/v1/push-relay/api/health
```

-- =====================================================================
-- المهام المجدولة: pg_cron يستدعي Edge Function "api" عبر pg_net.
-- رابط المشروع وسر المهام يُقرآن من Vault وقت التنفيذ (يُضبطان مرة واحدة — راجع DEPLOY.md):
--   select vault.create_secret('https://<ref>.supabase.co', 'playdesk_project_url');
--   select vault.create_secret('<نفس CRON_SECRET في أسرار الدوال>', 'playdesk_cron_secret');
-- (يُتخطى تلقائيًا في بيئة لا تحتوي pg_cron مثل قاعدة الاختبار المحلية)
-- =====================================================================
do $outer$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise notice 'pg_cron/pg_net غير متاحين — تخطي جدولة المهام';
    return;
  end if;

  create extension if not exists pg_cron;
  create extension if not exists pg_net;

  create or replace function app.call_cron(job text) returns bigint
  language sql security definer set search_path = public as $fn$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'playdesk_project_url')
             || '/functions/v1/api/cron/' || job,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'playdesk_cron_secret')),
      body := '{}'::jsonb,
      timeout_milliseconds := 30000)
  $fn$;
  revoke all on function app.call_cron(text) from public, anon, authenticated;

  -- كل دقيقة: تحذير/إطفاء شاشات الوقت المحدد + تنظيف أكواد الاقتران وأوامر الطباعة القديمة
  perform cron.schedule('playdesk-fixed-sessions', '* * * * *',
    $job$ select app.call_cron('fixed-sessions') $job$);
  -- يوميًا 00:10 بتوقيت القاهرة (22:10 UTC؛ في التوقيت الصيفي تصير 01:10)
  perform cron.schedule('playdesk-subscriptions', '10 22 * * *',
    $job$ select app.call_cron('subscriptions') $job$);
end
$outer$;

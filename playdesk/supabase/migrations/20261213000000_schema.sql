-- =====================================================================
-- PlayDesk على Supabase (Postgres) — المخطط وقواعد الأمان (RLS)
-- المرجع: CLAUDE.md القسم 5 (نموذج البيانات) و 11 (الأمان).
--
-- المبادئ:
-- - كل بيانات المحل في جداول بها tenant_id، والـ RLS يقصر القراءة على محل المستخدم.
-- - الدور و tenant_id في app_metadata داخل الـ JWT (لا يعدّلها إلا السيرفر بمفتاح service_role).
-- - العمليات الحساسة (الجلسات، الطلبات، الدفع، الورديات...) عبر Edge Function "api" فقط:
--   المستخدم العادي لا يملك INSERT/UPDATE على هذه الجداول أصلًا.
-- - المبالغ أعداد صحيحة بالقرش (integer)، والكميات float8، والطوابع timestamptz.
-- =====================================================================

create extension if not exists pgcrypto;
create schema if not exists app;

-- ---------------------------------------------------------------------
-- دوال الهوية والصلاحيات (security definer لتفادي تكرار RLS)
-- ---------------------------------------------------------------------
create or replace function app.claims() returns jsonb
language sql stable as $$
  select coalesce(auth.jwt() -> 'app_metadata', '{}'::jsonb)
$$;

create or replace function app.role() returns text
language sql stable as $$ select app.claims() ->> 'role' $$;

create or replace function app.tenant_id() returns uuid
language sql stable as $$ select nullif(app.claims() ->> 'tenant_id', '')::uuid $$;

create or replace function app.agent_id() returns uuid
language sql stable as $$ select nullif(app.claims() ->> 'agent_id', '')::uuid $$;

create or replace function app.is_super_admin() returns boolean
language sql stable as $$ select auth.uid() is not null and app.role() = 'super_admin' $$;

-- موظفو المحل فقط (الوكيل له دور 'agent' بصلاحيات محدودة)
create or replace function app.in_tenant(t uuid) returns boolean
language sql stable as $$
  select auth.uid() is not null and app.tenant_id() = t
     and app.role() in ('owner', 'manager', 'cashier')
$$;

create or replace function app.is_agent(t uuid) returns boolean
language sql stable as $$
  select auth.uid() is not null and app.role() = 'agent' and app.tenant_id() = t
$$;

create or replace function app.is_managerial(t uuid) returns boolean
language sql stable as $$ select app.in_tenant(t) and app.role() in ('owner', 'manager') $$;

create or replace function app.is_owner(t uuid) returns boolean
language sql stable as $$ select app.in_tenant(t) and app.role() = 'owner' $$;

create or replace function app.is_int(v jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(v) = 'number' and (v::text)::numeric = floor((v::text)::numeric)
$$;

-- ---------------------------------------------------------------------
-- الجداول العامة
-- ---------------------------------------------------------------------
create table plans (
  id text primary key,
  name text not null check (name in ('starter', 'pro', 'business')),
  display_name text not null,
  price_monthly_piasters integer not null check (price_monthly_piasters >= 0),
  price_yearly_piasters integer not null check (price_yearly_piasters >= 0),
  limits jsonb not null,
  features jsonb not null,
  active boolean not null default true
);

create table tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) > 0),
  phone text,
  address text,
  logo_url text,
  owner_uid uuid not null,
  settings jsonb not null,
  subscription jsonb not null,
  parent_tenant_id uuid references tenants (id),
  created_at timestamptz not null default now()
);
create index tenants_parent_idx on tenants (parent_tenant_id);
create index tenants_status_idx on tenants ((subscription ->> 'status'));

-- (بعد إنشاء tenants لأن دوال SQL تُفحص عند الإنشاء)
create or replace function app.not_suspended(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select (subscription ->> 'status') not in ('suspended', 'cancelled') from tenants where id = t),
    false)
$$;


-- بيانات المستخدم (تكملة auth.users)
create table profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  phone text,
  email text,
  tenant_id uuid references tenants (id),
  role text not null check (role in ('super_admin', 'owner', 'manager', 'cashier')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  branch_ids jsonb not null default '[]',
  check ((role = 'super_admin') = (tenant_id is null))
);
create index profiles_tenant_idx on profiles (tenant_id);

-- ---------------------------------------------------------------------
-- الأجهزة والأسعار
-- ---------------------------------------------------------------------
create table device_types (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  name text not null check (length(name) > 0),
  rates jsonb not null check (app.is_int(rates -> 'single') and (rates ->> 'single')::int >= 0
                          and app.is_int(rates -> 'multi') and (rates ->> 'multi')::int >= 0),
  sort_order integer not null default 0
);
create index device_types_tenant_idx on device_types (tenant_id);

create table devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  label text not null check (length(label) > 0),
  type_id uuid not null references device_types (id),
  status text not null default 'available' check (status in ('available', 'busy', 'reserved', 'maintenance')),
  current_session_id uuid,
  controller jsonb,
  sort_order integer not null default 0
);
create index devices_tenant_idx on devices (tenant_id);

-- ---------------------------------------------------------------------
-- الجلسات (قلب النظام) — الوقت يُحسب من segments/pauses ولا يُخزَّن كعدّاد
-- ---------------------------------------------------------------------
create table sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  device_id uuid not null,
  device_type_id uuid not null,
  shift_id uuid not null,
  business_day text not null check (business_day ~ '^\d{4}-\d{2}-\d{2}$'),
  mode text not null check (mode in ('open', 'fixed')),
  planned_minutes integer check (planned_minutes > 0),
  segments jsonb not null,
  pauses jsonb not null default '[]',
  status text not null check (status in ('running', 'paused', 'ended', 'cancelled')),
  time_charge_piasters integer not null default 0 check (time_charge_piasters >= 0),
  order_ids jsonb not null default '[]',
  customer_id text,
  reservation_id uuid,
  warn_sent_at timestamptz,
  power_off_sent_at timestamptz,
  started_by uuid not null,
  ended_by uuid,
  started_at timestamptz not null,
  ended_at timestamptz,
  cancel_reason text,
  check ((mode = 'fixed') = (planned_minutes is not null))
);
create index sessions_tenant_day_idx on sessions (tenant_id, business_day);
create index sessions_running_idx on sessions (tenant_id, status);
create index sessions_fixed_idx on sessions (mode, status) where status = 'running';

-- ---------------------------------------------------------------------
-- الكافيه والمخزون
-- ---------------------------------------------------------------------
create table menu_categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  name text not null check (length(name) > 0),
  sort_order integer not null default 0
);
create index menu_categories_tenant_idx on menu_categories (tenant_id);

create table stock_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  name text not null check (length(name) > 0),
  unit text not null check (unit in ('piece', 'kg', 'liter')),
  qty double precision not null default 0,
  low_stock_threshold double precision not null default 0 check (low_stock_threshold >= 0),
  cost_piasters integer not null default 0 check (cost_piasters >= 0)
);
create index stock_items_tenant_idx on stock_items (tenant_id);

create table menu_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  name text not null check (length(name) > 0),
  category_id uuid not null references menu_categories (id) on delete cascade,
  price_piasters integer not null check (price_piasters >= 0),
  active boolean not null default true,
  stock_item_id uuid references stock_items (id) on delete set null,
  stock_qty_per_unit double precision not null default 0 check (stock_qty_per_unit >= 0)
);
create index menu_items_tenant_idx on menu_items (tenant_id);

create table orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  session_id uuid,
  items jsonb not null,
  total_piasters integer not null check (total_piasters >= 0),
  status text not null check (status in ('open', 'billed', 'cancelled')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  invoice_id uuid,
  business_day text
);
create index orders_tenant_day_idx on orders (tenant_id, business_day);
create index orders_session_idx on orders (tenant_id, session_id);

-- ---------------------------------------------------------------------
-- الفواتير والورديات والمصاريف والحجوزات والعملاء
-- ---------------------------------------------------------------------
create table shifts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  cashier_uid uuid not null,
  opened_at timestamptz not null,
  closed_at timestamptz,
  opening_cash_piasters integer not null check (opening_cash_piasters >= 0),
  expected_cash_piasters integer,
  counted_cash_piasters integer,
  difference_piasters integer,
  notes text not null default ''
);
create index shifts_open_idx on shifts (tenant_id, cashier_uid) where closed_at is null;

create table invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  number integer not null check (number > 0),
  session_id uuid,
  order_ids jsonb not null default '[]',
  time_charge_piasters integer not null check (time_charge_piasters >= 0),
  orders_piasters integer not null check (orders_piasters >= 0),
  discount_piasters integer not null check (discount_piasters >= 0),
  total_piasters integer not null check (total_piasters >= 0),
  payment_method text not null check (payment_method in ('cash', 'instapay', 'vodafone_cash', 'card')),
  shift_id uuid not null,
  business_day text not null,
  paid_at timestamptz not null,
  cashier_uid uuid not null,
  customer_id text,
  points_earned integer not null default 0,
  points_redeemed integer not null default 0,
  unique (tenant_id, number),
  check (total_piasters = time_charge_piasters + orders_piasters - discount_piasters)
);
create index invoices_tenant_day_idx on invoices (tenant_id, business_day);

create table expenses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  category text not null,
  amount_piasters integer not null check (amount_piasters > 0),
  note text not null default '',
  business_day text not null,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index expenses_tenant_day_idx on expenses (tenant_id, business_day);

create table reservations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  device_id uuid not null,
  customer_name text not null,
  customer_phone text not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  status text not null check (status in ('pending', 'confirmed', 'checked_in', 'completed', 'cancelled', 'no_show')),
  deposit_piasters integer not null default 0 check (deposit_piasters >= 0),
  note text not null default '',
  session_id uuid,
  check (end_at > start_at)
);
create index reservations_tenant_idx on reservations (tenant_id, start_at);

-- العميل يُعرَّف برقم الموبايل المُطبَّع (id = 01xxxxxxxxx)
create table customers (
  tenant_id uuid not null references tenants (id) on delete cascade,
  id text not null,
  name text not null,
  phone text not null,
  points integer not null default 0 check (points >= 0),
  total_spent_piasters integer not null default 0 check (total_spent_piasters >= 0),
  visits integer not null default 0,
  last_visit_at timestamptz,
  primary key (tenant_id, id)
);

create table counters (
  tenant_id uuid not null references tenants (id) on delete cascade,
  name text not null,
  value integer not null default 0,
  primary key (tenant_id, name)
);

create table audit_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  action text not null,
  actor_uid text not null,
  target_path text not null,
  before jsonb,
  after jsonb,
  reason text,
  at timestamptz not null default now()
);
create index audit_logs_tenant_idx on audit_logs (tenant_id, at desc);

-- سجل العمليات (Idempotency): نفس opId يُعيد النتيجة الأولى
create table ops (
  tenant_id uuid not null references tenants (id) on delete cascade,
  id text not null,
  name text not null,
  result jsonb,
  actor_uid uuid not null,
  client_at double precision,
  at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, id)
);

create table payment_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  plan_id text not null,
  period text not null check (period in ('monthly', 'yearly')),
  amount_piasters integer not null check (amount_piasters >= 0),
  method text not null check (method in ('instapay', 'vodafone_cash', 'paymob')),
  reference text not null default '',
  proof_path text,
  status text not null check (status in ('pending', 'approved', 'rejected')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  reviewed_by text,
  reviewed_at timestamptz,
  note text
);
create index payment_requests_tenant_idx on payment_requests (tenant_id, created_at desc);
create index payment_requests_status_idx on payment_requests (status, created_at desc);

-- ---------------------------------------------------------------------
-- التحكم الذكي والطباعة
-- ---------------------------------------------------------------------
-- id الوكيل = معرّف حسابه في auth.users (يسجّل الدخول بحساب خاص بدور agent)
create table agents (
  id uuid primary key,
  tenant_id uuid not null references tenants (id) on delete cascade,
  name text not null,
  last_heartbeat_at timestamptz,
  version text not null default '',
  online boolean not null default false,
  created_at timestamptz not null default now()
);
create index agents_tenant_idx on agents (tenant_id);

create table device_commands (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  device_id uuid not null,
  action text not null check (action in ('power_on', 'power_off', 'warn')),
  status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  created_at timestamptz not null default now(),
  executed_at timestamptz,
  error text,
  session_id uuid,
  attempts integer not null default 0,
  agent_id uuid
);
create index device_commands_pending_idx on device_commands (tenant_id, status, created_at);

-- أكواد الاقتران: للسيرفر فقط
create table pairing_codes (
  code text primary key,
  tenant_id uuid not null references tenants (id) on delete cascade,
  name text not null,
  created_by uuid not null,
  expires_at timestamptz not null
);

create table print_jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  raster text not null,
  width_px integer not null check (width_px in (576, 384)),
  height_px integer not null check (height_px between 1 and 4000),
  status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  executed_at timestamptz,
  error text,
  agent_id uuid
);
create index print_jobs_pending_idx on print_jobs (tenant_id, status, created_at);
create index print_jobs_created_idx on print_jobs (created_at);

-- =====================================================================
-- الصلاحيات: لا شيء افتراضيًا، ثم قراءة عبر RLS وكتابة محددة بالأعمدة
-- =====================================================================
revoke all on all tables in schema public from anon, authenticated;
grant usage on schema app to anon, authenticated;
grant execute on all functions in schema app to anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array[
    'plans', 'tenants', 'profiles', 'device_types', 'devices', 'sessions', 'menu_categories',
    'stock_items', 'menu_items', 'orders', 'shifts', 'invoices', 'expenses', 'reservations',
    'customers', 'counters', 'audit_logs', 'ops', 'payment_requests', 'agents',
    'device_commands', 'pairing_codes', 'print_jobs'
  ] loop
    execute format('alter table %I enable row level security', t);
    if t <> 'pairing_codes' then
      execute format('grant select on %I to authenticated', t);
    end if;
  end loop;
end $$;

-- الباقات: قراءة لأي مستخدم، والكتابة للأدمن
create policy plans_read on plans for select to authenticated using (true);
grant insert, update, delete on plans to authenticated;
create policy plans_write on plans for all to authenticated
  using (app.is_super_admin()) with check (app.is_super_admin());

create policy profiles_read on profiles for select to authenticated using (
  id = auth.uid() or app.is_super_admin()
  or (tenant_id is not null and app.is_managerial(tenant_id))
);

-- المحل: المالك يعدّل البيانات والإعدادات فقط (الاشتراك والتبعية عبر السيرفر)
create policy tenants_read on tenants for select to authenticated
  using (app.in_tenant(id) or app.is_super_admin() or app.is_agent(id));
grant update (name, phone, address, logo_url, settings) on tenants to authenticated;
create policy tenants_owner_update on tenants for update to authenticated
  using (app.is_owner(id) and app.not_suspended(id))
  with check (
    settings ->> 'currency' = 'EGP'
    and app.is_int(settings -> 'minimumChargeMinutes')
    and app.is_int(settings -> 'businessDayStartHour')
    and settings ->> 'billingRounding' in ('minute', '5min', '15min')
  );

-- أنواع الأجهزة والأسعار: المالك والمدير
create policy device_types_read on device_types for select to authenticated using (app.in_tenant(tenant_id));
grant insert (id, tenant_id, name, rates, sort_order), update (name, rates, sort_order), delete
  on device_types to authenticated;
create policy device_types_insert on device_types for insert to authenticated
  with check (app.is_managerial(tenant_id) and app.not_suspended(tenant_id));
create policy device_types_update on device_types for update to authenticated
  using (app.is_managerial(tenant_id) and app.not_suspended(tenant_id))
  with check (app.is_managerial(tenant_id));
create policy device_types_delete on device_types for delete to authenticated using (app.is_owner(tenant_id));

-- الأجهزة: الإنشاء عبر createDevice (حد الباقة)، والتحكم عبر setDeviceController
create policy devices_read on devices for select to authenticated
  using (app.in_tenant(tenant_id) or app.is_agent(tenant_id));
grant update (label, type_id, status, sort_order), delete on devices to authenticated;
create policy devices_update on devices for update to authenticated
  using (app.is_managerial(tenant_id) and app.not_suspended(tenant_id) and status <> 'busy')
  with check (app.is_managerial(tenant_id) and status in ('available', 'maintenance', 'reserved')
              and current_session_id is null);
create policy devices_delete on devices for delete to authenticated
  using (app.is_owner(tenant_id) and status <> 'busy');

-- المنيو
create policy menu_categories_read on menu_categories for select to authenticated using (app.in_tenant(tenant_id));
grant insert (id, tenant_id, name, sort_order), update (name, sort_order), delete on menu_categories to authenticated;
create policy menu_categories_insert on menu_categories for insert to authenticated
  with check (app.is_managerial(tenant_id) and app.not_suspended(tenant_id));
create policy menu_categories_update on menu_categories for update to authenticated
  using (app.is_managerial(tenant_id) and app.not_suspended(tenant_id)) with check (app.is_managerial(tenant_id));
create policy menu_categories_delete on menu_categories for delete to authenticated using (app.is_managerial(tenant_id));

create policy menu_items_read on menu_items for select to authenticated using (app.in_tenant(tenant_id));
grant insert (id, tenant_id, name, category_id, price_piasters, active, stock_item_id, stock_qty_per_unit),
  update (name, category_id, price_piasters, active, stock_item_id, stock_qty_per_unit), delete
  on menu_items to authenticated;
create policy menu_items_insert on menu_items for insert to authenticated
  with check (app.is_managerial(tenant_id) and app.not_suspended(tenant_id));
create policy menu_items_update on menu_items for update to authenticated
  using (app.is_managerial(tenant_id) and app.not_suspended(tenant_id)) with check (app.is_managerial(tenant_id));
create policy menu_items_delete on menu_items for delete to authenticated using (app.is_managerial(tenant_id));

-- بيانات تشغيلية: قراءة فقط، والكتابة عبر السيرفر
create policy sessions_read on sessions for select to authenticated
  using (app.in_tenant(tenant_id) or app.is_agent(tenant_id));
create policy orders_read on orders for select to authenticated using (app.in_tenant(tenant_id));
create policy invoices_read on invoices for select to authenticated using (app.in_tenant(tenant_id));
create policy shifts_read on shifts for select to authenticated using (app.in_tenant(tenant_id));
create policy counters_read on counters for select to authenticated using (app.in_tenant(tenant_id));
create policy ops_read on ops for select to authenticated using (app.in_tenant(tenant_id));
create policy audit_logs_read on audit_logs for select to authenticated using (app.is_managerial(tenant_id));
create policy payment_requests_read on payment_requests for select to authenticated
  using (app.is_owner(tenant_id) or app.is_super_admin());
create policy stock_items_read on stock_items for select to authenticated using (app.in_tenant(tenant_id));
create policy expenses_read on expenses for select to authenticated using (app.is_managerial(tenant_id));
create policy reservations_read on reservations for select to authenticated using (app.in_tenant(tenant_id));
create policy customers_read on customers for select to authenticated using (app.in_tenant(tenant_id));

-- الوكيل المحلي: يقرأ ما يحتاجه ويحدّث نتيجة التنفيذ ونبضه فقط
create policy agents_read on agents for select to authenticated
  using (app.in_tenant(tenant_id) or app.is_agent(tenant_id));
grant update (last_heartbeat_at, version, online) on agents to authenticated;
create policy agents_heartbeat on agents for update to authenticated
  using (app.is_agent(tenant_id) and id = app.agent_id())
  with check (app.is_agent(tenant_id) and id = app.agent_id());

create policy device_commands_read on device_commands for select to authenticated
  using (app.in_tenant(tenant_id) or app.is_agent(tenant_id));
grant update (status, executed_at, error, attempts, agent_id) on device_commands to authenticated;
create policy device_commands_agent_update on device_commands for update to authenticated
  using (app.is_agent(tenant_id))
  with check (app.is_agent(tenant_id) and agent_id = app.agent_id());

create policy print_jobs_read on print_jobs for select to authenticated
  using (app.in_tenant(tenant_id) or app.is_agent(tenant_id));
grant update (status, executed_at, error, agent_id) on print_jobs to authenticated;
create policy print_jobs_agent_update on print_jobs for update to authenticated
  using (app.is_agent(tenant_id))
  with check (app.is_agent(tenant_id) and agent_id = app.agent_id());

-- =====================================================================
-- سجل تدقيق تغيير الأسعار (التعديل يتم مباشرة من الواجهة بالـ RLS أعلاه)
-- =====================================================================
create or replace function app.audit_price_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  action text := tg_argv[0];
  col text := tg_argv[1];
  b jsonb := to_jsonb(old) -> col;
  a jsonb := to_jsonb(new) -> col;
begin
  if b is distinct from a then
    insert into audit_logs (tenant_id, action, actor_uid, target_path, before, after)
    values (new.tenant_id, action, coalesce(auth.uid()::text, 'system'),
            format('%s/%s', tg_table_name, new.id),
            jsonb_build_object('value', b), jsonb_build_object('value', a));
  end if;
  return new;
end $$;

-- طوابع الوكيل (النبض وتنفيذ الأوامر) من ساعة السيرفر وليس ساعة جهاز المحل
create or replace function app.server_time_on_agent_write() returns trigger
language plpgsql as $$
begin
  if tg_table_name = 'agents' then
    if new.last_heartbeat_at is distinct from old.last_heartbeat_at then
      new.last_heartbeat_at := now();
    end if;
  elsif new.executed_at is not null and new.executed_at is distinct from old.executed_at then
    new.executed_at := now();
  end if;
  return new;
end $$;
create trigger agents_server_time before update on agents
  for each row execute function app.server_time_on_agent_write();
create trigger device_commands_server_time before update on device_commands
  for each row execute function app.server_time_on_agent_write();
create trigger print_jobs_server_time before update on print_jobs
  for each row execute function app.server_time_on_agent_write();

create trigger audit_rate_change after update on device_types
  for each row execute function app.audit_price_change('deviceType.rates', 'rates');
create trigger audit_menu_price_change after update on menu_items
  for each row execute function app.audit_price_change('menuItem.price', 'price_piasters');

-- =====================================================================
-- Realtime: الواجهة تستمع للتغييرات (تحترم RLS)
-- =====================================================================
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array[
      'plans', 'tenants', 'profiles', 'device_types', 'devices', 'sessions', 'menu_categories',
      'stock_items', 'menu_items', 'orders', 'shifts', 'invoices', 'expenses', 'reservations',
      'customers', 'audit_logs', 'payment_requests', 'agents', 'device_commands', 'print_jobs'
    ] loop
      execute format('alter publication supabase_realtime add table %I', t);
    end loop;
  end if;
end $$;

-- =====================================================================
-- Storage: صور إثبات التحويل في bucket خاص "payments" بالمسار {tenantId}/{file}
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payments', 'payments', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy payments_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'payments'
  and (storage.foldername(name))[1] = app.tenant_id()::text
  and app.is_owner(app.tenant_id())
);
create policy payments_read on storage.objects for select to authenticated using (
  bucket_id = 'payments'
  and (app.is_super_admin()
       or ((storage.foldername(name))[1] = app.tenant_id()::text and app.is_owner(app.tenant_id())))
);

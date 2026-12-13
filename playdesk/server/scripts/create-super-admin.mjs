/* global process, console, fetch */
// إنشاء حساب مدير النظام (super_admin) في Supabase Auth + ملفه في جدول profiles.
// الباقات تُزرع تلقائيًا من migration (supabase/migrations/*_seed_plans.sql).
//
// الاستخدام (من مجلد playdesk):
//   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<service-role-key> \
//     node server/scripts/create-super-admin.mjs admin@example.com 'كلمة-مرور-قوية' [الاسم]
//
// مفتاح service_role سرّي جدًا: لا ترفعه للمستودع ولا تضعه في الواجهة أبدًا.
const [email, password, displayName = 'مدير النظام'] = process.argv.slice(2);
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!email || !password || password.length < 8 || !url || !key) {
  console.error(
    'الاستخدام: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node create-super-admin.mjs <email> <password ≥ 8> [الاسم]',
  );
  process.exit(1);
}

const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };

async function req(path, init) {
  const res = await fetch(`${url}${path}`, { ...init, headers: { ...headers, ...init.headers } });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${path}: ${text}`);
  return text ? JSON.parse(text) : null;
}

const appMetadata = { role: 'super_admin', tenant_id: null, agent_id: null };
let user;
try {
  user = await req('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      user_metadata: { display_name: displayName },
      app_metadata: appMetadata,
    }),
  });
  console.log('تم إنشاء الحساب');
} catch (e) {
  if (!/already/i.test(String(e))) throw e;
  // الحساب موجود: نرقّيه إلى super_admin
  const list = await req(`/auth/v1/admin/users?per_page=1000`, { method: 'GET' });
  user = list.users.find((u) => u.email === email);
  if (!user) throw e;
  await req(`/auth/v1/admin/users/${user.id}`, {
    method: 'PUT',
    body: JSON.stringify({ password, app_metadata: appMetadata }),
  });
  console.log('الحساب موجود — تمت ترقيته');
}

await req('/rest/v1/profiles?on_conflict=id', {
  method: 'POST',
  headers: { Prefer: 'resolution=merge-duplicates' },
  body: JSON.stringify({
    id: user.id,
    display_name: displayName,
    email,
    phone: null,
    tenant_id: null,
    role: 'super_admin',
    active: true,
  }),
});
console.log(`✓ super_admin جاهز: ${email}`);

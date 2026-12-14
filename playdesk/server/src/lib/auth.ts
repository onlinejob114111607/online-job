import { appMetadataOf, claimsFromAppMetadata, type AppClaims } from '@playdesk/shared';
import { db } from './db';
import { env, requireEnv } from './env';
import { fail } from './errors';

/**
 * إدارة حسابات Supabase Auth من السيرفر (بمفتاح service_role عبر GoTrue Admin API).
 * الدور و tenant_id في app_metadata — لا يعدّلها المستخدم، وقواعد RLS تقرؤها من الـ JWT.
 */
export interface AuthAdmin {
  createUser(u: {
    email: string;
    password: string;
    displayName?: string;
    claims: AppClaims;
  }): Promise<{ uid: string }>;
  setClaims(uid: string, claims: AppClaims): Promise<void>;
  deleteUser(uid: string): Promise<void>;
  /** إيقاف/تفعيل دخول الحساب (الموظف المعطّل لا يستطيع تسجيل الدخول أو تجديد جلسته). */
  setBanned(uid: string, banned: boolean): Promise<void>;
}

/** المستخدم صاحب الطلب كما يتحقق منه السيرفر من توكن الدخول. */
export interface AuthUser {
  uid: string;
  email: string | null;
  claims: AppClaims | null;
}

async function gotrue(path: string, init: RequestInit & { token?: string } = {}): Promise<unknown> {
  const url = requireEnv('SUPABASE_URL');
  const key = requireEnv('SUPABASE_SERVICE_ROLE_KEY');
  const res = await fetch(`${url}/auth/v1${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${init.token ?? key}`,
      'Content-Type': 'application/json',
    },
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = (body as { msg?: string; message?: string } | null) ?? null;
    const text = msg?.msg ?? msg?.message ?? '';
    if (res.status === 401 || res.status === 403) fail('unauthenticated', 'انتهت الجلسة، سجّل الدخول مجددًا');
    if (res.status === 422 && /already/i.test(text)) fail('already-exists', 'البريد الإلكتروني مستخدم بالفعل');
    if (res.status === 422 || res.status === 400) fail('invalid-argument', 'بيانات الحساب غير صالحة');
    console.error('gotrue', res.status, text);
    fail('internal', 'تعذر الاتصال بخدمة الحسابات');
  }
  return body;
}

/** التنفيذ الحقيقي عبر GoTrue Admin API. */
export const gotrueAdmin: AuthAdmin = {
  async createUser({ email, password, displayName, claims }) {
    const u = (await gotrue('/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
        email_confirm: true,
        user_metadata: displayName ? { display_name: displayName } : {},
        app_metadata: appMetadataOf(claims),
      }),
    })) as { id: string };
    return { uid: u.id };
  },
  async setClaims(uid, claims) {
    await gotrue(`/admin/users/${uid}`, {
      method: 'PUT',
      body: JSON.stringify({ app_metadata: appMetadataOf(claims) }),
    });
  },
  async deleteUser(uid) {
    await gotrue(`/admin/users/${uid}`, { method: 'DELETE' }).catch(() => undefined);
  },
  async setBanned(uid, banned) {
    await gotrue(`/admin/users/${uid}`, {
      method: 'PUT',
      body: JSON.stringify({ ban_duration: banned ? '876000h' : 'none' }),
    });
  },
};

/**
 * تنفيذ مباشر على جدول auth.users — للاختبارات المحلية فقط (Postgres بدون GoTrue).
 */
export const sqlAuthAdmin: AuthAdmin = {
  async createUser({ email, displayName, claims }) {
    const sql = db();
    const exists = await sql`select 1 from auth.users where email = ${email}`;
    if (exists.length) fail('already-exists', 'البريد الإلكتروني مستخدم بالفعل');
    const [r] = await sql`insert into auth.users (email, raw_app_meta_data, raw_user_meta_data)
      values (${email}, ${sql.json(appMetadataOf(claims))},
              ${sql.json(displayName ? { display_name: displayName } : {})})
      returning id`;
    return { uid: String(r!.id) };
  },
  async setClaims(uid, claims) {
    const sql = db();
    await sql`update auth.users set raw_app_meta_data = ${sql.json(appMetadataOf(claims))} where id = ${uid}`;
  },
  async deleteUser(uid) {
    await db()`delete from auth.users where id = ${uid}`;
  },
  async setBanned() {
    // لا يوجد GoTrue محليًا: حالة الحساب تُفرض من profiles.active في السيرفر.
  },
};

let current: AuthAdmin | null = null;

export function setAuthAdmin(a: AuthAdmin): void {
  current = a;
}

export function authAdmin(): AuthAdmin {
  if (current) return current;
  return env('SUPABASE_SERVICE_ROLE_KEY') ? gotrueAdmin : sqlAuthAdmin;
}

/** يتحقق من توكن المستخدم عبر GoTrue (يدعم كل خوارزميات التوقيع ويحترم تسجيل الخروج). */
export async function verifyAccessToken(token: string): Promise<AuthUser> {
  const u = (await gotrue('/user', { method: 'GET', token })) as {
    id: string;
    email?: string;
    app_metadata?: unknown;
  };
  return { uid: u.id, email: u.email ?? null, claims: claimsFromAppMetadata(u.app_metadata) };
}

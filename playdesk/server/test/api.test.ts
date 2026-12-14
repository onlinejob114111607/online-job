import { describe, expect, it } from 'vitest';
import { handle, isPublicKey } from '../src/index';
import { op, setupTenant, user } from './helpers';

const call = (body: unknown, who: ReturnType<typeof user> | null = null, path = '/api') =>
  handle(
    new Request(`http://localhost${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { authenticate: async () => who },
  );

describe('موجّه الـ API (Edge Function)', () => {
  it('ينفّذ العملية ويرجع { data }، ويرفض غير المسجّل والدور غير المسموح', async () => {
    const t = await setupTenant();
    const cashier = user(t.cashier.uid, { role: 'cashier', tenantId: t.tenantId, agentId: null });
    const res = await call(
      {
        name: 'startSession',
        input: {
          ...op(),
          deviceId: t.devices['PS5 - 1'],
          shiftId: t.cashierShiftId,
          playMode: 'single',
          mode: 'open',
          plannedMinutes: null,
        },
      },
      cashier,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { sessionId: string } };
    expect(body.data.sessionId).toMatch(/^[0-9a-f-]{36}$/);

    const anon = await call({ name: 'openShift', input: { ...op(), openingCashPiasters: 0 } });
    expect(anon.status).toBe(401);
    expect(await anon.json()).toMatchObject({ error: { code: 'unauthenticated' } });

    const denied = await call(
      {
        name: 'createStaff',
        input: { displayName: 'x', email: 'x@y.z', password: 'secret123', role: 'cashier' },
      },
      cashier,
    );
    expect(denied.status).toBe(403);
  });

  it('مدخلات غير صالحة ← 400 برسالة عربية، وعملية غير معروفة ← 404', async () => {
    const t = await setupTenant();
    const owner = user(t.owner.uid, { role: 'owner', tenantId: t.tenantId, agentId: null });
    const bad = await call(
      { name: 'openShift', input: { opId: 'x', openingCashPiasters: 1.5 } },
      owner,
    );
    expect(bad.status).toBe(400);
    const e = (await bad.json()) as { error: { message: string } };
    expect(e.error.message).toContain('بيانات غير صالحة');
    expect((await call({ name: 'nope', input: {} }, owner)).status).toBe(404);
    expect((await call({ name: 'toString', input: {} }, owner)).status).toBe(404);
  });

  it('المهام المجدولة تتطلب CRON_SECRET', async () => {
    process.env.CRON_SECRET = 'cron-test-secret';
    const noSecret = await call({}, null, '/api/cron/subscriptions');
    expect(noSecret.status).toBe(403);
    const res = await handle(
      new Request('http://localhost/api/cron/fixed-sessions', {
        method: 'POST',
        headers: { 'x-cron-secret': 'cron-test-secret' },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { warn: 0, off: 0 } });
  });

  it('CORS: طلب OPTIONS', async () => {
    const res = await handle(new Request('http://localhost/api', { method: 'OPTIONS' }));
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('المفتاح العام (الجديد sb_publishable أو anon القديم) = زائر، وتوكن المستخدم ليس كذلك', () => {
    const jwt = (claims: object) =>
      `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
    expect(isPublicKey('')).toBe(true);
    expect(isPublicKey('sb_publishable_abc123')).toBe(true);
    expect(isPublicKey(jwt({ role: 'anon', iss: 'supabase' }))).toBe(true);
    expect(isPublicKey(jwt({ role: 'authenticated', sub: 'u1' }))).toBe(false);
    expect(isPublicKey(jwt({ role: 'anon', sub: 'u1' }))).toBe(false);
    expect(isPublicKey('sb_secret_abc')).toBe(false);
    expect(isPublicKey('garbage')).toBe(false);
  });
});

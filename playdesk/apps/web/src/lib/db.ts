/**
 * طبقة القراءة من Supabase (Postgres) للواجهة:
 * - useCollection/useDoc/useDocsById: استعلام + تحديث حي عبر Realtime (postgres_changes)،
 *   والـ RLS في القاعدة يقصر النتائج على محل المستخدم.
 * - نسخة محلية (localStorage) لآخر نتيجة لكل استعلام: الشاشة تعمل فورًا وبدون نت (القسم 12).
 * - insertRow/updateRow/deleteRow للكتابات المباشرة المسموح بها في الـ RLS (الأسعار، المنيو، الإعدادات).
 * الأعمدة snake_case في القاعدة ↔ camelCase في الكود (المستوى الأول فقط؛ محتوى jsonb كما هو).
 */
import { useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { tables, type TableName } from '@playdesk/shared';
import type { ZodType, ZodTypeDef } from 'zod';
import { supabase } from './supabase';
import { ar } from '../i18n/ar';

export type WithId<T> = T & { id: string };

/** مرجع جدول (مع المحل عند الحاجة). */
export interface TableRef {
  table: TableName;
  tenantId: string | null;
}

const ref = (table: TableName) => (tenantId: string) => ({ table, tenantId });

export const paths = {
  plans: (): TableRef => ({ table: tables.plans, tenantId: null }),
  users: (): TableRef => ({ table: tables.profiles, tenantId: null }),
  tenants: (): TableRef => ({ table: tables.tenants, tenantId: null }),
  deviceTypes: ref(tables.deviceTypes),
  devices: ref(tables.devices),
  sessions: ref(tables.sessions),
  menuCategories: ref(tables.menuCategories),
  menuItems: ref(tables.menuItems),
  stockItems: ref(tables.stockItems),
  orders: ref(tables.orders),
  invoices: ref(tables.invoices),
  shifts: ref(tables.shifts),
  expenses: ref(tables.expenses),
  reservations: ref(tables.reservations),
  customers: ref(tables.customers),
  auditLogs: ref(tables.auditLogs),
  agents: ref(tables.agents),
  printJobs: ref(tables.printJobs),
  deviceCommands: ref(tables.deviceCommands),
  paymentRequests: ref(tables.paymentRequests),
} as const;

// ---------------------------------------------------------------------------------------------
// قيود الاستعلام (where / orderBy / limit)
// ---------------------------------------------------------------------------------------------
type Scalar = string | number | boolean | null | Date;
export type Constraint =
  | { kind: 'where'; field: string; op: '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in'; value: Scalar | Scalar[] }
  | { kind: 'order'; field: string; dir: 'asc' | 'desc' }
  | { kind: 'limit'; n: number };

export const where = (
  field: string,
  op: Extract<Constraint, { kind: 'where' }>['op'],
  value: Scalar | Scalar[],
): Constraint => ({ kind: 'where', field, op, value });
export const orderBy = (field: string, dir: 'asc' | 'desc' = 'asc'): Constraint => ({
  kind: 'order',
  field,
  dir,
});
export const limit = (n: number): Constraint => ({ kind: 'limit', n });

export const toSnake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const toCamel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

export function camelRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[toCamel(k)] = v;
  return out;
}

export function snakeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (v === undefined) continue;
    out[toSnake(k)] = v instanceof Date ? v.toISOString() : v;
  }
  return out;
}

const filterValue = (v: Scalar) => (v instanceof Date ? v.toISOString() : v);

async function fetchRows(ref: TableRef, constraints: Constraint[]): Promise<Record<string, unknown>[]> {
  let q = supabase().from(ref.table).select('*');
  if (ref.tenantId) q = q.eq('tenant_id', ref.tenantId);
  for (const c of constraints) {
    if (c.kind !== 'where') continue;
    const col = toSnake(c.field);
    const v = c.value;
    if (c.op === 'in') q = q.in(col, (v as Scalar[]).map(filterValue));
    else if (v === null) q = c.op === '!=' ? q.not(col, 'is', null) : q.is(col, null);
    else {
      const val = filterValue(v as Scalar);
      q =
        c.op === '=='
          ? q.eq(col, val)
          : c.op === '!='
            ? q.neq(col, val)
            : c.op === '<'
              ? q.lt(col, val)
              : c.op === '<='
                ? q.lte(col, val)
                : c.op === '>'
                  ? q.gt(col, val)
                  : q.gte(col, val);
    }
  }
  for (const c of constraints) {
    if (c.kind === 'order') q = q.order(toSnake(c.field), { ascending: c.dir === 'asc' });
  }
  const lim = constraints.find((c): c is Extract<Constraint, { kind: 'limit' }> => c.kind === 'limit');
  q = q.limit(lim?.n ?? 2000);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as Record<string, unknown>[];
}

function parseRows<T>(schema: ZodType<T, ZodTypeDef, unknown>, rows: Record<string, unknown>[]): WithId<T>[] {
  const out: WithId<T>[] = [];
  for (const raw of rows) {
    const row = camelRow(raw);
    const r = schema.safeParse(row);
    if (r.success) out.push({ ...r.data, id: String(row.id) });
    else console.warn('صف غير صالح', row.id, r.error.issues);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// النسخة المحلية (للعمل بدون نت وبداية فورية)
// ---------------------------------------------------------------------------------------------
const CACHE_PREFIX = 'pd:q:';
const MAX_CACHE_CHARS = 400_000;

function cacheGet(key: string): Record<string, unknown>[] | null {
  try {
    const s = localStorage.getItem(CACHE_PREFIX + key);
    return s ? (JSON.parse(s) as Record<string, unknown>[]) : null;
  } catch {
    return null;
  }
}

function cacheSet(key: string, rows: Record<string, unknown>[]): void {
  try {
    const s = JSON.stringify(rows);
    if (s.length <= MAX_CACHE_CHARS) localStorage.setItem(CACHE_PREFIX + key, s);
  } catch {
    // المساحة ممتلئة: نتجاهل
  }
}

/** مسح النسخ المحلية (عند تسجيل الخروج أو تبديل الفرع). */
export function clearQueryCache(): void {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k?.startsWith(CACHE_PREFIX)) localStorage.removeItem(k);
  }
}

// ---------------------------------------------------------------------------------------------
// اشتراكات Realtime مشتركة: قناة واحدة لكل (جدول، محل) مهما تعددت الشاشات المستمعة
// ---------------------------------------------------------------------------------------------
type Listener = () => void;
const channels = new Map<string, { channel: RealtimeChannel; listeners: Set<Listener> }>();
const allListeners = new Map<TableName, Set<Listener>>();

function subscribe(ref: TableRef, fn: Listener): () => void {
  const key = `${ref.table}:${ref.tenantId ?? '*'}`;
  let entry = channels.get(key);
  if (!entry) {
    const listeners = new Set<Listener>();
    const channel = supabase()
      .channel(`pd:${key}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: ref.table,
          ...(ref.tenantId ? { filter: `tenant_id=eq.${ref.tenantId}` } : {}),
        },
        () => listeners.forEach((l) => l()),
      )
      .subscribe((status) => {
        // بعد إعادة الاتصال: نعيد التحميل لالتقاط ما فات
        if (status === 'SUBSCRIBED') listeners.forEach((l) => l());
      });
    entry = { channel, listeners };
    channels.set(key, entry);
  }
  entry.listeners.add(fn);
  const byTable = allListeners.get(ref.table) ?? new Set<Listener>();
  byTable.add(fn);
  allListeners.set(ref.table, byTable);
  return () => {
    byTable.delete(fn);
    const e = channels.get(key);
    if (!e) return;
    e.listeners.delete(fn);
    if (e.listeners.size === 0) {
      void supabase().removeChannel(e.channel);
      channels.delete(key);
    }
  };
}

/**
 * إعادة تحميل الاستعلامات الحية فورًا (بعد عملية ناجحة) دون انتظار Realtime.
 * بدون وسيط: كل الجداول.
 */
export function invalidate(...list: TableName[]): void {
  const targets = list.length ? list : [...allListeners.keys()];
  for (const t of targets) allListeners.get(t)?.forEach((l) => l());
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => invalidate());
}

// ---------------------------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------------------------
const EMPTY: Record<string, unknown>[] = [];
const LOADING = { rows: EMPTY, loading: true };
const IDLE = { rows: EMPTY, loading: false };

function useLiveRows(
  ref: TableRef | null,
  constraints: Constraint[],
  depsKey: string,
): { rows: Record<string, unknown>[]; loading: boolean } {
  const cacheKey = ref ? `${ref.table}:${ref.tenantId ?? ''}:${JSON.stringify(constraints)}` : '';
  const [state, setState] = useState<{ key: string; rows: Record<string, unknown>[]; loading: boolean }>(
    () => {
      const cached = cacheKey ? cacheGet(cacheKey) : null;
      return { key: cacheKey, rows: cached ?? EMPTY, loading: !!ref && !cached };
    },
  );
  const constraintsRef = useRef(constraints);
  constraintsRef.current = constraints;

  useEffect(() => {
    if (!ref) {
      setState({ key: '', rows: EMPTY, loading: false });
      return;
    }
    let alive = true;
    let inflight = false;
    let again = false;
    const cached = cacheGet(cacheKey);
    setState({ key: cacheKey, rows: cached ?? EMPTY, loading: !cached });

    const load = async () => {
      if (inflight) {
        again = true;
        return;
      }
      inflight = true;
      try {
        do {
          again = false;
          const rows = await fetchRows(ref, constraintsRef.current);
          if (!alive) return;
          cacheSet(cacheKey, rows);
          setState({ key: cacheKey, rows, loading: false });
        } while (again && alive);
      } catch (e) {
        if (alive) {
          console.warn(ref.table, (e as Error).message);
          setState((s) => ({ ...s, loading: false }));
        }
      } finally {
        inflight = false;
      }
    };
    void load();
    const unsub = subscribe(ref, () => void load());
    return () => {
      alive = false;
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, depsKey]);

  return state.key === cacheKey ? state : ref ? LOADING : IDLE;
}

/** صفوف جدول حية مع التحقق من كل صف بـ Zod. ref = null يعطّل الاستعلام. */
export function useCollection<T>(
  ref: TableRef | null,
  schema: ZodType<T, ZodTypeDef, unknown>,
  constraints: Constraint[] = [],
  deps: ReadonlyArray<unknown> = [],
): { data: WithId<T>[]; loading: boolean } {
  const { rows, loading } = useLiveRows(ref, constraints, JSON.stringify(deps));
  const [parsed, setParsed] = useState<{ src: unknown; data: WithId<T>[] }>({ src: null, data: [] });
  if (parsed.src !== rows) {
    const data = parseRows(schema, rows);
    setParsed({ src: rows, data });
    return { data, loading };
  }
  return { data: parsed.data, loading };
}

/** صف واحد بالمعرّف. */
export function useDoc<T>(
  ref: TableRef | null,
  id: string | null,
  schema: ZodType<T, ZodTypeDef, unknown>,
): { data: WithId<T> | null; loading: boolean } {
  const r = useCollection(ref && id ? ref : null, schema, id ? [where('id', '==', id)] : []);
  return { data: r.data[0] ?? null, loading: r.loading };
}

/** عدة صفوف بمعرّفاتها (مثل الجلسات الجارية للأجهزة المشغولة). */
export function useDocsById<T>(
  ref: TableRef | null,
  ids: ReadonlyArray<string>,
  schema: ZodType<T, ZodTypeDef, unknown>,
): Record<string, WithId<T>> {
  const list = [...new Set(ids)].sort();
  const r = useCollection(ref && list.length ? ref : null, schema, [where('id', 'in', list)]);
  const [map, setMap] = useState<{ src: unknown; value: Record<string, WithId<T>> }>({
    src: null,
    value: {},
  });
  if (map.src !== r.data) {
    const value = Object.fromEntries(r.data.map((d) => [d.id, d]));
    setMap({ src: r.data, value });
    return value;
  }
  return map.value;
}

// ---------------------------------------------------------------------------------------------
// كتابات مباشرة (المسموح بها في الـ RLS فقط)
// ---------------------------------------------------------------------------------------------
export async function insertRow(ref: TableRef, row: Record<string, unknown>): Promise<void> {
  const { error } = await supabase()
    .from(ref.table)
    .insert(snakeRow({ ...row, ...(ref.tenantId ? { tenantId: ref.tenantId } : {}) }));
  if (error) throw new Error(error.message);
  invalidate(ref.table);
}

export async function updateRow(ref: TableRef, id: string, patch: Record<string, unknown>): Promise<void> {
  let q = supabase().from(ref.table).update(snakeRow(patch)).eq('id', id);
  if (ref.tenantId) q = q.eq('tenant_id', ref.tenantId);
  const { data, error } = await q.select('id');
  if (error) throw new Error(error.message);
  // الـ RLS يرفض التعديل بصمت (0 صفوف) عند عدم الصلاحية
  if (!data?.length) throw new Error(ar.errors.permission);
  invalidate(ref.table);
}

export async function deleteRow(ref: TableRef, id: string): Promise<void> {
  let q = supabase().from(ref.table).delete().eq('id', id);
  if (ref.tenantId) q = q.eq('tenant_id', ref.tenantId);
  const { data, error } = await q.select('id');
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error(ar.errors.permission);
  invalidate(ref.table);
}

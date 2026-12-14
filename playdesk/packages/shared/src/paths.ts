/** أسماء جداول Postgres (Supabase) في مكان واحد. كل جدول بيانات محل به عمود tenant_id. */
export const tables = {
  plans: 'plans',
  profiles: 'profiles',
  tenants: 'tenants',
  deviceTypes: 'device_types',
  devices: 'devices',
  sessions: 'sessions',
  menuCategories: 'menu_categories',
  menuItems: 'menu_items',
  stockItems: 'stock_items',
  orders: 'orders',
  invoices: 'invoices',
  shifts: 'shifts',
  expenses: 'expenses',
  reservations: 'reservations',
  customers: 'customers',
  counters: 'counters',
  auditLogs: 'audit_logs',
  agents: 'agents',
  /** أكواد الاقتران المؤقتة: للسيرفر فقط (لا صلاحيات للعميل) */
  pairingCodes: 'pairing_codes',
  printJobs: 'print_jobs',
  deviceCommands: 'device_commands',
  ops: 'ops',
  paymentRequests: 'payment_requests',
} as const;

export type TableName = (typeof tables)[keyof typeof tables];

/** bucket التخزين لصور إثبات التحويل، والمسار داخله {tenantId}/{file} */
export const PAYMENTS_BUCKET = 'payments';
/** شعارات المحلات (عام): {tenantId}/{file} */
export const LOGOS_BUCKET = 'logos';

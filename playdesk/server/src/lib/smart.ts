import { hasFeature, type Device, type DeviceCommandAction, type Tenant } from '@playdesk/shared';
import { insert, type Sql } from './db';
import { tenantPlan } from './plan';

/** هل التحكم الذكي متاح لباقة المحل؟ */
export async function smartEnabled(tx: Sql, tenant: Tenant): Promise<boolean> {
  return hasFeature(await tenantPlan(tx, tenant), 'smartControl');
}

/**
 * يضيف أمرًا للوكيل المحلي إن كان للجهاز controller والتحكم مفعّل.
 * القاعدة الذهبية (9.1): الأوامر تتحكم في فيشة **الشاشة** فقط، لا جهاز البلايستيشن.
 */
export async function queueCommand(
  tx: Sql,
  enabled: boolean,
  tenantId: string,
  deviceId: string,
  device: Device,
  action: DeviceCommandAction,
  sessionId: string | null,
  at: number,
): Promise<string | null> {
  if (!enabled || !device.controller) return null;
  const row = await insert(tx, 'device_commands', {
    tenantId,
    deviceId,
    action,
    status: 'pending',
    createdAt: new Date(at),
    sessionId,
  });
  return String(row.id);
}

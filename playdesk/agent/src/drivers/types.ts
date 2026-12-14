import type { DeviceControllerInput as DeviceController } from '@playdesk/shared';

/** واجهة موحدة لكل أنواع الفيش الذكية (القسم 9.3). تتحكم في فيشة الشاشة فقط. */
export interface Driver {
  setPower(on: boolean): Promise<void>;
  /** تنبيه قرب انتهاء الوقت (بازر إن وُجد) */
  warn(): Promise<void>;
  /** حالة الريليه إن أمكن قراءتها */
  status(): Promise<{ on: boolean | null }>;
}

export type DriverFactory = (c: DeviceController) => Driver;

export class DriverError extends Error {}

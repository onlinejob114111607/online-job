import type { ControllerKind, DeviceController } from '@playdesk/shared';
import { esp32 } from './esp32';
import { sonoffDiy } from './sonoffDiy';
import { tasmota } from './tasmota';
import type { Driver } from './types';

const factories: Record<ControllerKind, (c: DeviceController) => Driver> = {
  tasmota,
  sonoff_diy: sonoffDiy,
  esp32,
};

export function driverFor(c: DeviceController): Driver {
  return factories[c.kind](c);
}

export { DriverError, type Driver } from './types';

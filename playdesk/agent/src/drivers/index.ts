import type { ControllerKind, DeviceControllerInput as DeviceController } from '@playdesk/shared';
import { esp32 } from './esp32';
import { sonoffDiy } from './sonoffDiy';
import { tasmota } from './tasmota';
import { androidTv } from './androidTv';
import { samsungTv } from './samsungTv';
import { lgTv } from './lgTv';
import { defaultTvContext, type TvContext } from './tvContext';
import type { Driver } from './types';

const factories: Record<ControllerKind, (c: DeviceController, ctx: TvContext) => Driver> = {
  tasmota,
  sonoff_diy: sonoffDiy,
  esp32,
  android_tv: androidTv,
  samsung_tv: samsungTv,
  lg_tv: lgTv,
};

export function driverFor(c: DeviceController, ctx: TvContext = defaultTvContext()): Driver {
  return factories[c.kind](c, ctx);
}

export { fileTokenStore, type TvContext } from './tvContext';

export { DriverError, type Driver } from './types';

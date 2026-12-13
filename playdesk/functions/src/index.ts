import { setGlobalOptions } from 'firebase-functions/v2';
import { onCall } from 'firebase-functions/v2/https';
import { initializeApp } from 'firebase-admin/app';
import { calculateTimeCharge } from '@playdesk/shared';

initializeApp();
setGlobalOptions({ region: 'europe-west1' });

/**
 * فحص صحة مؤقت للمرحلة 0: يتأكد أن الـ Functions تبني وتستورد منطق التسعير المشترك.
 * الـ Callables الحقيقية (بدء/إنهاء الجلسة، الفاتورة) تُبنى في المرحلة 1.
 */
export const ping = onCall(() => {
  const sample = calculateTimeCharge(
    { segments: [{ ratePerHour: 4000, startedAt: 0, endedAt: 3_600_000 }], pauses: [] },
    { billingRounding: 'minute', minimumChargeMinutes: 0 },
    3_600_000,
  );
  return { ok: true, sampleChargePiasters: sample.chargePiasters };
});

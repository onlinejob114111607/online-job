import { useEffect, useState } from 'react';
import {
  customerSchema,
  isValidPhone,
  maxRedeemHours,
  normalizePhone,
  paths,
  redeemValue,
} from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useDoc } from '../lib/firestore';
import { money } from '../lib/format';
import { useTenant } from '../store/tenant';
import { Field, Segmented, TextInput } from './ui';

export interface LoyaltyState {
  customer: { phone: string; name: string } | null;
  redeemHours: number;
  redeemPiasters: number;
}

/** ربط الفاتورة بعميل (بالموبايل) واستبدال نقاطه بساعات مجانية. */
export function LoyaltyBox({
  timeChargePiasters,
  lastRatePiasters,
  onChange,
}: {
  timeChargePiasters: number;
  lastRatePiasters: number;
  onChange: (s: LoyaltyState) => void;
}) {
  const { tenantId, tenant } = useTenant();
  const rules = tenant.settings.loyalty;
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [hours, setHours] = useState(0);
  const valid = isValidPhone(phone);
  const norm = valid ? normalizePhone(phone) : null;
  const customer = useDoc(norm ? `${paths.customers(tenantId)}/${norm}` : null, customerSchema);
  const points = customer.data?.points ?? 0;
  const maxHours = Math.min(maxRedeemHours(points, rules.pointsPerFreeHour), 5);
  const effectiveHours = Math.min(hours, maxHours);
  const value = redeemValue(effectiveHours, lastRatePiasters, timeChargePiasters);

  useEffect(() => {
    onChange({
      customer: norm ? { phone: norm, name: name.trim() } : null,
      redeemHours: effectiveHours,
      redeemPiasters: value,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [norm, name, effectiveHours, value]);

  return (
    <div className="space-y-2 rounded-xl border border-white/10 p-3">
      <h4 className="font-bold">{ar.loyalty.title}</h4>
      <div className="grid grid-cols-2 gap-2">
        <Field label={ar.loyalty.phone}>
          <TextInput
            dir="ltr"
            inputMode="tel"
            placeholder="01xxxxxxxxx"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>
        <Field label={ar.loyalty.name}>
          <TextInput
            value={name}
            placeholder={customer.data?.name ?? ''}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
      </div>
      {norm && !customer.loading && (
        <p className="text-sm text-white/70">
          {customer.data ? ar.loyalty.points(points) : ar.loyalty.newCustomer}
        </p>
      )}
      {maxHours > 0 && (
        <Field label={ar.loyalty.redeem}>
          <Segmented
            value={String(effectiveHours)}
            onChange={(v) => setHours(Number(v))}
            options={Array.from({ length: maxHours + 1 }, (_, h) => ({
              value: String(h),
              label: h === 0 ? ar.loyalty.redeemNone : ar.loyalty.hours(h),
            }))}
          />
          {value > 0 && (
            <div className="mt-1 text-sm text-available">
              {ar.loyalty.redeemValue(money(value))}
            </div>
          )}
        </Field>
      )}
    </div>
  );
}

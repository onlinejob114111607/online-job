import type { PaymentMethod } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { dateTime, money } from '../lib/format';
import { useTenant } from '../store/tenant';
import { toast } from '../store/toast';
import { callNow, newOpId } from '../lib/api';
import { renderReceiptRaster } from '../lib/thermal';
import { Button, Modal } from './ui';

export interface ReceiptData {
  number: number;
  deviceLabel: string | null;
  tableNumber?: string | null;
  timePiasters: number;
  orders: { name: string; qty: number; unitPricePiasters: number }[];
  discountPiasters: number;
  totalPiasters: number;
  method: PaymentMethod;
  paidAt: number;
}

function receiptText(tenantName: string, footer: string, r: ReceiptData): string {
  const lines = [
    `*${tenantName}*`,
    `${ar.receipt.title} ${ar.receipt.number} ${r.number} — ${dateTime(r.paidAt)}`,
    r.tableNumber ? `${ar.cafe.table}: ${r.tableNumber}` : null,
    r.deviceLabel ? `${r.deviceLabel}: ${money(r.timePiasters)}` : null,
    ...r.orders.map((o) => `${o.name} × ${o.qty}: ${money(o.qty * o.unitPricePiasters)}`),
    r.discountPiasters ? `${ar.checkout.discount}: -${money(r.discountPiasters)}` : null,
    `*${ar.common.total}: ${money(r.totalPiasters)}* (${ar.checkout.methods[r.method]})`,
    footer || ar.receipt.thanks,
  ];
  return lines.filter(Boolean).join('\n');
}

export function Receipt({ data, onClose }: { data: ReceiptData | null; onClose: () => void }) {
  const { tenant, can } = useTenant();
  if (!data) return null;
  const printer = can('printing') ? tenant.settings.printer : null;
  return (
    <Modal open onClose={onClose} title={`${ar.receipt.title} #${data.number}`}>
      <div id="receipt" className="space-y-1 rounded-xl bg-white p-4 text-black">
        <h3 className="text-center text-lg font-extrabold">{tenant.name}</h3>
        <p className="text-center text-sm">
          {ar.receipt.number} {data.number} — {dateTime(data.paidAt)}
        </p>
        {data.tableNumber && (
          <p className="text-center text-lg font-extrabold">
            {ar.cafe.table} {data.tableNumber}
          </p>
        )}
        <hr className="my-2" />
        {data.deviceLabel && (
          <div className="flex justify-between">
            <span>{data.deviceLabel}</span>
            <span>{money(data.timePiasters)}</span>
          </div>
        )}
        {data.orders.map((o, i) => (
          <div key={i} className="flex justify-between">
            <span>
              {o.name} × {o.qty}
            </span>
            <span>{money(o.qty * o.unitPricePiasters)}</span>
          </div>
        ))}
        {data.discountPiasters > 0 && (
          <div className="flex justify-between">
            <span>{ar.checkout.discount}</span>
            <span>-{money(data.discountPiasters)}</span>
          </div>
        )}
        <hr className="my-2" />
        <div className="flex justify-between text-lg font-extrabold">
          <span>{ar.common.total}</span>
          <span>{money(data.totalPiasters)}</span>
        </div>
        <p className="text-center text-sm">{ar.checkout.methods[data.method]}</p>
        <p className="pt-2 text-center text-sm">
          {tenant.settings.receiptFooter || ar.receipt.thanks}
        </p>
      </div>
      <div className="no-print mt-4 flex gap-3">
        <Button className="flex-1" onClick={() => window.print()}>
          {ar.receipt.print}
        </Button>
        {printer && (
          <Button
            className="flex-1"
            onClick={async () => {
              try {
                await document.fonts.ready;
                const { base64, heightPx } = renderReceiptRaster(
                  printer.widthPx,
                  tenant.name,
                  tenant.settings.receiptFooter,
                  data,
                );
                await callNow('createPrintJob', {
                  opId: newOpId(),
                  rasterBase64: base64,
                  widthPx: printer.widthPx,
                  heightPx,
                });
                toast.success(ar.receipt.thermalSent);
              } catch (e) {
                toast.error(e instanceof Error ? e.message : ar.errors.generic);
              }
            }}
          >
            {ar.receipt.thermal}
          </Button>
        )}
        <Button
          variant="success"
          className="flex-1"
          onClick={() =>
            window.open(
              `https://wa.me/?text=${encodeURIComponent(receiptText(tenant.name, tenant.settings.receiptFooter, data))}`,
              '_blank',
            )
          }
        >
          {ar.receipt.whatsapp}
        </Button>
      </div>
    </Modal>
  );
}

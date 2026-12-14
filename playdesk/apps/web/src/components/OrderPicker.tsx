import { useMemo, useState } from 'react';
import { menuCategorySchema, menuItemSchema } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { orderBy, paths, useCollection } from '../lib/db';
import { money } from '../lib/format';
import { useTenant } from '../store/tenant';
import { useNav } from '../store/nav';
import { Button, EmptyState } from './ui';

export type Cart = Record<string, number>; // itemId → qty

/** اختيار أصناف الكافيه بأزرار كبيرة سهلة اللمس. */
export function OrderPicker({
  submitLabel,
  onSubmit,
  extra,
}: {
  submitLabel: string;
  onSubmit: (items: { itemId: string; qty: number }[]) => Promise<boolean>;
  extra?: React.ReactNode;
}) {
  const { tenantId, isManagerial } = useTenant();
  const go = useNav((s) => s.go);
  const cats = useCollection(paths.menuCategories(tenantId), menuCategorySchema, [
    orderBy('sortOrder'),
  ]);
  const items = useCollection(paths.menuItems(tenantId), menuItemSchema);
  const [cat, setCat] = useState<string | null>(null);
  const [cart, setCart] = useState<Cart>({});
  const [busy, setBusy] = useState(false);

  const active = items.data.filter((i) => i.active);
  const shown = cat ? active.filter((i) => i.categoryId === cat) : active;
  const byId = useMemo(() => Object.fromEntries(items.data.map((i) => [i.id, i])), [items.data]);
  const lines = Object.entries(cart).filter(([, q]) => q > 0);
  const total = lines.reduce((s, [id, q]) => s + (byId[id]?.pricePiasters ?? 0) * q, 0);
  const add = (id: string, d: number) =>
    setCart((c) => ({ ...c, [id]: Math.max(0, (c[id] ?? 0) + d) }));

  if (!items.loading && active.length === 0)
    return isManagerial ? (
      <EmptyState
        text={ar.cafe.noItems}
        action={ar.cafe.addItems}
        onAction={() => go('settings', 'menu')}
      />
    ) : (
      <EmptyState text={`${ar.cafe.noItems} ${ar.cafe.askManager}`} />
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button variant={cat === null ? 'primary' : 'ghost'} onClick={() => setCat(null)}>
          الكل
        </Button>
        {cats.data.map((c) => (
          <Button
            key={c.id}
            variant={cat === c.id ? 'primary' : 'ghost'}
            onClick={() => setCat(c.id)}
          >
            {c.name}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {shown.map((i) => (
          <button
            key={i.id}
            onClick={() => add(i.id, 1)}
            className="relative min-h-20 rounded-xl border border-border bg-white/5 p-3 text-start hover:border-primary"
          >
            <div className="font-bold">{i.name}</div>
            <div className="text-sm text-secondary">{money(i.pricePiasters)}</div>
            {(cart[i.id] ?? 0) > 0 && (
              <span className="absolute end-2 top-2 rounded-full bg-primary px-2 text-sm font-bold text-bg">
                {cart[i.id]}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-border p-3">
        <h3 className="mb-2 font-bold">{ar.cafe.cart}</h3>
        {lines.length === 0 && <p className="text-sm text-white/40">{ar.cafe.emptyCart}</p>}
        {lines.map(([id, q]) => (
          <div key={id} className="flex items-center justify-between py-1">
            <span>{byId[id]?.name}</span>
            <span className="flex items-center gap-2">
              <Button variant="ghost" className="!min-h-9 !px-3 !py-0" onClick={() => add(id, -1)}>
                −
              </Button>
              <span className="w-6 text-center">{q}</span>
              <Button variant="ghost" className="!min-h-9 !px-3 !py-0" onClick={() => add(id, 1)}>
                +
              </Button>
            </span>
          </div>
        ))}
        <div className="mt-2 flex justify-between border-t border-border pt-2 font-bold">
          <span>{ar.common.total}</span>
          <span>{money(total)}</span>
        </div>
      </div>
      {extra}
      <Button
        className="w-full"
        busy={busy}
        disabled={lines.length === 0}
        onClick={async () => {
          setBusy(true);
          const ok = await onSubmit(lines.map(([itemId, qty]) => ({ itemId, qty })));
          setBusy(false);
          if (ok) setCart({});
        }}
      >
        {submitLabel}
      </Button>
    </div>
  );
}

import { useState, type ReactNode } from 'react';
import {
  menuCategorySchema,
  menuItemSchema,
  stockItemSchema,
  updateSettingsInput,
  userSchema,
  LOGOS_BUCKET,
  STAFF_SCREENS,
  MANAGER_SCREENS,
  defaultScreens,
  roleForScreens,
  type BillingRounding,
  type StaffScreen,
  type StockUnit,
  type User,
} from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { SmartControl } from './SmartControl';
import { BranchesSettings } from '../components/Branches';
import { useTenant } from '../store/tenant';
import { useNav, type SettingsTab } from '../store/nav';
import {
  deleteRow,
  insertRow,
  orderBy,
  paths,
  updateRow,
  useCollection,
  where,
  type WithId,
} from '../lib/db';

import { callNow } from '../lib/api';
import { supabase } from '../lib/supabase';
import { toast } from '../store/toast';
import {
  Button,
  Card,
  Confirm,
  DeleteButton,
  Field,
  MoneyInput,
  Segmented,
  TextInput,
  inputClass,
} from '../components/ui';

type Tab = SettingsTab;

async function save(fn: () => Promise<unknown>, okText: string = ar.common.saved) {
  try {
    await fn();
    toast.success(okText);
    return true;
  } catch (e) {
    console.error(e);
    const m = (e as Error).message;
    toast.error(/[\u0600-\u06FF]/.test(m) ? m : ar.errors.generic);
    return false;
  }
}

export function Settings() {
  const { isOwner, can } = useTenant();
  const requested = useNav((s) => s.settingsTab);
  const [tab, setTab] = useState<Tab>(requested ?? 'general');
  const tabs = (['general', 'devices', 'menu', 'staff', 'smart', 'branches'] as const).filter(
    (t) =>
      (isOwner || (t !== 'general' && t !== 'staff' && t !== 'branches')) &&
      (t !== 'branches' || can('multiBranch')),
  );
  const current = tabs.includes(tab) ? tab : (tabs[0] as Tab);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold">{ar.settings.title}</h1>
      <Segmented
        value={current}
        onChange={setTab}
        options={tabs.map((t) => ({ value: t, label: ar.settings.tabs[t] }))}
      />
      {current === 'general' && <General />}
      {current === 'devices' && <DevicesSettings />}
      {current === 'menu' && <MenuSettings />}
      {current === 'staff' && <Staff />}
      {current === 'smart' && <SmartControl />}
      {current === 'branches' && <BranchesSettings />}
    </div>
  );
}

function LogoSetting() {
  const { tenant, tenantId } = useTenant();
  const [busy, setBusy] = useState(false);
  const setLogo = (logoUrl: string | null) =>
    save(() => updateRow(paths.tenants(), tenantId, { logoUrl }));

  async function upload(file: File) {
    if (file.size > 2 * 1024 * 1024) {
      toast.error(ar.logo.tooBig);
      return;
    }
    setBusy(true);
    try {
      const path = `${tenantId}/${Date.now()}-${file.name.replace(/[^\w.-]/g, '_')}`;
      const bucket = supabase().storage.from(LOGOS_BUCKET);
      const { error } = await bucket.upload(path, file, { contentType: file.type });
      if (error) throw new Error(ar.logo.failed);
      await setLogo(bucket.getPublicUrl(path).data.publicUrl);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="text-sm text-white/60">{ar.logo.title}</div>
      <div className="flex items-center gap-3">
        <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-bg">
          {tenant.logoUrl ? (
            <img src={tenant.logoUrl} alt="" className="h-full w-full object-contain" />
          ) : (
            <span className="text-xs text-white/30">{ar.logo.none}</span>
          )}
        </div>
        <label className="cursor-pointer">
          <span className="inline-flex min-h-[44px] items-center rounded-xl border border-border px-4 font-bold hover:bg-white/5">
            {busy ? ar.common.loading : tenant.logoUrl ? ar.logo.change : ar.logo.upload}
          </span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void upload(f);
            }}
          />
        </label>
        {tenant.logoUrl && <DeleteButton name={ar.logo.title} onDelete={() => setLogo(null)} />}
      </div>
      <p className="text-xs text-white/40">{ar.logo.hint}</p>
    </div>
  );
}

function General() {
  const { tenant, tenantId } = useTenant();
  const s = tenant.settings;
  const [name, setName] = useState(tenant.name);
  const [phone, setPhone] = useState(tenant.phone ?? '');
  const [rounding, setRounding] = useState<BillingRounding>(s.billingRounding);
  const [minimum, setMinimum] = useState(s.minimumChargeMinutes);
  const [dayStart, setDayStart] = useState(s.businessDayStartHour);
  const [warning, setWarning] = useState(s.warningBeforeEndMinutes);
  const [footer, setFooter] = useState(s.receiptFooter);
  const { can, isOwner } = useTenant();
  const [ppp, setPpp] = useState<number | null>(s.loyalty.piastersPerPoint);
  const [pph, setPph] = useState(s.loyalty.pointsPerFreeHour);
  const [pHost, setPHost] = useState(s.printer?.host ?? '');
  const [pPort, setPPort] = useState(s.printer?.port ?? 9100);
  const [pWidth, setPWidth] = useState<576 | 384>(s.printer?.widthPx ?? 576);

  return (
    <Card className="max-w-xl space-y-4">
      {isOwner && <LogoSetting />}
      <Field label={ar.settings.tenantName}>
        <TextInput value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label={ar.settings.phone}>
        <TextInput dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </Field>
      <Field label={ar.settings.rounding}>
        <Segmented
          value={rounding}
          onChange={setRounding}
          options={(['minute', '5min', '15min'] as const).map((v) => ({
            value: v,
            label: ar.settings.roundingOptions[v],
          }))}
        />
      </Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label={ar.settings.minimumCharge}>
          <TextInput
            type="number"
            dir="ltr"
            min={0}
            value={minimum}
            onChange={(e) => setMinimum(Number(e.target.value))}
          />
        </Field>
        <Field label={ar.settings.businessDayStart}>
          <TextInput
            type="number"
            dir="ltr"
            min={0}
            max={23}
            value={dayStart}
            onChange={(e) => setDayStart(Number(e.target.value))}
          />
        </Field>
        <Field label={ar.settings.warningBefore}>
          <TextInput
            type="number"
            dir="ltr"
            min={0}
            value={warning}
            onChange={(e) => setWarning(Number(e.target.value))}
          />
        </Field>
      </div>
      <Field label={ar.settings.receiptFooter}>
        <TextInput value={footer} onChange={(e) => setFooter(e.target.value)} />
      </Field>
      {can('loyalty') && (
        <div className="space-y-2 rounded-xl border border-white/10 p-3">
          <h3 className="font-bold">{ar.settings.loyalty}</h3>
          <div className="grid grid-cols-2 gap-3">
            <Field label={ar.settings.piastersPerPoint}>
              <MoneyInput value={ppp} onChange={setPpp} />
            </Field>
            <Field label={ar.settings.pointsPerFreeHour}>
              <TextInput
                type="number"
                dir="ltr"
                min={1}
                value={pph}
                onChange={(e) => setPph(Number(e.target.value))}
              />
            </Field>
          </div>
        </div>
      )}
      {can('printing') && (
        <div className="space-y-2 rounded-xl border border-white/10 p-3">
          <h3 className="font-bold">{ar.settings.printer}</h3>
          <p className="text-sm opacity-70">{ar.settings.printerHint}</p>
          <div className="grid grid-cols-3 gap-3">
            <Field label={ar.settings.printerHost}>
              <TextInput
                dir="ltr"
                placeholder="192.168.1.60"
                value={pHost}
                onChange={(e) => setPHost(e.target.value)}
              />
            </Field>
            <Field label={ar.settings.printerPort}>
              <TextInput
                type="number"
                dir="ltr"
                value={pPort}
                onChange={(e) => setPPort(Number(e.target.value))}
              />
            </Field>
            <Field label={ar.settings.printerWidth}>
              <Segmented
                value={String(pWidth) as '576' | '384'}
                onChange={(v) => setPWidth(v === '384' ? 384 : 576)}
                options={(['576', '384'] as const).map((v) => ({
                  value: v,
                  label: ar.settings.printerWidths[v],
                }))}
              />
            </Field>
          </div>
        </div>
      )}
      <Button
        onClick={() => {
          const parsed = updateSettingsInput.safeParse({
            billingRounding: rounding,
            minimumChargeMinutes: minimum,
            businessDayStartHour: dayStart,
            warningBeforeEndMinutes: warning,
            receiptFooter: footer,
            loyalty: { piastersPerPoint: ppp ?? 0, pointsPerFreeHour: pph },
            printer: pHost.trim() ? { host: pHost.trim(), port: pPort, widthPx: pWidth } : null,
          });
          if (!parsed.success || !name.trim()) return toast.error(ar.common.required);
          void save(() =>
            updateRow(paths.tenants(), tenantId, {
              name: name.trim(),
              phone: phone.trim() || null,
              settings: { ...s, ...parsed.data },
            }),
          );
        }}
      >
        {ar.common.save}
      </Button>
    </Card>
  );
}

function DevicesSettings() {
  const { tenantId, deviceTypes, devices, typeById, plan, isOwner } = useTenant();
  const maxDevices = plan.limits.maxDevices;
  const atLimit = maxDevices !== null && devices.length >= maxDevices;
  const [newLabel, setNewLabel] = useState('');
  const [newType, setNewType] = useState(deviceTypes[0]?.id ?? '');
  const [typeName, setTypeName] = useState('');

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="space-y-3">
        <h2 className="font-bold">{ar.settings.deviceTypes}</h2>
        {deviceTypes.map((t) => (
          <RatesRow
            key={t.id}
            tenantId={tenantId}
            id={t.id}
            name={t.name}
            single={t.rates.single}
            multi={t.rates.multi}
            del={
              isOwner ? (
                <DeleteButton
                  name={t.name}
                  disabledReason={devices.some((d) => d.typeId === t.id) ? ar.del.typeInUse : null}
                  onDelete={() =>
                    save(() => deleteRow(paths.deviceTypes(tenantId), t.id), ar.del.done)
                  }
                />
              ) : null
            }
          />
        ))}
        <div className="flex gap-2">
          <TextInput
            placeholder={ar.settings.type}
            value={typeName}
            onChange={(e) => setTypeName(e.target.value)}
          />
          <Button
            variant="ghost"
            disabled={!typeName.trim()}
            onClick={async () => {
              if (
                await save(() =>
                  insertRow(paths.deviceTypes(tenantId), {
                    name: typeName.trim(),
                    rates: { single: 0, multi: 0 },
                    sortOrder: deviceTypes.length,
                  }),
                )
              )
                setTypeName('');
            }}
          >
            {ar.common.add}
          </Button>
        </div>
      </Card>

      <Card className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="font-bold">{ar.settings.devices}</h2>
          <span className={`text-sm ${atLimit ? 'text-busy' : 'text-white/50'}`}>
            {maxDevices === null
              ? ar.subscription.unlimited
              : ar.subscription.limitReached(devices.length, maxDevices)}
          </span>
        </div>
        {devices.map((d) => (
          <div key={d.id} className="flex items-center justify-between border-b border-border py-1">
            <span>
              {d.label} <span className="text-sm text-white/40">· {typeById[d.typeId]?.name}</span>
            </span>
            <span className="flex items-center gap-1">
              {d.status === 'busy' ? (
                <span className="text-sm text-busy">{ar.devices.status.busy}</span>
              ) : (
                <Button
                  variant="ghost"
                  className="!min-h-9 !py-1 text-sm"
                  onClick={() =>
                    void save(() =>
                      updateRow(paths.devices(tenantId), d.id, {
                        status: d.status === 'maintenance' ? 'available' : 'maintenance',
                      }),
                    )
                  }
                >
                  {d.status === 'maintenance' ? ar.settings.setAvailable : ar.settings.maintenance}
                </Button>
              )}
              {isOwner && (
                <DeleteButton
                  name={d.label}
                  disabledReason={d.status === 'busy' ? ar.del.deviceBusy : null}
                  onDelete={() => save(() => deleteRow(paths.devices(tenantId), d.id), ar.del.done)}
                />
              )}
            </span>
          </div>
        ))}
        <div className="flex gap-2 pt-2">
          <TextInput
            placeholder={ar.settings.label}
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
          />
          <select
            className={`${inputClass} !w-32`}
            value={newType}
            onChange={(e) => setNewType(e.target.value)}
          >
            {deviceTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <Button
            variant="ghost"
            disabled={!newLabel.trim() || !newType || atLimit}
            onClick={async () => {
              if (
                await save(() =>
                  callNow('createDevice', {
                    label: newLabel.trim(),
                    typeId: newType,
                  }),
                )
              )
                setNewLabel('');
            }}
          >
            {ar.common.add}
          </Button>
        </div>
      </Card>
    </div>
  );
}

function RatesRow(p: {
  tenantId: string;
  id: string;
  name: string;
  single: number;
  multi: number;
  del: ReactNode;
}) {
  const [single, setSingle] = useState<number | null>(p.single);
  const [multi, setMulti] = useState<number | null>(p.multi);
  const changed = single !== p.single || multi !== p.multi;
  return (
    <div className="grid grid-cols-[1fr_1fr_1fr_auto_auto] items-end gap-2">
      <span className="pb-3 font-bold">{p.name}</span>
      <Field label={ar.playMode.single}>
        <MoneyInput value={single} onChange={setSingle} />
      </Field>
      <Field label={ar.playMode.multi}>
        <MoneyInput value={multi} onChange={setMulti} />
      </Field>
      <Button
        variant="ghost"
        disabled={!changed || single === null || multi === null}
        onClick={() =>
          void save(() =>
            updateRow(paths.deviceTypes(p.tenantId), p.id, {
              rates: { single: single ?? 0, multi: multi ?? 0 },
            }),
          )
        }
      >
        {ar.common.save}
      </Button>
      <span className="pb-1">{p.del}</span>
    </div>
  );
}

function MenuSettings() {
  const { tenantId } = useTenant();
  const cats = useCollection(paths.menuCategories(tenantId), menuCategorySchema, [
    orderBy('sortOrder'),
  ]).data;
  const items = useCollection(paths.menuItems(tenantId), menuItemSchema).data;
  const { can } = useTenant();
  const stock = useCollection(
    can('inventory') ? paths.stockItems(tenantId) : null,
    stockItemSchema,
    [orderBy('name')],
  ).data;
  const [catName, setCatName] = useState('');
  const [itemName, setItemName] = useState('');
  const [itemPrice, setItemPrice] = useState<number | null>(null);
  const [itemCat, setItemCat] = useState('');
  const categoryId = itemCat || cats[0]?.id || '';

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
      <Card className="h-fit space-y-2">
        <h2 className="font-bold">{ar.settings.categories}</h2>
        {cats.map((c) => (
          <div key={c.id} className="flex items-center justify-between border-b border-border py-1">
            <span>{c.name}</span>
            <DeleteButton
              name={c.name}
              message={ar.del.category(c.name, items.filter((i) => i.categoryId === c.id).length)}
              onDelete={() =>
                save(() => deleteRow(paths.menuCategories(tenantId), c.id), ar.del.done)
              }
            />
          </div>
        ))}
        <div className="flex gap-2 pt-2">
          <TextInput
            value={catName}
            onChange={(e) => setCatName(e.target.value)}
            placeholder={ar.common.name}
          />
          <Button
            variant="ghost"
            disabled={!catName.trim()}
            onClick={async () => {
              if (
                await save(() =>
                  insertRow(paths.menuCategories(tenantId), {
                    name: catName.trim(),
                    sortOrder: cats.length,
                  }),
                )
              )
                setCatName('');
            }}
          >
            {ar.common.add}
          </Button>
        </div>
      </Card>

      <Card className="space-y-2">
        <h2 className="font-bold">{ar.settings.items}</h2>
        {items.map((i) => (
          <ItemRow
            key={i.id}
            tenantId={tenantId}
            id={i.id}
            name={i.name}
            price={i.pricePiasters}
            active={i.active}
            category={cats.find((c) => c.id === i.categoryId)?.name ?? ''}
            stockItemId={i.stockItemId}
            stockQty={i.stockQtyPerUnit}
            stock={can('inventory') ? stock : null}
          />
        ))}
        <div className="grid grid-cols-2 gap-2 pt-3 sm:grid-cols-[1fr_120px_140px_auto]">
          <TextInput
            value={itemName}
            onChange={(e) => setItemName(e.target.value)}
            placeholder={ar.common.name}
          />
          <MoneyInput value={itemPrice} onChange={setItemPrice} placeholder={ar.settings.price} />
          <select
            className={inputClass}
            value={categoryId}
            onChange={(e) => setItemCat(e.target.value)}
          >
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <Button
            variant="ghost"
            disabled={!itemName.trim() || itemPrice === null || !categoryId}
            onClick={async () => {
              if (
                await save(() =>
                  insertRow(paths.menuItems(tenantId), {
                    name: itemName.trim(),
                    categoryId,
                    pricePiasters: itemPrice ?? 0,
                    active: true,
                    stockItemId: null,
                    stockQtyPerUnit: 0,
                  }),
                )
              ) {
                setItemName('');
                setItemPrice(null);
              }
            }}
          >
            {ar.common.add}
          </Button>
        </div>
      </Card>
    </div>
  );
}

function ItemRow(p: {
  tenantId: string;
  id: string;
  name: string;
  price: number;
  active: boolean;
  category: string;
  stockItemId: string | null;
  stockQty: number;
  stock: ReadonlyArray<{ id: string; name: string; unit: StockUnit }> | null;
}) {
  const [price, setPrice] = useState<number | null>(p.price);
  const [stockId, setStockId] = useState(p.stockItemId ?? '');
  const [stockQty, setStockQty] = useState(String(p.stockQty || 1));
  const update = (patch: Record<string, unknown>) =>
    updateRow(paths.menuItems(p.tenantId), p.id, patch);
  const unit = p.stock?.find((s) => s.id === stockId)?.unit;
  const stockChanged =
    (stockId || null) !== p.stockItemId || (!!stockId && Number(stockQty) !== p.stockQty);
  return (
    <div className={`border-b border-border py-1 ${p.active ? '' : 'opacity-50'}`}>
      <div className="grid grid-cols-[1fr_110px_auto_auto_auto] items-center gap-1 sm:gap-2">
        <span>
          {p.name} <span className="text-xs text-white/40">· {p.category}</span>
        </span>
        <MoneyInput value={price} onChange={setPrice} />
        <Button
          variant="ghost"
          className="!min-h-9 !py-1 text-sm"
          disabled={price === null || price === p.price}
          onClick={() => void save(() => update({ pricePiasters: price ?? 0 }))}
        >
          {ar.common.save}
        </Button>
        <Button
          variant="ghost"
          className="!min-h-9 !py-1 text-sm"
          onClick={() => void save(() => update({ active: !p.active }))}
        >
          {p.active ? ar.common.active : ar.common.inactive}
        </Button>
        <DeleteButton
          name={p.name}
          onDelete={() => save(() => deleteRow(paths.menuItems(p.tenantId), p.id), ar.del.done)}
        />
      </div>
      {p.stock && (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-white/60">
          <span>{ar.settings.stockLink}</span>
          <select
            className={`${inputClass} !w-40 !py-1`}
            value={stockId}
            onChange={(e) => setStockId(e.target.value)}
          >
            <option value="">{ar.settings.noStock}</option>
            {p.stock.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          {stockId && (
            <>
              <input
                className={`${inputClass} !w-20 !py-1`}
                dir="ltr"
                inputMode="decimal"
                value={stockQty}
                onChange={(e) => setStockQty(e.target.value)}
              />
              <span>
                {unit ? ar.inventory.units[unit] : ''} {ar.settings.perUnit}
              </span>
            </>
          )}
          <Button
            variant="ghost"
            className="!min-h-8 !py-0.5 text-sm"
            disabled={!stockChanged || (!!stockId && !(Number(stockQty) > 0))}
            onClick={() =>
              void save(() =>
                update({
                  stockItemId: stockId || null,
                  stockQtyPerUnit: stockId ? Number(stockQty) : 0,
                }),
              )
            }
          >
            {ar.common.save}
          </Button>
        </div>
      )}
    </div>
  );
}

function ScreenPicker({
  value,
  onChange,
}: {
  value: StaffScreen[];
  onChange: (v: StaffScreen[]) => void;
}) {
  const { can } = useTenant();
  const options = STAFF_SCREENS.filter((x) => x !== 'customers' || can('loyalty'));
  return (
    <div className="space-y-2">
      <div className="text-sm text-white/60">{ar.staff.screens}</div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {options.map((x) => {
          const on = value.includes(x);
          return (
            <label
              key={x}
              className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm ${
                on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-white/70'
              }`}
            >
              <input
                type="checkbox"
                className="h-4 w-4 accent-[#00E5FF]"
                checked={on}
                onChange={(e) =>
                  onChange(e.target.checked ? [...value, x] : value.filter((y) => y !== x))
                }
              />
              {ar.nav[x]}
              {MANAGER_SCREENS.includes(x) && <span className="text-[10px] text-secondary">★</span>}
            </label>
          );
        })}
      </div>
      <p className="text-xs text-white/40">★ {ar.staff.screensHint}</p>
    </div>
  );
}

function StaffRow({ u }: { u: WithId<User> }) {
  const [editing, setEditing] = useState(false);
  const [perms, setPerms] = useState<StaffScreen[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const isStaff = u.role === 'manager' || u.role === 'cashier';
  const current: StaffScreen[] =
    u.permissions ?? (u.role === 'manager' || u.role === 'cashier' ? defaultScreens(u.role) : []);

  const submit = async (permissions: StaffScreen[], active: boolean) => {
    setBusy(true);
    const ok = await save(() => callNow('updateStaff', { uid: u.id, permissions, active }));
    setBusy(false);
    if (ok) {
      setEditing(false);
      toast.info(ar.staff.reloginHint);
    }
  };

  return (
    <div className={`border-b border-border py-2 ${u.active ? '' : 'opacity-60'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0">
          <b>{u.displayName}</b>{' '}
          <span className="text-sm text-white/40" dir="ltr">
            {u.email}
          </span>
        </span>
        <span className="flex items-center gap-2">
          <span className="text-primary">{ar.settings.roles[u.role]}</span>
          {!u.active && <span className="text-xs text-busy">{ar.staff.inactive}</span>}
          {isStaff && (
            <Button
              variant="ghost"
              className="!min-h-9 !py-1 text-sm"
              onClick={() => {
                setPerms(current);
                setEditing((e) => !e);
              }}
            >
              {ar.staff.edit}
            </Button>
          )}
        </span>
      </div>
      {isStaff && !editing && (
        <p className="mt-1 text-xs text-white/40">{current.map((x) => ar.nav[x]).join('، ')}</p>
      )}
      {editing && (
        <div className="mt-3 space-y-3 rounded-xl bg-bg/60 p-3">
          <ScreenPicker value={perms} onChange={setPerms} />
          <div className="flex flex-wrap gap-2">
            <Button
              className="flex-1"
              busy={busy}
              disabled={perms.length === 0}
              onClick={() => void submit(perms, u.active)}
            >
              {ar.common.save}
            </Button>
            {u.active ? (
              <Button variant="danger" onClick={() => setConfirmOff(true)}>
                {ar.staff.deactivate}
              </Button>
            ) : (
              <Button variant="success" busy={busy} onClick={() => void submit(current, true)}>
                {ar.staff.activate}
              </Button>
            )}
          </div>
        </div>
      )}
      <Confirm
        open={confirmOff}
        title={ar.staff.deactivate}
        message={ar.staff.deactivateMsg(u.displayName)}
        variant="danger"
        confirmLabel={ar.staff.deactivate}
        onConfirm={() => submit(current, false)}
        onClose={() => setConfirmOff(false)}
      />
    </div>
  );
}

function Staff() {
  const { tenantId } = useTenant();
  const users = useCollection(paths.users(), userSchema, [where('tenantId', '==', tenantId)]).data;
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [perms, setPerms] = useState<StaffScreen[]>(defaultScreens('cashier'));
  const [busy, setBusy] = useState(false);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="space-y-1">
        <h2 className="font-bold">{ar.settings.staff}</h2>
        {users.map((u) => (
          <StaffRow key={u.id} u={u} />
        ))}
      </Card>
      <Card className="space-y-3">
        <h2 className="font-bold">{ar.settings.addStaff}</h2>
        <Field label={ar.common.name}>
          <TextInput value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={ar.auth.email}>
          <TextInput
            dir="ltr"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label={ar.auth.password}>
          <TextInput
            dir="ltr"
            type="text"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <ScreenPicker value={perms} onChange={setPerms} />
        <p className="text-sm">{ar.settings.roles[roleForScreens(perms)]}</p>
        <Button
          className="w-full"
          busy={busy}
          disabled={
            name.trim().length < 2 || !email.includes('@') || password.length < 6 || !perms.length
          }
          onClick={async () => {
            setBusy(true);
            try {
              await callNow('createStaff', {
                displayName: name.trim(),
                email: email.trim(),
                password,
                role: roleForScreens(perms),
                permissions: perms,
              });
              toast.success(ar.common.saved);
              setName('');
              setEmail('');
              setPassword('');
              setPerms(defaultScreens('cashier'));
            } catch (e) {
              toast.error((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {ar.settings.addStaff}
        </Button>
      </Card>
    </div>
  );
}

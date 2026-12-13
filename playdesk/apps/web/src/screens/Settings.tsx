import { useState } from 'react';
import { addDoc, collection, doc, orderBy, updateDoc, where } from 'firebase/firestore';
import {
  menuCategorySchema,
  menuItemSchema,
  stockItemSchema,
  paths,
  updateSettingsInput,
  userSchema,
  type BillingRounding,
  type Role,
  type StockUnit,
} from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { SmartControl } from './SmartControl';
import { BranchesSettings } from '../components/Branches';
import { useTenant } from '../store/tenant';
import { firebase } from '../lib/firebase';
import { useCollection } from '../lib/firestore';

import { callNow } from '../lib/api';
import { toast } from '../store/toast';
import {
  Button,
  Card,
  Field,
  MoneyInput,
  Segmented,
  TextInput,
  inputClass,
} from '../components/ui';

type Tab = 'general' | 'devices' | 'menu' | 'staff' | 'smart' | 'branches';

async function save(fn: () => Promise<unknown>) {
  try {
    await fn();
    toast.success(ar.common.saved);
    return true;
  } catch (e) {
    console.error(e);
    toast.error(ar.errors.generic);
    return false;
  }
}

export function Settings() {
  const { isOwner, can } = useTenant();
  const [tab, setTab] = useState<Tab>('general');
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
  const { can } = useTenant();
  const [ppp, setPpp] = useState<number | null>(s.loyalty.piastersPerPoint);
  const [pph, setPph] = useState(s.loyalty.pointsPerFreeHour);
  const [pHost, setPHost] = useState(s.printer?.host ?? '');
  const [pPort, setPPort] = useState(s.printer?.port ?? 9100);
  const [pWidth, setPWidth] = useState<576 | 384>(s.printer?.widthPx ?? 576);

  return (
    <Card className="max-w-xl space-y-4">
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
            updateDoc(doc(firebase().db, paths.tenant(tenantId)), {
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
  const { tenantId, deviceTypes, devices, typeById, plan } = useTenant();
  const db = firebase().db;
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
                  addDoc(collection(db, paths.deviceTypes(tenantId)), {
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
            {d.status === 'busy' ? (
              <span className="text-sm text-busy">{ar.devices.status.busy}</span>
            ) : (
              <Button
                variant="ghost"
                className="!min-h-9 !py-1 text-sm"
                onClick={() =>
                  void save(() =>
                    updateDoc(doc(db, `${paths.devices(tenantId)}/${d.id}`), {
                      status: d.status === 'maintenance' ? 'available' : 'maintenance',
                    }),
                  )
                }
              >
                {d.status === 'maintenance' ? ar.settings.setAvailable : ar.settings.maintenance}
              </Button>
            )}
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
}) {
  const [single, setSingle] = useState<number | null>(p.single);
  const [multi, setMulti] = useState<number | null>(p.multi);
  const changed = single !== p.single || multi !== p.multi;
  return (
    <div className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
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
            updateDoc(doc(firebase().db, `${paths.deviceTypes(p.tenantId)}/${p.id}`), {
              rates: { single: single ?? 0, multi: multi ?? 0 },
            }),
          )
        }
      >
        {ar.common.save}
      </Button>
    </div>
  );
}

function MenuSettings() {
  const { tenantId } = useTenant();
  const db = firebase().db;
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
          <div key={c.id} className="border-b border-border py-1">
            {c.name}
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
                  addDoc(collection(db, paths.menuCategories(tenantId)), {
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
                  addDoc(collection(db, paths.menuItems(tenantId)), {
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
  const ref = () => doc(firebase().db, `${paths.menuItems(p.tenantId)}/${p.id}`);
  const unit = p.stock?.find((s) => s.id === stockId)?.unit;
  const stockChanged =
    (stockId || null) !== p.stockItemId || (!!stockId && Number(stockQty) !== p.stockQty);
  return (
    <div className={`border-b border-border py-1 ${p.active ? '' : 'opacity-50'}`}>
      <div className="grid grid-cols-[1fr_120px_auto_auto] items-center gap-2">
        <span>
          {p.name} <span className="text-xs text-white/40">· {p.category}</span>
        </span>
        <MoneyInput value={price} onChange={setPrice} />
        <Button
          variant="ghost"
          className="!min-h-9 !py-1 text-sm"
          disabled={price === null || price === p.price}
          onClick={() => void save(() => updateDoc(ref(), { pricePiasters: price ?? 0 }))}
        >
          {ar.common.save}
        </Button>
        <Button
          variant="ghost"
          className="!min-h-9 !py-1 text-sm"
          onClick={() => void save(() => updateDoc(ref(), { active: !p.active }))}
        >
          {p.active ? ar.common.active : ar.common.inactive}
        </Button>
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
                updateDoc(ref(), {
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

function Staff() {
  const { tenantId } = useTenant();
  const users = useCollection(paths.users(), userSchema, [where('tenantId', '==', tenantId)]).data;
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Extract<Role, 'manager' | 'cashier'>>('cashier');
  const [busy, setBusy] = useState(false);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="space-y-2">
        <h2 className="font-bold">{ar.settings.staff}</h2>
        {users.map((u) => (
          <div key={u.id} className="flex justify-between border-b border-border py-1">
            <span>
              {u.displayName}{' '}
              <span className="text-sm text-white/40" dir="ltr">
                {u.email}
              </span>
            </span>
            <span className="text-primary">{ar.settings.roles[u.role]}</span>
          </div>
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
        <Segmented
          value={role}
          onChange={setRole}
          options={[
            { value: 'cashier', label: ar.settings.roles.cashier },
            { value: 'manager', label: ar.settings.roles.manager },
          ]}
        />
        <Button
          className="w-full"
          busy={busy}
          disabled={name.trim().length < 2 || !email.includes('@') || password.length < 6}
          onClick={async () => {
            setBusy(true);
            try {
              await callNow('createStaff', {
                displayName: name.trim(),
                email: email.trim(),
                password,
                role,
              });
              toast.success(ar.common.saved);
              setName('');
              setEmail('');
              setPassword('');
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

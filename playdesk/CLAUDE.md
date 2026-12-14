# CLAUDE.md — نظام إدارة صالات البلايستيشن والكافيه (SaaS)

> الاسم التجاري للنظام لم يُحدَّد بعد. الاسم المؤقت في الكود: **PlayDesk** (`playdesk`).
> هذا الملف هو المرجع الكامل للمشروع. اقرأه كاملًا قبل أي كتابة كود، والتزم به.

---

## 1. فكرة المشروع

نظام سحابي (SaaS) يُباع باشتراك شهري لأصحاب صالات البلايستيشن والكافيهات في مصر.
كل محل (Tenant) يسجّل حسابًا خاصًا، ويدير منه:

- الأجهزة (PS5 / PS4 / رومات VIP) وحساب وقت اللعب.
- طلبات الكافيه وإضافتها على فاتورة الجهاز.
- المخزون، الورديات، الحجوزات، التقارير.
- **التحكم الذكي (اختياري):** تشغيل وإطفاء **شاشة** كل جهاز تلقائيًا عند بدء/انتهاء الوقت عبر سمارت بلج أو ESP32.

صاحب النظام (المطوّر) لديه لوحة **Super Admin** لإدارة المحلات المشتركة والباقات والمدفوعات.

**أول عميل تجريبي:** «مكانك» — بلايستيشن وكافيه، مركز العدوة (5 × PS5، 4 × PS4، رومات VIP، دوام 9:00 ص → 3:00 ص).

---

## 2. الأدوار والصلاحيات

| الدور | الوصف | الصلاحيات |
|---|---|---|
| `super_admin` | صاحب النظام | كل المحلات، الباقات، تفعيل/إيقاف الاشتراكات، إحصائيات عامة |
| `owner` | صاحب المحل | كل بيانات محله، الإعدادات، الأسعار، الموظفين، التقارير، الأرباح |
| `manager` | مدير الصالة | تشغيل يومي + مخزون + تقارير يومية، بدون أرباح وإعدادات الاشتراك |
| `cashier` | الكاشير | بدء/إنهاء الجلسات، الطلبات، الدفع، فتح/إغلاق الوردية فقط |

- الكاشير **لا يستطيع** حذف جلسة أو فاتورة مدفوعة، ولا تعديل الأسعار. أي إلغاء يتطلب سببًا ويُسجَّل في `auditLogs`.

---

## 3. التقنيات (Stack)

| الطبقة | التقنية |
|---|---|
| الواجهة | React 18 + Vite + **TypeScript** + TailwindCSS، تطبيق **PWA** |
| إدارة الحالة | Zustand + استعلامات حية (`apps/web/src/lib/db.ts`: PostgREST + Supabase Realtime) |
| الباك إند | **Supabase**: Postgres (RLS)، Auth، Edge Function واحدة `api` (Deno، TS)، Storage، Realtime، pg_cron. الاستضافة: أي استضافة ملفات ثابتة |
| التحقق من البيانات | Zod (مشترك بين الواجهة والسيرفر) |
| الوكيل المحلي | Node.js 22 + TypeScript + `supabase-js` بحساب Auth خاص بالوكيل (دور `agent`، صلاحيات RLS محدودة) — وليس مفتاح `service_role` حتى لا يحمل جهاز المحل مفاتيح المشروع |
| الهاردوير | Sonoff (Tasmota أو DIY Mode) / ESP32 + Relay (Arduino C++)، أو الشاشات السمارت مباشرة (أندرويد/سامسونج/LG) |
| الاختبارات | Vitest للمنطق، وقاعدة Postgres محلية لاختبارات السيرفر وقواعد RLS (`server/test`) |

### متطلبات عامة

- **الواجهة بالعربية بالكامل، RTL**، خط **Cairo** من Google Fonts. الأرقام بالأرقام الغربية (0-9).
- العملة: **جنيه مصري (EGP)**، تُخزَّن المبالغ كـ **أعداد صحيحة بالقرش** (`amountPiasters`) لتجنّب أخطاء الكسور، وتُعرض بالجنيه.
- المنطقة الزمنية: `Africa/Cairo`. كل الطوابع الزمنية `timestamptz` من ساعة السيرفر.
- **يوم العمل (Business Day):** المحلات تعمل بعد منتصف الليل، لذلك يوم العمل يبدأ من ساعة قابلة للضبط (افتراضي 6:00 ص). جلسة بدأت 1:00 فجرًا تُحسب على يوم العمل السابق.
- يعمل على لابتوب (شاشة الكاشير الرئيسية) وعلى الموبايل (المالك).

---

## 4. هيكل المستودع (Monorepo)

```
playdesk/
├── CLAUDE.md
├── package.json                # pnpm workspaces
├── supabase/
│   ├── migrations/             # المخطط + RLS + الصلاحيات + الباقات + pg_cron
│   ├── functions/api/          # Edge Function (تغليف لـ server/ بعد البناء)
│   └── config.toml
├── apps/
│   ├── web/                    # تطبيق المحل (React PWA)
│   └── admin/                  # لوحة Super Admin (React)
├── server/                     # منطق السيرفر (كل العمليات) + اختباراته على Postgres
├── agent/                      # الوكيل المحلي للتحكم بالشاشات
├── firmware/
│   └── esp32-relay/            # كود ESP32 (Arduino)
└── packages/
    └── shared/                 # الأنواع (types)، Zod schemas، منطق التسعير المشترك
```

> **منطق حساب السعر يوضع في `packages/shared`** ويُستخدم في الواجهة (للعرض الحي) وفي السيرفر (للحساب النهائي المعتمد).

---

## 5. نموذج البيانات (Postgres على Supabase)

> **نُقل من Firestore إلى Supabase (Postgres)** بموافقة صاحب المشروع (لا عدّاد قراءات). الأوصاف أدناه بأسماء الحقول المنطقية
> (camelCase كما في Zod)، والتحويل إلى الجداول بقاعدة ثابتة:
>
> - كل مجموعة = جدول بأسماء **snake_case**: `tenants/{t}/deviceTypes/{id}` ← جدول `device_types` بعمود `tenant_id`، والحقل `ratePerHour` ← `rate_per_hour`.
>   أسماء الجداول في `packages/shared/src/paths.ts` (`tables`)، والمخطط الكامل في `supabase/migrations/20261213000000_schema.sql`.
> - `users/{uid}` ← جدول `profiles` (المفتاح = `auth.users.id`). المعرّفات `uuid`، عدا `plans` و `customers` (رقم الموبايل) و `ops` و `counters` (نص).
> - المال `integer` (قرش)، الطوابع `timestamptz`، والحقول المركّبة (`settings`, `subscription`, `rates`, `controller`, `segments`, `pauses`, `items`, `orderIds`, `branchIds`, `limits`, `features`) `jsonb`.
> - الدور و `tenantId` (و `agentId` للوكيل) في **`app_metadata`** لحساب Supabase (`role`, `tenant_id`, `agent_id`) — يضبطها السيرفر فقط، وقواعد RLS تقرأها من `auth.jwt()`.
> - "Callable" = عملية على Edge Function `api`: `POST {name, input}` ← `{data}` أو `{error:{code,message}}`. كل عملية Transaction واحدة تقفل صف المحل.
> - "Trigger" = trigger في Postgres، و"Function مجدولة" = مهمة pg_cron تستدعي `api/cron/...`.

كل بيانات المحل في جداول بعمود `tenant_id`. لا توجد أي بيانات محل بدونه.

### 5.1 المجموعات العامة

```
plans/{planId}
  name: "starter" | "pro" | "business"
  displayName: string             # "ستارتر"
  priceMonthlyPiasters: number
  priceYearlyPiasters: number
  limits: { maxDevices: number | null, maxUsers: number | null, maxBranches: number }
  features: {
    inventory: bool, vip: bool, shifts: bool, fullReports: bool,
    multiBranch: bool, ownerApp: bool, loyalty: bool, printing: bool, smartControl: bool
  }
  active: bool

users/{uid}
  displayName, phone, email
  tenantId: string | null          # null لـ super_admin
  role: "super_admin" | "owner" | "manager" | "cashier"
  active: bool
  createdAt
```

> الدور و `tenantId` يُنسخان أيضًا إلى **`app_metadata`** عبر السيرفر، وقواعد RLS تعتمد عليها.

### 5.2 المحل

```
tenants/{tenantId}
  name: string                     # "مكانك"
  phone, address, logoUrl
  ownerUid: string
  settings: {
    currency: "EGP",
    timezone: "Africa/Cairo",
    businessDayStartHour: 6,
    openingHours: { open: "09:00", close: "03:00" },
    billingRounding: "minute" | "5min" | "15min",   # تقريب الحساب
    minimumChargeMinutes: number,                    # أقل مدة تُحسب (مثلًا 15)
    warningBeforeEndMinutes: 5,
    receiptFooter: string
  }
  subscription: {
    planId: string,
    status: "trial" | "active" | "past_due" | "suspended" | "cancelled",
    trialEndsAt: Timestamp | null,
    currentPeriodEnd: Timestamp,
    graceDays: 3,
    period: "monthly" | "yearly"   # أُضيف في المرحلة 2 (لحساب MRR والتجديد)
  }
  createdAt
```

### 5.3 الأجهزة والأسعار

```
tenants/{t}/deviceTypes/{typeId}
  name: "PS5" | "PS4" | "VIP Room" | string
  rates: {
    single: number,    # سعر الساعة بالقرش — لاعب/لاعبين
    multi:  number     # سعر الساعة بالقرش — 4 لاعبين (Multi)
  }
  sortOrder

tenants/{t}/devices/{deviceId}
  label: "PS5 - 1"
  typeId: string
  status: "available" | "busy" | "reserved" | "maintenance"
  currentSessionId: string | null
  controller: null | {               # التحكم الذكي (اختياري)
    kind: "tasmota" | "sonoff_diy" | "esp32",
    host: "192.168.1.50",
    port: number | null,
    deviceKey: string | null         # لـ Sonoff DIY
  }
  sortOrder
```

### 5.4 الجلسات (قلب النظام)

```
tenants/{t}/sessions/{sessionId}
  deviceId, deviceTypeId
  shiftId
  businessDay: "2026-12-13"
  mode: "open" | "fixed"             # مفتوح أو وقت محدد مسبقًا
  plannedMinutes: number | null      # في حالة fixed
  segments: [                        # كل تغيير (جهاز/نمط لعب/سعر) = مقطع جديد
    { deviceId, playMode: "single"|"multi", ratePerHour, startedAt, endedAt | null }
  ]
  pauses: [ { startedAt, endedAt | null } ]
  status: "running" | "paused" | "ended" | "cancelled"
  timeChargePiasters: number         # يُحسب نهائيًا عند الإنهاء
  orderIds: string[]
  customerId: string | null
  startedBy, endedBy, startedAt, endedAt
  cancelReason: string | null
```

**قاعدة ذهبية:** الوقت **لا يُخزَّن كعدّاد**. يُحسب دائمًا من `startedAt` و `endedAt` (طوابع السيرفر) مطروحًا منها فترات الإيقاف. هذا يجعل النظام صحيحًا حتى لو أُغلق المتصفح أو انقطع النت.

### 5.5 الكافيه والمخزون

```
tenants/{t}/menuCategories/{catId}    name, sortOrder
tenants/{t}/menuItems/{itemId}
  name, categoryId, pricePiasters, active
  stockItemId: string | null, stockQtyPerUnit: number

tenants/{t}/stockItems/{stockId}
  name, unit: "piece"|"kg"|"liter", qty, lowStockThreshold, costPiasters

tenants/{t}/orders/{orderId}
  sessionId: string | null           # null = طلب كافيه بدون جهاز
  items: [ { itemId, name, qty, unitPricePiasters } ]
  totalPiasters
  status: "open" | "billed" | "cancelled"
  createdBy, createdAt
```

### 5.6 الفواتير والورديات والمصاريف

```
tenants/{t}/invoices/{invoiceId}
  number: number                     # تسلسلي لكل محل (عبر Transaction على counter)
  sessionId | null, orderIds[]
  timeChargePiasters, ordersPiasters, discountPiasters, totalPiasters
  paymentMethod: "cash" | "instapay" | "vodafone_cash" | "card"
  shiftId, businessDay, paidAt, cashierUid

tenants/{t}/shifts/{shiftId}
  cashierUid, openedAt, closedAt | null
  openingCashPiasters, expectedCashPiasters, countedCashPiasters, differencePiasters
  notes

tenants/{t}/expenses/{expenseId}
  category, amountPiasters, note, businessDay, createdBy, createdAt

tenants/{t}/reservations/{resId}        # حجوزات VIP
  deviceId, customerName, customerPhone, startAt, endAt, status, depositPiasters
  # status: "pending" | "confirmed" | "checked_in" | "completed" | "cancelled" | "no_show"

tenants/{t}/customers/{customerId}      # نظام الولاء
  name, phone, points, totalSpentPiasters, visits

tenants/{t}/counters/{name}             # invoiceNumber وغيرها — الحقل: value: number
tenants/{t}/auditLogs/{logId}           # action, actorUid, targetPath, before, after, reason, at
```

### 5.7 التحكم الذكي

```
tenants/{t}/agents/{agentId}
  name: "لابتوب الكاشير"
  lastHeartbeatAt, version, online: bool

tenants/{t}/deviceCommands/{cmdId}
  deviceId, action: "power_on" | "power_off" | "warn"
  status: "pending" | "done" | "failed"
  createdAt, executedAt, error
```

### 5.8 سجل العمليات (Idempotency) — أُضيف في المرحلة 1

```
tenants/{t}/ops/{opId}
  name: string            # اسم الـ Callable
  result: object          # النتيجة الأولى، تُعاد كما هي عند تكرار نفس opId
  actorUid, clientAt: number | null, at: Timestamp, createdAt
```

- كل Callable يستقبل `opId` (UUID من الواجهة) و `at` اختياري (الطابع المحلي لعمليات طابور عدم الاتصال).
- السيرفر يقبل `at` فقط إذا كان خلال آخر 24 ساعة ولا يسبق الآن بأكثر من دقيقتين، وإلا يستخدم وقت السيرفر. ويرفض أي عملية أقدم من آخر عملية على نفس الجلسة.
- **"بانتظار الدفع"** ليست حالة مخزنة: الجلسة `ended` والجهاز ما زال `busy` و `currentSessionId` يشير إليها. الدفع يحرّر الجهاز.
- إلغاء جلسة لا يلغي طلباتها: تُفصل (`sessionId = null`) وتبقى مفتوحة لتُدفع كطلبات مستقلة.

### 5.9 طلبات الدفع اليدوي — أُضيف في المرحلة 2

```
tenants/{t}/paymentRequests/{id}
  planId, period: "monthly" | "yearly", amountPiasters
  method: "instapay" | "vodafone_cash" | "paymob"
  reference: string, proofPath: string | null     # صورة التحويل في Storage: tenants/{t}/payments/{file}
  status: "pending" | "approved" | "rejected"
  createdBy, createdAt, reviewedBy, reviewedAt, note
```

- المالك يرفع الصورة (Storage، صور ≤ 5MB) ثم يستدعي `submitPaymentRequest` (طلب معلّق واحد فقط في كل مرة).
- الأدمن يراجع عبر `adminReviewPayment`؛ الاعتماد يفعّل الباقة ويمدّ `currentPeriodEnd` شهرًا/سنة من نهاية الفترة الحالية أو من الآن.
- **إنشاء الأجهزة** يتم عبر Callable `createDevice` (وليس كتابة مباشرة) لفرض `maxDevices`؛ و `createStaff` يفرض `maxUsers`.
- Function مجدولة يومية `updateSubscriptions` (00:10 بتوقيت القاهرة) تنقل الحالات trial/active → past_due → suspended.

### 5.10 إضافات المرحلة 3 (المخزون، الحجوزات، التقارير)

```
orders.items[]   + stockItemId | null, stockQty, unitCostPiasters   # لقطة وقت الطلب للخصم/الاسترجاع وتكلفة البضاعة
orders           + invoiceId | null, businessDay | null              # تُضبط عند الدفع (للتقارير)
sessions         + reservationId | null                              # الجلسة بدأت من حجز VIP
reservations     + note, sessionId | null
```

- كل كتابات `stockItems` و `expenses` و `reservations` عبر Callables:
  `saveStockItem`، `adjustStock` (سبب + سجل تدقيق)، `addExpense`، `deleteExpense` (للمالك)، `saveReservation` (يمنع التداخل)، `setReservationStatus`.
- `addOrder` يخصم المخزون (`FieldValue.increment`، يُسمح بالسالب حتى لا يتوقف البيع) و `cancelOrder` يسترجعه.
- `startSession` يقبل `reservationId` (Check-in)، والدفع يحوّل الحجز إلى `completed` والعربون يُقترح كخصم.
- تغيير أسعار الأجهزة والمنيو (كتابة مباشرة) يُسجَّل في `auditLogs` عبر Triggers `auditRateChange` و `auditMenuPriceChange`.
- صافي الربح = الدخل − المصاريف − تكلفة البضاعة، يظهر للمالك فقط.

### 5.11 إضافات المرحلة 4 (التحكم الذكي)

```
pairingCodes/{code}          tenantId, name, createdBy, expiresAt     # للسيرفر فقط، صالح 10 دقائق
# (agentSecrets أُزيل مع Supabase: الوكيل حساب Auth مستقل agent-<hex>@agents.playdesk.app بكلمة مرور عشوائية، و agents.id = معرّف حسابه)
deviceCommands               + sessionId | null, attempts, agentId | null
sessions                     + warnSentAt | null, powerOffSentAt | null
agents                       + createdAt
```

- `app_metadata` للوكيل: `{ role: "agent", tenant_id, agent_id }`. القواعد تسمح له فقط بقراءة المحل والأجهزة والجلسات والأوامر،
  وتحديث نتيجة الأمر (`status, executedAt, error, attempts, agentId`) ونبضه هو فقط. `inTenant()` صار للموظفين فقط.
- Callables: `setDeviceController` و `testDevice` (المالك/المدير، تتطلب smartControl)، `createPairingCode` و `removeAgent` (المالك)،
  `pairAgent` (بدون تسجيل دخول: كود الاقتران؛ يُرجع بريد وكلمة مرور حساب الوكيل). طوابع النبض وتنفيذ الأوامر من ساعة السيرفر (trigger).
- الأوامر تُنشأ تلقائيًا: بدء ← `power_on`، نقل ← `power_off` للقديم + `power_on` للجديد، إنهاء/إلغاء ← `power_off`.
- `fixedSessionsTick` كل دقيقة: `warn` قبل النهاية بـ `warningBeforeEndMinutes` ثم `power_off` عند الانتهاء (مرة واحدة لكل منهما).
- `controller` في الجهاز لا يُعدَّل مباشرة من العميل (عبر `setDeviceController` فقط لفرض الباقة).

### 5.12 إضافات المرحلة 5 (النمو)

```
tenants.settings   + loyalty: { piastersPerPoint (افتراضي 1000 = نقطة لكل 10 ج), pointsPerFreeHour (افتراضي 100) }
                   + printer: null | { host, port (9100), widthPx: 576 (80مم) | 384 (58مم) }
tenants            + parentTenantId: string | null       # الفرع يشير لمحله الرئيسي
users              + branchIds: string[]                 # فروع المالك (الرئيسي + الفروع)
customers/{phone}  + lastVisitAt                          # معرّف العميل = رقم الموبايل المُطبَّع (01xxxxxxxxx)
invoices           + customerId | null, pointsEarned, pointsRedeemed
tenants/{t}/printJobs/{id}
  raster (base64, صورة 1-bit صف بصف)، widthPx، heightPx (≤ 4000)
  status: "pending" | "done" | "failed"، createdBy، createdAt، executedAt، error، agentId
```

- **الولاء:** `pay` يقبل `customer {phone, name}` و `redeemHours`. الساعة المجانية = سعر آخر مقطع، بحد أقصى تكلفة الوقت،
  وتُضاف لـ `discountPiasters`. النقاط المكتسبة = `floor(الإجمالي بعد الخصم ÷ piastersPerPoint)`. كله في نفس Transaction الدفع.
- **الطباعة:** الواجهة ترسم الفاتورة على Canvas (لدعم العربية) وتحوّلها لصورة 1-bit، `createPrintJob` يتحقق من الأبعاد،
  والوكيل يرسلها بأوامر ESC/POS (`GS v 0` ثم قص) إلى `host:9100`. أوامر الطباعة تُحذف بعد يوم (`fixedSessionsTick`).
- **لوحة المالك:** شاشة ويب موبايل-أولًا (`ownerApp`) بدل تطبيق Flutter منفصل: دخل اليوم الحي، الجلسات الجارية، النواقص، حالة الوكيل.
- **الفروع:** الفرع = محل مستقل (`tenants/{id}`) له `parentTenantId`. `createBranch` (المالك، `multiBranch`، حتى `maxBranches` شاملًا الرئيسي)
  ينسخ الإعدادات وأنواع الأجهزة والاشتراك. `switchBranch` يغيّر `tenant_id` في `app_metadata` والواجهة تحدّث الجلسة (`refreshSession`).
  `listBranches` يعرض الفروع. تفعيل/تعديل اشتراك المحل الرئيسي ينعكس على كل فروعه، والدفع من الرئيسي فقط.
- **بوابة الدفع:** `server/src/payments/` — واجهة `PaymentProvider` + `manualProvider` + `paymobProvider` (Intention API + Unified Checkout).
  `createPaymobCheckout` ينشئ `paymentRequest` بطريقة `paymob` و `special_reference = tenantId/requestId`،
  و `api/paymob-webhook` (HTTP) يتحقق من HMAC-SHA512 والمبلغ والعملة ثم يفعّل الاشتراك مرة واحدة. معطّلة افتراضيًا (أسرار الدالة، `server/.env.example`).

### 5.13 إضافات ما بعد الإطلاق (طلبات «مكانك»)

```
orders            + tableNumber: string | null        # رقم الطاولة للطلب المستقل (≤ 20 حرف)
invoices          + tableNumber: string | null        # يُنسخ من الطلبات ويُطبع على الفاتورة
users (profiles)  + permissions: StaffScreen[] | null # شاشات الموظف التي حددها المالك؛ null = الافتراضي حسب الدور
```

- الشاشات (`STAFF_SCREENS`): devices, cafe, reservations, shift, customers, inventory, expenses, report, audit, settings.
  اختيار أي من (inventory/expenses/report/audit/settings) يجعل الدور `manager`، وإلا `cashier` (`roleForScreens`).
- `updateStaff` (المالك): يعدّل الشاشات و `active`؛ التعطيل يمنع الدخول (ban في Auth) وكل العمليات على السيرفر،
  ولا يُحذف الموظف حتى تبقى فواتيره وتقاريره. عمليات المخزون/المصاريف/الحجوزات/الإعدادات تتحقق من الشاشة على السيرفر.
- الحذف: الأجهزة (المالك، غير المشغولة)، أنواع الأجهزة (بلا أجهزة)، أقسام وأصناف المنيو (كتابة مباشرة بـ RLS)،
  أصناف المخزون عبر `deleteStockItem` (سجل تدقيق). الفواتير والتقارير القديمة تبقى بلقطاتها، والأسماء المحذوفة تظهر «عنصر محذوف».
- `adminDeleteTenant` (الأدمن): يحذف المحل وفروعه وكل بياناته وحسابات موظفيه ووكلائه، بشرط كتابة اسم المحل مطابقًا.

### 5.14 الشاشات السمارت (تحكم بدون قطع كهرباء)

```
devices.controller.kind   + "android_tv" | "samsung_tv" | "lg_tv"
devices.controller        + hdmiInput: 1-4 | null           # مدخل البلايستيشن
                          + lockMode: "logo" | "home"        # افتراضي "home" (الفيش القديمة تُقرأ كما هي)
tenants.logoUrl           ← رابط عام من Storage bucket "logos" بالمسار {tenantId}/{file} (رفع للمالك فقط)
```

- نفس الأوامر بلا تغيير: على الشاشات السمارت `power_off` = قفل (شعار المحل أو الواجهة الرئيسية)، و `power_on` = رجوع لـ HDMI.
- الوكيل يخدم صفحة الشعار محليًا (`:8787/lock`) ويحفظ مفاتيح اقتران سامسونج/LG على جهاز المحل فقط (`agent/README.md`).

---

## 6. منطق الحساب (Pricing Engine) — `packages/shared/pricing.ts`

```ts
calculateTimeCharge(session, settings, now): {
  billableMinutes: number,
  chargePiasters: number,
  breakdown: Array<{ segmentIndex, minutes, ratePerHour, chargePiasters }>
}
```

القواعد:

1. لكل مقطع (segment): `دقائق المقطع = (endedAt ?? now) - startedAt - (فترات الإيقاف المتداخلة معه)`.
2. `تكلفة المقطع = دقائق × (سعر الساعة ÷ 60)`، والحساب بالقرش ثم التقريب لأقرب قرش.
3. بعد جمع الدقائق: تطبيق `minimumChargeMinutes` ثم `billingRounding` (تقريب للأعلى).
4. **الدقائق الإضافية** الناتجة عن الحد الأدنى أو التقريب تُحتسب بسعر **آخر مقطع** (السعر الحالي). التقريب على الثواني الكاملة.
5. **وقت محدد (fixed):** لا يُحتسب أكثر من `plannedMinutes` حتى لو ظلت الجلسة مفتوحة بانتظار الدفع؛ الإنهاء المبكر يُحسب بالوقت الفعلي.
6. **نقل الزبون لجهاز آخر** أو **تغيير النمط single ↔ multi**: يُغلق المقطع الحالي ويُفتح مقطع جديد بالسعر الجديد. لا يضيع أي وقت.
7. السعر يُنسخ داخل المقطع وقت بدايته (`ratePerHour`)، فتغيير الأسعار لاحقًا لا يؤثر على الجلسات القديمة.
8. الواجهة تعرض السعر الحي كل ثانية باستخدام نفس الدالة، وعند الإنهاء يحسب السيرفر القيمة النهائية المعتمدة.

**اكتب اختبارات Vitest شاملة لهذه الدالة** (إيقاف، نقل، تغيير نمط، تقريب، حد أدنى، جلسة تعبر منتصف الليل).

---

## 7. دورة الجلسة (State Machine)

```
available ──start──▶ busy(running) ──pause──▶ busy(paused) ──resume──▶ running
                         │                                           
                         ├──transfer(to device X)──▶ X busy, القديم available
                         ├──extend (fixed mode)
                         └──end──▶ checkout (فاتورة) ──pay──▶ device available
```

- **بدء الجلسة:** Transaction تتحقق أن الجهاز `available`، تنشئ الجلسة، تحدّث الجهاز، وتنشئ `deviceCommand: power_on` إذا كان للجهاز controller.
- **وقت محدد (fixed):** عند `plannedMinutes - warningBeforeEndMinutes` يُرسل أمر `warn`، وعند الانتهاء يظهر تنبيه للكاشير ويُرسل `power_off`، وتتحول الجلسة لحالة "انتهى الوقت — بانتظار الدفع".
- **وقت مفتوح (open):** لا إطفاء تلقائي. الإطفاء عند ضغط "إنهاء".
- الجدولة: مهمة pg_cron كل دقيقة (`api/cron/fixed-sessions`) تفحص الجلسات الثابتة المنتهية، **و** الوكيل المحلي يفحص محليًا كل 10 ثوانٍ (احتياطًا لانقطاع النت).

---

## 8. الباقات والاشتراكات

| الباقة | الحد | المميزات | شهري | سنوي |
|---|---|---|---|---|
| ستارتر | 6 أجهزة، 2 مستخدمين | الأجهزة، حساب الوقت، الكافيه، الفاتورة، تقرير يومي | 300 ج | 3,000 ج |
| برو | 15 جهاز، 5 مستخدمين | + المخزون، VIP والحجوزات، الورديات، التقارير الكاملة | 600 ج | 6,000 ج |
| بيزنس | غير محدود | + فروع متعددة، تطبيق المالك، الولاء، الطباعة، التحكم الذكي | 1,000 ج | 10,000 ج |

- تجربة مجانية **14 يومًا** على باقة برو.
- **فرض الحدود في مكانين:** الواجهة (إخفاء/قفل الميزة مع رسالة "رقّي باقتك") **و** قواعد RLS/السيرفر (منع إنشاء جهاز يتجاوز `maxDevices`).
- عند انتهاء الفترة: `past_due` لمدة `graceDays` مع شريط تحذير، ثم `suspended`: **قراءة فقط** (يرى التقارير ولا يبدأ جلسات جديدة). لا تُحذف أي بيانات.
- **الدفع في المرحلة الأولى يدوي:** المحل يحوّل عبر إنستا باي/فودافون كاش ويرسل صورة التحويل (Storage)، والـ Super Admin يفعّل من لوحته. ابنِ كود الدفع خلف واجهة `PaymentProvider` ليسهل لاحقًا ربط Paymob/Fawry.

---

## 9. التحكم الذكي بالشاشات (Hardware)

### 9.1 مبدأ الأمان — إلزامي

- **لا نقطع الكهرباء عن جهاز البلايستيشن أبدًا.** القطع يكون عن **الشاشة فقط**. قطع كهرباء الـ PS قد يتلف البيانات.
- يجب ضبط الشاشة على "التشغيل التلقائي عند عودة الكهرباء" (Power On Behavior / Auto Power On). يُذكر هذا في دليل التركيب داخل التطبيق.
- كل ريليه يُركَّب معه مفتاح يدوي احتياطي.

### 9.2 المعمارية

```
[تطبيق الويب] ──السيرفر يكتب──▶ Postgres: device_commands (pending)
                                   │
                Supabase Realtime   ▼
                     [Agent محلي على الشبكة]
                                   │  HTTP عبر الشبكة المحلية
                                   ▼
                [Sonoff/Tasmota أو ESP32] ──▶ فيشة الشاشة
                                   │
               Agent يحدّث الأمر: done / failed
```

لماذا وكيل محلي؟ التطبيق يعمل على HTTPS ولا يستطيع المتصفح مخاطبة أجهزة الشبكة المحلية (HTTP) مباشرة.

### 9.3 الوكيل المحلي `agent/`

- يسجّل الدخول بحساب Supabase خاص به (يُنشأ عند الاقتران من لوحة المالك عبر "ربط جهاز تحكم" + كود اقتران من 6 أرقام).
- يستمع لـ `deviceCommands` بحالة `pending` لمحله فقط، ينفّذها، ثم يحدّث الحالة.
- يرسل `heartbeat` كل 30 ثانية إلى `agents/{agentId}`؛ الواجهة تعرض "التحكم الذكي: متصل/غير متصل".
- **وضع عدم الاتصال:** يحتفظ بنسخة محلية من الجلسات الجارية ذات الوقت المحدد ويطفئ الشاشات في موعدها حتى لو انقطع النت.
- إعادة المحاولة 3 مرات للأمر الفاشل، ثم `failed` مع رسالة الخطأ وتنبيه للكاشير.
- يُشغَّل كخدمة دائمة (pm2 على ويندوز، أو systemd على Raspberry Pi). أضف `README` بخطوات التثبيت.

بروتوكولات الأجهزة (طبقة `drivers/` بواجهة موحدة `setPower(on: boolean)` و `warn()`):

| النوع | تشغيل | إطفاء |
|---|---|---|
| Tasmota | `GET http://{host}/cm?cmnd=Power%20On` | `GET http://{host}/cm?cmnd=Power%20Off` |
| Sonoff DIY (R3) | `POST http://{host}:8081/zeroconf/switch` body `{"deviceid":"","data":{"switch":"on"}}` | نفسه مع `"off"` |
| ESP32 (الخاص بنا) | `POST http://{host}/power` body `{"on":true}` + هيدر `X-Key` | `{"on":false}` |
| أندرويد تي في | `adb shell input keyevent KEYCODE_TV_INPUT_HDMI_n` | فتح صفحة الشعار في المتصفح أو `KEYCODE_HOME` |
| سامسونج (Tizen) | WebSocket `:8002` مفتاح `KEY_HDMIn` | `org.tizen.browser` بصفحة الشعار أو `KEY_HOME` |
| LG (webOS) | SSAP `:3001` `ssap://tv/switchInput` | `system.launcher/open` بصفحة الشعار أو الواجهة الرئيسية |

### 9.4 فيرموير ESP32 `firmware/esp32-relay/`

- Arduino C++، يتصل بالواي فاي (إعداد أولي عبر WiFiManager كنقطة وصول).
- Endpoints: `POST /power` و `POST /warn` (يشغّل بازر 3 نغمات) و `GET /status`.
- يتحقق من هيدر `X-Key` (مفتاح سري يُضبط عند الإعداد).
- عند إعادة التشغيل يحتفظ بآخر حالة للريليه (Preferences/NVS).
- اسم mDNS: `playdesk-relay-XXXX.local`.

---

## 10. الشاشات (Screens)

### تطبيق المحل `apps/web`

1. **تسجيل الدخول** + اختيار الوردية (فتح وردية برصيد افتتاحي).
2. **لوحة الأجهزة (الشاشة الرئيسية):** شبكة كروت، لكل جهاز: الاسم، النوع، الحالة بلون (أخضر متاح، أحمر مشغول، أصفر محجوز، رمادي صيانة)، المؤقت الحي، التكلفة الحالية، أيقونة حالة التحكم الذكي. ضغطة على الكرت تفتح لوحة جانبية: بدء (مفتوح/وقت محدد، فردي/جماعي)، إيقاف مؤقت، نقل، تمديد، إضافة طلب، إنهاء.
3. **نقطة بيع الكافيه:** أقسام ومنتجات كبيرة سهلة اللمس، إضافة الطلب لجهاز أو كطلب مستقل.
4. **الدفع والفاتورة:** تفصيل الوقت + الطلبات + الخصم + طريقة الدفع + طباعة/مشاركة واتساب.
5. **الحجوزات:** جدول زمني لرومات VIP.
6. **المخزون:** الأصناف، الكميات، تنبيه النقص، توريد.
7. **المصاريف.**
8. **إغلاق الوردية:** المتوقع مقابل الفعلي والفرق.
9. **التقارير:** يومي/أسبوعي/شهري — الدخل (وقت/كافيه)، أكثر جهاز تشغيلًا، أكثر صنف مبيعًا، المصاريف، صافي الربح، مقارنة الورديات.
10. **الإعدادات (للمالك):** بيانات المحل، الأجهزة وأنواعها وأسعارها، المنيو، الموظفون والأدوار، التحكم الذكي (ربط Agent، تعيين IP لكل جهاز، زر "اختبار")، الاشتراك والفواتير.

### لوحة الأدمن `apps/admin`

- قائمة المحلات وحالة اشتراك كل منها، تفعيل/تمديد/إيقاف، مراجعة صور التحويلات، إدارة الباقات، إحصائيات (MRR، عدد المحلات النشطة، التجارب).

### معايير الواجهة

- تصميم داكن بطابع الجيمنج (خلفية `#07070D`، أساسي `#00E5FF`، ثانوي `#FF4FA3`)، مع وضع فاتح اختياري.
- أزرار لا تقل عن 44px (شاشات لمس). المؤقتات بخط أرقام أحادي العرض.
- كل العمليات الحساسة بنافذة تأكيد. رسائل الخطأ بالعربية وواضحة.

---

## 11. الأمان (Postgres RLS)

- المخطط والقواعد في `supabase/migrations`. لا صلاحيات افتراضية: قراءة عبر RLS، وكتابة العميل المباشرة محددة **بالأعمدة** (`grant update (…)`).
- المستخدم لا يقرأ ولا يكتب إلا صفوف `tenant_id = app_metadata.tenant_id`.
- `super_admin` فقط يكتب في `plans` و `tenants.subscription`.
- إنشاء/إنهاء الجلسات وإصدار الفواتير وأرقامها عبر **Edge Function `api`** فقط، وليس كتابة مباشرة من العميل.
- الكاشير لا يعدّل `deviceTypes.rates` ولا `menuItems.pricePiasters` ولا يحذف الفواتير.
- إذا كان `subscription.status == "suspended"`: منع إنشاء جلسات وطلبات جديدة.
- اختبارات قواعد الأمان في `server/test/rules.test.ts` (تنفّذ الاستعلامات بدور `authenticated` و claims حقيقية ثم تتراجع).

---

## 12. العمل دون اتصال

- آخر نتيجة لكل استعلام تُحفظ محليًا (localStorage) فتستمر الشاشة الرئيسية بالعمل بدون نت، وتُحدَّث حيًا عبر Realtime عند عودته.
- العمليات التي تمر عبر السيرفر (بدء/إنهاء الجلسة): إن لم يتوفر اتصال تُكتب في **طابور محلي (IndexedDB)** مع الطابع الزمني المحلي وتُرسل عند عودة الاتصال، ويُعرض شريط "غير متصل — X عمليات بانتظار المزامنة".
- الوكيل المحلي مسؤول عن الإطفاء في الموعد حتى بدون نت (القسم 9.3).
- العمليات القابلة للتأجيل: بدء/إيقاف/استئناف/نقل/تمديد/إنهاء الجلسة وإضافة الطلبات. **الدفع وإغلاق الوردية يحتاجان اتصالًا** (رقم الفاتورة التسلسلي يصدر من السيرفر).

---

## 13. مراحل التنفيذ (نفّذ بالترتيب، ولا تنتقل لمرحلة قبل اكتمال سابقتها واختبارها)

### المرحلة 0 — التأسيس
- [x] إنشاء الـ monorepo (pnpm)، Vite + React + TS + Tailwind، Firebase Emulators، ESLint/Prettier.
- [x] `packages/shared`: الأنواع + Zod schemas لكل المجموعات أعلاه.
- [x] دالة التسعير + اختباراتها (القسم 6).

### المرحلة 1 — MVP (هدف التجربة في «مكانك»)
- [x] Auth + Custom Claims + تسجيل محل جديد (Onboarding: اسم المحل، الأجهزة، الأسعار).
- [x] لوحة الأجهزة + دورة الجلسة كاملة (بدء، إيقاف، استئناف، نقل، تمديد، إنهاء).
- [x] المنيو والطلبات وإضافتها للجلسة.
- [x] الدفع والفاتورة (أرقام تسلسلية).
- [x] فتح/إغلاق الوردية.
- [x] التقرير اليومي.
- [x] قواعد الأمان + اختباراتها.
- [x] PWA قابل للتثبيت.

### المرحلة 2 — الاشتراكات والأدمن
- [x] الباقات وفرض الحدود.
- [x] حالات الاشتراك (trial/past_due/suspended) + Function مجدولة يومية لتحديثها.
- [x] رفع إثبات الدفع + لوحة الأدمن.
- [x] صفحة هبوط تسويقية للنظام.

### المرحلة 3 — التشغيل المتقدم
- [x] المخزون والخصم التلقائي + تنبيه النقص.
- [x] حجوزات VIP.
- [x] المصاريف + التقارير الكاملة.
- [x] سجل التدقيق (auditLogs).

### المرحلة 4 — التحكم الذكي
- [x] `deviceCommands` + منطق الإرسال عند البدء/الإنهاء/التحذير.
- [x] الوكيل المحلي + drivers (Tasmota، Sonoff DIY، ESP32) + heartbeat + وضع عدم الاتصال.
- [x] فيرموير ESP32.
- [x] شاشة ربط الوكيل واختبار كل جهاز.

### المرحلة 5 — النمو
- [x] الولاء (نقاط ← ساعات مجانية).
- [x] طباعة حرارية (ESC/POS عبر الوكيل المحلي).
- [x] تطبيق المالك (Flutter) أو تحسين واجهة الموبايل. — نُفّذت كلوحة مالك ويب (PWA) موبايل-أولًا.
- [x] الفروع المتعددة.
- [x] بوابة دفع (Paymob/Fawry) خلف `PaymentProvider`. — Paymob؛ Fawry يُضاف بتنفيذ نفس الواجهة.

### النقل إلى Supabase
- [x] مخطط Postgres + RLS + اختباراتها، ونقل كل العمليات إلى Edge Function `api` بـ Transactions.
- [x] تطبيق المحل ولوحة الأدمن والوكيل على `supabase-js` (Realtime بدل onSnapshot)، و pg_cron بدل Functions المجدولة.
- [x] CI بخدمة Postgres، ونشر عبر Supabase CLI (`DEPLOY.md`).

---

## 14. معايير قبول الـ MVP

1. كاشير يبدأ جلسة على PS5، يوقفها 5 دقائق، ينقلها إلى PS4، يضيف طلبين قهوة، وينهيها — والفاتورة تحسب كل جزء بسعره الصحيح دون ضياع دقيقة.
2. إغلاق المتصفح وفتحه بعد 10 دقائق يعرض المؤقت والتكلفة صحيحين.
3. قطع النت أثناء جلسة ثم إعادته: لا تضيع أي عملية.
4. كاشير لا يستطيع تعديل الأسعار أو حذف فاتورة (مختبر في قواعد الأمان).
5. محلان مختلفان لا يرى أي منهما بيانات الآخر (مختبر).
6. تقرير اليوم يطابق مجموع الفواتير، وجلسة بدأت 1:00 فجرًا تُحسب على يوم العمل السابق.

---

## 15. قواعد العمل لـ Claude Code

- اسأل قبل أي قرار يغيّر نموذج البيانات أعلاه، ثم حدّث هذا الملف.
- TypeScript صارم (`strict: true`)، بدون `any`.
- كل مبلغ مالي بالقرش (integer). لا `float` للمال أبدًا.
- كل نص يظهر للمستخدم بالعربية، ومجمّع في ملف ترجمة `ar.ts` (تمهيدًا للتعدد اللغوي).
- بعد كل مرحلة: شغّل الاختبارات والـ lint، وحدّث قائمة المهام في القسم 13 بوضع `[x]`.
- لا ترفع أي مفاتيح أو أسرار للمستودع؛ استخدم `.env` و `.env.example`.
- اكتب `README.md` لكل من `apps/web` و `agent` و `firmware` بخطوات التشغيل.

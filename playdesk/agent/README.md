# الوكيل المحلي — `agent/`

برنامج صغير (Node.js 22) يعمل على **لابتوب الكاشير** أو **Raspberry Pi** على نفس شبكة المحل.
ينفّذ أوامر تشغيل/إطفاء/تنبيه **الشاشات** عبر الفيش الذكية، لأن المتصفح (HTTPS) لا يستطيع مخاطبة
أجهزة الشبكة المحلية مباشرة.

> ⚠️ القطع عن فيشة **الشاشة فقط** — لا توصّل جهاز البلايستيشن بالريليه أبدًا.

## كيف يعمل

- يسجّل الدخول بحساب خدمة خاص بالمحل (Custom Token بدور `agent`) بعد اقتران بكود من 6 أرقام.
- يستمع لـ `deviceCommands` بحالة `pending` لمحله، ينفّذها، ويحدّثها إلى `done` / `failed`
  (3 محاولات، ثم تنبيه للكاشير في التطبيق).
- نبض كل 30 ثانية إلى `agents/{agentId}` ← التطبيق يعرض "التحكم الذكي: متصل/غير متصل".
- **وضع عدم الاتصال:** نسخة محلية من جلسات الوقت المحدد، وفحص كل 10 ثوانٍ يطفئ الشاشات في موعدها
  حتى لو انقطع النت (ومع وجود النت ينتظر أمر السحابة أولًا حتى لا يتكرر التنبيه).
- الأوامر الأقدم من 10 دقائق (عدا الإطفاء) تُتجاهل حتى لا تُشغَّل شاشة بأمر قديم بعد عودة النت.
- يتعامل مع Tasmota و Sonoff DIY و ESP32 (فيرموير PlayDesk) عبر `drivers/` بواجهة موحدة.

## التثبيت

المتطلبات: Node.js 22+ و pnpm.

```bash
git clone <repo> && cd playdesk
pnpm install
pnpm --filter @playdesk/agent build
```

### 1) الإعداد

انسخ `agent/config.example.json` إلى `~/.playdesk-agent.json` واملأ إعدادات Firebase (نفس قيم تطبيق الويب
`VITE_FIREBASE_*` — وهي عامة وليست أسرارًا). أو استخدم متغيرات البيئة:
`PLAYDESK_FIREBASE_API_KEY` و `PLAYDESK_FIREBASE_PROJECT_ID` و `PLAYDESK_FIREBASE_AUTH_DOMAIN` و `PLAYDESK_FIREBASE_APP_ID`.

### 2) الاقتران

في التطبيق (بحساب المالك): **الإعدادات ← التحكم الذكي ← ربط جهاز تحكم ← توليد كود اقتران**، ثم:

```bash
node agent/dist/index.js pair 123456
```

يُحفظ سر الوكيل في ملف الإعداد بصلاحية `600`. **لا تشاركه ولا ترفعه للمستودع.**
إلغاء الربط من نفس الشاشة يوقف الوكيل فورًا.

### 3) التشغيل كخدمة دائمة

**ويندوز (pm2):**

```bash
npm i -g pm2 pm2-windows-startup
pm2-startup install
pm2 start agent/deploy/ecosystem.config.cjs
pm2 save
```

**Raspberry Pi / Linux (systemd):**

```bash
sudo mkdir -p /opt/playdesk && sudo cp -r . /opt/playdesk/   # أو clone مباشرة هناك
sudo cp agent/deploy/playdesk-agent.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now playdesk-agent
journalctl -u playdesk-agent -f
```

### اختبار فيشة مباشرة (بدون سحابة)

```bash
node agent/dist/index.js test tasmota 192.168.1.50 off
node agent/dist/index.js test sonoff_diy 192.168.1.51 on --key 1000abcdef
node agent/dist/index.js test esp32 192.168.1.60 warn --key <X-Key>
node agent/dist/index.js test esp32 192.168.1.60 status --key <X-Key>
```

## الأنواع المدعومة

| النوع           | تشغيل/إطفاء                                            | تنبيه               |
| --------------- | ------------------------------------------------------ | ------------------- |
| Tasmota         | `GET /cm?cmnd=Power On                                 | Off`                | `Buzzer 3,2` (إن وُجد بازر) |
| Sonoff DIY (R3) | `POST :8081/zeroconf/switch` (`deviceKey` = Device ID) | — (يظهر في التطبيق) |
| ESP32 PlayDesk  | `POST /power` + `X-Key`                                | `POST /warn`        |

## التطوير

```bash
pnpm --filter @playdesk/agent test        # اختبارات الـ drivers (خادم HTTP حقيقي) والمنطق
PLAYDESK_USE_EMULATORS=true node agent/dist/index.js run   # مع محاكيات Firebase
```

## الطباعة الحرارية (باقة بيزنس)

الوكيل نفسه يطبع فواتير الكاشير على أي طابعة حرارية شبكية تدعم ESC/POS (منفذ 9100 — Xprinter، Epson TM، Rongta…):

1. وصّل الطابعة بنفس الراوتر، واطبع صفحة الإعداد (Self-test) لمعرفة عنوان IP، ويُفضّل تثبيته من الراوتر.
2. من التطبيق: **الإعدادات ← عام ← الطابعة الحرارية**: اكتب العنوان والمنفذ (9100) وعرض الورق (80مم = 576 نقطة، 58مم = 384).
3. بعد الدفع اضغط **طابعة الكاشير** في نافذة الفاتورة. الفاتورة تُرسم في المتصفح بالخط العربي ثم تُرسل للوكيل كصورة.

لا تحتاج أي إعداد إضافي في الوكيل؛ يقرأ إعدادات الطابعة من المحل تلقائيًا. الأخطاء (طابعة مطفأة، عنوان خطأ) تظهر في سجل الوكيل.

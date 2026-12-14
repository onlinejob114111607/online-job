# الوكيل المحلي — `agent/`

برنامج صغير (Node.js 22) يعمل على **لابتوب الكاشير** أو **Raspberry Pi** على نفس شبكة المحل.
ينفّذ أوامر تشغيل/إطفاء/تنبيه **الشاشات** عبر الفيش الذكية، لأن المتصفح (HTTPS) لا يستطيع مخاطبة
أجهزة الشبكة المحلية مباشرة.

> ⚠️ القطع عن فيشة **الشاشة فقط** — لا توصّل جهاز البلايستيشن بالريليه أبدًا.

## كيف يعمل

- يسجّل الدخول بحساب Supabase خاص به (دور `agent` في `app_metadata`) يُنشأ عند الاقتران بكود من 6 أرقام.
  قواعد RLS تسمح له فقط بقراءة بيانات تشغيل محله وتحديث نتيجة الأوامر ونبضه.
- يستمع (Supabase Realtime + إعادة جلب كل 30 ثانية) لجدول `device_commands` بحالة `pending` لمحله، ينفّذها، ويحدّثها إلى `done` / `failed`
  (3 محاولات، ثم تنبيه للكاشير في التطبيق).
- نبض كل 30 ثانية إلى صفه في جدول `agents` (الوقت من ساعة السيرفر) ← التطبيق يعرض "التحكم الذكي: متصل/غير متصل".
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

انسخ `agent/config.example.json` إلى `~/.playdesk-agent.json` واكتب عنوان مشروع Supabase ومفتاح `anon`
(نفس قيم تطبيق الويب `VITE_SUPABASE_URL` و `VITE_SUPABASE_ANON_KEY` — وهي عامة وليست أسرارًا).
أو استخدم متغيرات البيئة: `PLAYDESK_SUPABASE_URL` و `PLAYDESK_SUPABASE_ANON_KEY`.
**لا تضع مفتاح `service_role` في الوكيل أبدًا.**

### 2) الاقتران

في التطبيق (بحساب المالك): **الإعدادات ← التحكم الذكي ← ربط جهاز تحكم ← توليد كود اقتران**، ثم:

```bash
node agent/dist/index.js pair 123456
```

يُحفظ بريد وكلمة مرور حساب الوكيل في ملف الإعداد بصلاحية `600`. **لا تشاركه ولا ترفعه للمستودع.**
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

## الشاشات السمارت — بدون أي قطع إضافية

بدل قطع الكهرباء، الوكيل يتحكم بالتلفزيون نفسه عبر الشبكة:

- **انتهاء الوقت / إنهاء الجلسة** (`power_off`): الشاشة تخرج من مدخل البلايستيشن إلى **شعار المحل** أو **الواجهة الرئيسية للتلفزيون** (حسب اختيار المالك لكل جهاز).
- **بدء الجلسة** (`power_on`): ترجع الشاشة لمدخل HDMI الموصول به البلايستيشن.
- البلايستيشن لا يتأثر إطلاقًا.

| النوع           | الاتصال                               | القفل بالشعار                       | الرجوع للعب               | أول مرة                          |
| --------------- | ------------------------------------- | ----------------------------------- | ------------------------- | -------------------------------- |
| أندرويد تي في   | `adb` على المنفذ 5555                 | يفتح صفحة الشعار في متصفح الشاشة    | `KEYCODE_TV_INPUT_HDMI_n` | وافق على «السماح بتصحيح الأخطاء» |
| سامسونج (Tizen) | WebSocket `wss://IP:8002` (أو 8001)   | متصفح سامسونج (`org.tizen.browser`) | `KEY_HDMIn`               | اضغط «سماح» على التلفزيون        |
| LG (webOS)      | SSAP `wss://IP:3001` (أو 3000 للقديم) | متصفح LG (`system.launcher/open`)   | `ssap://tv/switchInput`   | اضغط «قبول» على التلفزيون        |

**صفحة الشعار:** يخدمها الوكيل نفسه على `http://<IP اللابتوب>:8787/lock` (الاسم والشعار من الإعدادات ← عام،
والشعار يُحفظ في الذاكرة فيعمل بدون نت). اسمح للمنفذ 8787 في جدار حماية ويندوز عند أول تشغيل.
مفاتيح اقتران سامسونج/LG تُحفظ في `~/.playdesk-agent-tv.json` على اللابتوب فقط.

### أندرويد تي في: تجهيز مرة واحدة

1. على التلفزيون: الإعدادات ← حول ← اضغط «رقم الإصدار/Build» 7 مرات ← رجوع ← «خيارات المطوّر» ← فعّل **تصحيح USB** و**تصحيح الأخطاء عبر الشبكة**.
2. على اللابتوب: نزّل [Android Platform Tools](https://developer.android.com/tools/releases/platform-tools) وفك الضغط في `C:\platform-tools`.
3. في ملف الإعداد `~/.playdesk-agent.json` أضف: `"tv": { "adbPath": "C:\\platform-tools\\adb.exe" }`.
4. لعرض الشعار ثبّت متصفحًا على التلفزيون (مثل **TV Bro** من Google Play). بدونه ترجع الشاشة للواجهة الرئيسية.

### إعدادات اختيارية في `~/.playdesk-agent.json`

```json
{ "tv": { "lockPort": 8787, "lanHost": "192.168.1.10", "adbPath": "adb" } }
```

`lanHost` يُكتشف تلقائيًا؛ اكتبه فقط إن كان للابتوب أكثر من شبكة.

### اختبار شاشة مباشرة

```bash
node agent/dist/index.js test android_tv 192.168.1.70 off --mode logo
node agent/dist/index.js test android_tv 192.168.1.70 on --hdmi 2
node agent/dist/index.js test samsung_tv 192.168.1.71 off --mode home
node agent/dist/index.js test lg_tv 192.168.1.72 on --hdmi 1
```

## التطوير

```bash
pnpm --filter @playdesk/agent test        # اختبارات الـ drivers (خوادم HTTP/WebSocket حقيقية تحاكي الأجهزة) والمنطق
PLAYDESK_SUPABASE_URL=http://127.0.0.1:54321 PLAYDESK_SUPABASE_ANON_KEY=... node agent/dist/index.js run   # مع supabase start
```

## الطباعة الحرارية (باقة بيزنس)

الوكيل نفسه يطبع فواتير الكاشير على أي طابعة حرارية شبكية تدعم ESC/POS (منفذ 9100 — Xprinter، Epson TM، Rongta…):

1. وصّل الطابعة بنفس الراوتر، واطبع صفحة الإعداد (Self-test) لمعرفة عنوان IP، ويُفضّل تثبيته من الراوتر.
2. من التطبيق: **الإعدادات ← عام ← الطابعة الحرارية**: اكتب العنوان والمنفذ (9100) وعرض الورق (80مم = 576 نقطة، 58مم = 384).
3. بعد الدفع اضغط **طابعة الكاشير** في نافذة الفاتورة. الفاتورة تُرسم في المتصفح بالخط العربي ثم تُرسل للوكيل كصورة.

لا تحتاج أي إعداد إضافي في الوكيل؛ يقرأ إعدادات الطابعة من المحل تلقائيًا. الأخطاء (طابعة مطفأة، عنوان خطأ) تظهر في سجل الوكيل.

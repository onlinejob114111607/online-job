// Supabase Edge Function "api" — نقطة الدخول الوحيدة لكل عمليات PlayDesk.
// المنطق في server/src ويُجمَّع في server.js بالأمر: pnpm --filter @playdesk/server build
// (الملف المُجمَّع لا يُرفع للمستودع؛ يُبنى قبل `supabase functions deploy api`).
import { handle, setEnvSource } from './server.js';

setEnvSource((name) => Deno.env.get(name));

Deno.serve((req) => handle(req));

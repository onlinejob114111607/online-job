/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  /** رابط مشروع Supabase (https://<ref>.supabase.co) */
  readonly VITE_SUPABASE_URL?: string;
  /** المفتاح العام anon (آمن في الواجهة؛ الحماية بالـ RLS) */
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** أرقام استلام التحويلات تظهر في صفحة الاشتراك */
  readonly VITE_PAY_INSTAPAY?: string;
  readonly VITE_PAY_VODAFONE_CASH?: string;
  /** يظهر زر الدفع الإلكتروني (يجب تفعيل Paymob في أسرار Edge Function أيضًا) */
  readonly VITE_PAYMOB_ENABLED?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

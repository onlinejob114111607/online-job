/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  readonly VITE_USE_EMULATORS?: string;
  /** أرقام استلام التحويلات تظهر في صفحة الاشتراك */
  readonly VITE_PAY_INSTAPAY?: string;
  readonly VITE_PAY_VODAFONE_CASH?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

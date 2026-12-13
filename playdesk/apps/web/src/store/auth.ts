import { create } from 'zustand';
import type { User } from '@supabase/supabase-js';
import { claimsFromAppMetadata, type Role } from '@playdesk/shared';
import { supabase } from '../lib/supabase';
import { clearQueryCache } from '../lib/db';

interface AuthState {
  ready: boolean;
  user: { uid: string; email: string | null } | null;
  role: Role | null;
  tenantId: string | null;
  /** بعد تغيير الصلاحيات من السيرفر (تسجيل محل، تبديل فرع): توكن جديد بالـ app_metadata الجديدة */
  refreshClaims: () => Promise<void>;
  logout: () => Promise<void>;
}

function fromUser(user: User | null) {
  if (!user) return { user: null, role: null, tenantId: null };
  const c = claimsFromAppMetadata(user.app_metadata);
  // حساب الوكيل لا يدخل تطبيق المحل
  const role = c && c.role !== 'agent' ? c.role : null;
  return {
    user: { uid: user.id, email: user.email ?? null },
    role,
    tenantId: role ? (c?.tenantId ?? null) : null,
  };
}

export const useAuth = create<AuthState>((set) => ({
  ready: false,
  user: null,
  role: null,
  tenantId: null,
  refreshClaims: async () => {
    const { data, error } = await supabase().auth.refreshSession();
    if (!error) set(fromUser(data.user));
  },
  logout: async () => {
    await supabase().auth.signOut();
    clearQueryCache();
  },
}));

export function startAuthListener(): () => void {
  const { data } = supabase().auth.onAuthStateChange((_event, session) => {
    const next = fromUser(session?.user ?? null);
    const prev = useAuth.getState();
    if (prev.tenantId && next.tenantId !== prev.tenantId) clearQueryCache();
    useAuth.setState({ ...next, ready: true });
  });
  return () => data.subscription.unsubscribe();
}

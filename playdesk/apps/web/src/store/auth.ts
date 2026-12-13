import { create } from 'zustand';
import { onIdTokenChanged, signOut, type User as FirebaseUser } from 'firebase/auth';
import { authClaimsSchema, type Role } from '@playdesk/shared';
import { firebase } from '../lib/firebase';

interface AuthState {
  ready: boolean;
  user: FirebaseUser | null;
  role: Role | null;
  tenantId: string | null;
  refreshClaims: () => Promise<void>;
  logout: () => Promise<void>;
}

async function readClaims(user: FirebaseUser | null, force = false) {
  if (!user) return { role: null, tenantId: null };
  const token = await user.getIdTokenResult(force);
  const parsed = authClaimsSchema.safeParse({
    role: token.claims.role,
    tenantId: token.claims.tenantId ?? null,
  });
  return parsed.success ? parsed.data : { role: null, tenantId: null };
}

export const useAuth = create<AuthState>((set, get) => ({
  ready: false,
  user: null,
  role: null,
  tenantId: null,
  refreshClaims: async () => {
    const claims = await readClaims(get().user, true);
    set(claims);
  },
  logout: async () => {
    await signOut(firebase().auth);
  },
}));

export function startAuthListener(): () => void {
  return onIdTokenChanged(firebase().auth, async (user) => {
    const claims = await readClaims(user);
    useAuth.setState({ user, ...claims, ready: true });
  });
}

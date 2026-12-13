import { initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithCustomToken, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import {
  connectFunctionsEmulator,
  getFunctions,
  httpsCallable,
  type Functions,
} from 'firebase/functions';
import type { CallableInputs, CallableOutputs } from '@playdesk/shared';
import type { AgentConfig } from './config';

export interface Cloud {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  functions: Functions;
}

export function connect(cfg: AgentConfig): Cloud {
  const app = initializeApp(cfg.firebase);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const functions = getFunctions(app, cfg.region);
  if (cfg.useEmulators) {
    const host = process.env.PLAYDESK_EMULATOR_HOST ?? '127.0.0.1';
    connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(db, host, 8080);
    connectFunctionsEmulator(functions, host, 5001);
  }
  return { app, auth, db, functions };
}

export async function callable<N extends 'pairAgent' | 'agentToken'>(
  cloud: Cloud,
  name: N,
  input: CallableInputs[N],
): Promise<CallableOutputs[N]> {
  const fn = httpsCallable<CallableInputs[N], CallableOutputs[N]>(cloud.functions, name);
  return (await fn(input)).data;
}

/** تسجيل دخول الوكيل بسره المحفوظ (Custom Token بدور agent). */
export async function signInAgent(cloud: Cloud, cfg: AgentConfig): Promise<void> {
  if (!cfg.agent) throw new Error('الوكيل غير مقترن بعد. شغّل: playdesk-agent pair <الكود>');
  const { token } = await callable(cloud, 'agentToken', cfg.agent);
  await signInWithCustomToken(cloud.auth, token);
}

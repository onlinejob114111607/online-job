import { create } from 'zustand';
import { createStore, get, set } from 'idb-keyval';
import type { CallableInputs, QueueableOp } from '@playdesk/shared';

export interface QueuedOp {
  name: QueueableOp;
  input: CallableInputs[QueueableOp];
  createdAt: number;
  attempts?: number;
  error?: string;
}

const idb = createStore('playdesk', 'queue');
const KEY = 'ops';
const FAILED_KEY = 'failed';
const MAX_ATTEMPTS = 8;

interface QueueState {
  pending: QueuedOp[];
  failed: QueuedOp[];
  syncing: boolean;
  online: boolean;
  load: () => Promise<void>;
  dismissFailed: () => Promise<void>;
}

export const useQueue = create<QueueState>((setState) => ({
  pending: [],
  failed: [],
  syncing: false,
  online: navigator.onLine,
  load: async () => {
    setState({
      pending: (await get<QueuedOp[]>(KEY, idb)) ?? [],
      failed: (await get<QueuedOp[]>(FAILED_KEY, idb)) ?? [],
    });
  },
  dismissFailed: async () => {
    await set(FAILED_KEY, [], idb);
    setState({ failed: [] });
  },
}));

async function save(pending: QueuedOp[], failed?: QueuedOp[]) {
  await set(KEY, pending, idb);
  if (failed) await set(FAILED_KEY, failed, idb);
  useQueue.setState(failed ? { pending, failed } : { pending });
}

export async function enqueue(op: QueuedOp): Promise<void> {
  const pending = (await get<QueuedOp[]>(KEY, idb)) ?? [];
  await save([...pending, op]);
}

let flushing = false;

/** يرسل العمليات المؤجلة بالترتيب. يتوقف عند أول خطأ شبكة ليحافظ على الترتيب. */
export async function flushQueue(): Promise<void> {
  if (flushing || !navigator.onLine) return;
  flushing = true;
  useQueue.setState({ syncing: true });
  // استيراد متأخر لتجنب الدوران بين الملفات
  const { callNow, ApiError } = await import('../lib/api');
  try {
    let pending = (await get<QueuedOp[]>(KEY, idb)) ?? [];
    let failed = (await get<QueuedOp[]>(FAILED_KEY, idb)) ?? [];
    while (pending.length > 0) {
      const [op, ...rest] = pending as [QueuedOp, ...QueuedOp[]];
      try {
        await callNow(op.name, op.input as never);
        pending = rest;
      } catch (e) {
        const isNet = e instanceof ApiError && e.code === 'network';
        const attempts = (op.attempts ?? 0) + 1;
        if (isNet && attempts < MAX_ATTEMPTS) {
          pending = [{ ...op, attempts }, ...rest];
          await save(pending);
          break;
        }
        failed = [...failed, { ...op, attempts, error: (e as Error).message }];
        pending = rest;
      }
      await save(pending, failed);
    }
  } finally {
    flushing = false;
    useQueue.setState({ syncing: false });
  }
}

export function startQueueSync(): () => void {
  void useQueue.getState().load().then(flushQueue);
  const onOnline = () => {
    useQueue.setState({ online: true });
    void flushQueue();
  };
  const onOffline = () => useQueue.setState({ online: false });
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  const timer = setInterval(() => void flushQueue(), 15_000);
  return () => {
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    clearInterval(timer);
  };
}

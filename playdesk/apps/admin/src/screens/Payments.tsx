import { useState } from 'react';
import { PAYMENTS_BUCKET, formatPiasters, toMillis } from '@playdesk/shared';
import { ar } from '../ar';
import { usePaymentRequests, usePlans, useTenants, type PaymentRow } from '../data';
import { call, supabase } from '../supabase';
import { Badge, Button, Card, inputClass } from '../ui';

const dateFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Africa/Cairo',
});

export function Payments() {
  const { rows, loading } = usePaymentRequests();
  const { rows: tenants } = useTenants();
  const [pendingOnly, setPendingOnly] = useState(true);
  const names = Object.fromEntries(tenants.map((t) => [t.id, t.name]));
  const list = rows.filter((r) => !pendingOnly || r.status === 'pending');

  if (loading) return <div className="text-white/60">{ar.common.loading}</div>;

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Button variant={pendingOnly ? 'primary' : 'ghost'} onClick={() => setPendingOnly(true)}>
          {ar.payments.pendingOnly}
        </Button>
        <Button variant={pendingOnly ? 'ghost' : 'primary'} onClick={() => setPendingOnly(false)}>
          {ar.payments.all}
        </Button>
      </div>
      {list.length === 0 && <Card className="text-white/50">{ar.payments.empty}</Card>}
      <div className="grid gap-3 md:grid-cols-2">
        {list.map((r) => (
          <RequestCard key={r.id} r={r} tenantName={names[r.tenantId] ?? r.tenantId} />
        ))}
      </div>
    </div>
  );
}

function RequestCard({ r, tenantName }: { r: PaymentRow; tenantName: string }) {
  const { plans } = usePlans();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [proofUrl, setProofUrl] = useState<string | null>(null);

  async function review(approve: boolean) {
    setBusy(true);
    try {
      await call('adminReviewPayment', {
        tenantId: r.tenantId,
        requestId: r.id,
        approve,
        note: note.trim() || null,
      });
    } catch (e) {
      alert(e instanceof Error ? e.message : ar.common.error);
    } finally {
      setBusy(false);
    }
  }

  async function showProof() {
    if (!r.proofPath) return;
    try {
      const { data, error } = await supabase.storage
        .from(PAYMENTS_BUCKET)
        .createSignedUrl(r.proofPath, 600);
      if (error) throw error;
      setProofUrl(data.signedUrl);
    } catch {
      alert(ar.common.error);
    }
  }

  return (
    <Card className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="font-bold">{tenantName}</div>
        <Badge status={r.status} label={ar.payments.statusName[r.status] ?? r.status} />
      </div>
      <div className="text-sm text-white/70">
        {plans[r.planId]?.displayName ?? r.planId} · {ar.period[r.period]} ·{' '}
        {ar.method[r.method] ?? r.method}
      </div>
      <div className="text-xl font-extrabold text-primary">{formatPiasters(r.amountPiasters)}</div>
      <div className="text-sm">
        {ar.payments.reference}: <span dir="ltr">{r.reference || '—'}</span>
      </div>
      <div className="text-xs text-white/40">{dateFmt.format(toMillis(r.createdAt))}</div>
      {r.note && <div className="text-sm text-white/60">{r.note}</div>}
      {r.proofPath ? (
        proofUrl ? (
          <a href={proofUrl} target="_blank" rel="noreferrer">
            <img src={proofUrl} alt={ar.payments.proof} className="max-h-72 rounded-lg" />
          </a>
        ) : (
          <Button variant="ghost" onClick={() => void showProof()}>
            {ar.payments.viewProof}
          </Button>
        )
      ) : (
        <div className="text-sm text-white/40">{ar.payments.noProof}</div>
      )}
      {r.status === 'pending' && (
        <div className="space-y-2 border-t border-border pt-2">
          <input
            className={inputClass}
            placeholder={ar.payments.rejectNote}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex gap-2">
            <Button className="flex-1" disabled={busy} onClick={() => void review(true)}>
              {ar.payments.approve}
            </Button>
            <Button variant="danger" disabled={busy} onClick={() => void review(false)}>
              {ar.payments.reject}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

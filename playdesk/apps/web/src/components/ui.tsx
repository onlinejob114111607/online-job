import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { ar } from '../i18n/ar';
import { dayParts, parsePounds, poundsText, timeParts } from '../lib/format';
import { toast } from '../store/toast';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';

const variants: Record<Variant, string> = {
  primary: 'bg-primary text-bg hover:brightness-110',
  secondary: 'bg-secondary text-white hover:brightness-110',
  ghost: 'bg-white/5 text-white hover:bg-white/10 border border-border',
  danger: 'bg-busy/90 text-white hover:bg-busy',
  success: 'bg-available text-bg hover:brightness-110',
};

export function Button({
  variant = 'primary',
  busy,
  className = '',
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      className={`rounded-xl px-4 py-2 font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${variants[variant]} ${className}`}
    >
      {busy ? '…' : children}
    </button>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-sm text-white/70">{label}</span>
      {children}
      {hint && <span className="block text-xs text-white/40">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'w-full min-h-[44px] rounded-xl border border-border bg-bg px-3 text-white outline-none focus:border-primary';

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputClass} ${props.className ?? ''}`} />;
}

/** إدخال مبلغ بالجنيه، والقيمة الخارجة بالقرش. */
export function MoneyInput({
  value,
  onChange,
  placeholder,
}: {
  value: number | null;
  onChange: (piasters: number | null) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState(value === null ? '' : poundsText(value));
  useEffect(() => {
    if (value !== parsePounds(text)) setText(value === null ? '' : poundsText(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div className="relative">
      <input
        inputMode="decimal"
        dir="ltr"
        className={`${inputClass} pe-10 text-left`}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parsePounds(e.target.value));
        }}
      />
      <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-white/40">
        {ar.common.pounds}
      </span>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`flex-1 shrink-0 whitespace-nowrap rounded-xl border px-3 py-2 font-semibold transition ${
            value === o.value
              ? 'border-primary bg-primary/15 text-primary'
              : 'border-border bg-white/5 text-white/70'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** لوحة جانبية (من جهة البداية في RTL = اليمين). */
export function Drawer({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex" role="dialog" aria-modal>
      <div className="flex h-full w-full max-w-md flex-col overflow-y-auto border-e border-border bg-surface p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-extrabold">{title}</h2>
          <Button variant="ghost" onClick={onClose} aria-label={ar.common.close}>
            ✕
          </Button>
        </div>
        {children}
      </div>
      <div className="flex-1 bg-black/60" onClick={onClose} />
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-surface p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-extrabold">{title}</h2>
          <Button variant="ghost" onClick={onClose} aria-label={ar.common.close}>
            ✕
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** نافذة تأكيد للعمليات الحساسة، مع حقل سبب اختياري. */
export function Confirm({
  open,
  title,
  message,
  requireReason,
  confirmLabel = ar.common.confirm,
  variant = 'primary',
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message: string;
  requireReason?: boolean;
  confirmLabel?: string;
  variant?: Variant;
  onConfirm: (reason: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setReason('');
  }, [open]);
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <p className="mb-4 text-white/80">{message}</p>
      {requireReason && (
        <TextInput
          autoFocus
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={ar.common.reason}
        />
      )}
      <div className="mt-5 flex gap-3">
        <Button
          variant={variant}
          className="flex-1"
          busy={busy}
          disabled={requireReason && reason.trim().length < 3}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm(reason.trim());
              onClose();
            } finally {
              setBusy(false);
            }
          }}
        >
          {confirmLabel}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          {ar.common.cancel}
        </Button>
      </div>
    </Modal>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-border bg-surface p-4 ${className}`}>
      {children}
    </section>
  );
}

export function Stat({
  label,
  value,
  accent,
  hero,
  className = '',
}: {
  label: string;
  value: string;
  accent?: boolean;
  /** كرت رئيسي أكبر (يأخذ عرض صفّين في الشبكة). */
  hero?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`rounded-2xl border bg-surface ${
        hero ? 'col-span-2 border-primary/40 bg-primary/5 p-5' : 'border-border p-3 sm:p-4'
      } ${className}`}
    >
      <div className={`${hero ? 'text-base' : 'text-xs sm:text-sm'} text-white/50`}>{label}</div>
      <div
        className={`mt-1 font-extrabold ${hero ? 'text-4xl' : 'text-xl sm:text-2xl'} ${
          accent || hero ? 'text-primary' : ''
        }`}
      >
        {value}
      </div>
    </div>
  );
}

/** حالة فارغة مع زر إجراء اختياري. */
export function EmptyState({
  text,
  action,
  onAction,
}: {
  text: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed border-border p-8 text-center">
      <p className="text-white/50">{text}</p>
      {action && onAction && <Button onClick={onAction}>+ {action}</Button>}
    </div>
  );
}

/**
 * حقل تاريخ/وقت: يعرض القيمة بصيغة واضحة (التاريخ LTR) ويفتح منتقي النظام عند الضغط.
 * يتجنّب انقلاب ترتيب أرقام التاريخ في حقول المتصفح داخل صفحات RTL.
 */
export function DateInput({
  type = 'date',
  value,
  onChange,
  className = '',
}: {
  type?: 'date' | 'time';
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  let shown: ReactNode = <span className="text-white/40">{ar.common.pickDate}</span>;
  if (type === 'date') {
    const p = dayParts(value);
    if (p)
      shown = (
        <>
          <span className="text-white/50">{p.weekday}</span>{' '}
          <bdi dir="ltr" className="font-semibold">
            {p.date}
          </bdi>
        </>
      );
  } else {
    const p = timeParts(value);
    if (p)
      shown = (
        <>
          <bdi dir="ltr" className="font-semibold">
            {p.time}
          </bdi>{' '}
          <span className="text-white/50">{p.pm ? ar.common.pm : ar.common.am}</span>
        </>
      );
  }
  return (
    <div className={`relative ${className}`}>
      <div
        className={`${inputClass} pointer-events-none flex items-center justify-between gap-2 whitespace-nowrap`}
      >
        <span className="truncate">{shown}</span>
        <span className="text-white/40" aria-hidden>
          ▾
        </span>
      </div>
      <input
        type={type}
        value={value}
        aria-label={ar.common.pickDate}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        onClick={(e) => {
          try {
            e.currentTarget.showPicker();
          } catch {
            // متصفحات قديمة: الضغط على الحقل يفتح المنتقي مباشرة
          }
        }}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export function Spinner() {
  return <div className="p-10 text-center text-white/50">{ar.common.loading}</div>;
}

/** زر حذف صغير بأيقونة سلة، مع نافذة تأكيد. disabledReason: يمنع الحذف ويعرض السبب. */
export function DeleteButton({
  name,
  message,
  disabledReason,
  onDelete,
  className = '',
}: {
  name: string;
  message?: string;
  disabledReason?: string | null;
  onDelete: () => Promise<unknown> | void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={`${ar.del.button} ${name}`}
        title={disabledReason ?? ar.del.button}
        className={`inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-busy/80 hover:bg-busy/10 hover:text-busy ${disabledReason ? 'opacity-40' : ''} ${className}`}
        onClick={() => (disabledReason ? toast.error(disabledReason) : setOpen(true))}
      >
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path
            d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <Confirm
        open={open}
        title={ar.del.title}
        message={message ?? ar.del.msg(name)}
        variant="danger"
        confirmLabel={ar.del.button}
        onConfirm={async () => {
          await onDelete();
        }}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

import type { ButtonHTMLAttributes, ReactNode } from 'react';

const variants = {
  primary: 'bg-primary text-bg hover:brightness-110',
  ghost: 'border border-border hover:bg-white/5',
  danger: 'bg-busy text-white hover:brightness-110',
} as const;

export function Button({
  variant = 'primary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants }) {
  return (
    <button
      {...props}
      className={`rounded-lg px-4 py-2 font-bold transition disabled:opacity-40 ${variants[variant]} ${className}`}
    />
  );
}

export const inputClass =
  'w-full rounded-lg border border-border bg-bg px-3 py-2 outline-none focus:border-primary';

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-border bg-surface p-4 ${className}`}>{children}</div>
  );
}

export function Stat({
  label,
  value,
  accent,
  className = '',
}: {
  label: string;
  value: string;
  accent?: boolean;
  className?: string;
}) {
  return (
    <Card className={`!p-3 sm:!p-4 ${accent ? 'border-primary/40 bg-primary/5' : ''} ${className}`}>
      <div className="text-xs text-white/60 sm:text-sm">{label}</div>
      <div className={`mt-1 font-extrabold ${accent ? 'text-3xl text-primary' : 'text-2xl'}`}>
        {value}
      </div>
    </Card>
  );
}

const statusColors: Record<string, string> = {
  active: 'bg-available/20 text-available',
  trial: 'bg-primary/20 text-primary',
  past_due: 'bg-reserved/20 text-reserved',
  suspended: 'bg-busy/20 text-busy',
  cancelled: 'bg-maintenance/30 text-white/60',
  pending: 'bg-reserved/20 text-reserved',
  approved: 'bg-available/20 text-available',
  rejected: 'bg-busy/20 text-busy',
};

export function Badge({ status, label }: { status: string; label: string }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${statusColors[status] ?? ''}`}>
      {label}
    </span>
  );
}

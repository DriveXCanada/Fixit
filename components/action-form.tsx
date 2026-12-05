'use client';

import { useRef, useState, useTransition, type ReactNode } from 'react';
import type { ActionResult } from '@/lib/action-result';

// Submits to a server action without React's automatic form reset, so the
// user keeps what they typed when the server returns an error.
export function ActionForm({
  action,
  children,
  submitLabel,
  pendingLabel = 'Saving…',
  variant = 'primary',
  resetOnSuccess = false,
  className = 'space-y-4',
}: {
  action: (form: FormData) => Promise<ActionResult | void>;
  children?: ReactNode;
  submitLabel: string;
  pendingLabel?: string;
  variant?: 'primary' | 'secondary' | 'danger';
  resetOnSuccess?: boolean;
  className?: string;
}) {
  const [state, setState] = useState<ActionResult>({});
  const [pending, startTransition] = useTransition();
  const ref = useRef<HTMLFormElement>(null);

  return (
    <form
      ref={ref}
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        startTransition(async () => {
          const result = (await action(form)) ?? {};
          setState(result);
          if (!result.error && resetOnSuccess) ref.current?.reset();
        });
      }}
    >
      {children}
      {state.error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          {state.error}
        </p>
      )}
      {state.message && !state.error && (
        <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">
          {state.message}
        </p>
      )}
      <button type="submit" disabled={pending} className={`btn btn-${variant}`}>
        {pending ? pendingLabel : submitLabel}
      </button>
    </form>
  );
}

'use client';

import { useState } from 'react';

const MIN = 10; // keep in step with MIN_PASSWORD_LENGTH in lib/auth.ts

/** Sign-up: log in with an email address or a mobile number (one of them). */
export function LoginChoice() {
  const [kind, setKind] = useState<'email' | 'phone'>('email');
  return (
    <div className="space-y-2">
      <span className="label">Your username: log in with</span>
      <div className="flex gap-2" role="radiogroup">
        {([['email', 'Email address'], ['phone', 'Mobile number']] as const).map(([v, label]) => (
          <label key={v} className={`flex flex-1 cursor-pointer items-center gap-2 rounded-lg border-2 px-3 py-2 text-sm font-medium ${kind === v ? 'border-brand bg-brand-tint' : 'border-slate-300'}`}>
            <input type="radio" name="login_kind" value={v} checked={kind === v} onChange={() => setKind(v)} className="h-4 w-4" />
            {label}
          </label>
        ))}
      </div>
      {kind === 'email' ? (
        <input className="input" name="login_email" type="email" autoComplete="email" required aria-label="Email to log in with" placeholder="you@yourshop.ca" />
      ) : (
        <input className="input" name="login_phone" type="tel" inputMode="tel" autoComplete="tel" required aria-label="Mobile number to log in with" placeholder="902-555-0123" />
      )}
      <p className="hint">You&apos;ll use this and your password to log in. Your billing email is asked for below.</p>
    </div>
  );
}

/** New password + confirmation. */
export function NewPasswordFields({ label = 'Password' }: { label?: string }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block">
        <span className="label">{label}</span>
        <input className="input" name="password" type="password" autoComplete="new-password" minLength={MIN} maxLength={72} required />
        <span className="hint">At least {MIN} characters.</span>
      </label>
      <label className="block">
        <span className="label">Type it again</span>
        <input className="input" name="password2" type="password" autoComplete="new-password" minLength={MIN} maxLength={72} required />
      </label>
    </div>
  );
}

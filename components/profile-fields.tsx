import { formatPhone } from '@/lib/format';
import type { Shop } from '@/lib/shop';

function Field({
  name, label, hint, defaultValue, type = 'text', required = true, autoComplete, disabled,
}: {
  name: string; label: string; hint?: string; defaultValue?: string; type?: string;
  required?: boolean; autoComplete?: string; disabled?: boolean;
}) {
  return (
    <label className="block">
      <span className="label">{label}{!required && <span className="font-normal text-slate-500"> (optional)</span>}</span>
      <input className="input" name={name} type={type} defaultValue={defaultValue} required={required}
             autoComplete={autoComplete} disabled={disabled} />
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

export function ProfileFields({ shop, disabled }: { shop?: Shop | null; disabled?: boolean }) {
  return (
    <>
      <Field name="name" label="Shop name" defaultValue={shop?.name} autoComplete="organization" disabled={disabled} />
      <Field name="address_line" label="Street address" defaultValue={shop?.address_line} autoComplete="street-address" disabled={disabled} />
      <div className="grid grid-cols-2 gap-3">
        <Field name="city" label="City / community" defaultValue={shop?.city ?? 'Halifax'} autoComplete="address-level2" disabled={disabled} />
        <Field name="postal_code" label="Postal code" defaultValue={shop?.postal_code} autoComplete="postal-code" disabled={disabled} />
      </div>
      <Field name="phone" label="Shop phone" type="tel" defaultValue={formatPhone(shop?.phone)}
             hint="Shown to drivers on your shop page." autoComplete="tel" disabled={disabled} />
      <Field name="notify_sms_phone" label="Mobile for new-request texts" type="tel" required={false}
             defaultValue={formatPhone(shop?.notify_sms_phone)}
             hint="Requests expire if you don't answer in time, so use a phone someone watches." disabled={disabled} />
      <Field name="billing_email" label="Billing email" type="email" defaultValue={shop?.billing_email}
             hint="New-request emails and billing contact." disabled={disabled} />
      <label className="block">
        <span className="label">Hours note<span className="font-normal text-slate-500"> (optional)</span></span>
        <textarea className="input" name="hours" rows={2} defaultValue={shop?.hours ?? ''}
                  placeholder="Closed on holidays. Open Saturdays in tire season." disabled={disabled} />
        <span className="hint">Set your day-by-day hours under Your shop page in your profile.</span>
      </label>
      <Field name="makes_serviced" label="Makes serviced" required={false}
             defaultValue={shop?.makes_serviced.join(', ')}
             hint="Comma-separated, e.g. Honda, Toyota, Ford. Leave blank for all makes." disabled={disabled} />
    </>
  );
}

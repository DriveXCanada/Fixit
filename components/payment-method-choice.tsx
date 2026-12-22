import { CARD_FEE_LABEL, PAYMENT_EMAIL } from '@/lib/billing';

/** Two big choices: e-Transfer (recommended, no fee) or credit card (3% fee). */
export function PaymentMethodChoice() {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border-2 border-slate-300 p-3 has-[:checked]:border-brand has-[:checked]:bg-brand-tint">
        <input type="radio" name="payment_method" value="etransfer" defaultChecked required className="mt-1 h-5 w-5" />
        <span className="text-sm">
          <strong className="block text-base">Interac e-Transfer</strong>
          <span className="mt-0.5 inline-block rounded bg-green-100 px-1.5 py-0.5 text-xs font-semibold text-green-800">Recommended · no fee</span>
          <span className="mt-1 block text-slate-600">Send the invoice total to {PAYMENT_EMAIL} each month.</span>
        </span>
      </label>
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border-2 border-slate-300 p-3 has-[:checked]:border-brand has-[:checked]:bg-brand-tint">
        <input type="radio" name="payment_method" value="card" required className="mt-1 h-5 w-5" />
        <span className="text-sm">
          <strong className="block text-base">Credit card</strong>
          <span className="mt-0.5 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">{CARD_FEE_LABEL} fee added</span>
          <span className="mt-1 block text-slate-600">We charge the card you keep on file with us (through Square), or send a secure payment link.</span>
        </span>
      </label>
    </div>
  );
}

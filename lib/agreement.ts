// The shop service agreement. Shops accept it at sign-up; acceptance is
// stored with this version. Change VERSION whenever the text changes, so
// it's clear which wording each shop agreed to.

export const AGREEMENT_VERSION = '2026-12-23';

export const AGREEMENT_TITLE = 'Squeeze-In Shop Service Agreement';

export const AGREEMENT_SECTIONS: { heading: string; body: string[] }[] = [
  {
    heading: '1. What Squeeze-In does',
    body: [
      'Squeeze-In is an online listing service that shows drivers the open bay time you post and passes their booking requests to you. Squeeze-In does not perform repairs, set your prices, or take payment from drivers. Drivers pay you directly for your work.',
    ],
  },
  {
    heading: '2. Fees',
    body: [
      'You pay Squeeze-In $4.99 (plus any applicable taxes) for each booking that you accept and that the driver shows up for ("completed booking"), including bookings marked Completed automatically under section 4. There is no fee to join, no fee for requests you decline or that expire, no fee for bookings you or the driver cancel, and no fee for genuine no-shows.',
      'Squeeze-In may change the fee with at least 30 days\' written notice by email. Changes do not apply to bookings completed before the change takes effect.',
    ],
  },
  {
    heading: '3. Invoices and payment terms',
    body: [
      'Squeeze-In will issue an invoice dated the 1st of each month for the previous month\'s completed bookings and any featured placement. You can download each invoice from the shop portal, and Squeeze-In may also email it to the billing email on your account.',
      'You choose how you pay when you sign up: Interac e-Transfer to info@drivexcanada.com, or credit card. Credit card payments carry a 3% card processing fee, which is added to the invoice. Your payment method stays the same unless you ask Squeeze-In to change it and Squeeze-In confirms the change.',
      'If you pay by credit card, you authorize Squeeze-In to charge the card you keep on file with its payment processor (Square) for each invoice total, including the card fee, on or after the invoice date. Squeeze-In may instead send you a secure payment link. Your card details are held by Square, not by Squeeze-In, and you may withdraw this authorization by switching to e-Transfer.',
      'Payment is due within 7 days of the invoice date. No payments are processed through this website.',
      'If an invoice is unpaid after its due date, Squeeze-In may pause your listing until it is paid. Questions about an invoice must be raised within the same 7 days.',
    ],
  },
  {
    heading: '4. Fair and honest dealing',
    body: [
      'You agree to: post only time you can actually honour; answer requests promptly; honour every booking you accept; and mark each booking honestly as Completed or No-show after the appointment.',
      'Any accepted booking that you have not marked as Completed or No-show by 10pm (your shop\'s local time) on the day of the appointment will be marked Completed automatically and billed at the completed-booking fee. If the driver did not show up, you may change an automatically completed booking to No-show within 3 days; after that it stays Completed and is billed.',
      'You agree not to mark a booking as a no-show when the driver attended, not to arrange work with a driver you met through Squeeze-In off the platform to avoid the fee for that booking, and not to post misleading information about your shop, services, prices or qualifications.',
      'You will treat drivers fairly and courteously, give them an honest estimate before starting work, and not perform work they have not approved.',
      'Squeeze-In may ask drivers whether they were served and compare that with how bookings were marked. Bookings marked dishonestly will be billed, and repeated problems may lead to removal.',
    ],
  },
  {
    heading: '5. Drivers\' personal information',
    body: [
      'Driver names, phone numbers and emails are shared with you only after you accept a booking. You will use them only to deliver and follow up on that booking, keep them confidential, and not use them for marketing unless the driver separately agrees.',
    ],
  },
  {
    heading: '6. Your work and responsibility',
    body: [
      'You are solely responsible for the repair work you perform, its quality, warranties, licensing and insurance, and for complying with the laws that apply to your business. Squeeze-In is not a party to your agreement with the driver.',
    ],
  },
  {
    heading: '7. Listing review, suspension and ending this agreement',
    body: [
      'New shops are reviewed before going live. Squeeze-In may decline, pause or remove a listing for unpaid invoices, breach of this agreement, or driver complaints.',
      'Either party may end this agreement at any time by email. Fees for bookings completed before it ends remain payable on the same 7-day terms.',
    ],
  },
  {
    heading: '8. General',
    body: [
      'Squeeze-In provides the service "as is" and is not liable for lost business or indirect losses. This agreement is governed by the laws of Nova Scotia and the federal laws of Canada that apply there.',
    ],
  },
];

export function agreementPlainText(): string {
  return [AGREEMENT_TITLE, `Version ${AGREEMENT_VERSION}`, '',
    ...AGREEMENT_SECTIONS.flatMap((s) => [s.heading, ...s.body, ''])].join('\n');
}

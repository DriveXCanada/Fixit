// Terms of Service for drivers and for shops. People agree by pressing the
// submit button next to the terms notice (booking a request, signing up, or
// confirming a booking). Change TERMS_VERSION whenever the wording changes,
// so it's clear which version each person agreed to.

export const TERMS_VERSION = '2026-12-22';

export type TermsSection = { heading: string; body: string[] };

export const DRIVER_TERMS_TITLE = 'Squeeze-In Terms of Service for Drivers';
export const SHOP_TERMS_TITLE = 'Squeeze-In Terms of Service for Shops';

export const DRIVER_TERMS: TermsSection[] = [
  {
    heading: '1. Squeeze-In is scheduling software only',
    body: [
      'Squeeze-In ("we", "us") is an online scheduling tool. It shows open time that independent repair shops post and passes your booking request to the shop. We are not a repair shop. We do not inspect, repair, store or handle your vehicle, and we do not employ, supervise or recommend the shops listed.',
      'Any work on your vehicle, and any price, estimate, warranty or payment for it, is agreed only between you and the shop. You pay the shop directly. We are not a party to that agreement.',
    ],
  },
  {
    heading: '2. We are not liable for the booking or the work',
    body: [
      'To the fullest extent permitted by law, Squeeze-In is not responsible or liable for any loss, damage, injury, cost or claim of any kind connected with using Squeeze-In or with any booking made through it. This includes: the quality, safety, price or timing of any work; damage to, loss of, or theft from your vehicle while it is at a shop (including drop-off appointments); a shop declining, cancelling, delaying or not honouring a booking; wrong or out-of-date information about a shop, its services or its prices; and texts or emails that are delayed or not delivered.',
      'Any complaint about the work or your vehicle must be taken up with the shop. Squeeze-In is provided "as is", without any promise that it will be available, error-free or suitable for your needs.',
      'If, despite these terms, Squeeze-In is found liable to you, our total liability is limited to CA$100. Nothing in these terms removes rights you have under consumer protection laws that cannot legally be waived.',
    ],
  },
  {
    heading: '3. Photos of your vehicle',
    body: [
      'You give Squeeze-In permission to use photos and videos of your vehicle that are taken or supplied in connection with a booking (by you or by the shop) for marketing, such as on our website, social media and advertising. This permission is free of charge, worldwide and does not expire, and you will not be paid for this use.',
      'We will not publish your name, phone number or email with those photos, and we will blur or hide licence plates and any people shown. You can ask us to stop using photos of your vehicle in new marketing at any time.',
    ],
  },
  {
    heading: '4. Your information and texts',
    body: [
      'We keep your name, phone and email hidden from the shop until it accepts your request, then share them with that shop only so it can deliver and follow up on your booking. We text you about your booking, including one feedback text after the visit. Your booking texts may invite you to join our tire season alerts; you are only added if you tick the separate box on the booking form or reply TIRES. Agreeing to these terms does not sign you up. Reply STOP to opt out of texts.',
    ],
  },
  {
    heading: '5. Your part',
    body: [
      'Give accurate details, turn up for bookings the shop accepts (or tell the shop if you can\'t), and don\'t make requests you don\'t intend to keep. Prices shown are the shop\'s own, with sales tax included, and the final cost can differ.',
    ],
  },
  {
    heading: '6. General',
    body: [
      'We may update these terms; the version you agreed to is stored with your booking, and new versions apply to new bookings. These terms are governed by the laws of Nova Scotia and the federal laws of Canada that apply there.',
    ],
  },
];

export const SHOP_TERMS: TermsSection[] = [
  {
    heading: '1. Squeeze-In is scheduling software only',
    body: [
      'Squeeze-In ("we", "us") is an online scheduling tool that lists the open time you post and passes driver booking requests to you. We do not perform, supervise or guarantee any work, we do not vet drivers, and we are not a party to any agreement between you and a driver.',
      'These terms apply together with the Squeeze-In Shop Service Agreement, which sets out fees and payment terms (including payment within 7 days of each invoice date). If the two conflict on fees or payment, the Service Agreement applies.',
    ],
  },
  {
    heading: '2. We are not liable for bookings, drivers or your work',
    body: [
      'To the fullest extent permitted by law, Squeeze-In is not responsible or liable for any loss, damage, injury, cost or claim of any kind connected with using Squeeze-In or with any booking made through it. This includes: driver no-shows, late arrivals or cancellations; unpaid bills or payment disputes with drivers; damage to or loss of any vehicle or property; wrong information given by a driver; lost business or profits; and the service being unavailable, or texts and emails being delayed or not delivered.',
      'You are solely responsible for your work, your premises, the vehicles in your care, your prices, warranties, licences and insurance. You agree to cover Squeeze-In for any claim, cost or loss that comes from your work, your premises, or how you deal with drivers.',
      'Squeeze-In is provided "as is", without any promise that it will be available or error-free. If, despite these terms, Squeeze-In is found liable to you, our total liability is limited to the fees you paid us in the 3 months before the claim.',
    ],
  },
  {
    heading: '3. Photos for marketing',
    body: [
      'You give Squeeze-In permission to use photos and videos of vehicles serviced through Squeeze-In bookings, and of your shop\'s exterior, signage, name and logo, for marketing, such as on our website, social media and advertising. This permission is free of charge, worldwide and lasts while you are listed and for marketing already published afterwards.',
      'For any photo you send us, you confirm you have the right to share it. We will blur or hide licence plates and people, and will not publish a driver\'s personal information.',
    ],
  },
  {
    heading: '4. Drivers\' information',
    body: [
      'Driver contact details are shown only after you accept a booking. Use them only to deliver and follow up on that booking, keep them confidential, and don\'t use them for marketing unless the driver separately agrees.',
    ],
  },
  {
    heading: '5. General',
    body: [
      'We may update these terms with notice by email or in your portal; continuing to confirm bookings after an update means you accept it. These terms are governed by the laws of Nova Scotia and the federal laws of Canada that apply there.',
    ],
  },
];

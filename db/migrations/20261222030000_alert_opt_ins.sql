-- Tire season alerts: drivers can also opt in with an unticked box on the
-- booking form, or by replying TIRES to their booking-confirmed text.
-- consent_source records how each person said yes (proof of consent, CASL).
alter table public.season_alerts
  add column consent_source text not null default 'signup_form'
  check (consent_source in ('signup_form', 'booking_form', 'sms_reply'));

alter table public.inbound_messages drop constraint inbound_messages_kind_check;
alter table public.inbound_messages add constraint inbound_messages_kind_check
  check (kind in ('cancel', 'stop', 'feedback', 'question', 'other', 'alerts'));

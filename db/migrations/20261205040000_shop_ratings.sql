-- Reliability rating: how likely a driver's booking is to be accepted and kept.
-- Computed only from what happened on Squeeze-In, over the last 12 months:
--
--   answer score  = accepted / (accepted + declined + expired)
--   kept score    = kept / (kept + broken), for accepted bookings whose
--                   appointment ended over 2 days ago, where
--                     kept   = completed (driver didn't say "not served")
--                              or a no-show the driver doesn't dispute
--                     broken = still not marked, a no-show the driver says
--                              was served, or completed but the driver says
--                              they weren't served
--   stars         = 1 + 4 x (answer + kept) / 2, one decimal (1.0 to 5.0)
--
-- Driver no-shows are not held against the shop. No rating is shown until
-- the shop has 10 completed visits (all time); until then it is "pending".

create view public.shop_ratings
with (security_invoker = false, security_barrier = true) as
with b as (
  select b.shop_id, b.status, b.end_at, b.start_at, b.requested_at,
         (select f.served from public.feedback f where f.booking_id = b.id order by f.received_at desc limit 1) as served
    from public.bookings b
),
agg as (
  select s.id as shop_id,
         count(*) filter (where b.status = 'completed') as visits,
         count(*) filter (where b.requested_at > now() - interval '12 months'
                            and b.status in ('confirmed', 'completed', 'no_show')) as accepted,
         count(*) filter (where b.requested_at > now() - interval '12 months'
                            and b.status in ('declined', 'expired')) as not_accepted,
         count(*) filter (where b.end_at < now() - interval '2 days' and b.end_at > now() - interval '12 months'
                            and ((b.status = 'completed' and b.served is distinct from 'no')
                              or (b.status = 'no_show' and b.served is distinct from 'yes'))) as kept,
         count(*) filter (where b.end_at < now() - interval '2 days' and b.end_at > now() - interval '12 months'
                            and (b.status = 'confirmed'
                              or (b.status = 'no_show' and b.served = 'yes')
                              or (b.status = 'completed' and b.served = 'no'))) as broken
    from public.shops s
    left join b on b.shop_id = s.id
   where s.status = 'active'
   group by s.id
)
select shop_id,
       visits::int as completed_visits,
       10 as visits_needed,
       case when accepted + not_accepted > 0 then round(accepted::numeric / (accepted + not_accepted), 3) end as answer_rate,
       case when kept + broken > 0 then round(kept::numeric / (kept + broken), 3) end as kept_rate,
       case when visits >= 10 then
         round(1 + 4 * (coalesce(accepted::numeric / nullif(accepted + not_accepted, 0), 1)
                      + coalesce(kept::numeric / nullif(kept + broken, 0), 1)) / 2, 1)
       end as stars
  from agg;

revoke all on public.shop_ratings from app_anon, app_authenticated;
grant select on public.shop_ratings to app_anon, app_authenticated, app_service;

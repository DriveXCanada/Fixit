-- Messages from Squeeze-In (the admin) to shops: updates, questions, new features.
-- Each message is delivered to a snapshot of shops (recipients). A shop can
-- reply; the admin can answer that shop. Replies are private to that shop.

create table public.shop_messages (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('update', 'question', 'feature')),
  title      text not null check (length(btrim(title)) between 2 and 120),
  body       text not null check (length(btrim(body)) between 2 and 5000),
  audience   text not null check (audience in ('active', 'all')),
  emailed    boolean not null default false,
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.shop_message_recipients (
  message_id uuid not null references public.shop_messages (id) on delete cascade,
  shop_id    uuid not null references public.shops (id) on delete cascade,
  read_at    timestamptz,
  primary key (message_id, shop_id)
);
create index shop_message_recipients_shop_idx on public.shop_message_recipients (shop_id, read_at);

create table public.shop_message_replies (
  id          uuid primary key default gen_random_uuid(),
  message_id  uuid not null references public.shop_messages (id) on delete cascade,
  shop_id     uuid not null references public.shops (id) on delete cascade,
  from_admin  boolean not null,
  body        text not null check (length(btrim(body)) between 1 and 2000),
  user_id     uuid references public.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  admin_read_at timestamptz,   -- shop replies: when the admin saw it
  shop_read_at  timestamptz    -- admin answers: when the shop saw it
);
create index shop_message_replies_thread_idx on public.shop_message_replies (message_id, shop_id, created_at);

alter table public.shop_messages enable row level security;
alter table public.shop_message_recipients enable row level security;
alter table public.shop_message_replies enable row level security;
grant select on public.shop_messages, public.shop_message_recipients, public.shop_message_replies to app_authenticated;
grant all on public.shop_messages, public.shop_message_recipients, public.shop_message_replies to app_service;

create policy shop_messages_read on public.shop_messages for select to app_authenticated
  using ((select private.is_admin())
         or exists (select 1 from public.shop_message_recipients r
                     where r.message_id = shop_messages.id and private.is_shop_member(r.shop_id)));
create policy shop_message_recipients_read on public.shop_message_recipients for select to app_authenticated
  using (private.is_shop_member(shop_id) or (select private.is_admin()));
create policy shop_message_replies_read on public.shop_message_replies for select to app_authenticated
  using (private.is_shop_member(shop_id) or (select private.is_admin()));
create policy shop_messages_service on public.shop_messages for all to app_service using (true) with check (true);
create policy shop_message_recipients_service on public.shop_message_recipients for all to app_service using (true) with check (true);
create policy shop_message_replies_service on public.shop_message_replies for all to app_service using (true) with check (true);

/** Admin: send a message to live shops ('active') or every shop including those awaiting review ('all'). */
create function public.admin_send_shop_message(p_kind text, p_title text, p_body text, p_audience text, p_emailed boolean)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_n  integer;
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  insert into public.shop_messages (kind, title, body, audience, emailed, created_by)
  values (p_kind, btrim(p_title), btrim(p_body), p_audience, p_emailed, private.current_user_id())
  returning id into v_id;
  insert into public.shop_message_recipients (message_id, shop_id)
  select v_id, s.id from public.shops s
   where s.status = 'active' or (p_audience = 'all' and s.status = 'pending');
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'There are no shops to send this to.' using errcode = 'P0001';
  end if;
  insert into public.shop_notifications (shop_id, kind, title, link)
  select r.shop_id, 'announcement', 'Message from Squeeze-In: ' || btrim(p_title), '/shop/messages#m-' || v_id
    from public.shop_message_recipients r where r.message_id = v_id;
  return v_id;
end;
$$;

create function public.admin_delete_shop_message(p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  delete from public.shop_messages where id = p_id;
  delete from public.shop_notifications where kind = 'announcement' and link = '/shop/messages#m-' || p_id;
end;
$$;

/** Shop: mark every message (and admin answer) delivered to this shop as read. */
create function public.mark_shop_messages_read(p_shop_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_shop_member(p_shop_id) then
    raise exception 'shop not found' using errcode = 'P0002';
  end if;
  update public.shop_message_recipients set read_at = now() where shop_id = p_shop_id and read_at is null;
  update public.shop_message_replies set shop_read_at = now() where shop_id = p_shop_id and from_admin and shop_read_at is null;
end;
$$;

/** Shop: reply to a message it received. */
create function public.reply_to_shop_message(p_message_id uuid, p_shop_id uuid, p_body text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not private.is_shop_member(p_shop_id)
     or not exists (select 1 from public.shop_message_recipients where message_id = p_message_id and shop_id = p_shop_id) then
    raise exception 'message not found' using errcode = 'P0002';
  end if;
  insert into public.shop_message_replies (message_id, shop_id, from_admin, body, user_id)
  values (p_message_id, p_shop_id, false, btrim(p_body), private.current_user_id())
  returning id into v_id;
  return v_id;
end;
$$;

/** Admin: answer one shop's reply (only that shop sees it). */
create function public.admin_answer_shop(p_message_id uuid, p_shop_id uuid, p_body text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_title text;
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  select title into v_title from public.shop_messages where id = p_message_id;
  if not exists (select 1 from public.shop_message_recipients where message_id = p_message_id and shop_id = p_shop_id) then
    raise exception 'message not found' using errcode = 'P0002';
  end if;
  insert into public.shop_message_replies (message_id, shop_id, from_admin, body, user_id)
  values (p_message_id, p_shop_id, true, btrim(p_body), private.current_user_id())
  returning id into v_id;
  update public.shop_message_replies set admin_read_at = now()
   where message_id = p_message_id and shop_id = p_shop_id and not from_admin and admin_read_at is null;
  insert into public.shop_notifications (shop_id, kind, title, link)
  values (p_shop_id, 'announcement', 'Squeeze-In answered you: ' || v_title, '/shop/messages#m-' || p_message_id);
  return v_id;
end;
$$;

/** Admin: mark shop replies to a message as seen. */
create function public.admin_mark_replies_read(p_message_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  update public.shop_message_replies set admin_read_at = now()
   where message_id = p_message_id and not from_admin and admin_read_at is null;
end;
$$;

revoke all on function public.admin_send_shop_message(text, text, text, text, boolean), public.admin_delete_shop_message(uuid),
  public.mark_shop_messages_read(uuid), public.reply_to_shop_message(uuid, uuid, text), public.admin_answer_shop(uuid, uuid, text),
  public.admin_mark_replies_read(uuid) from public, app_anon, app_authenticated;
grant execute on function public.admin_send_shop_message(text, text, text, text, boolean), public.admin_delete_shop_message(uuid),
  public.mark_shop_messages_read(uuid), public.reply_to_shop_message(uuid, uuid, text), public.admin_answer_shop(uuid, uuid, text),
  public.admin_mark_replies_read(uuid) to app_authenticated;

alter table public.shop_notifications drop constraint shop_notifications_kind_check;
alter table public.shop_notifications add constraint shop_notifications_kind_check
  check (kind in ('request', 'cancelled', 'answered', 'driver_text', 'suggested', 'expired', 'featured', 'auto_completed',
                  'billing', 'announcement'));

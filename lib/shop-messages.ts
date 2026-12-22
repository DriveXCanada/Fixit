import 'server-only';
import { withRole } from '@/lib/db';

export type MessageKind = 'update' | 'question' | 'feature';
export const KIND_LABEL: Record<MessageKind, string> = { update: '📢 Update', question: '❓ Question', feature: '✨ New feature' };

export type ShopMessage = { id: string; kind: MessageKind; title: string; body: string; created_at: Date; read_at: Date | null };
export type Reply = { id: string; message_id: string; shop_id: string; from_admin: boolean; body: string; created_at: Date;
  admin_read_at: Date | null; shop_read_at: Date | null };

/** Messages this shop received, newest first, with its private reply thread. */
export async function messagesForShop(userId: string, shopId: string) {
  return withRole('app_authenticated', userId, async (db) => {
    const { rows: messages } = await db.query<ShopMessage>(
      `select m.id, m.kind, m.title, m.body, m.created_at, r.read_at
         from public.shop_message_recipients r join public.shop_messages m on m.id = r.message_id
        where r.shop_id = $1 order by m.created_at desc limit 100`, [shopId]);
    const { rows: replies } = await db.query<Reply>(
      'select * from public.shop_message_replies where shop_id = $1 order by created_at', [shopId]);
    return { messages, replies };
  });
}

/** Unread messages plus unread answers from Squeeze-In, for the nav badge. */
export async function unreadMessageCount(userId: string, shopId: string): Promise<number> {
  return withRole('app_authenticated', userId, async (db) =>
    (await db.query<{ n: number }>(
      `select ((select count(*) from public.shop_message_recipients where shop_id = $1 and read_at is null)
             + (select count(*) from public.shop_message_replies where shop_id = $1 and from_admin and shop_read_at is null))::int as n`,
      [shopId])).rows[0].n);
}

export type AdminMessage = {
  id: string; kind: MessageKind; title: string; body: string; audience: 'active' | 'all'; emailed: boolean; created_at: Date;
  recipients: number; read: number; unread_replies: number;
};

export async function adminMessages(adminId: string) {
  return withRole('app_authenticated', adminId, async (db) => {
    const { rows: messages } = await db.query<AdminMessage>(
      `select m.*,
              (select count(*)::int from public.shop_message_recipients r where r.message_id = m.id) as recipients,
              (select count(*)::int from public.shop_message_recipients r where r.message_id = m.id and r.read_at is not null) as read,
              (select count(*)::int from public.shop_message_replies x where x.message_id = m.id and not x.from_admin and x.admin_read_at is null) as unread_replies
         from public.shop_messages m order by m.created_at desc limit 100`);
    const { rows: replies } = await db.query<Reply & { shop_name: string }>(
      `select x.*, s.name as shop_name from public.shop_message_replies x join public.shops s on s.id = x.shop_id
        order by x.created_at`);
    const { rows: unreadBy } = await db.query<{ message_id: string; shop_name: string }>(
      `select r.message_id, s.name as shop_name from public.shop_message_recipients r join public.shops s on s.id = r.shop_id
        where r.read_at is null order by s.name`);
    return { messages, replies, unreadBy };
  });
}

export async function adminUnreadReplies(adminId: string): Promise<number> {
  return withRole('app_authenticated', adminId, async (db) =>
    (await db.query<{ n: number }>('select count(*)::int as n from public.shop_message_replies where not from_admin and admin_read_at is null')).rows[0].n);
}

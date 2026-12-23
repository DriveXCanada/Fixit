import { ActionForm } from '@/components/action-form';
import { getPortalContext } from '@/lib/shop';
import { KIND_LABEL, messagesForShop } from '@/lib/shop-messages';
import { withRole } from '@/lib/db';
import { formatDateTime } from '@/lib/time';
import { replyToMessage } from '../../actions';

export const metadata = { title: 'Messages from Squeeze-In · Squeeze-In' };
export const dynamic = 'force-dynamic';

export default async function ShopMessagesPage() {
  const { user, shop } = await getPortalContext();
  if (!shop) return null;
  const { messages, replies } = await messagesForShop(user.id, shop.id);
  // Opening the page counts as reading everything on it (the "New" labels show this once).
  if (messages.some((m) => !m.read_at) || replies.some((r) => r.from_admin && !r.shop_read_at)) {
    await withRole('app_authenticated', user.id, (db) => db.query('select public.mark_shop_messages_read($1)', [shop.id]));
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Messages from Squeeze-In</h1>
        <p className="mt-1 text-sm text-slate-600">
          Updates, questions and new features from the Squeeze-In team. Reply to any message; only Squeeze-In sees your reply.
        </p>
      </div>
      {messages.length === 0 && <p className="card text-sm text-slate-600">No messages yet.</p>}
      {messages.map((m) => {
        const thread = replies.filter((r) => r.message_id === m.id);
        const newAnswer = thread.some((r) => r.from_admin && !r.shop_read_at);
        return (
          <article key={m.id} id={`m-${m.id}`} className={`card scroll-mt-24 space-y-3 ${!m.read_at || newAnswer ? 'border-brand ring-2 ring-brand/20' : ''}`}>
            <header className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-brand-dark">{KIND_LABEL[m.kind]}</span>
              <span className="flex items-center gap-2 text-xs text-slate-500">
                {(!m.read_at || newAnswer) && <span className="rounded-full bg-brand px-2 py-0.5 font-bold text-ink">New</span>}
                {formatDateTime(m.created_at, shop.time_zone)}
              </span>
            </header>
            <h2 className="text-xl font-semibold">{m.title}</h2>
            <p className="whitespace-pre-line text-slate-800">{m.body}</p>
            {thread.length > 0 && (
              <ul className="space-y-2 border-t border-slate-200 pt-3">
                {thread.map((r) => (
                  <li key={r.id} className={`rounded-lg px-3 py-2 text-sm ${r.from_admin ? 'bg-brand-tint' : 'ml-6 bg-slate-100'}`}>
                    <p className="text-xs font-semibold text-slate-500">{r.from_admin ? 'Squeeze-In' : 'You'} · {formatDateTime(r.created_at, shop.time_zone)}</p>
                    <p className="whitespace-pre-line">{r.body}</p>
                  </li>
                ))}
              </ul>
            )}
            <details open={m.kind === 'question' && !thread.some((r) => !r.from_admin)}>
              <summary className="cursor-pointer text-sm font-medium underline">{m.kind === 'question' ? 'Answer this question' : 'Reply to Squeeze-In'}</summary>
              <ActionForm action={replyToMessage.bind(null, m.id)} submitLabel="Send reply" pendingLabel="Sending…" resetOnSuccess className="mt-2 space-y-2">
                <textarea className="input" name="body" rows={3} maxLength={2000} required aria-label="Your reply" />
              </ActionForm>
            </details>
          </article>
        );
      })}
    </div>
  );
}

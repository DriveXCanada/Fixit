import { ActionForm } from '@/components/action-form';
import { requireAdmin } from '@/lib/admin';
import { withRole } from '@/lib/db';
import { adminMessages, KIND_LABEL } from '@/lib/shop-messages';
import { formatDateTime } from '@/lib/time';
import { answerShop, deleteShopMessage, markRepliesRead, sendShopMessage } from '../actions';

export const metadata = { title: 'Message shops · Squeeze-In admin' };
export const dynamic = 'force-dynamic';

export default async function AdminShopMessages({ searchParams }: { searchParams: Promise<{ sent?: string }> }) {
  const admin = await requireAdmin();
  const { sent } = await searchParams;
  const [{ messages, replies, unreadBy }, counts] = await Promise.all([
    adminMessages(admin.id),
    withRole('app_authenticated', admin.id, async (db) =>
      (await db.query<{ active: number; pending: number }>(
        `select count(*) filter (where status = 'active')::int as active, count(*) filter (where status = 'pending')::int as pending
           from public.shops`)).rows[0]),
  ]);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl">Message shops</h1>
        <p className="mt-1 text-sm text-slate-600">
          Send an update, a question or news about a new feature. Each shop gets it in its portal (Messages, the 🔔 bell and a
          banner on its Overview), and can reply. Replies are private between you and that shop.
        </p>
      </div>
      {sent && <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-green-900">Sent. It&apos;s in every shop&apos;s portal now.</p>}

      <section className="card space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">New message</h2>
        <ActionForm action={sendShopMessage} submitLabel="Send to shops" pendingLabel="Sending…" className="space-y-3">
          <fieldset className="flex flex-wrap gap-2">
            {(['update', 'question', 'feature'] as const).map((k, i) => (
              <label key={k} className="flex cursor-pointer items-center gap-2 rounded-lg border-2 border-slate-300 px-3 py-2 text-sm font-medium has-[:checked]:border-brand has-[:checked]:bg-brand-tint">
                <input type="radio" name="kind" value={k} defaultChecked={i === 0} className="h-4 w-4" /> {KIND_LABEL[k]}
              </label>
            ))}
          </fieldset>
          <label className="block"><span className="label">Title</span>
            <input className="input" name="title" maxLength={120} required placeholder="e.g. New: drop-off days" /></label>
          <label className="block"><span className="label">Message</span>
            <textarea className="input" name="body" rows={6} maxLength={5000} required
                      placeholder="What do you want shops to know? For a question, they can answer right under it." /></label>
          <div className="grid gap-2 text-sm sm:grid-cols-2">
            <label className="flex items-start gap-2">
              <input type="radio" name="audience" value="active" defaultChecked className="mt-1 h-4 w-4" />
              <span><strong>Live shops</strong> ({counts.active})</span>
            </label>
            <label className="flex items-start gap-2">
              <input type="radio" name="audience" value="all" className="mt-1 h-4 w-4" />
              <span><strong>Live shops and shops awaiting review</strong> ({counts.active + counts.pending})</span>
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="email" className="h-4 w-4" /> Also email it to each shop&apos;s billing email
          </label>
        </ActionForm>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl uppercase tracking-wide">Sent</h2>
        {messages.length === 0 && <p className="text-sm text-slate-500">Nothing sent yet.</p>}
        {messages.map((m) => {
          const thread = replies.filter((r) => r.message_id === m.id);
          const shops = [...new Map(thread.map((r) => [r.shop_id, r.shop_name])).entries()];
          const notRead = unreadBy.filter((u) => u.message_id === m.id).map((u) => u.shop_name);
          return (
            <article key={m.id} id={`m-${m.id}`} className={`card scroll-mt-24 space-y-3 ${m.unread_replies ? 'border-brand' : ''}`}>
              <header className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-semibold text-brand-dark">{KIND_LABEL[m.kind]}</span>
                <span className="text-slate-500">
                  {formatDateTime(m.created_at)} · {m.audience === 'all' ? 'live + awaiting review' : 'live shops'}{m.emailed ? ' · also emailed' : ''}
                </span>
              </header>
              <h3 className="text-lg font-semibold">{m.title}</h3>
              <p className="whitespace-pre-line text-sm text-slate-800">{m.body}</p>
              <p className="text-sm">
                <strong>Read by {m.read} of {m.recipients}</strong>
                {notRead.length > 0 && <span className="text-slate-500"> · not yet: {notRead.join(', ')}</span>}
              </p>
              {shops.length > 0 && (
                <div className="space-y-3 border-t border-slate-200 pt-3">
                  <p className="text-sm font-semibold">
                    Replies from {shops.length} shop{shops.length === 1 ? '' : 's'}
                    {m.unread_replies > 0 && <span className="ml-2 rounded-full bg-brand px-2 py-0.5 text-xs font-bold text-ink">{m.unread_replies} new</span>}
                  </p>
                  {shops.map(([shopId, name]) => (
                    <div key={shopId} className="space-y-2 rounded-lg border border-slate-200 p-3">
                      <p className="text-sm font-semibold">{name}</p>
                      <ul className="space-y-1.5">
                        {thread.filter((r) => r.shop_id === shopId).map((r) => (
                          <li key={r.id} className={`rounded-md px-3 py-2 text-sm ${r.from_admin ? 'ml-6 bg-brand-tint' : 'bg-slate-100'}`}>
                            <p className="text-xs font-semibold text-slate-500">
                              {r.from_admin ? 'You' : name} · {formatDateTime(r.created_at)}
                              {!r.from_admin && !r.admin_read_at && <span className="ml-1 text-brand-dark">· new</span>}
                            </p>
                            <p className="whitespace-pre-line">{r.body}</p>
                          </li>
                        ))}
                      </ul>
                      <ActionForm action={answerShop.bind(null, m.id, shopId)} submitLabel={`Answer ${name}`} pendingLabel="Sending…" resetOnSuccess className="space-y-2">
                        <textarea className="input" name="body" rows={2} maxLength={2000} required aria-label={`Answer to ${name}`} />
                      </ActionForm>
                    </div>
                  ))}
                  {m.unread_replies > 0 && (
                    <ActionForm action={markRepliesRead.bind(null, m.id)} submitLabel="Mark replies as seen" variant="secondary" pendingLabel="…" className="" />
                  )}
                </div>
              )}
              <details className="text-sm">
                <summary className="cursor-pointer text-slate-500 underline">Delete</summary>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span>Removes it (and its replies) from every shop&apos;s portal.</span>
                  <ActionForm action={deleteShopMessage.bind(null, m.id)} submitLabel="Delete message" variant="danger" pendingLabel="…" className="" />
                </div>
              </details>
            </article>
          );
        })}
      </section>
    </div>
  );
}

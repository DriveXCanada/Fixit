export type ActionResult = { error?: string; message?: string };

type PgError = { code?: string; constraint?: string };

/** Turns a database error into a message a shop user can act on. */
export function dbErrorMessage(err: unknown): string {
  const e = err as PgError;
  if (e?.code === '23505') return 'That already exists.';
  if (e?.code === '23514') return 'Some values are out of range. Please check the form.';
  if (e?.code === '23503') return 'That item is still in use.';
  console.error(err);
  return 'Something went wrong. Please try again.';
}

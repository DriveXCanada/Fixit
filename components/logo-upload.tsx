import { ActionForm } from '@/components/action-form';
import type { ActionResult } from '@/lib/action-result';
import { logoUrl } from '@/lib/logo-url';

/** Logo preview with upload / remove, for the shop profile and the admin shops page. */
export function LogoUpload({ shopId, updatedAt, upload, remove, name, disabled = false }: {
  shopId: string; updatedAt: Date | null; name: string; disabled?: boolean;
  upload: (form: FormData) => Promise<ActionResult>; remove: () => Promise<ActionResult>;
}) {
  const url = logoUrl(shopId, updatedAt);
  return (
    <div className="flex flex-wrap items-start gap-4">
      <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white">
        {url
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={url} alt={`${name} logo`} className="h-full w-full object-contain p-1" />
          : <span className="px-2 text-center text-xs text-slate-400">No logo yet</span>}
      </div>
      {!disabled && (
        <div className="min-w-0 flex-1 space-y-2">
          <ActionForm action={upload} submitLabel={url ? 'Replace logo' : 'Upload logo'} pendingLabel="Uploading…" resetOnSuccess className="space-y-2">
            <input className="input" type="file" name="logo" accept="image/png,image/jpeg,image/webp" required aria-label="Logo image" />
            <p className="hint">PNG, JPEG or WebP. A square logo on a white or transparent background looks best.</p>
          </ActionForm>
          {url && <ActionForm action={remove} submitLabel="Remove logo" variant="secondary" pendingLabel="…" className="space-y-1" />}
        </div>
      )}
    </div>
  );
}

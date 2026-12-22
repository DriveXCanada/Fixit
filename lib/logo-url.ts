/** Cache-busted URL of a shop's logo, or null when it has none. */
export function logoUrl(shopId: string, updatedAt: Date | string | null | undefined): string | null {
  return updatedAt ? `/api/logo/${shopId}?v=${new Date(updatedAt).getTime()}` : null;
}

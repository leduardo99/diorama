/**
 * The target glob of a recorded override (`overrides[].target` of the style lock): `*` is one path segment, `**` any run of
 * characters, `?` one character. It lives here, not in a render backend, so the check runner and every backend read a target alike.
 */

/** Whether a pattern of an override's `target` names the asset: `*` is any run of characters but a slash, `**` any run at all, `?` one character. */
export function targetMatches(pattern: string, id: string): boolean {
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*|\*|\?/g, (wild) => (wild === '**' ? '.*' : wild === '*' ? '[^/]*' : '[^/]'));
  return new RegExp(`^${source}$`).test(id);
}

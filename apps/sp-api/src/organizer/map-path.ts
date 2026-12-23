import { trimTrailingSeparators } from '../path-separators';

/** Stash's path for a file, as Whisparr sees it (e.g. /data → /mnt/user/media). */
export function mapPath(
  path: string,
  from: string | null | undefined,
  to: string | null | undefined,
): string {
  const rawSource = (from ?? '').trim();
  const source = trimTrailingSeparators(rawSource);
  const target = trimTrailingSeparators((to ?? '').trim());
  // "/" as the source: every absolute path is under it.
  const fromRoot = !source && /^[\\/]+$/.test(rawSource);
  if (fromRoot) {
    if (!/^[\\/]/.test(path)) {
      return path;
    }
  } else if (
    !source ||
    !(
      path === source ||
      path.startsWith(`${source}/`) ||
      path.startsWith(`${source}\\`)
    )
  ) {
    return path;
  }
  const rest = fromRoot ? path : path.slice(source.length);
  const separator = target.includes('\\') && !target.includes('/') ? '\\' : '/';
  return `${target}${rest.replace(/[\\/]/g, separator)}`;
}

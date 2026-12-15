// Resolves a user-supplied `next` parameter to a path on our own origin. Checking only
// for a leading slash lets `//evil.com` or `/\evil.com` through, because the URL parser
// reads them as another host; resolving against the origin and comparing catches every form.
export const getSafeRedirectPath = (next: string | null, origin: string, fallback: string): string => {
  if (!next?.startsWith('/')) return fallback

  const target = new URL(next, origin)
  if (target.origin !== origin) return fallback

  return `${target.pathname}${target.search}${target.hash}`
}

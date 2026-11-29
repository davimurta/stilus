/** Domain as typed in the admin form, without scheme, path or trailing dot. */
export function normalizeDomain(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/\.$/, "");
}

/** The route `stilus init` generates on every site. */
export function defaultRevalidateUrl(domain: string): string {
  return `https://${normalizeDomain(domain)}/api/stilus/revalidate`;
}

/** The block to paste in the site's .env.local and on its host. */
export function siteEnvBlock(input: {
  siteId: string;
  apiUrl: string;
  apiKey?: string;
  revalidateSecret?: string;
}): string {
  const lines = [`STILUS_SITE_ID=${input.siteId}`, `STILUS_API_URL=${input.apiUrl}`];
  if (input.apiKey) lines.push(`STILUS_SITE_KEY=${input.apiKey}`);
  if (input.revalidateSecret) lines.push(`STILUS_REVALIDATE_SECRET=${input.revalidateSecret}`);
  return lines.join("\n");
}

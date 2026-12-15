/** The customer-facing Shopify number, with or without the leading #. */
export function parseOrderNumber(input: string): string | null {
  return /^#?(\d{1,16})$/.exec(input.trim())?.[1] ?? null;
}

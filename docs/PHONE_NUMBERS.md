# Serbian and Bosnian phone numbers

The shared `lib/phone.ts` normalizer accepts Serbian (`381`) and Bosnian (`387`)
phone numbers. Order lookup normalizes both the supplied phone and the order's
phone fields before comparing them. Ticket validation uses the same normalizer
and stores the customer's original formatted number with its country code intact.

Supported Bosnian examples:

- `+387 60 12 34 567`
- `00387601234567`
- `387601234567`
- `+387 61 234 567`
- `+387 33 123 456`

Bosnian numbers require eight or nine national digits after `387`, without the
domestic trunk zero. Formatting spaces, parentheses, slashes and hyphens are
ignored. Existing Serbian international and local formats retain their behavior.
Numbers without an explicit country code still default to Serbia because the
two countries' domestic formats overlap. Bosnian callers should include `+387`
or `00387`; Serbian and Bosnian numbers with the same national digits remain
different numbers.

## Phone search on /zahtev and /status

1. Apply [0009_order_phone_index.sql](../supabase/migrations/0009_order_phone_index.sql)
   in the existing Supabase database. Only the server service role may read or update
   the two tables. The app needs its existing Shopify credentials and access to the
   order and shipping phone fields.
2. Shopify normally exposes 60 days with `read_orders`. For older orders, obtain
   [Shopify approval for all orders](https://shopify.dev/docs/api/usage/access-scopes#orders-permissions),
   add `read_all_orders` alongside `read_orders` in the app configuration, release it,
   set `SHOPIFY_READ_ALL_ORDERS=true` on the server and reconnect OAuth in
   `/admin/shopify`. The setting makes the additional permission mandatory for OAuth.
   Leave it unset until approved.
3. Deploy the application. On `/admin/shopify` select **Pripremi pretragu** for
   the primary shop. Leave the page open until it reports completion. Run this
   again after credential rotation or a change in order access. Interrupted
   imports can resume from the last saved batch.
4. Test both forms with two recent orders sharing a phone and a third with a
   different phone. Check newest first, thumbnail fallback, selection, back
   navigation, and blank saved contact fields. Demo mode uses three synthetic
   orders for any valid number and requires no live services.

The API accepts `POST /api/orders/search` with a JSON body such as
`{"phone":"064 123 4567"}`. A separate Shopify theme using the app proxy can
call `POST /apps/zamene/orders/search` with the same body. This repository
contains the Next.js forms. A separately maintained theme needs its own UI
integration. The response contains `orders` with `orderNumber`, `createdAt` and
`items` (title, variantTitle, quantity, imageUrl). An empty list means no match.
HTTP 202 means the initial index is still being prepared. Selecting an order
uses the existing order number and phone lookup or the order status route.

The [Shopify orders query](https://shopify.dev/docs/api/admin-graphql/2026-10/queries/orders)
has no dedicated shipping phone filter. The server pages through orders by
`UPDATED_AT` and refreshes the index on each search. It stores Shopify order IDs,
update times and shop-specific HMACs for normalized phone numbers. A separate
checkpoint tracks progress. Each candidate is rechecked against live order data
before any items are shown. Deleted orders or old phone associations cannot
authorize a match. If a shop is disconnected permanently, remove its rows from
both tables as part of data cleanup.

Anyone who knows the phone number can see the matching order dates, numbers,
and items. There is no SMS challenge. The API limits phone searches per IP
per server instance, returns private, non-cacheable responses, and omits saved
contact fields even on direct order lookup. Customers enter contact and pickup
details when submitting a request. Public shipment results omit carrier tracking
codes and recipient fields. Only known event labels are displayed. Free-text
courier notes are replaced by a generic update with the original time.

Run `npm run test:phone` for isolated normalization, index, privacy, selection
and ticket submission tests. These tests use simulated Shopify and Supabase data.

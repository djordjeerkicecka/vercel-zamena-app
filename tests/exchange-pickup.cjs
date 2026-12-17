const test = require('node:test');
const assert = require('node:assert/strict');
const { NextRequest } = require('next/server');
const { createClient } = require('@supabase/supabase-js');
const load = require('./helpers/load.cjs');

const original = {
  lineItemId: 'line-1', productId: 'product', variantId: 'variant-S', productTitle: 'Majica',
  sku: 'MODEL-S', quantity: 2, price: '1000', originalSize: 36,
  exchangeProductId: 'product', exchangeVariantId: 'variant-M', exchangeSku: 'MODEL-M', exchangeSize: 38,
};
const payload = {
  type: 'ZAMENA', orderId: 'shopify-order', orderNumber: '3012', orderPhone: '0641234567',
  customerName: 'Test Kupac', email: 'test@example.test', phone: '0651234567',
  shippingAddress: { address1: 'Test ulica 15', city: 'Beograd', zip: '11000', country: 'Serbia' },
  items: [original], imagePaths: ['draft/receipt.jpg', 'draft/item.jpg'],
};
function request(data) {
  return new NextRequest('https://example.test/api/tickets', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
  });
}

// Exercise the Supabase client and the real SP request builder without network access.
function fixture(options = {}) {
  const rows = { tickets: [], ticket_items: [], ticket_shipments: [], ticket_images: [], ticket_notes: [] };
  const lookups = [], bookings = [];
  let counter = 0;
  const db = createClient('https://db.test', 'test', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(input);
      const table = url.pathname.split('/').at(-1);
      const match = row => [...url.searchParams].every(([key, clause]) =>
        !clause.startsWith('eq.') || row[key] === clause.slice(3));
      const records = rows[table].filter(match);
      const body = init.body && JSON.parse(init.body);
      const conflict = () => Response.json({ code: '23505' }, { status: 409 });
      if (init.method === 'POST') {
        const batch = Array.isArray(body) ? body : [body];
        if (batch.some(r => rows[table].some(s => s.id === r.id ||
          (table === 'ticket_shipments' && s.custom_number === r.custom_number)))) return conflict();
        for (const r of batch) {
          r.id ??= 'id-' + (++counter);
          if (table === 'tickets') Object.assign(r, { ticket_number: 'TZ-' + String(counter).padStart(5, '0'), status: 'novo' });
          rows[table].push(r);
        }
        return Response.json(batch[0], { status: 201 });
      }
      if (init.method === 'PATCH') {
        if (options.failLink && table === 'ticket_shipments') return Response.json({ code: 'fail' }, { status: 500 });
        for (const row of records) Object.assign(row, body);
        return Response.json(records[0] || {});
      }
      if (init.method === 'DELETE') {
        rows[table] = rows[table].filter(r => !match(r));
        return new Response(null, { status: 204 });
      }
      if (table === 'tickets') {
        const tickets = records.slice().reverse().map(t => ({
          ...t, ticket_items: rows.ticket_items.filter(r => r.ticket_id === t.id),
          ticket_images: rows.ticket_images.filter(r => r.ticket_id === t.id),
          ticket_shipments: rows.ticket_shipments.filter(r => r.ticket_id === t.id),
        }));
        return Response.json(url.searchParams.has('id') ? tickets[0] : tickets);
      }
      return Response.json(records);
    } },
  });
  const sp = load('lib/slanjepaketa.ts', {}, {
    process: { env: { SLANJEPAKETA_BASE_URL: 'https://courier.test', SLANJEPAKETA_TOKEN: 'test' } },
    fetch: async (url, init) => {
      bookings.push({ url, body: JSON.parse(init.body), items: rows.ticket_items.length, images: rows.ticket_images.length });
      if (options.fail) return Response.json({ titles: ['internal detail'] }, { status: 400 });
      return Response.json({ _id: 'sp-order', number: 42, courier_details: { status: options.status || 'PROCESSING' } });
    },
  });
  const exchange = load('lib/exchangeSubmission.ts', {
    '@/lib/orderNumber': load('lib/orderNumber.ts'), '@/lib/rateLimiter': load('lib/rateLimiter.ts'),
    '@/lib/shopify/orders': { findOrderByNumberAndPhone: async (number, phone) => {
      lookups.push({ number, phone });
      if (number !== '3012' || phone !== payload.orderPhone) return null;
      return { ...payload, lineItems: options.lines ?? [original] };
    } },
  });
  const mocks = {
    '@/lib/demo': { isDemoMode: () => !!options.demo, getMockTicketNumber: () => 'demo' },
    '@/lib/supabase/server': { createSupabaseServiceRoleClient: () => db },
    '@/lib/ticketPickup': load('lib/ticketPickup.ts', { '@/lib/slanjepaketa': sp }),
    '@/lib/slanjepaketa': sp, '@/lib/supabase/requireUser': {
      getAuthenticatedAdmin: async () => options.admin ? { email: 'admin@test' } : null,
    },
  };
  const submitRoute = load('app/api/tickets/route.ts', {
    ...mocks, '@/lib/exchangeSubmission': exchange, '@/lib/phone': load('lib/phone.ts'),
    '@/lib/bankAccount': load('lib/bankAccount.ts'), '@/lib/constants': load('lib/constants.ts'),
  });
  const adminRoute = load('app/api/admin/tickets/[id]/pickup/route.ts', mocks);
  return {
    rows, lookups, bookings,
    submit: (overrides = {}) => submitRoute.POST(request({ ...payload, ...overrides })),
    admin: (body = {}) => adminRoute.POST(request(body), { params: { id: rows.tickets[0]?.id } }),
  };
}

test('new exchange books the return once, using the original SKU, verified phone and editable contact', async () => {
  const { submit, rows, bookings, lookups, admin } = fixture();
  const result = await submit();
  assert.equal(result.status, 201);
  assert.deepEqual(await result.json(), { ticketNumber: 'TZ-00001', pickupScheduled: true });
  assert.deepEqual(lookups, [{ number: '3012', phone: payload.orderPhone }]);
  assert.deepEqual(bookings, [{
    url: 'https://courier.test/product-orders', items: 1, images: 2, body: {
      package_type: 'PICK_UP_PACKAGE', custom_number: 'TZ-00001-P',
      products: [{ code: 'MODEL-S', quantity: 2, selling_price: 0 }],
      customer: { name: 'Test Kupac', city: 'Beograd', postal_code: '11000', phone: payload.phone,
        address: 'Test ulica', address_number: '15', country: 'Srbija' },
      courier_details: { type: 'DEXPRESS', pay: 'SENDER' },
    },
  }]);
  assert.equal(rows.tickets[0].status, 'odobreno');
  assert.equal(rows.ticket_shipments[0].kind, 'PREUZIMANJE');
  assert.equal(rows.ticket_shipments[0].sp_order_id, 'sp-order');
  assert.equal(rows.ticket_shipments[0].sp_number, 42);
  assert.match(rows.ticket_notes[0].note, /Automatski.*42/);
  assert.equal((await admin()).status, 401);
  assert.deepEqual(await (await submit()).json(), { ticketNumber: 'TZ-00001', pickupScheduled: true });
  assert.equal((await submit({ imagePaths: ['new/a', 'new/b'] })).status, 409);
  assert.equal(bookings.length, 1);
  assert.equal(rows.tickets.length, 1);
});

test('concurrent requests for the same order line produce only one pickup', async () => {
  const { submit, rows, bookings } = fixture();
  const responses = await Promise.all([submit(), submit()]);
  assert.ok(responses.some(r => r.status === 201));
  assert.equal(rows.tickets.length, 1);
  assert.equal(rows.ticket_items.length, 1);
  assert.equal(bookings.length, 1);
  rows.tickets[0].status = 'arhivirano';
  assert.equal((await submit()).status, 409);
  assert.equal((await submit({ imagePaths: ['other/a', 'other/b'] })).status, 201);
  assert.equal(bookings.length, 2);
});

test('invalid order, phone, quantities, items, SKU and address never reach the courier', async () => {
  for (const overrides of [
    { orderId: 'other' }, { orderPhone: '0641112222' }, { items: [{ ...original, sku: 'wrong' }] },
    { items: [original, original] }, { items: [{ ...original, quantity: 3 }] },
    { items: [{ ...original, lineItemId: 'other' }] }, { shippingAddress: { address1: 'Test' } },
  ]) {
    const { submit, rows, bookings } = fixture();
    assert.equal((await submit(overrides)).status, 400);
    assert.equal(rows.tickets.length, 0);
    assert.equal(bookings.length, 0);
  }
});

test('missing SKU prevents partial pickup and leaves a support note', async () => {
  const lines = [original, { ...original, lineItemId: 'other', sku: null }];
  const { submit, rows, bookings } = fixture({ lines });
  assert.equal((await (await submit({ items: lines })).json()).pickupScheduled, false);
  assert.equal(bookings.length, 0);
  assert.match(rows.ticket_notes[0].note, /SKU/);
  assert.equal(rows.tickets[0].status, 'novo');
});

test('courier error keeps a single ticket, with details only in admin and a manual recovery path', async () => {
  const options = { fail: true, admin: true };
  const { submit, rows, bookings, admin } = fixture(options);
  const result = await submit();
  assert.equal(result.status, 201);
  assert.deepEqual(await result.json(), { ticketNumber: 'TZ-00001', pickupScheduled: false });
  assert.equal(rows.tickets[0].status, 'novo');
  assert.match(rows.ticket_notes[0].note, /internal detail/);
  assert.equal(rows.ticket_shipments.length, 0);
  assert.equal((await (await submit()).json()).pickupScheduled, false);
  assert.equal(bookings.length, 1);
  options.fail = false;
  const results = await Promise.all([admin({ street: 'Nova 3' }), admin({ street: 'Nova 3' })]);
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
  assert.equal(bookings.length, 2);
  assert.equal(bookings[1].body.customer.address, 'Nova');
  assert.equal(rows.ticket_notes.at(-1).author_email, 'admin@test');
});

test('unlinked successful SP order blocks a second booking', async () => {
  const { submit, rows, bookings, admin } = fixture({ failLink: true, admin: true });
  assert.equal((await (await submit()).json()).pickupScheduled, false);
  assert.equal(rows.tickets[0].status, 'novo');
  assert.match(rows.ticket_notes[0].note, /42/);
  assert.equal((await admin()).status, 409);
  assert.equal(bookings.length, 1);
});

test('rejected pickup stays unapproved and can be retried with a fresh webhook reference', async () => {
  const options = { admin: true, status: 'REJECTED' };
  const { submit, rows, bookings, admin } = fixture(options);
  assert.equal((await (await submit()).json()).pickupScheduled, false);
  assert.equal(rows.tickets[0].status, 'novo');
  options.status = 'PROCESSING';
  assert.equal((await admin()).status, 201);
  assert.equal(bookings[1].body.custom_number, 'TZ-00001-P-2');
});

test('no automatic courier or order lookup for demo and refund tickets', async () => {
  const demo = fixture({ demo: true });
  assert.deepEqual(await (await demo.submit()).json(), { ticketNumber: 'demo' });
  assert.equal(demo.rows.tickets.length + demo.bookings.length + demo.lookups.length, 0);
  const { submit, rows, bookings, lookups } = fixture();
  const result = await submit({
    type: 'REFUNDACIJA', shippingAddress: null, items: [{ ...original, reason: 'NEUDOBNO' }],
    bankAccount: '123456789123456789', bankAccountOwner: 'Test', goodsReceivedDate: '2026-12-01', refundTermsConfirmed: true,
  });
  assert.equal(result.status, 201);
  assert.equal(rows.tickets[0].status, 'novo');
  assert.equal(bookings.length + lookups.length + rows.ticket_shipments.length, 0);
});

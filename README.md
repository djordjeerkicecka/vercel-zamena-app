# Zamene i tiketi — support aplikacija za Shopify + SlanjePaketa

Aplikacija za obradu zamena i reklamacija u COD Shopify prodavnici:

- **Pretraga po telefonu** na `/zahtev` i `/status` prikazuje porudžbine iz primarne Shopify
  prodavnice od najnovije, sa datumom, brojem i sličicama artikala. Nema SMS potvrde.
  Svako ko zna broj može videti te podatke. Rezultati ne sadrže sačuvano ime, adresu ili mejl.
  [Podešavanje i ograničenja pretrage](docs/PHONE_NUMBERS.md).
- **Status pošiljke** (`/status`) kupac proverava izborom sa liste ili direktno brojem porudžbine,
  npr. `3012` ili `#3012`. Ako postoji zahtev za zamenu, prikazuje se status zamenske pošiljke.
- **Javna forma za kupce** (`/zahtev`) posle izbora sa liste ili unosa broja porudžbine i telefona
  proverava porudžbinu u Shopify-ju. Kupac bira artikle za zamenu ili refundaciju,
  veličine, slike i kontakt. Za novu zamenu aplikacija ponovo proverava porudžbinu i artikle,
  čuva tiket i odmah šalje SlanjePaketa nalog za preuzimanje kod kupca. Kada SlanjePaketa
  prihvati nalog, tiket dobija status `odobreno`. Refundacije ostaju u ručnoj obradi.
- **Admin panel** (`/admin/tiketi`): lista tiketa, statusi, beleške, slike,
  praćenje i ručno zakazivanje preuzimanja. Podrška šalje zamenski artikal nakon što
  povrat stigne u magacin i po potrebi unosi iznos doplate.

Stack: Next.js 14 (App Router) + Supabase (baza, auth, storage) + Vercel.

Za prodavnice kojima pristupate kao saradnik (collaborator), koristite OAuth umesto
client-credentials grant-a. Implementacija i koraci aktivacije su opisani u
[Shopify OAuth vodiču](docs/SHOPIFY_OAUTH.md). Podešavanja su u `.env.oauth.example`.
Aktivacija koristi postojeći Supabase projekat i ne zahteva promene Shopify teme.

## Podešavanje (korak po korak)

### 1. Supabase
1. Napravi projekat na [supabase.com](https://supabase.com) (besplatan tier je dovoljan za početak).
2. U **SQL Editor** pokreni migracije iz `supabase/migrations/` redom:
   `0001_init.sql`, `0002_paketi.sql`, `0003_admin_panel.sql`, `0004_ticket_shipments.sql`.
   Za pretragu po telefonu primeni i [0009_order_phone_index.sql](supabase/migrations/0009_order_phone_index.sql).
3. U **Storage** napravi bucket `ticket-images` (private).
4. U **Authentication -> Users** dodaj naloge za support (email + lozinka).
5. U tabeli `app_settings` postavi svoj mejl kao vlasnika:
   `update app_settings set value = 'tvoj@mejl.com' where key = 'admin_panel_emails';`

### 2. Shopify
1. Koristi aplikaciju iz **Shopify Dev Dashboard** instaliranu na ciljnoj prodavnici.
2. Admin API scopes: `read_orders`, `read_products`; za Shopify app proxy i `write_app_proxy`.
3. Postavi odgovarajući **Client ID** i **Client secret** u serversko okruženje.
4. Za prodavnicu u istoj Shopify organizaciji može se koristiti `client_credentials`.
   Za saradničku prodavnicu prati [OAuth aktivaciju](docs/SHOPIFY_OAUTH.md).
5. Na `/admin/shopify` klikni **Pripremi pretragu** da kupci ne bi čekali prvo učitavanje.
   Shopify podrazumevano dozvoljava pristup poslednjih 60 dana. Za starije porudžbine
   uključi `read_all_orders` prema [uputstvu](docs/PHONE_NUMBERS.md).

### 3. SlanjePaketa
1. Traži API token od SlanjePaketa podrške.
2. Podesi `SLANJEPAKETA_TOKEN` i `SLANJEPAKETA_BASE_URL` na serveru.
3. Za probu koristi `DEMO_MODE=true` ili `node --test tests/exchange-pickup.cjs`.
   U produkciji slanje forme za zamenu može odmah zakazati stvarnog kurira.

Ako preuzimanje nije potvrđeno, tiket ostaje u statusu `novo` sa beleškom za podršku.
Pre ručnog zakazivanja proveri u SlanjePaketa da li nalog sa oznakom tiketa (npr.
`TZ-00001-P`) već postoji. Ako postoji, nemoj slati novi nalog. Ponovljena prijava
istog artikla ne zakazuje novi dolazak dok je prethodni zahtev otvoren.

### 4. Pokretanje
```bash
cp .env.example .env.local   # pa popuni vrednosti
npm install
npm run dev                  # http://localhost:3000
```
Za probu bez ijednog naloga: postavi `DEMO_MODE=true` u `.env.local` — app radi sa
fiktivnim podacima.

### 5. Deploy (Vercel)
1. Push u svoj GitHub repo, importuj u Vercel.
2. Prekopiraj sve promenljive iz `.env.local` u Vercel **Environment Variables**.
3. Kupcima daješ link `https://tvoj-domen/zahtev`, support koristi `/admin/tiketi`.

## Brendiranje

Interfejs prati TENZIA Shopify stranicu `/pages/zamena`: crno-belu paletu,
Helvetica Neue tipografiju, kartice zaobljene 20px i kontrole zaobljene 16px.
Forma za kupce, prijava, potvrda i admin panel koriste isti svetli izgled i
vektorski TENZIA logo iz zaglavlja prodavnice.

Nazivi/boje se menjaju na par mesta: `components/Logo.tsx`, `app/admin/layout.tsx`
(naslov), `tailwind.config.ts` (boje `brand`), `app/layout.tsx` (naslov sajta),
tekstovi u `components/wizard/` po želji.

## Napomene
- Za proveru iz Shopify teme koriste se `GET /status/3012` ili `GET /api/status/3012`.
  Izostavi znak `#` u URL-u ili ga kodiraj kao `%23`. Koristi broj iz potvrde
  porudžbine (`Order.name`). Direktan unos SPF koda više nije podržan.
  Za redovne porudžbine server koristi SPF kod iz Shopify podataka o slanju
  kada je dostupan. Do tada se prikazuje Shopify status obrade porudžbine.
- Poštarina na SP nalozima: pickup ide na pošiljaoca, slanje zamene na kupca —
  podešeno u `lib/slanjepaketa.ts` (`pay: "SENDER"` / `pay: "RECIPIENT"`), promeni
  po svom dogovoru sa kurirom.
- App NIKAD ne piše u Shopify (samo čita porudžbine/proizvode).
- Svi kredencijali žive isključivo u `.env.local` / Vercel env — u kodu ih nema.

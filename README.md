# rappi

A personal price tracker for online shops. You add the shops yourself: any shop whose pages carry standard product data (JSON-LD) can work. Follow a product, see its price history across shops, and get a Telegram message when it drops.

## What it does

- Add a product by name or link, and find it in several shops
- Price history per shop, in CHF and EUR with daily ECB rates
- Alerts: below a target, percentage drop, new low, back in stock
- Telegram bot to search, follow and check prices

The interface is in Italian.

## Built with

React, TypeScript, Vite, Supabase (Postgres, scheduled jobs, Edge Functions), Telegram Bot API.

| Folder | What is in it |
|---|---|
| `web/` | The web app |
| `supabase/functions/pm-check` | Checks prices and sends alerts |
| `supabase/functions/pm-resolve` | Finds a product in the shops |
| `supabase/functions/pm-api` | API for the web app |
| `supabase/functions/pm-telegram` | Telegram bot |
| `supabase/migrations` | Database schema |

## About this repository

This is a public copy of a private project, for reading. Replace `YOUR-PROJECT-REF` with your own Supabase project; secrets live in Supabase Vault, never in the code.

```sh
cd web
cp .env.example .env.local
npm install
npm run dev
```

If you run it, respect each shop's terms and keep the checks infrequent.

Made by [Francesco Pistore](https://franzpisto.com).

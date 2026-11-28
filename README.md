# Supplier management Telegram bot

A foundation for a single-user Telegram bot for an auto-parts business. Its planned behavior is described in [the product specification](docs/PRODUCT_SPEC.md). It is not a Telegram Mini App.

## Stack

Node.js 24 LTS, strict TypeScript, Telegraf, dotenv and npm. SQLite uses Node’s built-in `node:sqlite` module; Google Drive integration will be added with its feature.

## Setup

1. Install and select Node.js 24 LTS, then run `npm install`. If you use [nvm](https://github.com/nvm-sh/nvm), run `nvm install` and `nvm use` in this directory; `.nvmrc` selects Node 24. Verify with `node --version`. Node 22.12 cannot run the TypeScript development entry point directly.
2. Copy `.env.example` to `.env` and fill in `BOT_TOKEN` from BotFather and `ALLOWED_TELEGRAM_USERNAMES` with your Telegram username, with or without `@`. Multiple usernames can be comma-separated, though the product is intended for one user.
3. Set `TIMEZONE` to a valid IANA zone and `LOG_LEVEL` to `debug`, `info`, `warn`, or `error` if the defaults do not suit you. `DATABASE_PATH` selects the SQLite database (default `./data/suppliers.sqlite`); its parent directory is created automatically. Migrations run at startup.
4. Run `npm run dev` and send `/start` from an allowed account. Stop with Ctrl+C.

Never commit `.env` or share your bot token. Only explicitly allowed usernames can interact with the bot; matching is case-insensitive and users without a username are denied. Unauthorized updates are ignored. Telegram usernames can change and be reassigned: if you change or lose an allowed username, update the configuration immediately, because another account could acquire it and gain access. Numeric user IDs are more stable for authorization. Existing installations must replace `ALLOWED_TELEGRAM_IDS` with `ALLOWED_TELEGRAM_USERNAMES` in `.env`.

## Commands

- `npm run dev` — run TypeScript directly with automatic restart.
- `npm run typecheck` — check TypeScript without emitting files.
- `npm run build` — compile to `dist/`.
- `npm start` — run the compiled application (build first; dotenv loads `.env`).
- `npm test` — run isolated tests without Telegram network access.

## Status

The bot displays and searches active suppliers, opens supplier workspaces, and creates suppliers through the main menu, an empty search result, or `/addsupplier`. Search is hidden when there are no active suppliers. Use `/start` or `/new` to return to the main menu and `/cancel` to cancel an interaction. Pagination is available for longer lists. Interaction state is held in memory and is reset when the bot restarts. SQLite migrations and a supplier repository are implemented; supplier information can be edited field by field and suppliers archived after confirmation. Drive, reminders, and the History browsing interface are not implemented. Supplier names are unique across active and archived records after trimming, Unicode NFC normalization, and case conversion. Search matches case-insensitive substrings and ordered word prefixes over active suppliers.

Supplier information accepts comma-separated phone numbers in `0XXXXXXXX` or `+XXXXXXXXXXX` format, websites, and working hours in `HH:MM-HH:MM` format. Order and delivery schedules can be set to a weekday or an interval in days or weeks with a starting weekday. Payment can be cash, transfer, or hybrid. One product category can be selected per supplier; custom categories are saved and ordered by active supplier usage. These schedules are information only and do not create reminders.

Each supplier workspace has a persistent Order list. Add comma- or newline-separated items, replace the full list through Edit, or clear it from the edit screen. Items are limited to 1000 characters and lists to 500 items. Copy uses Telegram’s copy button for lists up to 256 characters; longer lists are shown in code-formatted pages for manual copying. Quantities remain text.

The Order confirmation checklist keeps selections temporary until submission. Selected items move atomically to one supplier-specific Waiting list; unchecked items remain in Order. The Waiting checklist supports receiving, returning items to Order, and confirmed removal. Each action is recorded in history; history browsing is not implemented yet. Returned items receive new Order IDs, linked to the Waiting IDs in history.

Each supplier can have one active combined note. Add text to append it with a newline, replace it through Edit, or mark it Done after confirmation; completed notes are retained for future History browsing. Notes can contain up to 100,000 UTF-16 code units. Longer notes are displayed and copied in pages; Telegram's single-message input limit applies when entering replacement text.

## Google Drive setup (foundation only)

Price-list uploads and replacements are available for testing, but recovery and live end-to-end verification are incomplete; do not treat the integration as production-ready. The following prepares local OAuth credentials:

1. In [Google Cloud Console](https://console.cloud.google.com/), create or select a project and enable the Google Drive API.
2. Configure the OAuth consent screen and add your Google account as a test user if the application is in testing mode.
3. Create an OAuth client of type **Desktop app**. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env` to its client ID and secret.
4. Run `npm run drive:auth` on the machine where you can open a browser. Open the displayed link, sign in as the Drive owner, and grant access. The helper listens on a temporary loopback port and saves the refresh token with owner-only file permissions at `./data/google-drive-token.json` by default. It refuses to overwrite an existing token file.
5. Keep `.env` and the token file private. If `GOOGLE_TOKEN_PATH` is changed, ensure the new path is outside the repository or explicitly ignored, and accessible only to the bot user. Revoke access in your Google account if credentials are exposed.

The requested `drive.file` scope grants access to files created or explicitly opened with the application, rather than the entire Drive. The OAuth token may expire or be revoked; reauthorization may be needed. The bot uses the configured credentials when a price-list action is requested.

## Price lists

Open a supplier’s price lists and start an upload. Send one or more documents or photos up to 20 MB each, select Upload Complete, and choose an existing brand or enter a new brand name. Telegram photos may be compressed and use an automatically generated JPEG filename; send an image as a document to preserve its original format and filename. Replacements require confirmation. Current files and archived versions have Drive links. Reserved uploads can be resumed with the recovery button; files collected before Upload Complete are held in memory and must be sent again after a restart. Recovery checks filename and size, not a content hash, and has not been verified against the live Drive API.

Set `GOOGLE_DRIVE_ROOT_FOLDER_ID` in `.env` to use the new batch workflow with an existing Drive folder. Copy the ID from the folder URL after `/folders/`, without the rest of the URL. The OAuth account must be able to access the folder under the `drive.file` scope. Each supplier gets a folder containing dated brand-version folders; replaced version folders receive an `[Archived]` prefix. Price lists recorded by the previous implementation are not shown in the new interface and their files and metadata are not migrated automatically; the original records and Drive files remain intact. Changing the configured root for existing data requires a separate migration procedure.

To set up an app-managed root folder:

1. Complete the Google Drive OAuth setup above and retain the saved refresh token.
2. Run `npm run drive:create-root` once. It creates `Price Lists [bot]` in My Drive, verifies access, and prints `GOOGLE_DRIVE_ROOT_FOLDER_ID=<folder-id>` in the terminal.
3. Copy the printed line into `.env`, replacing the existing setting, and restart the bot.
4. Open Google Drive and check that `Price Lists [bot]` exists. Upload a test price list through Telegram and confirm the supplier and dated brand folders appear inside it.

Each run creates a new folder; if verification fails, inspect Drive before retrying. This does not move or migrate files from an existing root. Existing supplier-folder mappings may require a separate migration before changing roots.

## Supplier reminders

Open a supplier and select Հիշեցումներ to configure or disable one schedule. Enter the start date as `DD.MM.YYYY` and time in 24-hour format; schedules use Asia/Yerevan. When editing, the existing start date can be retained or replaced. Configuration must be completed in an authorized private Telegram chat, which becomes the delivery destination. Monthly schedules use the last day of shorter months and return to the original day where available.

The bot checks for due reminders on startup and every minute. Missed occurrences produce one catch-up notification, and the next occurrence remains anchored to the original schedule. A failed send remains due and is retried on a later check. If Telegram accepts a message but the process stops before the database is updated, a duplicate can be sent after restart; delivery is not exactly once. The bot must be running to deliver reminders.

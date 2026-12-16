# Gemini proxy (Cloudflare Worker)

The baby simulator is a static website (GitHub Pages). A static site cannot keep a
secret: anything in the repo or in the browser can be read by anyone. So the Gemini
API key lives in a tiny **Cloudflare Worker** instead. The browser sends its request
to the Worker; the Worker adds the key and forwards it to Google.

What the Worker does:
- Only answers requests from allowed websites (`ALLOWED_ORIGINS`).
- Picks the model itself (`GEMINI_MODEL`); the browser can't switch to a pricier one.
- Sets the thinking level (`GEMINI_THINKING_LEVEL`, default `low`), caps answers at
  4096 tokens, strips `tools`, and rejects requests bigger than 32 KB.
- Optional per-IP rate limit.

You need: Node.js installed (`node --version` should print v18 or newer) and a
Gemini API key from Google AI Studio.

---

## 1. Create a free Cloudflare account

Go to <https://dash.cloudflare.com/sign-up>, sign up with your email and verify it.
You do **not** need a domain name or a credit card; the Workers free plan is enough.

## 2. Open a terminal in the `worker` folder

```bash
cd "path/to/baby simulation/worker"
```

## 3. Log in to Cloudflare from the terminal

```bash
npx wrangler login
```

`npx` downloads Wrangler (Cloudflare's tool) the first time; type `y` if asked.
A browser tab opens; click **Allow**. Come back to the terminal when it says you're
logged in.

## 4. Store your Gemini API key as a secret

```bash
npx wrangler secret put GEMINI_API_KEY
```

Paste your key when it asks and press Enter. (Nothing shows while you paste; that's
normal.) The key is stored encrypted on Cloudflare. **Never** put the key in
`wrangler.toml`, `app-config.js`, or any other file in this repo.

If it asks whether to create the Worker first, answer yes.

## 5. Deploy

```bash
npx wrangler deploy
```

At the end it prints a URL like:

```
https://baby-sim-gemini-proxy.<your-subdomain>.workers.dev
```

Copy it.

## 6. Point the website at the proxy

In the project root (one folder up from `worker/`), open `app-config.js` and set
`geminiProxyUrl` to the URL you copied:

```js
geminiProxyUrl: 'https://baby-sim-gemini-proxy.<your-subdomain>.workers.dev',
```

This URL is not a secret, so it is fine to commit it.

## 7. Turn on GitHub Pages

1. On GitHub open the repo → **Settings** → **Pages**.
2. Under **Build and deployment**, Source: **Deploy from a branch**.
3. Branch: **main**, folder: **/ (root)** → **Save**.
4. Wait a minute or two. The site will be at
   <https://ikunangelabeibei-cell.github.io/baby-simulation/>.

## 8. Test it

Open the site, start a session, and trigger something that uses Gemini. If it
doesn't work, open the browser's developer tools (F12 / Cmd+Option+I) → **Console**:

- `403 Origin not allowed` → the site's address isn't in `ALLOWED_ORIGINS` (step 9).
- `500 Proxy not configured` → the secret wasn't set; redo step 4.
- `429` → rate limit hit; wait a minute.
- `400` with a Google message → the request itself was rejected by Gemini.

You can also watch live Worker logs with `npx wrangler tail`.

---

## 9. Changing allowed websites

Edit `ALLOWED_ORIGINS` in `wrangler.toml` (comma-separated, exact scheme + host +
port, no trailing slash, no path). Note GitHub Pages' origin is just
`https://ikunangelabeibei-cell.github.io` (without `/baby-simulation`). Then run
`npx wrangler deploy` again.

## 10. Rotating (replacing) the key

If the key may have leaked, or just periodically:

1. In Google AI Studio, create a new API key.
2. `npx wrangler secret put GEMINI_API_KEY` and paste the new key (it replaces the old
   one immediately; no redeploy needed).
3. Delete the old key in Google AI Studio.

## 11. Optional rate limit

Uncomment the `[[ratelimits]]` block in `wrangler.toml` and redeploy. It limits each
IP address (default example: 20 requests per 60 seconds). If it is not enabled, the
Worker simply skips it.

## Free-tier notes

- Cloudflare Workers free plan: about 100,000 requests per day, which is plenty for a
  class project. Check the current limits on Cloudflare's pricing page.
- Gemini usage is billed/limited by Google separately, according to your AI Studio
  plan.

## Important: the origin check is not a lock

The origin check stops *other websites* from using your proxy from visitors'
browsers. It does **not** stop a determined person running a script, because a
script can fake the `Origin` header. So also protect the key on Google's side:

- In Google AI Studio / Google Cloud Console, set a **quota cap** (requests per day /
  per minute) for the Gemini API on this project.
- If billing is enabled, set a **budget alert** in Cloud Console → Billing → Budgets
  & alerts.
- Turn on the rate limit (step 11).

---

## Local development (optional)

To run the Worker on your own computer:

1. Create `worker/.dev.vars` containing:

   ```
   GEMINI_API_KEY=your-key-here
   ```

   **This file must never be committed.** Make sure the root `.gitignore` contains
   `worker/.dev.vars`, and check `git status` doesn't list it.

2. Run:

   ```bash
   npx wrangler dev
   ```

   It prints a local URL (usually `http://localhost:8787`). Put that in
   `geminiProxyUrl` while testing, and serve the site on
   `http://localhost:8765` (already in the allowed list).

Tests for the Worker run from the project root:

```bash
node --experimental-default-type=module --test tests/worker-proxy.test.mjs
```

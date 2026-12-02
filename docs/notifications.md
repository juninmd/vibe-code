# Push notifications

The PWA can notify the person when the agent is blocked: a question waiting for
an answer, a tool approval, or a finished/failed turn. Notifications reach the
device through the browser's push service; the server never keeps a socket open
to the phone.

```text
browser                       server                        push service
  subscribe(VAPID public)  →  POST /api/push/subscribe  →   stored per account
                                                              ↑
  agent asks a question    →  WS message → push service  →  encrypted POST → device
```

## Setup

Nothing to configure for the first device: the server generates a VAPID keypair
on first boot (`push_vapid_public` / `push_vapid_private` in `settings`) and the
PWA asks for permission from **Settings → Notificações**.

| Variable | Default | Meaning |
| --- | --- | --- |
| `VIBE_PUSH_ENABLED` | on | `false` refuses new subscriptions and stops sending |
| `VIBE_PUSH_VAPID_PUBLIC` / `_PRIVATE` | generated | Fix the keypair (e.g. to keep subscriptions valid across data resets) |
| `VIBE_PUSH_SUBJECT` | `VIBE_CODE_PUBLIC_URL` | VAPID contact (`mailto:` or `https:`) required by push services |
| `VIBE_CODE_PUBLIC_URL` | — | Used to build the VAPID subject and the notification link |

Requirements:

- **HTTPS origin.** `localhost` is exempt. A LAN `http://` address cannot use
  the Push API.
- **iOS 16.4+ with the PWA installed** (Add to Home Screen). Safari tabs do not
  expose `PushManager`.
- One subscription per browser profile and device; the same person can have
  several.

## Behaviour

- Subscriptions are stored per account (null in single-operator mode) with the
  endpoint, `p256dh` and `auth` keys. Only `https://` endpoints are accepted, and
  the keys must be a valid uncompressed P-256 point and a 16-byte secret.
- Payloads are encrypted end to end (RFC 8291, `aes128gcm`) and signed with
  VAPID (RFC 8292). The push service only sees ciphertext.
- A `404`/`410` from the push service deletes the subscription; other failures
  only increment a counter.
- Repeated attention events for the same session are collapsed for 15 seconds.
- Notification payload: `{ title, body, tag, url }`; clicking focuses an existing
  tab and navigates to `/?session=<id>`.

## Test

1. Open the app over HTTPS (or `localhost`), **Settings → Notificações**, click
   **Ativar notificações** and accept the browser prompt.
2. Click **Enviar teste**: the server sends a real push to this device.
3. `curl -sS localhost:3000/api/push/config` returns the public key and the
   subscription count for the current account.

The encryption and VAPID signature are covered against the RFC 8291 test vector
in `packages/server/src/notifications/web-push.test.ts`.

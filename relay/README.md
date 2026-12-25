# M Bots Zero-Knowledge E2EE Relay (`relay/`)

A lightweight, self-hostable zero-knowledge relay for **M Bots Mobile** (`mbots-mobile-v1`).

## Security Properties
- **Zero-Knowledge:** Routes ONLY opaque `client_hello` / `server_hello` and ChaCha20-HMAC-SHA256 encrypted binary frames between your desktop and paired phones. Never sees pairing codes, `deviceToken`, X25519 private keys, AI credentials, or plaintext messages.
- **Zero-Cloud Default:** M Bots ships with Relay unconfigured (`OFF`). Self-host on your own Cloudflare account or Docker/VPS whenever you want cellular failover away from Wi-Fi.
- **Wake-Ping Hook OFF by Default:** Set `MBOTS_RELAY_WAKE_WEBHOOK_URL` only if you want an opaque `{ hostDeviceId, wakeHint: "sync" }` wake signal forwarded to your own push bridge.

## Option 1: Standalone Node / Docker
```bash
cd relay
npm install
PORT=8787 npm start
```
Or with Docker:
```bash
docker build -t mbots-relay ./relay
docker run -p 8787:8787 mbots-relay
```

## Option 2: Cloudflare Workers + Durable Objects
```bash
cd relay
npx wrangler deploy
```

Then paste your Relay URL (`https://your-relay.workers.dev` or `https://relay.yourdomain.com`) into **M Bots Desktop → Settings → Phone Access → E2EE Relay**.

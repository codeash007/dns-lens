# DNS Lens hosted demo

This is a small Netlify version of DNS Lens. The original application remains the Flask app in the project root. The hosted demo uses a Netlify Function to query Cloudflare DNS over HTTPS and a browser-side cache so it can run without a permanent Python server.

## Deploy

From this folder, link a Netlify site and deploy the folder. The publish directory is public and the lookup function is in netlify/functions. No build command or npm install is needed.

The JSON endpoint is /api/lookup?domain=example.com&type=A.

## Demo behavior

The demo supports A, AAAA, CNAME, MX, NS, SOA, TXT, and CAA lookups. Successful answers are cached in the current page for the lowest TTL in the answer chain. The browser cache and counters reset after refresh. Query names are sent to Cloudflare's public DNS-over-HTTPS resolver.

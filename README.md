# DNS Lens

DNS Lens is a DNS lookup workbench built with Flask and dnspython. It shows DNS answers, lookup time, answer TTL, and whether a response came from the app's in-memory cache.

## Live demo

[Open DNS Lens](https://dns-lens-demo.netlify.app)

The live demo is the Netlify browser version under `netlify-demo/`. The Flask application in the repository root is the local/server version.

## Features

- Look up A, AAAA, CNAME, MX, NS, SOA, TXT, and CAA records.
- Accept a hostname or an HTTP/HTTPS URL.
- Cache successful DNS answers for the TTL returned with the answer.
- Show response time, TTL remaining, cache hits, and DNS lookups.
- Keep a short, browser-session lookup history.
- Provide a JSON lookup API and cache statistics API.
- Configure the DNS timeout and cache capacity.

## Run locally

Requires Python 3.10 or newer.

1. Create and activate a virtual environment.

Windows PowerShell:

    python -m venv .venv
    .\.venv\Scripts\Activate.ps1

macOS or Linux:

    python -m venv .venv
    source .venv/bin/activate

2. Install dependencies:

    python -m pip install -r requirements.txt

3. (Recommended) Set a private Flask session key before running. In PowerShell:

    $env:FLASK_SECRET_KEY = "replace-with-a-long-random-secret"

4. Start the app:

    python run.py

Open http://127.0.0.1:5000.

The included development server is for local use. Set a real secret key and run behind a production WSGI server if deploying.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| FLASK_SECRET_KEY | local development value | Signs browser session cookies. Set a private value for deployment. |
| FLASK_HOST | 127.0.0.1 | Host for the local development server. |
| FLASK_PORT | 5000 | Port for the local development server. |
| DNS_TIMEOUT | 3 | Maximum resolver lifetime in seconds. |
| DNS_CACHE_MAX_ENTRIES | 256 | Maximum number of cached answers. |

The app uses the DNS resolvers configured on the machine running it. Successful records are held in process memory until their answer TTL expires. Cache contents reset when the process restarts.

## JSON API

Resolve a record:

    GET /api/lookup?domain=example.com&type=AAAA

Read cache statistics:

    GET /api/cache

Clear the cache:

    DELETE /api/cache

Health check:

    GET /health

The lookup response contains domain, record_type, records, ttl_seconds, ttl_remaining_seconds, status, and response_time_ms. Lookup time measures the DNS resolver call on a miss and the in-memory cache read on a hit.

## Project layout

- dns_lens/service.py — hostname normalization, DNS queries, and TTL cache.
- dns_lens/__init__.py — Flask routes and application factory.
- dns_lens/templates/index.html — page markup.
- dns_lens/static/style.css — responsive styling.
- run.py — local entry point.

## Security notes

Set `FLASK_SECRET_KEY` to a private random value outside local development. Do not commit `.env` files, API keys, or credentials. The Netlify demo sends DNS queries to Cloudflare DNS-over-HTTPS through a Netlify Function.

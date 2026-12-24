const { isIP } = require("node:net");

const RECORD_TYPES = new Set(["A", "AAAA", "CNAME", "MX", "NS", "SOA", "TXT", "CAA"]);
const LABEL_RE = /^[a-z0-9_-]+$/;

function normalizeDomain(rawValue) {
  const value = String(rawValue || "").trim();
  if (!value) throw new Error("Enter a domain name.");

  let parsed;
  try {
    if (value.includes("://")) {
      parsed = new URL(value);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Use a hostname or an http/https URL.");
      }
    } else {
      parsed = new URL("https://" + value.replace(/^\/\//, ""));
    }
  } catch (error) {
    if (error.message.startsWith("Use a hostname")) throw error;
    throw new Error("Enter a valid hostname.");
  }
  if (parsed.username || parsed.password) throw new Error("Credentials are not allowed in the hostname.");

  const domain = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!domain) throw new Error("Enter a valid hostname.");
  if (isIP(domain)) throw new Error("Enter a hostname, not an IP address.");
  if (domain.length > 253) throw new Error("The hostname is too long.");
  const labels = domain.split(".");
  if (labels.some((label) => !label || label.length > 63 || !LABEL_RE.test(label) ||
      label.startsWith("-") || label.endsWith("-"))) {
    throw new Error("Enter a valid hostname, such as example.com.");
  }
  return domain;
}

function reply(statusCode, payload) {
  return {
    statusCode,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    body: JSON.stringify(payload),
  };
}

exports.handler = async function handler(event) {
  const params = event.queryStringParameters || {};
  let domain;
  let type;
  try {
    domain = normalizeDomain(params.domain);
    type = String(params.type || "A").toUpperCase();
    if (!RECORD_TYPES.has(type)) throw new Error("Unsupported record type.");
  } catch (error) {
    return reply(400, { error: error.message });
  }

  const endpoint = new URL("https://cloudflare-dns.com/dns-query");
  endpoint.searchParams.set("name", domain);
  endpoint.searchParams.set("type", type);
  try {
    const response = await fetch(endpoint, {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) return reply(502, { error: "The upstream DNS resolver returned an error." });

    const data = await response.json();
    if (data.Status === 3) return reply(404, { error: "The domain does not exist (NXDOMAIN)." });
    if (data.Status !== 0) return reply(502, { error: "The upstream DNS resolver could not complete this lookup." });
    const answers = Array.isArray(data.Answer) ? data.Answer : [];
    if (!answers.length) return reply(404, { error: "No " + type + " record was found for that hostname." });

    const ttlValues = answers.map((answer) => Number(answer.TTL)).filter(Number.isFinite);
    const ttlSeconds = ttlValues.length ? Math.min(...ttlValues) : 0;
    return reply(200, {
      domain,
      record_type: type,
      records: answers.map((answer) => String(answer.data)),
      ttl_seconds: ttlSeconds,
    });
  } catch (error) {
    const message = error && error.name === "TimeoutError"
      ? "The DNS request timed out. Try again."
      : "Could not reach the DNS resolver. Check your connection and try again.";
    return reply(504, { error: message });
  }
};

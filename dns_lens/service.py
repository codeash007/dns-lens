"""DNS lookup and TTL-aware in-memory caching."""

from collections import OrderedDict
from dataclasses import dataclass
import ipaddress
import math
import re
import threading
import time
from urllib.parse import urlsplit

import dns.resolver


RECORD_TYPES = ("A", "AAAA", "CNAME", "MX", "NS", "SOA", "TXT", "CAA")
_LABEL_RE = re.compile(r"^[a-z0-9_-]+$")


def normalize_domain(raw_value: str) -> str:
    """Accept a hostname or an HTTP(S) URL and return an ASCII DNS name."""
    value = (raw_value or "").strip()
    if not value:
        raise ValueError("Enter a domain name.")

    if "://" in value:
        parsed = urlsplit(value)
        if parsed.scheme.lower() not in {"http", "https"}:
            raise ValueError("Use a hostname or an http/https URL.")
    else:
        parsed = urlsplit(value if value.startswith("//") else f"//{value}")

    if parsed.username or parsed.password:
        raise ValueError("Credentials are not allowed in the hostname.")
    try:
        hostname = parsed.hostname
        _ = parsed.port
    except ValueError as exc:
        raise ValueError("That hostname or port is not valid.") from exc

    if not hostname:
        raise ValueError("Enter a valid hostname.")
    hostname = hostname.rstrip(".").lower()
    try:
        ipaddress.ip_address(hostname)
    except ValueError:
        pass
    else:
        raise ValueError("Enter a hostname, not an IP address.")

    try:
        hostname = hostname.encode("idna").decode("ascii")
    except UnicodeError as exc:
        raise ValueError("That internationalized domain name is not valid.") from exc

    if len(hostname) > 253:
        raise ValueError("The hostname is too long.")
    labels = hostname.split(".")
    if any(
        not label
        or len(label) > 63
        or not _LABEL_RE.fullmatch(label)
        or label.startswith("-")
        or label.endswith("-")
        for label in labels
    ):
        raise ValueError("Enter a valid hostname, such as example.com.")
    return hostname


@dataclass
class CacheEntry:
    records: list[str]
    ttl_seconds: int
    expires_at: float


class DNSLookupService:
    """Resolve DNS records and cache successful answers for their DNS TTL."""

    def __init__(self, lifetime: float = 3.0, max_entries: int = 256):
        self.lifetime = lifetime
        self.max_entries = max_entries
        self.resolver = dns.resolver.Resolver(configure=True)
        self._cache: OrderedDict[tuple[str, str], CacheEntry] = OrderedDict()
        self._lock = threading.RLock()
        self._hits = 0
        self._misses = 0

    def lookup(self, domain: str, record_type: str) -> dict:
        record_type = record_type.upper()
        if record_type not in RECORD_TYPES:
            raise ValueError("Choose a supported DNS record type.")

        lookup_started = time.perf_counter()
        key = (domain, record_type)
        now = time.monotonic()
        with self._lock:
            entry = self._cache.get(key)
            if entry and entry.expires_at > now:
                self._cache.move_to_end(key)
                self._hits += 1
                elapsed_ms = round((time.perf_counter() - lookup_started) * 1000, 2)
                return self._format_result(
                    domain, record_type, entry.records, entry.ttl_seconds,
                    max(0, math.ceil(entry.expires_at - now)), "CACHE HIT", elapsed_ms
                )
            if entry:
                del self._cache[key]
            self._misses += 1

        answer = self.resolver.resolve(
            domain, record_type, lifetime=self.lifetime, search=False
        )
        elapsed_ms = round((time.perf_counter() - lookup_started) * 1000, 2)
        records = [str(record) for record in answer]
        answer_ttls = [
            int(rrset.ttl)
            for rrset in (answer.response.answer if answer.response else [])
        ]
        ttl_seconds = min(answer_ttls) if answer_ttls else (
            int(answer.rrset.ttl) if answer.rrset else 0
        )

        if ttl_seconds > 0 and self.max_entries > 0:
            with self._lock:
                self._cache[key] = CacheEntry(
                    records, ttl_seconds, time.monotonic() + ttl_seconds
                )
                self._cache.move_to_end(key)
                while len(self._cache) > self.max_entries:
                    self._cache.popitem(last=False)

        return self._format_result(
            domain, record_type, records, ttl_seconds, ttl_seconds,
            "DNS LOOKUP", elapsed_ms
        )

    @staticmethod
    def _format_result(domain, record_type, records, ttl, remaining, status, elapsed):
        return {
            "domain": domain,
            "record_type": record_type,
            "records": records,
            "ttl_seconds": ttl,
            "ttl_remaining_seconds": remaining,
            "status": status,
            "response_time_ms": elapsed,
        }

    def clear(self) -> None:
        with self._lock:
            self._cache.clear()
            self._hits = 0
            self._misses = 0

    def stats(self) -> dict:
        with self._lock:
            now = time.monotonic()
            expired = [key for key, item in self._cache.items() if item.expires_at <= now]
            for key in expired:
                del self._cache[key]
            return {
                "entries": len(self._cache),
                "capacity": self.max_entries,
                "hits": self._hits,
                "misses": self._misses,
            }

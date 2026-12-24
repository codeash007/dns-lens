"""DNS Lens Flask application factory."""

from datetime import datetime
import os

import dns.exception
import dns.resolver
from flask import Flask, current_app, jsonify, redirect, render_template, request, session, url_for

from .service import DNSLookupService, RECORD_TYPES, normalize_domain


def create_app():
    app = Flask(__name__)
    app.config.update(
        SECRET_KEY=os.environ.get("FLASK_SECRET_KEY", "local-development-key-change-me"),
        MAX_CONTENT_LENGTH=8192,
    )
    lifetime = _read_positive_float("DNS_TIMEOUT", 3.0)
    max_entries = _read_positive_int("DNS_CACHE_MAX_ENTRIES", 256)
    app.extensions["dns_lens.service"] = DNSLookupService(lifetime, max_entries)

    @app.get("/")
    def home():
        return render_template(
            "index.html", result=None, error=None, form_domain="",
            selected_type="A", history=session.get("history", []),
            cache_stats=_service().stats(), record_types=RECORD_TYPES,
        )

    @app.post("/lookup")
    def lookup_form():
        raw_domain = request.form.get("domain", "")
        record_type = request.form.get("record_type", "A").upper()
        result = None
        error = None
        try:
            domain = normalize_domain(raw_domain)
            if record_type not in RECORD_TYPES:
                raise ValueError("Choose a supported DNS record type.")
            result = _service().lookup(domain, record_type)
            history = session.get("history", [])
            history.insert(0, {
                "domain": result["domain"],
                "record_type": result["record_type"],
                "count": len(result["records"]),
                "status": result["status"],
                "time": result["response_time_ms"],
                "when": datetime.now().strftime("%H:%M:%S"),
            })
            session["history"] = history[:12]
        except ValueError as exc:
            error = str(exc)
        except dns.resolver.NXDOMAIN:
            error = "The domain does not exist (NXDOMAIN)."
        except dns.resolver.NoAnswer:
            error = f"No {record_type} record was found for that hostname."
        except dns.resolver.LifetimeTimeout:
            error = "The DNS request timed out. Check your connection and try again."
        except dns.resolver.NoNameservers:
            error = "The configured DNS resolvers could not answer this request."
        except dns.exception.DNSException:
            error = "The DNS request failed. Check the hostname and try again."

        return render_template(
            "index.html", result=result, error=error, form_domain=raw_domain,
            selected_type=record_type if record_type in RECORD_TYPES else "A",
            history=session.get("history", []), cache_stats=_service().stats(),
            record_types=RECORD_TYPES,
        )

    @app.post("/clear-cache")
    def clear_cache():
        _service().clear()
        return redirect(url_for("home"))

    @app.post("/clear-history")
    def clear_history():
        session["history"] = []
        return redirect(url_for("home"))

    @app.get("/api/lookup")
    def api_lookup():
        raw_domain = request.args.get("domain", "")
        record_type = request.args.get("type", "A").upper()
        try:
            domain = normalize_domain(raw_domain)
            if record_type not in RECORD_TYPES:
                raise ValueError("Unsupported record type. Use one of: " + ", ".join(RECORD_TYPES))
            return jsonify(_service().lookup(domain, record_type))
        except ValueError as exc:
            return jsonify(error=str(exc)), 400
        except dns.resolver.NXDOMAIN:
            return jsonify(error="The domain does not exist (NXDOMAIN)."), 404
        except dns.resolver.NoAnswer:
            return jsonify(error=f"No {record_type} record was found."), 404
        except dns.resolver.LifetimeTimeout:
            return jsonify(error="The DNS request timed out."), 504
        except dns.resolver.NoNameservers:
            return jsonify(error="The configured DNS resolvers could not answer."), 502
        except dns.exception.DNSException:
            return jsonify(error="The DNS request failed."), 502

    @app.get("/api/cache")
    def api_cache_stats():
        return jsonify(_service().stats())

    @app.delete("/api/cache")
    def api_clear_cache():
        _service().clear()
        return jsonify(message="DNS cache cleared.", cache=_service().stats())

    @app.get("/health")
    def health():
        return jsonify(status="ok", app="DNS Lens")

    def _service():
        return current_app.extensions["dns_lens.service"]

    return app


def _read_positive_float(name, default):
    try:
        value = float(os.environ.get(name, default))
        return value if value > 0 else default
    except (TypeError, ValueError):
        return default


def _read_positive_int(name, default):
    try:
        value = int(os.environ.get(name, default))
        return value if value > 0 else default
    except (TypeError, ValueError):
        return default

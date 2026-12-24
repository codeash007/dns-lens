(() => {
    const CACHE_LIMIT = 128;
    const cache = new Map();
    let hits = 0;
    let misses = 0;
    const elements = {
        form: document.getElementById("lookup-form"),
        domain: document.getElementById("domain"),
        type: document.getElementById("record_type"),
        button: document.getElementById("resolve-button"),
        notice: document.getElementById("notice"),
        error: document.getElementById("error-message"),
        result: document.getElementById("result-card"),
        resultDomain: document.getElementById("result-domain"),
        resultType: document.getElementById("result-type"),
        resultStatus: document.getElementById("result-status"),
        statusText: document.getElementById("status-text"),
        records: document.getElementById("record-list"),
        time: document.getElementById("result-time"),
        ttl: document.getElementById("result-ttl"),
        remaining: document.getElementById("result-remaining"),
        entries: document.getElementById("stat-entries"),
        statHits: document.getElementById("stat-hits"),
        statMisses: document.getElementById("stat-misses"),
        historyBody: document.getElementById("history-body"),
        historyTable: document.getElementById("history-table-wrap"),
        historyEmpty: document.getElementById("empty-history"),
        clearHistory: document.getElementById("clear-history"),
        clearCache: document.getElementById("clear-cache"),
    };

    function normalizeDomain(raw) {
        const value = String(raw || "").trim();
        if (!value) throw new Error("Enter a domain name.");
        let parsed;
        try {
            parsed = value.includes("://")
                ? new URL(value)
                : new URL("https://" + value.replace(/^\/\//, ""));
        } catch (_) {
            throw new Error("Enter a valid hostname.");
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            throw new Error("Use a hostname or an http/https URL.");
        }
        if (parsed.username || parsed.password) throw new Error("Credentials are not allowed in the hostname.");
        const domain = parsed.hostname.toLowerCase().replace(/\.$/, "");
        if (!domain) throw new Error("Enter a valid hostname.");
        if (domain.includes(":") || /^\d{1,3}(\.\d{1,3}){3}$/.test(domain)) {
            throw new Error("Enter a hostname, not an IP address.");
        }
        if (domain.length > 253) throw new Error("The hostname is too long.");
        const labels = domain.split(".");
        if (labels.some((label) => !label || label.length > 63 ||
            !/^[a-z0-9_-]+$/.test(label) || label.startsWith("-") || label.endsWith("-"))) {
            throw new Error("Enter a valid hostname, such as example.com.");
        }
        return domain;
    }

    function displayError(message) {
        elements.error.textContent = message;
        elements.notice.hidden = false;
        elements.result.hidden = true;
    }

    function displayResult(result, status, elapsed, ttlRemaining) {
        elements.notice.hidden = true;
        elements.result.hidden = false;
        elements.resultDomain.textContent = result.domain;
        elements.resultType.textContent = result.record_type;
        elements.statusText.textContent = status;
        elements.resultStatus.className = "status-pill " + (status === "CACHE HIT" ? "cached" : "fresh");
        elements.records.replaceChildren();
        result.records.forEach((record, index) => {
            const row = document.createElement("div");
            row.className = "record-row";
            const value = document.createElement("code");
            value.textContent = record;
            const number = document.createElement("span");
            number.className = "record-index";
            number.textContent = String(index + 1).padStart(2, "0");
            row.append(value, number);
            elements.records.append(row);
        });
        elements.time.textContent = elapsed.toFixed(2) + " ms";
        elements.ttl.textContent = result.ttl_seconds + " sec";
        elements.remaining.textContent = ttlRemaining + " sec";
    }

    function getHistory() {
        try {
            const value = JSON.parse(sessionStorage.getItem("dnsLensHistory") || "[]");
            return Array.isArray(value) ? value.slice(0, 12) : [];
        } catch (_) {
            return [];
        }
    }

    let history = getHistory();
    function saveHistory() {
        try {
            sessionStorage.setItem("dnsLensHistory", JSON.stringify(history.slice(0, 12)));
        } catch (_) { /* The visible page still works if storage is disabled. */ }
        renderHistory();
    }

    function renderHistory() {
        elements.historyBody.replaceChildren();
        history.forEach((item) => {
            const row = document.createElement("tr");
            const values = [item.domain, item.type, String(item.count), item.status, item.when];
            values.forEach((value, index) => {
                const cell = document.createElement("td");
                cell.textContent = value;
                if (index === 0) cell.className = "host-cell";
                if (index === 2) cell.className = "time-cell";
                if (index === 4) cell.className = "time-cell";
                if (index === 1) {
                    const badge = document.createElement("span");
                    badge.className = "table-type";
                    badge.textContent = value;
                    cell.replaceChildren(badge);
                }
                if (index === 3) {
                    const badge = document.createElement("span");
                    badge.className = "table-status" + (value === "CACHE HIT" ? " cached" : "");
                    badge.textContent = value;
                    cell.replaceChildren(badge);
                }
                row.append(cell);
            });
            elements.historyBody.append(row);
        });
        const hasHistory = history.length > 0;
        elements.historyTable.hidden = !hasHistory;
        elements.historyEmpty.hidden = hasHistory;
        elements.clearHistory.hidden = !hasHistory;
    }

    function updateStats() {
        const now = Date.now();
        for (const [key, entry] of cache.entries()) {
            if (entry.expiresAt <= now) cache.delete(key);
        }
        elements.entries.innerHTML = cache.size + " <small>/ " + CACHE_LIMIT + "</small>";
        elements.statHits.textContent = String(hits);
        elements.statMisses.textContent = String(misses);
    }

    async function resolve(domain, type) {
        const key = domain + "|" + type;
        const cached = cache.get(key);
        const started = performance.now();
        if (cached && cached.expiresAt > Date.now()) {
            hits += 1;
            cache.delete(key);
            cache.set(key, cached);
            const elapsed = performance.now() - started;
            return {
                result: cached.result,
                status: "CACHE HIT",
                elapsed: elapsed,
                remaining: Math.max(0, Math.ceil((cached.expiresAt - Date.now()) / 1000)),
            };
        }
        if (cached) cache.delete(key);
        misses += 1;
        const query = new URLSearchParams({ domain: domain, type: type });
        const response = await fetch("/api/lookup?" + query.toString(), { cache: "no-store" });
        const payload = await response.json();
        const elapsed = performance.now() - started;
        if (!response.ok) throw new Error(payload.error || "The lookup failed.");
        const result = {
            domain: payload.domain,
            record_type: payload.record_type,
            records: payload.records,
            ttl_seconds: Number(payload.ttl_seconds) || 0,
        };
        if (result.ttl_seconds > 0) {
            cache.set(key, {
                result: result,
                expiresAt: Date.now() + result.ttl_seconds * 1000,
            });
            while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
        }
        return { result: result, status: "DNS LOOKUP", elapsed: elapsed, remaining: result.ttl_seconds };
    }

    elements.form.addEventListener("submit", async (event) => {
        event.preventDefault();
        elements.notice.hidden = true;
        elements.result.hidden = true;
        elements.button.disabled = true;
        elements.button.textContent = "Looking up…";
        try {
            const domain = normalizeDomain(elements.domain.value);
            const type = elements.type.value;
            const lookup = await resolve(domain, type);
            displayResult(lookup.result, lookup.status, lookup.elapsed, lookup.remaining);
            history.unshift({
                domain: domain,
                type: type,
                count: lookup.result.records.length,
                status: lookup.status,
                when: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
            });
            history = history.slice(0, 12);
            saveHistory();
        } catch (error) {
            displayError(error.message || "The DNS request failed.");
        } finally {
            elements.button.disabled = false;
            elements.button.innerHTML = 'Resolve <span aria-hidden="true">→</span>';
            updateStats();
        }
    });

    elements.clearHistory.addEventListener("click", () => {
        history = [];
        saveHistory();
    });
    elements.clearCache.addEventListener("click", () => {
        cache.clear();
        hits = 0;
        misses = 0;
        updateStats();
    });

    renderHistory();
    updateStats();
})();

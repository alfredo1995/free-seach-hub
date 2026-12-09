# Security Audit Report - FREE SEARCH HUB

## Overview
This document audits the security posture of the FREE SEARCH HUB project.

## 1. SSRF (Server-Side Request Forgery) Protection

### Current Status: PARTIAL PROTECTION

### Vulnerable Components:
1. **RSS Adapter** (`src/adapters/rss-adapter.ts`)
   - Fetches user-supplied feed URLs via `parser.parseURL(feedUrl)`
   - No validation of target URL (private IPs, localhost, link-local)
   - Uses `rss-parser` with custom User-Agent but no URL filtering

2. **Atom Adapter** (`src/adapters/atom-adapter.ts`)
   - Fetches user-supplied feed URLs via `axios.get(feedUrl)`
   - No validation of target URL
   - Uses axios with custom User-Agent but no URL filtering

3. **Sitemap Adapter** (`src/adapters/sitemap-adapter.ts`)
   - Fetches user-supplied sitemap URLs via `axios.get(sitemapUrl)`
   - Recursively follows nested sitemaps (sitemap index)
   - No validation of target URLs
   - Could be used to scan internal networks

### Required Fixes:
- Implement URL validation to block:
  - Private IP ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16)
  - Loopback (127.0.0.0/8, ::1)
  - Link-local (169.254.0.0/16, fe80::/10)
  - Localhost hostnames
  - Metadata service endpoints (169.254.169.254)
- Implement allowlist for allowed domains (optional)
- Validate redirects to prevent bypass

## 2. API Key Exposure

### Current Status: PROTECTED

### Protections in Place:
- **Redaction in logs**: Pino logger configured with `redact` paths for:
  - `*.apiKey`
  - `*.authorization`
  - `*.cookie`
  - `*.password`
  - `*.token`
  - `*.secret`
  - `req.headers.authorization`
  - `req.headers.cookie`

- **Environment variables**: API keys loaded from `.env` file (not committed)
- **No API keys in responses**: Health checks and search responses don't include API keys
- **Provider config validation**: `validateConfig()` checks for required API keys but doesn't expose them

### Potential Issues:
- Health check endpoints make real API calls with keys - could be logged by provider
- Error messages from providers might leak partial key info (unlikely)

## 3. Input Validation

### Current Status: GOOD

### Validations in Place:
- **Search query**: Max 500 characters (`server.ts:67`)
- **Max results**: Clamped to 1-50 (`server.ts:72`)
- **Safe search**: Boolean validation
- **Zod schema validation**: Configuration validated on load (`config/index.ts`)
- **TypeScript types**: Strong typing throughout

### Missing:
- No sanitization of query string for injection (though not directly used in SQL)
- Domain include/exclude arrays not validated for format

## 4. Rate Limiting

### Current Status: CONFIGURED

### HTTP API:
- **@fastify/rate-limit**: 100 requests per minute per IP
- Applied globally to all routes

### Provider Level:
- **BaseProviderAdapter**: Exponential backoff on 429/5xx
- **Respects Retry-After**: Headers parsed and honored
- **Circuit breaker**: Opens after 5 failures (configurable)

### Missing:
- No per-provider rate limiting at application level
- No user-level quotas (only provider-level)

## 5. Authentication & Authorization

### Current Status: BASIC

### HTTP API:
- Optional API key authentication via `Authorization: Bearer` header
- Configured via `API_KEY` environment variable
- If not set, no authentication required

### Admin Endpoints:
- `/api/providers/:provider/enable` - No additional auth beyond API key
- `/api/providers/:provider/disable` - No additional auth beyond API key
- **ISSUE**: No role-based access control (RBAC)

## 6. HTTPS/TLS

### Current Status: NOT CONFIGURED
- Runs on HTTP by default
- No TLS termination in application
- Should be behind reverse proxy (nginx, Cloudflare) for production

## 7. Security Headers

### Current Status: CONFIGURED
- **@fastify/helmet**: Enabled with CSP disabled (for API)
- Provides: X-Frame-Options, X-Content-Type-Options, etc.

## 8. CORS

### Current Status: PERMISSIVE
- **origin: true** - Allows all origins
- **credentials: true** - Allows cookies/auth headers
- **ISSUE**: Should restrict to known origins in production

## 9. Dependency Security

### Current Status: NEEDS REGULAR AUDIT
- Run `npm audit` regularly
- Dependencies include: axios, fastify, better-sqlite3, cheerio, etc.
- No known critical vulnerabilities at time of audit

## 10. Data Protection

### Current Status: GOOD
- SQLite/JSON storage local to application
- No encryption at rest (SQLite file is plaintext)
- No sensitive data stored except API keys (in config, not DB)
- Metrics and health data non-sensitive

## Summary of Critical Issues

| Issue | Severity | Component | Status |
|-------|----------|-----------|--------|
| SSRF in RSS/Atom/Sitemap adapters | HIGH | Discovery adapters | NEEDS FIX |
| No RBAC for admin endpoints | MEDIUM | HTTP API | NEEDS FIX |
| Permissive CORS | LOW | HTTP API | NEEDS FIX |
| No TLS termination | LOW | HTTP Server | DOCUMENTED |

## Recommendations

### Immediate (Before Production):
1. **Implement SSRF protection** in RSS, Atom, Sitemap adapters
2. **Add RBAC** for admin endpoints (enable/disable providers)
3. **Restrict CORS** to configured origins

### Short-term:
1. **Add per-user rate limiting** with API keys
2. **Document TLS requirements** (reverse proxy)
3. **Add security headers** for production

### Ongoing:
1. **Regular `npm audit`** and dependency updates
2. **Monitor for new SSRF vectors** in discovery features
3. **Audit log review** for suspicious activity

## SSRF Protection Implementation Plan

```typescript
// Utility function to validate URLs
function isAllowedUrl(url: string, allowPrivate = false): boolean {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname;
    
    // Block localhost
    if (hostname === 'localhost' || hostname === 'localhost.localdomain') {
      return false;
    }
    
    // Resolve IP and check ranges
    // (would need dns.resolve4 or similar)
    
    // Block common metadata endpoints
    if (hostname === '169.254.169.254' || hostname === 'metadata.google.internal') {
      return false;
    }
    
    return true;
  } catch {
    return false;
  }
}
```

Apply to all user-supplied URLs in RSS, Atom, Sitemap adapters before making requests.
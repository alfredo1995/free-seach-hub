import { describe, it, expect, vi, beforeEach } from 'vitest';
import { validateUrl, validateUrlWithRedirects, getDefaultSSRFOptions } from '@/utils/ssrf-protection';

describe('SSRF Protection', () => {
  const defaultOptions = getDefaultSSRFOptions();

  beforeEach(() => {
    vi.resetModules();
  });

  describe('validateUrl', () => {
    it('should allow valid public HTTPS URLs', async () => {
      const result = await validateUrl('https://example.com/feed.xml', defaultOptions);
      expect(result.allowed).toBe(true);
    });

    it('should allow valid public HTTP URLs', async () => {
      const result = await validateUrl('http://example.com/feed.xml', defaultOptions);
      expect(result.allowed).toBe(true);
    });

    it('should block localhost', async () => {
      const result = await validateUrl('http://localhost:3000/feed.xml', defaultOptions);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Blocked hostname');
    });

    it('should block 127.0.0.1', async () => {
      const result = await validateUrl('http://127.0.0.1:3000/feed.xml', defaultOptions);
      expect(result.allowed).toBe(false);
    });

    it('should block private IP 10.x.x.x', async () => {
      const result = await validateUrl('http://10.0.0.1/feed.xml', defaultOptions);
      expect(result.allowed).toBe(false);
    });

    it('should block private IP 172.16.x.x', async () => {
      const result = await validateUrl('http://172.16.0.1/feed.xml', defaultOptions);
      expect(result.allowed).toBe(false);
    });

    it('should block private IP 192.168.x.x', async () => {
      const result = await validateUrl('http://192.168.1.1/feed.xml', defaultOptions);
      expect(result.allowed).toBe(false);
    });

    it('should block link-local 169.254.x.x', async () => {
      const result = await validateUrl('http://169.254.1.1/feed.xml', defaultOptions);
      expect(result.allowed).toBe(false);
    });

    it('should block metadata endpoint 169.254.169.254', async () => {
      const result = await validateUrl('http://169.254.169.254/latest/meta-data/', defaultOptions);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Metadata endpoint');
    });

    it('should block metadata.google.internal', async () => {
      const result = await validateUrl('http://metadata.google.internal/', defaultOptions);
      expect(result.allowed).toBe(false);
    });

    it('should reject invalid protocols', async () => {
      const result = await validateUrl('ftp://example.com/feed.xml', defaultOptions);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Invalid protocol');
    });

    it('should reject invalid URLs', async () => {
      const result = await validateUrl('not-a-url', defaultOptions);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Invalid URL');
    });

    it('should respect allowedDomains allowlist', async () => {
      const options = { ...defaultOptions, allowedDomains: ['example.com'] };
      const result = await validateUrl('https://example.com/feed.xml', options);
      expect(result.allowed).toBe(true);
    });

    it('should block domains not in allowlist', async () => {
      const options = { ...defaultOptions, allowedDomains: ['example.com'] };
      const result = await validateUrl('https://evil.com/feed.xml', options);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('not in allowlist');
    });

    it('should respect blockedDomains', async () => {
      const options = { ...defaultOptions, blockedDomains: ['evil.com'] };
      const result = await validateUrl('https://evil.com/feed.xml', options);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Domain blocked');
    });

    it('should allow subdomains of allowed domains', async () => {
      const options = { ...defaultOptions, allowedDomains: ['example.com'] };
      const result = await validateUrl('https://sub.example.com/feed.xml', options);
      expect(result.allowed).toBe(true);
    });

    it('should block subdomains of blocked domains', async () => {
      const options = { ...defaultOptions, blockedDomains: ['evil.com'] };
      const result = await validateUrl('https://sub.evil.com/feed.xml', options);
      expect(result.allowed).toBe(false);
    });
  });

  describe('validateUrlWithRedirects', () => {
    it('should allow valid URLs without redirects', async () => {
      const result = await validateUrlWithRedirects('https://example.com/feed.xml', defaultOptions);
      expect(result.allowed).toBe(true);
    });

    it('should block localhost even with redirects', async () => {
      const result = await validateUrlWithRedirects('http://localhost:3000/feed.xml', defaultOptions);
      expect(result.allowed).toBe(false);
    });
  });

  describe('getDefaultSSRFOptions', () => {
    it('should return secure defaults', () => {
      const options = getDefaultSSRFOptions();
      expect(options.allowPrivateIPs).toBe(false);
      expect(options.allowLocalhost).toBe(false);
      expect(options.maxRedirects).toBe(5);
      expect(options.allowedDomains).toEqual([]);
      expect(options.blockedDomains).toEqual([]);
    });
  });
});
import { describe, it, expect, vi } from 'vitest';
vi.mock('../../src/api.js', () => ({ httpRequest: async () => ({}) }));
const { unsafe } = await import('../../src/websearch.js');

describe('which addresses the web tools refuse as local (decision 505)', () => {
  it('opens public sites whose names start with fc, fd or fe80', () => {
    for (const u of ['https://fdic.gov', 'https://f-droid.org', 'https://fcbayern.com', 'https://fe80example.com', 'http://[2001:db8::1]/', 'http://[::ffff:8.8.8.8]/']) expect(unsafe(u), u).toBe(null);
  });
  it('still refuses loopback, private, unique-local, link-local and IPv4-mapped local addresses', () => {
    for (const u of ['http://localhost/', 'http://127.0.0.1/', 'http://192.168.1.5/', 'http://[::1]/', 'http://[fd12::1]/', 'http://[fc00::1]/', 'http://[fe80::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:10.1.2.3]/', 'http://[::ffff:192.168.1.1]/']) expect(unsafe(u), u).toBe('local address');
  });
});

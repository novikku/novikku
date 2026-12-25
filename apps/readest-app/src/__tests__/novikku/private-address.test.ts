import { describe, expect, it } from 'vitest';
import { isPrivateAddress } from '@/novikku/privateAddress';

// The same places as the tests of the Rust, Kotlin and Swift rule.
describe('isPrivateAddress', () => {
  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '2130706433',
    '0x7f.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.0.0.1',
    '192.0.2.1',
    '192.168.1.1',
    '192.168.1.1.',
    '198.18.0.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '[::]',
    '[::1]',
    '[::a00:1]',
    '[::ffff:192.168.1.1]',
    '[64:ff9b::a00:1]',
    '[64:ff9b:1::1]',
    '[2002:c0a8:101::1]',
    '[2001:db8::1]',
    '[2001::1]',
    '[fc00::1]',
    '[fd12::1]',
    '[fe80::1]',
    '[fec0::1]',
    '[ff02::1]',
    'localhost',
    'a.localhost',
    'nas.local',
    'router',
    'db.internal',
    'pi.lan',
  ])('%s is', (host) => expect(isPrivateAddress(`http://${host}/a`)).toBe(true));

  it.each([
    '1.1.1.1',
    '172.32.0.1',
    '100.128.0.1',
    '[2606:4700::1111]',
    '[::ffff:1.1.1.1]',
    '[64:ff9b::101:101]',
    '[2002:101:101::1]',
    'example.com',
    'local.example.com',
  ])('%s is not', (host) => expect(isPrivateAddress(`https://${host}/a`)).toBe(false));

  it('is so for what is no address', () => expect(isPrivateAddress('example')).toBe(true));
});

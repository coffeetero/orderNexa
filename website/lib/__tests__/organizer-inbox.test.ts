import { describe, expect, it } from 'vitest';
import { badgeText, replyMailto, timeAgo } from '@/lib/organizer/inbox';

describe('inbox helpers', () => {
  const now = new Date('2026-12-02T12:00:00Z');
  it('timeAgo', () => {
    expect(timeAgo('2026-12-02T11:59:50Z', now)).toBe('now');
    expect(timeAgo('2026-12-02T11:48:00Z', now)).toBe('12 min');
    expect(timeAgo('2026-12-02T09:00:00Z', now)).toBe('3 h');
    expect(timeAgo('2026-12-01T10:00:00Z', now)).toBe('1 day');
    expect(timeAgo('2026-11-29T12:00:00Z', now)).toBe('3 days');
  });
  it('badgeText hides 0 and caps at 9+', () => {
    expect(badgeText(0)).toBe('');
    expect(badgeText(4)).toBe('4');
    expect(badgeText(12)).toBe('9+');
  });
  it('replyMailto addresses the sender and quotes the message', () => {
    const u = replyMailto({ email: 'pat@cafe.test', topic_name: 'Samples', message_text: 'Hi\nSamples please', received_at: '2026-12-02T12:00:00Z' });
    expect(u.startsWith('mailto:pat%40cafe.test?subject=Re%3A%20Samples&body=')).toBe(true);
    expect(decodeURIComponent(u.split('body=')[1])).toContain('> Hi\n> Samples please');
  });
});

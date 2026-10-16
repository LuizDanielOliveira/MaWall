import {
  AI_CHAT_DEADLINE_MS,
  AI_CHAT_EXTENDED_DEADLINE_MS,
  chatDeepDeadlineMs,
} from './chat-execution.policy';

describe('independent deep question deadline', () => {
  it('keeps ordinary and web canary deadlines unchanged', () => {
    expect(AI_CHAT_DEADLINE_MS).toBe(40_000);
    expect(AI_CHAT_EXTENDED_DEADLINE_MS).toBe(110_000);
    expect(chatDeepDeadlineMs()).toBe(120_000);
  });

  it('uses the configured deep deadline and bounds invalid values', () => {
    expect(chatDeepDeadlineMs(150_000)).toBe(150_000);
    expect(chatDeepDeadlineMs(600_000)).toBe(300_000);
    expect(chatDeepDeadlineMs(Number.NaN)).toBe(120_000);
    expect(chatDeepDeadlineMs(1_000)).toBe(120_000);
  });
});

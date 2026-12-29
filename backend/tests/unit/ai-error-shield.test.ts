import { describe, expect, it } from 'vitest';
import { CircuitBreaker } from '../../src/chatbot/ai-assistant/ai-error-shield.js';

describe('CircuitBreaker', () => {
  it('opens after reaching failure threshold and recovers via HALF_OPEN after cooldown', () => {
    let now = 1_000_000;
    const cb = new CircuitBreaker(3, 60_000, () => now);

    expect(cb.canRequest()).toBe(true);
    cb.recordFailure();
    cb.recordFailure();
    expect(cb.getSnapshot().state).toBe('CLOSED');
    expect(cb.canRequest()).toBe(true);

    cb.recordFailure();
    expect(cb.getSnapshot().state).toBe('OPEN');
    expect(cb.canRequest()).toBe(false);

    // Advance past cooldown -> transitions to HALF_OPEN
    now += 61_000;
    expect(cb.canRequest()).toBe(true);
    expect(cb.getSnapshot().state).toBe('HALF_OPEN');

    // Probe succeeds -> CLOSED again
    cb.recordSuccess();
    expect(cb.getSnapshot().state).toBe('CLOSED');
    expect(cb.getSnapshot().failureCount).toBe(0);
  });
});

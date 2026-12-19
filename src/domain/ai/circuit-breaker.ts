export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerSnapshot {
  state: CircuitState;
  failureCount: number;
  lastFailureAt: string | null;
  openedUntil: string | null;
}

export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private failureCount = 0;
  private lastFailureMs = 0;
  private openedUntilMs = 0;

  constructor(
    private readonly failureThreshold = 3,
    private readonly cooldownMs = 60_000,
    private readonly nowFn: () => number = () => Date.now(),
  ) {}

  public canRequest(): boolean {
    const now = this.nowFn();
    if (this.state === 'CLOSED') return true;
    if (this.state === 'OPEN') {
      if (now >= this.openedUntilMs) {
        this.state = 'HALF_OPEN';
        return true;
      }
      return false;
    }
    // HALF_OPEN allows one probe
    return true;
  }

  public recordSuccess(): void {
    this.state = 'CLOSED';
    this.failureCount = 0;
    this.openedUntilMs = 0;
  }

  public recordFailure(): void {
    const now = this.nowFn();
    this.lastFailureMs = now;
    this.failureCount += 1;

    if (this.state === 'HALF_OPEN' || this.failureCount >= this.failureThreshold) {
      this.state = 'OPEN';
      this.openedUntilMs = now + this.cooldownMs;
    }
  }

  public getSnapshot(): CircuitBreakerSnapshot {
    // Refresh transition display if cooldown expired
    if (this.state === 'OPEN' && this.nowFn() >= this.openedUntilMs) {
      this.state = 'HALF_OPEN';
    }
    return {
      state: this.state,
      failureCount: this.failureCount,
      lastFailureAt: this.lastFailureMs ? new Date(this.lastFailureMs).toISOString() : null,
      openedUntil: this.openedUntilMs ? new Date(this.openedUntilMs).toISOString() : null,
    };
  }
}

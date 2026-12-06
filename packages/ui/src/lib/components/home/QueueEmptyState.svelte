<div class="empty-queue" data-testid="queue-empty-state">
  <div class="empty-stripe" aria-hidden="true"></div>
  <div class="empty-inner">
    <div class="empty-horizon-art" aria-hidden="true">
      <svg viewBox="0 0 120 48" width="96" height="38" fill="none">
        <circle cx="60" cy="24" r="13" fill="#ddd6fe" stroke="#4f46e5" stroke-width="1.5" />
        <line x1="6" y1="28" x2="114" y2="28" stroke="#4f46e5" stroke-width="1.5" />
        <line x1="16" y1="34" x2="104" y2="34" stroke="#0891b2" stroke-width="1" stroke-dasharray="4 3" />
        <line x1="28" y1="40" x2="92" y2="40" stroke="#9333ea" stroke-width="1" stroke-dasharray="2 3" />
      </svg>
    </div>
    <h3 class="empty-title">Review queue is clear</h3>
    <p class="empty-copy">
      No open questions right now. Smooth sailing across the pastel horizon until your next statement arrives.
    </p>
  </div>
</div>

<style>
  .empty-queue {
    background: var(--cp-header-surreal-bg);
    border: 1px solid var(--cp-border);
    border-radius: var(--cp-radius-lg);
    overflow: hidden;
  }

  .empty-stripe {
    height: 3px;
    background: var(--cp-header-surreal-stripe);
  }

  .empty-inner {
    padding: var(--cp-space-5) var(--cp-space-4);
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: var(--cp-space-2);
  }

  .empty-horizon-art {
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .empty-title {
    margin: 0;
    font-size: 1.0625rem;
    font-weight: 700;
    color: var(--cp-text);
  }

  .empty-copy {
    margin: 0;
    max-width: 30rem;
    font-size: 0.9375rem;
    color: var(--cp-text-secondary);
  }
</style>

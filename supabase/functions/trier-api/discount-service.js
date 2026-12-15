import { TrierError, moneyToCents, reviewPriceBatch } from './integration.js';

// A targeted best-discount read can take about 40 s. Keep one product per
// scheduled run so the bounded deadline does not invalidate a whole batch.
const BATCH_SIZE = 1;

export class DiscountService {
  constructor({settings, clientForCodes, repository, policy, log = () => {}}) {
    Object.assign(this, {settings, clientForCodes, repository, policy, log});
  }

  async refresh({periodic = false} = {}) {
    if (!this.settings.enabled || (periodic && !this.settings.syncEnabled)) return {status: 'disabled'};
    const claim = await this.repository.claimDiscount(this.settings.intervalMinutes);
    if (!claim?.run_id) return {status: 'cached'};

    const started = Date.now();
    const result = {status: 'completed', requested: 0, updated: 0, errors: 0};
    try {
      const batch = await this.repository.discountBatch(claim.cursor_code, BATCH_SIZE);
      result.requested = batch.length;
      if (!batch.length) {
        result.cursor = null;
        await this.repository.finishDiscount(result, claim.run_id, null);
        return result;
      }

      const expected = new Set(batch.map(row => String(row.trier_reduced_code)));
      const client = this.clientForCodes(expected);
      const items = await client.products({deadline: started + (this.settings.syncDeadlineMs ?? 120000)});
      if (items.discountStatus !== 'checked') {
        throw new TrierError(items.discountError || 'discount_query_unavailable');
      }
      if (items.length !== expected.size || items.some(item => !expected.has(String(item.reducedCode))) ||
          new Set(items.map(item => String(item.reducedCode))).size !== expected.size) {
        throw new TrierError('discount_batch_identity_mismatch');
      }

      const review = reviewPriceBatch(items, batch, this.policy);
      result.candidatePriceChanges = review.changes;
      result.discountRemovals = review.removed;
      if (review.reason) {
        result.status = 'review_required';
        result.priceGuardReason = review.reason;
        result.cursor = claim.cursor_code ?? null;
        await this.repository.finishDiscount(result, claim.run_id, result.cursor);
        return result;
      }

      const payloads = items.map(item => {
        const priceCents = moneyToCents(item.price, this.policy.priceUnit);
        const regularPriceCents = item.regularPrice == null ? null : moneyToCents(item.regularPrice, this.policy.priceUnit);
        return {
          storeId: this.settings.storeId,
          reducedCode: String(item.reducedCode),
          priceCents,
          regularPriceCents,
          fetchedAt: new Date().toISOString()
        };
      });
      result.updated = await this.repository.applyDiscountBatch(payloads, claim.run_id);
      if (result.updated !== payloads.length) throw new TrierError('discount_batch_not_applied');

      result.cursor = String(batch.at(-1).trier_reduced_code);
    } catch (error) {
      result.status = 'failed';
      result.errors++;
      result.lastError = error instanceof TrierError ? error.code : 'discount_sync_failed';
      result.cursor = claim.cursor_code ?? null;
    }

    await this.repository.finishDiscount(result, claim.run_id, result.cursor);
    this.log({event: 'trier_discount_sync_completed', ...result, durationMs: Date.now() - started});
    return result;
  }
}

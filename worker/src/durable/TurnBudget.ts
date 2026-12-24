import { DurableObject } from 'cloudflare:workers'
import type { Env } from '../lib/types'
import { budgetState, readUsage, status, type Budget } from '../lib/turnBudget'

/** Single account-wide admission gate. No credentials or IP addresses are stored here. */
export class TurnBudget extends DurableObject<Env> {
  private sample?: { at: number; bytes: number }
  private pending?: Promise<{ at: number; bytes: number }>

  private async usage() {
    const now = Date.now()
    if (this.sample && now - this.sample.at < 30_000 &&
        new Date(this.sample.at).getUTCDate() === new Date(now).getUTCDate()) return this.sample
    if (!this.pending) {
      this.pending = readUsage(this.env.TURN_ACCOUNT_ID!, this.env.TURN_ANALYTICS_TOKEN!, now)
        .then(bytes => this.sample = { at: now, bytes })
        .finally(() => { this.pending = undefined })
    }
    return this.pending
  }

  async check(issue: boolean) {
    const sample = await this.usage()
    const store = this.ctx.storage
    return store.transaction(async txn => {
      const previous = await txn.get<Budget>('budget')
      const now = Date.now()
      const state = budgetState(previous, sample.bytes, now)
      if (state.month !== new Date(sample.at).toISOString().slice(0, 7)) throw Error('month')
      const info = status(state)
      // Reserve before contacting TURN, including ambiguous timeouts. Never roll back on client claims.
      if (issue && !info.reason) state.issued.push(now)
      if (issue || previous?.peak !== state.peak || previous.month !== state.month) await txn.put('budget', state)
      return { ...info, checkedAt: sample.at }
    })
  }
}

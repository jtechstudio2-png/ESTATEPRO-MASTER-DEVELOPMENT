import { randomUUID } from 'node:crypto';

import { sql, type Transaction } from 'kysely';
import { inject } from 'vitest';

import { createKysely } from '../../src/database/database.module.js';
import type { DB } from '../../src/database/schema.js';
import type { Fixtures } from './fixtures.js';

/**
 * Starts the purge of a document as members would (migration 0050): retention and purge have no
 * endpoints until D10-1, so the runtime role records them. A second owner drafts the policy and the
 * company owner approves it, archives the document, sets its retention to yesterday (the database's
 * own date) and starts the purge of every version.
 */
export async function startPurge(fx: Fixtures, company: { companyId: string; ownerUserId: string }, documentIds: string[]): Promise<void> {
  const second = await fx.member(company.companyId, { roleKey: 'company_owner' });
  const appDb = createKysely(inject('databaseUrls').app, 1, 'estatepro-tests-d10-purge');
  const asMember = <T,>(userId: string, fn: (tx: Transaction<DB>) => Promise<T>) =>
    appDb.transaction().execute(async (tx) => {
      await sql`select set_config('app.company_id', ${company.companyId}, true), set_config('app.user_id', ${userId}, true)`.execute(tx);
      return fn(tx);
    });
  try {
    const policy = await asMember(second.userId, (tx) =>
      tx
        .insertInto('documentRetentionPolicies')
        .values({ companyId: company.companyId, code: `test_${randomUUID().slice(0, 8)}`, name: 'Ended records', legalBasis: 'Test record only' })
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await asMember(company.ownerUserId, async (tx) => {
      await tx.updateTable('documentRetentionPolicies').set({ status: 'approved' }).where('id', '=', policy.id).execute();
      await tx
        .updateTable('documents')
        .set({ archivedAt: new Date(), archiveReason: 'Record ended', retentionUntil: sql<string>`current_date - 1`, retentionPolicyId: policy.id })
        .where('id', 'in', documentIds)
        .execute();
      await tx.updateTable('documentVersions').set({ purgeStartedAt: new Date(), purgeReason: 'Retention ended' }).where('documentId', 'in', documentIds).execute();
    });
  } finally {
    await appDb.destroy();
  }
}

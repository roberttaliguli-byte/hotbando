const fs = require('fs');
const path = require('path');

const files = [
  path.join(__dirname, '../database/schema.sql'),
  path.join(__dirname, '../database/migrations/20251028_add_payments_ledger.sql'),
  path.join(__dirname, '../database/migrations/20261128_payment_ledger_contract.sql'),
  path.join(__dirname, '../database/migrate-reseller-profit.js')
];
const finalColumns = [
  'business_id', 'partner_id', 'customer_id', 'order_reference',
  'payment_request_id', 'clickpesa_transaction_id', 'type', 'amount',
  'currency', 'status', 'provider', 'provider_ref', 'description',
  'metadata', 'created_at', 'updated_at'
];
const finalIndexes = [
  'uniq_ledger_clickpesa_transaction', 'idx_ledger_business', 'idx_ledger_partner',
  'idx_ledger_customer', 'idx_ledger_order', 'idx_ledger_type_status',
  'idx_ledger_provider_ref', 'idx_ledger_created'
];

describe('payment ledger migration contracts', () => {
  test.each(files.map((file) => [path.basename(file), file]))('%s defines the canonical columns and indexes', (_name, file) => {
    const sql = fs.readFileSync(file, 'utf8').toLowerCase();
    for (const column of finalColumns) expect(sql).toContain(column);
    for (const index of finalIndexes) expect(sql).toContain(index);
    expect(sql).toContain('payment_ledger');
  });

  test('durable reconciliation schema matches the upgrade migration contract', () => {
    const schema = fs.readFileSync(files[0], 'utf8').toLowerCase();
    const migration = fs.readFileSync(path.join(__dirname, '../database/migrations/20261129_durable_payment_reconciliation.sql'), 'utf8').toLowerCase();
    for (const fragment of [
      "enum('pending','processing','manual_review','completed')",
      'attempt_count', 'int unsigned', 'last_attempt_at', 'next_attempt_at',
      'locked_by', 'locked_until', 'last_error', 'idx_payment_reconciliation_due',
      'idx_payment_reconciliation_lock'
    ]) {
      expect(schema).toContain(fragment);
      expect(migration).toContain(fragment);
    }
    expect(migration).toContain('insert ignore into payment_reconciliation');
  });

  test('application fulfillment table matches the fresh schema and upgrade migration', () => {
    const schema = fs.readFileSync(files[0], 'utf8').toLowerCase();
    const migration = fs.readFileSync(path.join(__dirname, '../database/migrations/20261129_application_fulfillment.sql'), 'utf8').toLowerCase();
    for (const fragment of ['create table if not exists `applications`', '`password_hash`', '`order_reference`', '`user_id`', 'uniq_applications_order_reference']) {
      expect(schema).toContain(fragment);
      expect(migration).toContain(fragment);
    }
  });

  test('upgrade migration backfills only successful processed transactions idempotently', () => {
    const sql = fs.readFileSync(files[2], 'utf8').toLowerCase();
    expect(sql).toContain('where c.processed = 1');
    expect(sql).toContain("upper(c.status) in ('success', 'settled', 'completed')");
    expect(sql).toContain('not exists');
    expect(sql).toContain("'customer_phone', c.phone");
  });
});

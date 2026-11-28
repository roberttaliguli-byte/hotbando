// Reseller selling price (profit model), and a separate payment ledger table.
// Idempotent. Usage: node database/migrate-reseller-profit.js
const mysql = require('mysql2/promise');

async function main() {
    for (const key of ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME']) {
        if (!process.env[key]) throw new Error(`${key} must be set explicitly before running this migration`);
    }
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST,
        port: parseInt(process.env.DB_PORT || '3306', 10),
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
    });
    const dbName = process.env.DB_NAME;

    const [cols] = await conn.execute(
        "SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'vouchers' AND COLUMN_NAME = 'reseller_profit'",
        [dbName]
    );
    if (cols[0].c === 0) {
        await conn.execute('ALTER TABLE vouchers ADD COLUMN reseller_profit TINYINT(1) NOT NULL DEFAULT 0');
        console.log('✅ vouchers.reseller_profit added');
    } else {
        console.log('ℹ️ vouchers.reseller_profit already exists');
    }

    // Keep this DDL aligned with schema.sql and the tracked ledger migration.
    await conn.execute(`CREATE TABLE IF NOT EXISTS payment_ledger (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NULL,
        partner_id BIGINT UNSIGNED NULL,
        customer_id BIGINT UNSIGNED NULL,
        order_reference VARCHAR(128) NULL,
        payment_request_id BIGINT UNSIGNED NULL,
        clickpesa_transaction_id BIGINT UNSIGNED NULL,
        type ENUM('payment','payout','refund','reversal') NOT NULL,
        amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
        currency VARCHAR(8) NOT NULL DEFAULT 'TZS',
        status VARCHAR(32) NOT NULL DEFAULT 'pending',
        provider VARCHAR(32) NOT NULL DEFAULT 'clickpesa',
        provider_ref VARCHAR(128) NULL,
        description TEXT NULL,
        metadata JSON NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_ledger_clickpesa_transaction (clickpesa_transaction_id),
        INDEX idx_ledger_business (business_id),
        INDEX idx_ledger_partner (partner_id),
        INDEX idx_ledger_customer (customer_id),
        INDEX idx_ledger_order (order_reference),
        INDEX idx_ledger_type_status (type, status),
        INDEX idx_ledger_provider_ref (provider_ref),
        INDEX idx_ledger_created (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

    const ledgerIndexes = [
        ['uniq_ledger_clickpesa_transaction', 'UNIQUE KEY uniq_ledger_clickpesa_transaction (clickpesa_transaction_id)'],
        ['idx_ledger_business', 'KEY idx_ledger_business (business_id)'],
        ['idx_ledger_partner', 'KEY idx_ledger_partner (partner_id)'],
        ['idx_ledger_customer', 'KEY idx_ledger_customer (customer_id)'],
        ['idx_ledger_order', 'KEY idx_ledger_order (order_reference)'],
        ['idx_ledger_type_status', 'KEY idx_ledger_type_status (type, status)'],
        ['idx_ledger_provider_ref', 'KEY idx_ledger_provider_ref (provider_ref)'],
        ['idx_ledger_created', 'KEY idx_ledger_created (created_at)'],
    ];
    for (const [name, definition] of ledgerIndexes) {
        const [[index]] = await conn.execute(
            'SELECT COUNT(*) AS count FROM information_schema.statistics WHERE table_schema = ? AND table_name = ? AND index_name = ?',
            [dbName, 'payment_ledger', name]
        );
        if (!Number(index.count)) await conn.execute(`ALTER TABLE payment_ledger ADD ${definition}`);
    }

    await conn.execute(`
        INSERT INTO payment_ledger
          (business_id, partner_id, customer_id, order_reference, clickpesa_transaction_id,
           type, amount, currency, status, provider, provider_ref, description, metadata)
        SELECT NULL, l.franchise_owner_id, c.user_id, c.order_reference, c.id,
               'payment', c.amount, 'TZS', 'completed', 'clickpesa', c.clickpesa_id,
               c.purpose, JSON_OBJECT('extra', c.extra_data, 'customer_phone', c.phone)
        FROM clickpesa_transactions c
        LEFT JOIN mikrotiks m
          ON m.router_id = JSON_UNQUOTE(JSON_EXTRACT(c.extra_data, '$.router_id'))
        LEFT JOIN locations l ON l.id = m.location_id
        WHERE c.processed = 1
          AND UPPER(c.status) IN ('SUCCESS', 'SETTLED', 'COMPLETED')
          AND NOT EXISTS (
            SELECT 1 FROM payment_ledger pl WHERE pl.clickpesa_transaction_id = c.id
          )
    `);
    console.log('✅ payment_ledger ready');

    await conn.end();
}

main().catch((err) => {
    console.error('❌ Migration failed:', err.message);
    process.exit(1);
});

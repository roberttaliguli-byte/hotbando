-- Canonical ClickPesa financial ledger. The legacy `payments` table remains
-- package activation history and must not be repurposed as a financial ledger.
CREATE TABLE IF NOT EXISTS `payment_ledger` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `business_id` BIGINT UNSIGNED NULL,
  `partner_id` BIGINT UNSIGNED NULL,
  `customer_id` BIGINT UNSIGNED NULL,
  `order_reference` VARCHAR(128) NULL,
  `payment_request_id` BIGINT UNSIGNED NULL,
  `clickpesa_transaction_id` BIGINT UNSIGNED NULL,
  `type` ENUM('payment','payout','refund','reversal') NOT NULL,
  `amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `currency` VARCHAR(8) NOT NULL DEFAULT 'TZS',
  `status` VARCHAR(32) NOT NULL DEFAULT 'pending',
  `provider` VARCHAR(32) NOT NULL DEFAULT 'clickpesa',
  `provider_ref` VARCHAR(128) NULL,
  `description` TEXT NULL,
  `metadata` JSON NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ledger_business` (`business_id`),
  KEY `idx_ledger_partner` (`partner_id`),
  KEY `idx_ledger_customer` (`customer_id`),
  KEY `idx_ledger_order` (`order_reference`),
  KEY `idx_ledger_type_status` (`type`, `status`),
  KEY `idx_ledger_provider_ref` (`provider_ref`),
  KEY `idx_ledger_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A transaction can have at most one canonical payment row. NULL values are
-- allowed for non-ClickPesa ledger entries and retain MySQL's normal NULL
-- uniqueness behaviour. Existing duplicates cause a visible migration error;
-- they must be reconciled rather than silently deleted.
SET @hb_ledger_unique_exists = (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND table_name = 'payment_ledger'
    AND index_name = 'uniq_ledger_clickpesa_transaction'
);
SET @hb_ledger_unique_ddl = IF(
  @hb_ledger_unique_exists = 0,
  'ALTER TABLE payment_ledger ADD UNIQUE KEY uniq_ledger_clickpesa_transaction (clickpesa_transaction_id)',
  'SELECT 1'
);
PREPARE hb_ledger_unique_stmt FROM @hb_ledger_unique_ddl;
EXECUTE hb_ledger_unique_stmt;
DEALLOCATE PREPARE hb_ledger_unique_stmt;

-- Preserve the auditable history for already-fulfilled ClickPesa transactions.
-- This is repeatable because the unique transaction key is checked first.
INSERT INTO payment_ledger
  (business_id, partner_id, customer_id, order_reference, clickpesa_transaction_id,
   type, amount, currency, status, provider, provider_ref, description, metadata)
SELECT NULL,
       l.franchise_owner_id,
       c.user_id,
       c.order_reference,
       c.id,
       'payment',
       c.amount,
       'TZS',
       'completed',
       'clickpesa',
       c.clickpesa_id,
       c.purpose,
       JSON_OBJECT('extra', c.extra_data)
FROM clickpesa_transactions c
LEFT JOIN mikrotiks m
  ON m.router_id = JSON_UNQUOTE(JSON_EXTRACT(c.extra_data, '$.router_id'))
LEFT JOIN locations l
  ON l.id = m.location_id
WHERE c.processed = 1
  AND UPPER(c.status) IN ('SUCCESS', 'SETTLED', 'COMPLETED')
  AND NOT EXISTS (
    SELECT 1 FROM payment_ledger pl
    WHERE pl.clickpesa_transaction_id = c.id
  );

-- Durable, multi-worker-safe ClickPesa reconciliation queue.
CREATE TABLE IF NOT EXISTS payment_reconciliation (
  order_reference VARCHAR(64) NOT NULL,
  state ENUM('pending','processing','manual_review','completed') NOT NULL DEFAULT 'pending',
  attempt_count INT UNSIGNED NOT NULL DEFAULT 0,
  last_attempt_at DATETIME NULL,
  next_attempt_at DATETIME NULL DEFAULT CURRENT_TIMESTAMP,
  locked_by VARCHAR(64) NULL,
  locked_until DATETIME NULL,
  last_error TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (order_reference),
  KEY idx_payment_reconciliation_due (state, next_attempt_at),
  KEY idx_payment_reconciliation_lock (locked_until)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Include previously unprocessed transactions. Existing queue state is kept.
INSERT IGNORE INTO payment_reconciliation (order_reference, state, next_attempt_at)
SELECT order_reference, 'pending', NOW()
FROM clickpesa_transactions
WHERE processed = 0
  AND purpose IN ('package_purchase','wallet_topup','reseller_topup','sponsor_deposit','application_fee')
  AND UPPER(COALESCE(status, '')) NOT IN ('FAILED','CANCELLED','CANCELED','EXPIRED','REFUNDED');

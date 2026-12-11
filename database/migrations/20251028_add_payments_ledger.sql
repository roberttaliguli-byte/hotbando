-- Historical alternate ledger shape is not used by this application. Runtime
-- code expects the canonical user_id/package_id/activated table in schema.sql.
-- CREATE TABLE IF NOT EXISTS previously hid this conflict by silently doing
-- nothing on fresh installs. Fail clearly if the canonical base schema is not
-- installed; never replace or reinterpret payment records here.
DELIMITER $$
DROP PROCEDURE IF EXISTS hb_validate_canonical_payments$$
CREATE PROCEDURE hb_validate_canonical_payments()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments'
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Canonical payments table missing; apply database/schema.sql first';
  END IF;
  IF (SELECT COUNT(*) FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments'
        AND COLUMN_NAME IN ('user_id', 'package_id', 'amount', 'payment_method', 'status', 'activated')) <> 6 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'payments schema conflicts with application contract; manual review required';
  END IF;
END$$
CALL hb_validate_canonical_payments()$$
DROP PROCEDURE hb_validate_canonical_payments$$
DELIMITER ;

-- MySQL 8.0. Enforce uniqueness for non-empty router tunnel IP assignments.
-- Existing blank/whitespace values map to NULL, so legacy unallocated routers
-- remain valid. No router records are rewritten. Duplicate non-empty values
-- abort the migration before it alters the table.
DELIMITER $$
DROP PROCEDURE IF EXISTS hb_20261211_add_wireguard_ip_index$$
CREATE PROCEDURE hb_20261211_add_wireguard_ip_index()
BEGIN
  DECLARE v_count INT DEFAULT 0;
  DECLARE v_columns TEXT DEFAULT NULL;
  DECLARE v_non_unique INT DEFAULT NULL;
  DECLARE v_expression TEXT DEFAULT NULL;
  DECLARE v_expected_expression TEXT DEFAULT NULL;

  SET v_expected_expression = CONCAT('nullif(trim(wireguard_ip),', CHAR(39), CHAR(39), ')');

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'mikrotiks'
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Required mikrotiks table is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'mikrotiks' AND COLUMN_NAME = 'wireguard_ip'
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Required wireguard_ip column is missing';
  END IF;

  IF EXISTS (
    SELECT NULLIF(TRIM(`wireguard_ip`), '') AS allocated_ip
    FROM `mikrotiks`
    WHERE NULLIF(TRIM(`wireguard_ip`), '') IS NOT NULL
    GROUP BY allocated_ip HAVING COUNT(*) > 1
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Duplicate non-empty WireGuard IPs exist; resolve router ownership before migration';
  END IF;

  SELECT COUNT(*), MAX(GENERATION_EXPRESSION)
  INTO v_count, v_expression
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'mikrotiks'
    AND COLUMN_NAME = 'wireguard_ip_unique';

  -- MySQL 8.0.46 decorates string literals in generated-column metadata with
  -- the _utf8mb4 introducer and escapes quote bytes with backslashes. Compare
  -- the expression semantically after removing those metadata-only tokens,
  -- along with identifier quoting/whitespace, so the schema.sql definition is
  -- accepted instead of being mistaken for a conflicting generated column.
  SET v_expression = LOWER(REGEXP_REPLACE(
    REPLACE(REPLACE(v_expression, '_utf8mb4', ''), CHAR(92), ''),
    '[`[:space:]]', ''
  ));

  IF v_count = 0 THEN
    ALTER TABLE `mikrotiks`
      ADD COLUMN `wireguard_ip_unique` VARCHAR(50)
      GENERATED ALWAYS AS (NULLIF(TRIM(`wireguard_ip`), '')) STORED;
  ELSEIF v_expression IS NULL OR v_expression <> v_expected_expression THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'wireguard_ip_unique exists with an unexpected definition; manual review required';
  END IF;

  SELECT COUNT(*), GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX), MIN(NON_UNIQUE)
  INTO v_count, v_columns, v_non_unique
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'mikrotiks'
    AND INDEX_NAME = 'uq_mikrotiks_wireguard_ip';

  IF v_count > 0 AND (v_columns <> 'wireguard_ip_unique' OR v_non_unique <> 0) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Existing WireGuard IP index conflicts; manual review is required';
  END IF;

  IF v_count = 0 THEN
    ALTER TABLE `mikrotiks`
      ADD UNIQUE KEY `uq_mikrotiks_wireguard_ip` (`wireguard_ip_unique`);
  END IF;
END$$
DELIMITER ;

CALL hb_20261211_add_wireguard_ip_index();
DROP PROCEDURE hb_20261211_add_wireguard_ip_index;

-- Rollback (manual, only if this migration's index and generated column are
-- still present and no newer schema depends on them):
-- ALTER TABLE `mikrotiks` DROP INDEX `uq_mikrotiks_wireguard_ip`, DROP COLUMN `wireguard_ip_unique`;

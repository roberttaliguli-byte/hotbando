-- MySQL 8.0+ idempotent migration: bind each v3 enrollment session to the
-- MikroTik model selected by the admin before Step 1 is generated.

DELIMITER $$
DROP PROCEDURE IF EXISTS hb_rb3011_add_column$$
CREATE PROCEDURE hb_rb3011_add_column(IN p_table VARCHAR(64), IN p_column VARCHAR(64), IN p_definition TEXT)
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'router_provisioning_sessions table is required for RB3011 model enrollment';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND COLUMN_NAME = p_column) THEN
    SET @hb_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN ', p_definition);
    PREPARE hb_stmt FROM @hb_ddl;
    EXECUTE hb_stmt;
    DEALLOCATE PREPARE hb_stmt;
  END IF;
END$$
DELIMITER ;

CALL hb_rb3011_add_column(
    'router_provisioning_sessions',
    'target_model',
    '`target_model` VARCHAR(64) NULL AFTER `target_serial_normalized`'
);

DROP PROCEDURE IF EXISTS hb_rb3011_add_column;

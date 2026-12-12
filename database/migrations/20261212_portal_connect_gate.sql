-- MySQL 8.0+ idempotent migration for:
-- 1. pending_package_grants (gifted packages waiting for recipient's first connect)
-- 2. portal_connect_until / portal_connect_router_id (one-time captive-portal MAC connect gate)
-- 3. Zero default free data on signup (internet requires package, voucher, or ad reward)

CREATE TABLE IF NOT EXISTS `pending_package_grants` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `user_id` INT NOT NULL,
  `package_id` INT NOT NULL,
  `order_reference` VARCHAR(64) NOT NULL,
  `purchased_by_phone` VARCHAR(20) NULL,
  `status` VARCHAR(10) NOT NULL DEFAULT 'pending',
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `claimed_at` DATETIME NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_pending_grant_order` (`order_reference`),
  KEY `idx_pending_grants_user` (`user_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DELIMITER $$
DROP PROCEDURE IF EXISTS hb_portal_gate_add_column$$
CREATE PROCEDURE hb_portal_gate_add_column(IN p_table VARCHAR(64), IN p_column VARCHAR(64), IN p_definition TEXT)
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND COLUMN_NAME = p_column) THEN
    SET @hb_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN ', p_definition);
    PREPARE hb_stmt FROM @hb_ddl;
    EXECUTE hb_stmt;
    DEALLOCATE PREPARE hb_stmt;
  END IF;
END$$
DELIMITER ;

CALL hb_portal_gate_add_column('users', 'portal_connect_until', '`portal_connect_until` DATETIME NULL AFTER `last_free_used`');
CALL hb_portal_gate_add_column('users', 'portal_connect_router_id', '`portal_connect_router_id` VARCHAR(64) NULL AFTER `portal_connect_until`');
DROP PROCEDURE IF EXISTS hb_portal_gate_add_column;

UPDATE `system_settings`
   SET `setting_value` = '0'
 WHERE `setting_key` = 'default_free_data_mb'
   AND `setting_value` <> '0';

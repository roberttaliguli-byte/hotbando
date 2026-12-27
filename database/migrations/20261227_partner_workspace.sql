-- MySQL 8.0+ idempotent migration: Embedded HotBando Partner Workspace
-- (partner_profiles, multi-CTA/scheduled/paid ads, and partner-owned Soko products)

DELIMITER $$

DROP PROCEDURE IF EXISTS hb_partner_add_column$$
CREATE PROCEDURE hb_partner_add_column(IN p_table VARCHAR(64), IN p_column VARCHAR(64), IN p_definition TEXT)
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table)
     AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND COLUMN_NAME = p_column) THEN
    SET @hb_pddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN ', p_definition);
    PREPARE hb_pstmt FROM @hb_pddl;
    EXECUTE hb_pstmt;
    DEALLOCATE PREPARE hb_pstmt;
  END IF;
END$$

DROP PROCEDURE IF EXISTS hb_partner_add_index$$
CREATE PROCEDURE hb_partner_add_index(IN p_table VARCHAR(64), IN p_index VARCHAR(64), IN p_ddl TEXT)
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table)
     AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND INDEX_NAME = p_index) THEN
    SET @hb_piddl = CONCAT('ALTER TABLE `', p_table, '` ADD ', p_ddl);
    PREPARE hb_pistmt FROM @hb_piddl;
    EXECUTE hb_pistmt;
    DEALLOCATE PREPARE hb_pistmt;
  END IF;
END$$

DELIMITER ;

CREATE TABLE IF NOT EXISTS `partner_profiles` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `user_id` INT(11) NOT NULL,
  `account_code` VARCHAR(16) NOT NULL,
  `business_name` VARCHAR(255) NOT NULL,
  `partnership_type` ENUM('advertiser', 'bank', 'merchant') NOT NULL DEFAULT 'advertiser',
  `business_category` VARCHAR(64) NOT NULL DEFAULT 'retail',
  `contact_person` VARCHAR(255) NOT NULL,
  `phone` VARCHAR(30) NOT NULL,
  `email` VARCHAR(255) NOT NULL,
  `city` VARCHAR(120) NULL,
  `website` VARCHAR(500) NULL,
  `promotion_note` TEXT NULL,
  `status` ENUM('pending', 'approved', 'info', 'rejected') NOT NULL DEFAULT 'pending',
  `admin_note` TEXT NULL,
  `reviewed_by` INT(11) NULL,
  `reviewed_at` DATETIME NULL,
  `enrolled_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_partner_profile_user` (`user_id`),
  UNIQUE KEY `uq_partner_account_code` (`account_code`),
  KEY `idx_partner_status` (`status`),
  CONSTRAINT `fk_partner_profiles_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CALL hb_partner_add_column('ads', 'ctas_json', '`ctas_json` TEXT NULL');
CALL hb_partner_add_column('ads', 'product_id', '`product_id` INT NULL');
CALL hb_partner_add_column('ads', 'schedule_start', '`schedule_start` DATETIME NULL');
CALL hb_partner_add_column('ads', 'schedule_hours', '`schedule_hours` INT NULL');
CALL hb_partner_add_column('ads', 'payment_status', "`payment_status` ENUM('draft','unpaid','pending','paid','failed') NOT NULL DEFAULT 'draft'");
CALL hb_partner_add_column('ads', 'payment_method', '`payment_method` VARCHAR(32) NULL');
CALL hb_partner_add_column('ads', 'payment_phone', '`payment_phone` VARCHAR(30) NULL');
CALL hb_partner_add_column('ads', 'payment_order_reference', '`payment_order_reference` VARCHAR(100) NULL');
CALL hb_partner_add_column('ads', 'paid_at', '`paid_at` DATETIME NULL');
CALL hb_partner_add_index('ads', 'idx_ads_product', 'KEY `idx_ads_product` (`product_id`)');
CALL hb_partner_add_index('ads', 'idx_ads_pay_order', 'KEY `idx_ads_pay_order` (`payment_order_reference`)');

CALL hb_partner_add_column('soko_products', 'partner_id', '`partner_id` INT NULL');
CALL hb_partner_add_column('soko_products', 'sku', '`sku` VARCHAR(64) NULL');
CALL hb_partner_add_column('soko_products', 'product_link', '`product_link` VARCHAR(500) NULL');
CALL hb_partner_add_column('soko_products', 'status', "`status` ENUM('active','draft','out') NOT NULL DEFAULT 'active'");
CALL hb_partner_add_index('soko_products', 'idx_soko_partner', 'KEY `idx_soko_partner` (`partner_id`)');

DROP PROCEDURE IF EXISTS hb_partner_add_column;
DROP PROCEDURE IF EXISTS hb_partner_add_index;

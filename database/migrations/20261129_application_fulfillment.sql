-- Applications are created by the public partner application flow. Keep this
-- table available in fresh and upgraded databases for application_fee payment
-- fulfillment. CREATE IF NOT EXISTS is safe for installations that already
-- have the application table from an out-of-band setup.
CREATE TABLE IF NOT EXISTS `applications` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `role` VARCHAR(50) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `email` VARCHAR(255) NULL,
  `phone` VARCHAR(20) NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `company` VARCHAR(255) NULL,
  `location` VARCHAR(255) NULL,
  `business_type` VARCHAR(100) NULL,
  `notes` TEXT NULL,
  `fee_amount` DECIMAL(12,2) NOT NULL DEFAULT 0,
  `status` VARCHAR(32) NOT NULL DEFAULT 'pending',
  `user_id` INT(11) NULL,
  `order_reference` VARCHAR(64) NULL,
  `clickpesa_response` JSON NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_applications_order_reference` (`order_reference`),
  KEY `idx_applications_phone_status` (`phone`, `status`),
  KEY `idx_applications_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DELIMITER $$
DROP PROCEDURE IF EXISTS hb_ensure_application_column$$
CREATE PROCEDURE hb_ensure_application_column(IN column_name_arg VARCHAR(64), IN definition_arg TEXT)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'applications'
       AND column_name = column_name_arg
  ) THEN
    SET @hb_application_ddl = CONCAT('ALTER TABLE applications ADD COLUMN ', definition_arg);
    PREPARE hb_application_stmt FROM @hb_application_ddl;
    EXECUTE hb_application_stmt;
    DEALLOCATE PREPARE hb_application_stmt;
  END IF;
END$$
DELIMITER ;

-- Existing installations may have an application table with only part of the
-- current controller contract. Add missing fields without rewriting rows.
CALL hb_ensure_application_column('role', '`role` VARCHAR(50) NULL');
CALL hb_ensure_application_column('name', '`name` VARCHAR(255) NULL');
CALL hb_ensure_application_column('email', '`email` VARCHAR(255) NULL');
CALL hb_ensure_application_column('phone', '`phone` VARCHAR(20) NULL');
CALL hb_ensure_application_column('password_hash', '`password_hash` VARCHAR(255) NULL');
CALL hb_ensure_application_column('company', '`company` VARCHAR(255) NULL');
CALL hb_ensure_application_column('location', '`location` VARCHAR(255) NULL');
CALL hb_ensure_application_column('business_type', '`business_type` VARCHAR(100) NULL');
CALL hb_ensure_application_column('notes', '`notes` TEXT NULL');
CALL hb_ensure_application_column('fee_amount', '`fee_amount` DECIMAL(12,2) NULL');
CALL hb_ensure_application_column('status', '`status` VARCHAR(32) NULL');
CALL hb_ensure_application_column('user_id', '`user_id` INT(11) NULL');
CALL hb_ensure_application_column('order_reference', '`order_reference` VARCHAR(64) NULL');
CALL hb_ensure_application_column('clickpesa_response', '`clickpesa_response` JSON NULL');
CALL hb_ensure_application_column('created_at', '`created_at` DATETIME NULL DEFAULT CURRENT_TIMESTAMP');
CALL hb_ensure_application_column('updated_at', '`updated_at` DATETIME NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
DROP PROCEDURE hb_ensure_application_column;

SET @hb_app_order_index_exists = (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'applications'
     AND index_name = 'uniq_applications_order_reference'
);
SET @hb_app_order_index_ddl = IF(
  @hb_app_order_index_exists = 0,
  'ALTER TABLE applications ADD UNIQUE KEY uniq_applications_order_reference (order_reference)',
  'SELECT 1'
);
PREPARE hb_app_order_index_stmt FROM @hb_app_order_index_ddl;
EXECUTE hb_app_order_index_stmt;
DEALLOCATE PREPARE hb_app_order_index_stmt;

SET @hb_app_phone_index_exists = (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'applications'
     AND index_name = 'idx_applications_phone_status'
);
SET @hb_app_phone_index_ddl = IF(
  @hb_app_phone_index_exists = 0,
  'ALTER TABLE applications ADD KEY idx_applications_phone_status (phone, status)',
  'SELECT 1'
);
PREPARE hb_app_phone_index_stmt FROM @hb_app_phone_index_ddl;
EXECUTE hb_app_phone_index_stmt;
DEALLOCATE PREPARE hb_app_phone_index_stmt;

SET @hb_app_user_index_exists = (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'applications'
     AND index_name = 'idx_applications_user'
);
SET @hb_app_user_index_ddl = IF(
  @hb_app_user_index_exists = 0,
  'ALTER TABLE applications ADD KEY idx_applications_user (user_id)',
  'SELECT 1'
);
PREPARE hb_app_user_index_stmt FROM @hb_app_user_index_ddl;
EXECUTE hb_app_user_index_stmt;
DEALLOCATE PREPARE hb_app_user_index_stmt;

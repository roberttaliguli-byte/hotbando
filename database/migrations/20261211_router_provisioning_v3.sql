-- MySQL 8.0+ idempotent migration for owner-issued v3 router enrollment,
-- scoped per-router credentials, and configuration confirmation state.

DELIMITER $$
DROP PROCEDURE IF EXISTS hb_prov3_add_column$$
CREATE PROCEDURE hb_prov3_add_column(IN p_table VARCHAR(64), IN p_column VARCHAR(64), IN p_definition TEXT)
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Required table is missing for router provisioning v3 migration';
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

CALL hb_prov3_add_column('mikrotiks', 'last_heartbeat_at', '`last_heartbeat_at` DATETIME NULL AFTER `last_seen`');
CALL hb_prov3_add_column('mikrotiks', 'last_poll_at', '`last_poll_at` DATETIME NULL AFTER `last_heartbeat_at`');
CALL hb_prov3_add_column('mikrotiks', 'config_revision', '`config_revision` VARCHAR(64) NULL AFTER `last_poll_at`');
CALL hb_prov3_add_column('mikrotiks', 'reported_config_revision', '`reported_config_revision` VARCHAR(64) NULL AFTER `config_revision`');
DROP PROCEDURE IF EXISTS hb_prov3_add_column;

CREATE TABLE IF NOT EXISTS `router_provisioning_sessions` (
  `session_id` CHAR(36) NOT NULL,
  `owner_user_id` INT(11) NOT NULL,
  `target_router_id` VARCHAR(50) NULL,
  `target_serial_normalized` VARCHAR(100) NOT NULL,
  `issued_serial_guard` VARCHAR(100) GENERATED ALWAYS AS (CASE WHEN `state` = 'issued' THEN `target_serial_normalized` ELSE NULL END) STORED,
  `secret_hash` CHAR(64) NOT NULL,
  `secret_encrypted` TEXT NULL,
  `preparation_token_hash` CHAR(64) NULL,
  `preparation_token_encrypted` TEXT NULL,
  `preparation_verified_at` DATETIME NULL,
  `preparation_serial_normalized` VARCHAR(100) NULL,
  `preparation_identity` VARCHAR(255) NULL,
  `preparation_model` VARCHAR(255) NULL,
  `preparation_firmware_version` VARCHAR(100) NULL,
  `preparation_routeros_version` VARCHAR(100) NULL,
  `registration_received_at` DATETIME NULL,
  `registration_verified_at` DATETIME NULL,
  `state` ENUM('issued', 'consumed', 'expired', 'revoked', 'failed') NOT NULL DEFAULT 'issued',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `expires_at` DATETIME NOT NULL,
  `consumed_at` DATETIME NULL,
  `revoked_at` DATETIME NULL,
  `failed_at` DATETIME NULL,
  `router_id` VARCHAR(50) NULL,
  PRIMARY KEY (`session_id`),
  UNIQUE KEY `uq_rps_secret_hash` (`secret_hash`),
  UNIQUE KEY `uq_rps_one_issued_per_serial` (`issued_serial_guard`),
  KEY `idx_rps_owner_created` (`owner_user_id`, `created_at`),
  KEY `idx_rps_expires_state` (`state`, `expires_at`),
  KEY `idx_rps_preparation_token` (`preparation_token_hash`),
  CONSTRAINT `fk_rps_owner` FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_rps_target_router` FOREIGN KEY (`target_router_id`) REFERENCES `mikrotiks`(`router_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_rps_router` FOREIGN KEY (`router_id`) REFERENCES `mikrotiks`(`router_id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `router_credentials` (
  `router_id` VARCHAR(50) NOT NULL,
  `heartbeat_token_hash` CHAR(64) NOT NULL,
  `heartbeat_token_encrypted` TEXT NOT NULL,
  `poll_token_hash` CHAR(64) NOT NULL,
  `poll_token_encrypted` TEXT NOT NULL,
  `management_token_hash` CHAR(64) NOT NULL,
  `management_token_encrypted` TEXT NOT NULL,
  `config_mac_key_encrypted` TEXT NOT NULL,
  `pending_heartbeat_token_hash` CHAR(64) NULL,
  `pending_heartbeat_token_encrypted` TEXT NULL,
  `pending_poll_token_hash` CHAR(64) NULL,
  `pending_poll_token_encrypted` TEXT NULL,
  `pending_management_token_hash` CHAR(64) NULL,
  `pending_management_token_encrypted` TEXT NULL,
  `pending_config_mac_key_encrypted` TEXT NULL,
  `pending_expires_at` DATETIME NULL,
  `pending_verified_at` DATETIME NULL,
  `generation` INT NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `rotated_at` DATETIME NULL,
  `revoked_at` DATETIME NULL,
  PRIMARY KEY (`router_id`),
  KEY `idx_rc_revoked` (`revoked_at`),
  CONSTRAINT `fk_rc_router` FOREIGN KEY (`router_id`) REFERENCES `mikrotiks`(`router_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

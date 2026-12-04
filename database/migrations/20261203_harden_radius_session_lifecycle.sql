-- Correlate FreeRADIUS connection-log events by NAS/session/generation and
-- retain closed usage counters long enough to deduplicate delayed retries.
ALTER TABLE `user_connection_logs`
  ADD COLUMN IF NOT EXISTS `nas_identity` VARCHAR(256) NULL AFTER `ip_address`,
  ADD COLUMN IF NOT EXISTS `acct_session_id` VARCHAR(128) NULL AFTER `nas_identity`,
  ADD COLUMN IF NOT EXISTS `session_generation` BIGINT UNSIGNED NOT NULL DEFAULT 1 AFTER `acct_session_id`;

ALTER TABLE `radius_usage_sessions`
  MODIFY COLUMN `nas_identity` VARCHAR(256) NOT NULL,
  ADD COLUMN IF NOT EXISTS `session_generation` BIGINT UNSIGNED NOT NULL DEFAULT 1 AFTER `acct_session_id`,
  ADD COLUMN IF NOT EXISTS `ended_at` DATETIME NULL AFTER `last_accounting_at`,
  ADD INDEX IF NOT EXISTS `idx_radius_session_lifecycle` (`ended_at`, `last_accounting_at`);

-- Replace the first implementation's NAS/session/action key so a safely
-- recognized reuse of an Acct-Session-Id receives its own generation record.
SET @schema_name = DATABASE();
SET @has_log_session_key = (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = @schema_name
    AND TABLE_NAME = 'user_connection_logs'
    AND INDEX_NAME = 'uniq_radius_log_session_action'
);
SET @ddl = IF(
  @has_log_session_key > 0,
  'ALTER TABLE `user_connection_logs` DROP INDEX `uniq_radius_log_session_action`',
  'SELECT 1'
);
PREPARE radius_log_drop_stmt FROM @ddl;
EXECUTE radius_log_drop_stmt;
DEALLOCATE PREPARE radius_log_drop_stmt;

SET @has_log_session_key = (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = @schema_name
    AND TABLE_NAME = 'user_connection_logs'
    AND INDEX_NAME = 'uniq_radius_log_session_action'
);
SET @ddl = IF(
  @has_log_session_key = 0,
  'ALTER TABLE `user_connection_logs` ADD UNIQUE KEY `uniq_radius_log_session_action` (`nas_identity`, `acct_session_id`, `session_generation`, `action`)',
  'SELECT 1'
);
PREPARE radius_log_add_stmt FROM @ddl;
EXECUTE radius_log_add_stmt;
DEALLOCATE PREPARE radius_log_add_stmt;

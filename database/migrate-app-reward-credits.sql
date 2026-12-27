-- Pending reward credits earned in the HotBando normal (off-WiFi) app.
-- Credits become real free_bytes only when the customer is verified on HotBando WiFi.
CREATE TABLE IF NOT EXISTS `app_reward_credits` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `user_id` INT(11) NULL,
  `device_token` VARCHAR(64) NULL,
  `ad_id` INT(11) NULL,
  `credit_type` VARCHAR(32) NOT NULL DEFAULT 'ad_click',
  `reward_bytes` BIGINT NOT NULL DEFAULT 0,
  `status` ENUM('pending', 'redeemed') NOT NULL DEFAULT 'pending',
  `redeemed_at` DATETIME NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_arc_user_status` (`user_id`, `status`),
  KEY `idx_arc_device_status` (`device_token`, `status`),
  KEY `idx_arc_identity_ad_created` (`user_id`, `ad_id`, `created_at`),
  KEY `idx_arc_device_ad_created` (`device_token`, `ad_id`, `created_at`),
  KEY `idx_arc_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Track distinct customer accounts seen per client device MAC address so a single
-- device can register/use up to 3 accounts (phone numbers) maximum.
CREATE TABLE IF NOT EXISTS `device_mac_accounts` (
  `mac_hex` CHAR(12) NOT NULL,
  `user_id` INT(11) NOT NULL,
  `phone_number` VARCHAR(20) NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`mac_hex`, `user_id`),
  KEY `idx_dma_mac` (`mac_hex`),
  CONSTRAINT `fk_dma_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

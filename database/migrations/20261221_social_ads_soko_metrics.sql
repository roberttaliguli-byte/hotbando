-- MySQL 8.0+ idempotent migration: Social Scroll Ads, Green/Orange CTAs,
-- Real Likes & Comments, Soko Commodities & Orders, and Admin Analytics.

DELIMITER $$

DROP PROCEDURE IF EXISTS hb_social_add_column$$
CREATE PROCEDURE hb_social_add_column(IN p_table VARCHAR(64), IN p_column VARCHAR(64), IN p_definition TEXT)
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table)
     AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND COLUMN_NAME = p_column) THEN
    SET @hb_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN ', p_definition);
    PREPARE hb_stmt FROM @hb_ddl;
    EXECUTE hb_stmt;
    DEALLOCATE PREPARE hb_stmt;
  END IF;
END$$

DELIMITER ;

CALL hb_social_add_column('ads', 'cta_tier', '`cta_tier` ENUM(\'none\', \'standard_green\', \'golden_orange\') NOT NULL DEFAULT \'standard_green\'');
CALL hb_social_add_column('ads', 'cta_type', '`cta_type` VARCHAR(32) NULL');
CALL hb_social_add_column('ads', 'cta_label', '`cta_label` VARCHAR(120) NULL');
CALL hb_social_add_column('ads', 'cta_target', '`cta_target` VARCHAR(500) NULL');
CALL hb_social_add_column('ads', 'golden_reward_bytes', '`golden_reward_bytes` BIGINT NOT NULL DEFAULT 0');
CALL hb_social_add_column('ads', 'golden_reward_minutes', '`golden_reward_minutes` INT NOT NULL DEFAULT 0');
CALL hb_social_add_column('ads', 'likes_count', '`likes_count` INT NOT NULL DEFAULT 0');
CALL hb_social_add_column('ads', 'comments_count', '`comments_count` INT NOT NULL DEFAULT 0');
CALL hb_social_add_column('ads', 'cta_clicks_count', '`cta_clicks_count` INT NOT NULL DEFAULT 0');

DROP PROCEDURE IF EXISTS hb_social_add_column;

CREATE TABLE IF NOT EXISTS `ad_likes` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `ad_id` INT(11) NOT NULL,
  `user_id` INT(11) NOT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ad_like_user` (`ad_id`, `user_id`),
  KEY `idx_ad_likes_ad` (`ad_id`),
  KEY `idx_ad_likes_user` (`user_id`),
  CONSTRAINT `fk_ad_likes_ad` FOREIGN KEY (`ad_id`) REFERENCES `ads`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_ad_likes_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ad_comments` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `ad_id` INT(11) NOT NULL,
  `user_id` INT(11) NOT NULL,
  `comment_text` VARCHAR(500) NOT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ad_comments_ad` (`ad_id`),
  KEY `idx_ad_comments_user` (`user_id`),
  KEY `idx_ad_comments_created` (`created_at`),
  CONSTRAINT `fk_ad_comments_ad` FOREIGN KEY (`ad_id`) REFERENCES `ads`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_ad_comments_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ad_cta_events` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `ad_id` INT(11) NOT NULL,
  `user_id` INT(11) NOT NULL,
  `cta_tier` ENUM('none', 'standard_green', 'golden_orange') NOT NULL DEFAULT 'standard_green',
  `cta_type` VARCHAR(32) NULL,
  `cta_target` VARCHAR(500) NULL,
  `reward_bytes_granted` BIGINT NOT NULL DEFAULT 0,
  `reward_minutes_granted` INT NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ad_cta_ad` (`ad_id`),
  KEY `idx_ad_cta_user` (`user_id`),
  KEY `idx_ad_cta_created` (`created_at`),
  CONSTRAINT `fk_ad_cta_ad` FOREIGN KEY (`ad_id`) REFERENCES `ads`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_ad_cta_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `soko_products` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `description` TEXT NULL,
  `category` VARCHAR(80) NOT NULL DEFAULT 'Gear',
  `price` DECIMAL(10, 2) NOT NULL DEFAULT 0,
  `stock_qty` INT NOT NULL DEFAULT 0,
  `image_url` VARCHAR(500) NULL,
  `icon_class` VARCHAR(80) NOT NULL DEFAULT 'fa-solid fa-wifi',
  `badge_label` VARCHAR(40) NULL,
  `bonus_mb` INT NOT NULL DEFAULT 0,
  `bonus_minutes` INT NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `total_sold` INT NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_soko_active_cat` (`is_active`, `category`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `soko_orders` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `order_reference` VARCHAR(100) NOT NULL,
  `user_id` INT(11) NOT NULL,
  `total_amount` DECIMAL(10, 2) NOT NULL DEFAULT 0,
  `bonus_mb_granted` INT NOT NULL DEFAULT 0,
  `bonus_minutes_granted` INT NOT NULL DEFAULT 0,
  `phone_number` VARCHAR(20) NULL,
  `status` ENUM('pending', 'paid', 'fulfilled', 'cancelled') NOT NULL DEFAULT 'paid',
  `delivery_note` VARCHAR(255) NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_soko_order_ref` (`order_reference`),
  KEY `idx_soko_orders_user` (`user_id`),
  KEY `idx_soko_orders_created` (`created_at`),
  CONSTRAINT `fk_soko_orders_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `soko_order_items` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `order_id` INT(11) NOT NULL,
  `product_id` INT(11) NOT NULL,
  `product_name` VARCHAR(255) NOT NULL,
  `quantity` INT NOT NULL DEFAULT 1,
  `unit_price` DECIMAL(10, 2) NOT NULL DEFAULT 0,
  `subtotal` DECIMAL(10, 2) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_soko_items_order` (`order_id`),
  KEY `idx_soko_items_product` (`product_id`),
  CONSTRAINT `fk_soko_items_order` FOREIGN KEY (`order_id`) REFERENCES `soko_orders`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_soko_items_product` FOREIGN KEY (`product_id`) REFERENCES `soko_products`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

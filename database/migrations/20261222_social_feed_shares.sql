-- MySQL 8.0+ idempotent migration: track real social ad shares on ads table.

DELIMITER $$

DROP PROCEDURE IF EXISTS hb_social_add_share_col$$
CREATE PROCEDURE hb_social_add_share_col()
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ads')
     AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ads' AND COLUMN_NAME = 'shares_count') THEN
    ALTER TABLE `ads` ADD COLUMN `shares_count` INT NOT NULL DEFAULT 0;
  END IF;
END$$

DELIMITER ;

CALL hb_social_add_share_col();
DROP PROCEDURE IF EXISTS hb_social_add_share_col;

-- 064: Interns who can be assigned assets. Code is INT-0001, INT-0002, ...
-- Consultants and interns can be marked active or inactive.
SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS `interns` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `intern_code` VARCHAR(16) NOT NULL,
  `first_name` VARCHAR(100) NOT NULL,
  `last_name` VARCHAR(100) NOT NULL DEFAULT '',
  `email` VARCHAR(191) NULL,
  `phone` VARCHAR(64) NULL,
  `company_name` VARCHAR(191) NULL,
  `notes` TEXT NULL,
  `active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME NULL,
  `updated_at` DATETIME NULL,
  `deleted_at` DATETIME NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_interns_code` (`intern_code`),
  KEY `idx_interns_name` (`first_name`, `last_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci;

SET @col := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'consultants' AND COLUMN_NAME = 'active'
);
SET @sql := IF(
  @col = 0,
  'ALTER TABLE `consultants` ADD COLUMN `active` TINYINT(1) NOT NULL DEFAULT 1',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

ALTER TABLE `assets`
  MODIFY COLUMN `assigned_type` ENUM('user','location','asset','employee','consultant','intern') NULL;

INSERT INTO `schema_migrations` (`version`, `description`)
SELECT '064_interns', 'Intern directory with INT-0001 style ids and active flags'
WHERE NOT EXISTS (SELECT 1 FROM `schema_migrations` WHERE `version` = '064_interns');

SET FOREIGN_KEY_CHECKS = 1;

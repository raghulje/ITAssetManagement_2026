-- 065: Daily app usage per signed-in user, for the User usage report.
CREATE TABLE IF NOT EXISTS `user_activity` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` INT UNSIGNED NOT NULL,
  `day` CHAR(10) NOT NULL,
  `first_seen_at` DATETIME NOT NULL,
  `last_seen_at` DATETIME NOT NULL,
  `requests` INT NOT NULL DEFAULT 0,
  `sign_ins` INT NOT NULL DEFAULT 0,
  `last_method` VARCHAR(16) NOT NULL DEFAULT '',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_activity_user_day` (`user_id`, `day`),
  KEY `idx_user_activity_day` (`day`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

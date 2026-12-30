-- 066: Saved schedule and mapped recipients for the asset capture report email.
CREATE TABLE IF NOT EXISTS `capture_report_schedule` (
  `id` TINYINT UNSIGNED NOT NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `frequency` VARCHAR(16) NOT NULL DEFAULT 'weekly',
  `weekday` TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `send_time` CHAR(5) NOT NULL DEFAULT '09:00',
  `domain_code` VARCHAR(16) NOT NULL DEFAULT 'it',
  `recipient_user_ids` TEXT NULL,
  `extra_emails` TEXT NULL,
  `last_sent_key` VARCHAR(32) NULL,
  `last_sent_at` DATETIME NULL,
  `updated_at` DATETIME NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

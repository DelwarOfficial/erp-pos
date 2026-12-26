-- Refresh-token browser binding is a UA hash, not a registered POS Device.
-- Idempotent for production, where the old device FKs were already removed.
SET @has_device_binding = (SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'refresh_tokens' AND column_name = 'device_binding');
SET @sql = IF(@has_device_binding = 0,
  'ALTER TABLE `refresh_tokens` ADD COLUMN `device_binding` VARCHAR(191) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

UPDATE `refresh_tokens` SET `device_binding` = `device_id`
WHERE `device_binding` IS NULL AND `device_id` IS NOT NULL;

SET @fk1 = (SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'refresh_tokens' AND COLUMN_NAME = 'device_id'
    AND REFERENCED_TABLE_NAME = 'devices' LIMIT 1);
SET @sql = IF(@fk1 IS NULL, 'SELECT 1', CONCAT('ALTER TABLE `refresh_tokens` DROP FOREIGN KEY `', @fk1, '`'));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_device_id = (SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'refresh_tokens' AND column_name = 'device_id');
SET @sql = IF(@has_device_id = 0, 'SELECT 1', 'ALTER TABLE `refresh_tokens` DROP COLUMN `device_id`');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

ALTER TABLE `refresh_tokens` ADD INDEX `refresh_tokens_device_binding_idx` (`device_binding`);

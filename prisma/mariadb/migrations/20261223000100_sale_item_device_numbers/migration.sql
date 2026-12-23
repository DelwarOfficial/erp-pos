-- IMEI / serial / device number(s) entered per sale line at the counter (optional).
ALTER TABLE `sale_items` ADD COLUMN `device_numbers` TEXT NULL;

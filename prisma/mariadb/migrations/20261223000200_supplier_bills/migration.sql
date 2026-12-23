-- Supplier bills from counter stock-in: one bill per supplier per day, its lines,
-- and payments made against it. What remains = total - payments.

CREATE TABLE `supplier_bills` (
    `id` VARCHAR(191) NOT NULL,
    `company_id` VARCHAR(191) NOT NULL,
    `bill_no` VARCHAR(191) NOT NULL,
    `supplier_id` VARCHAR(191) NOT NULL,
    `branch_id` VARCHAR(191) NULL,
    `bill_date` DATETIME(3) NOT NULL,
    `total` DECIMAL(65, 30) NOT NULL DEFAULT 0,
    `created_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `supplier_bills_company_id_bill_no_key`(`company_id`, `bill_no`),
    UNIQUE INDEX `supplier_bills_company_id_supplier_id_bill_date_key`(`company_id`, `supplier_id`, `bill_date`),
    INDEX `supplier_bills_company_id_idx`(`company_id`),
    INDEX `supplier_bills_supplier_id_idx`(`supplier_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `supplier_bill_items` (
    `id` VARCHAR(191) NOT NULL,
    `company_id` VARCHAR(191) NOT NULL,
    `bill_id` VARCHAR(191) NOT NULL,
    `product_id` VARCHAR(191) NOT NULL,
    `product_name` VARCHAR(191) NOT NULL,
    `product_code` VARCHAR(191) NOT NULL,
    `qty` DECIMAL(65, 30) NOT NULL,
    `unit_cost` DECIMAL(65, 30) NOT NULL,
    `line_total` DECIMAL(65, 30) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `supplier_bill_items_company_id_idx`(`company_id`),
    INDEX `supplier_bill_items_bill_id_idx`(`bill_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `supplier_bill_items_bill_id_fkey` FOREIGN KEY (`bill_id`) REFERENCES `supplier_bills`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `supplier_payments` (
    `id` VARCHAR(191) NOT NULL,
    `company_id` VARCHAR(191) NOT NULL,
    `bill_id` VARCHAR(191) NOT NULL,
    `supplier_id` VARCHAR(191) NOT NULL,
    `amount` DECIMAL(65, 30) NOT NULL,
    `method` VARCHAR(191) NOT NULL,
    `financial_account_id` VARCHAR(191) NULL,
    `paid_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `note` VARCHAR(191) NULL,
    `created_by` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `supplier_payments_company_id_idx`(`company_id`),
    INDEX `supplier_payments_bill_id_idx`(`bill_id`),
    INDEX `supplier_payments_supplier_id_idx`(`supplier_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `supplier_payments_bill_id_fkey` FOREIGN KEY (`bill_id`) REFERENCES `supplier_bills`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

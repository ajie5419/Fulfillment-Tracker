-- AlterTable
ALTER TABLE `upload_file` ADD COLUMN `acceptanceOrder` VARCHAR(64) NULL;

-- CreateTable
CREATE TABLE `project_profile` (
    `workOrderNumber` VARCHAR(64) NOT NULL,
    `contract` VARCHAR(100) NULL,
    `sales` VARCHAR(191) NULL,
    `focus` VARCHAR(191) NULL,
    `nextAction` VARCHAR(191) NULL,
    `version` INTEGER NOT NULL DEFAULT 0,

    UNIQUE INDEX `project_profile_contract_key`(`contract`),
    PRIMARY KEY (`workOrderNumber`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `project_unit` (
    `workOrderNumber` VARCHAR(64) NOT NULL,
    `ordinal` INTEGER NOT NULL,
    `serial` VARCHAR(100) NULL,
    `assemblyMonth` VARCHAR(7) NULL,
    `shipmentPlan` VARCHAR(10) NULL,
    `acceptancePlan` VARCHAR(10) NULL,
    `assembled` VARCHAR(10) NULL,
    `tested` VARCHAR(10) NULL,
    `departed` VARCHAR(10) NULL,
    `batch` VARCHAR(191) NULL,
    `siteNote` VARCHAR(191) NULL,
    `accepted` VARCHAR(10) NULL,
    `receipt` VARCHAR(64) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `project_unit_serial_key`(`serial`),
    INDEX `project_unit_assemblyMonth_idx`(`assemblyMonth`),
    PRIMARY KEY (`workOrderNumber`, `ordinal`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `project_review` (
    `id` VARCHAR(191) NOT NULL,
    `workOrderNumber` VARCHAR(64) NOT NULL,
    `kind` VARCHAR(24) NOT NULL,
    `state` VARCHAR(24) NOT NULL,
    `submittedBy` VARCHAR(64) NOT NULL,
    `submittedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `decidedBy` VARCHAR(64) NULL,
    `decidedAt` DATETIME(3) NULL,
    `comment` VARCHAR(191) NULL,
    `proposal` JSON NOT NULL,
    `baseline` JSON NOT NULL,

    INDEX `project_review_workOrderNumber_state_idx`(`workOrderNumber`, `state`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `assembly_capacity` (
    `month` VARCHAR(7) NOT NULL,
    `units` INTEGER NOT NULL,

    PRIMARY KEY (`month`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `project_report` (
    `id` VARCHAR(191) NOT NULL,
    `owner` VARCHAR(64) NOT NULL,
    `period` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `content` JSON NOT NULL,

    INDEX `project_report_owner_createdAt_idx`(`owner`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

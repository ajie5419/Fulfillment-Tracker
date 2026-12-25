CREATE TABLE `project_history_snapshot` (
    `id` CHAR(64) NOT NULL,
    `workOrderNumber` VARCHAR(64) NOT NULL,
    `kind` VARCHAR(24) NOT NULL,
    `sheet` VARCHAR(31) NOT NULL,
    `row` INT NOT NULL,
    `description` TEXT NOT NULL,
    `actorId` VARCHAR(64) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `project_history_snapshot_workOrderNumber_createdAt_idx` (`workOrderNumber`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

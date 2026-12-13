-- CreateTable
CREATE TABLE `board_follow` (
    `id` VARCHAR(191) NOT NULL,
    `workOrderNumber` VARCHAR(64) NOT NULL,
    `target` VARCHAR(12) NOT NULL,
    `targetId` VARCHAR(191) NOT NULL,
    `title` TEXT NOT NULL,
    `version` INTEGER NOT NULL,
    `closed` BOOLEAN NOT NULL DEFAULT false,
    `notified` BOOLEAN NOT NULL DEFAULT false,
    `nextDay` DATE NULL,
    `actorId` VARCHAR(64) NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `board_follow_closed_notified_nextDay_idx`(`closed`, `notified`, `nextDay`),
    UNIQUE INDEX `board_follow_workOrderNumber_target_targetId_key`(`workOrderNumber`, `target`, `targetId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `board_follow_entry` (
    `id` VARCHAR(191) NOT NULL,
    `followId` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL,
    `actorId` VARCHAR(64) NOT NULL,
    `communication` TEXT NOT NULL,
    `measures` TEXT NOT NULL,
    `promisedDay` DATE NULL,
    `nextDay` DATE NULL,
    `result` TEXT NOT NULL,
    `closed` BOOLEAN NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `board_follow_entry_followId_version_key`(`followId`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `board_follow_entry` ADD CONSTRAINT `board_follow_entry_followId_fkey` FOREIGN KEY (`followId`) REFERENCES `board_follow`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

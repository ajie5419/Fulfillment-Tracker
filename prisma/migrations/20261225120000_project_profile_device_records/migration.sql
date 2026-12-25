CREATE TABLE `project_device_record` (
  `id` VARCHAR(191) NOT NULL,
  `workOrderNumber` VARCHAR(64) NOT NULL,
  `ordinal` INTEGER NOT NULL,
  `kind` VARCHAR(32) NOT NULL,
  `detail` TEXT NOT NULL,
  `fileId` VARCHAR(64) NULL,
  `authorId` VARCHAR(64) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `project_device_record_fileId_key`(`fileId`),
  INDEX `project_device_record_workOrderNumber_ordinal_createdAt_idx`(`workOrderNumber`, `ordinal`, `createdAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `project_profile`
  ADD COLUMN `focusLevel` VARCHAR(24) NULL,
  ADD COLUMN `focusKind` VARCHAR(24) NULL,
  ADD COLUMN `nextFollow` VARCHAR(10) NULL,
  ADD COLUMN `decision` VARCHAR(191) NULL,
  ADD COLUMN `coordinatedAt` DATETIME(3) NULL;

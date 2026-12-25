CREATE TABLE `project_coordination` (
  `id` VARCHAR(191) NOT NULL,
  `category` VARCHAR(32) NOT NULL,
  `title` VARCHAR(160) NOT NULL,
  `ownerId` VARCHAR(64) NOT NULL,
  `departmentId` VARCHAR(64) NOT NULL,
  `authorId` VARCHAR(64) NOT NULL,
  `impacts` JSON NOT NULL,
  `deadline` DATE NOT NULL,
  `state` VARCHAR(16) NOT NULL DEFAULT 'OPEN',
  `version` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  `closedAt` DATETIME(3) NULL,
  INDEX `project_coordination_state_deadline_idx`(`state`, `deadline`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `coordination_entry` (
  `id` VARCHAR(191) NOT NULL,
  `caseId` VARCHAR(191) NOT NULL,
  `actorId` VARCHAR(64) NOT NULL,
  `action` VARCHAR(20) NOT NULL,
  `note` TEXT NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `coordination_entry_caseId_createdAt_idx`(`caseId`, `createdAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `coordination_entry_caseId_fkey` FOREIGN KEY (`caseId`) REFERENCES `project_coordination`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

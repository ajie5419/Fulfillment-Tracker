CREATE TABLE lifecycle_sync (
  workOrderNumber VARCHAR(64) NOT NULL PRIMARY KEY,
  actorId VARCHAR(64) NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  pending BOOLEAN NOT NULL DEFAULT true,
  autoCompletedVersion INTEGER NULL,
  nextAttempt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  leaseUntil DATETIME(3) NULL,
  updatedAt DATETIME(3) NOT NULL,
  INDEX lifecycle_sync_pending_nextAttempt_idx (pending, nextAttempt)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

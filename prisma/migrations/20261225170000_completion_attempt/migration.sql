ALTER TABLE lifecycle_sync
  ADD COLUMN completionAttemptVersion INTEGER NULL,
  ADD COLUMN completionAttemptQuantity INTEGER NULL,
  ADD COLUMN completionAttemptActor VARCHAR(64) NULL;

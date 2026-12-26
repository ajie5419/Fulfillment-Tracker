ALTER TABLE `plan_node`
  ADD COLUMN `planBatch` INTEGER NULL,
  ADD COLUMN `milestone` VARCHAR(24) NULL,
  ADD UNIQUE INDEX `plan_node_workOrderNumber_planBatch_milestone_key` (`workOrderNumber`, `planBatch`, `milestone`);

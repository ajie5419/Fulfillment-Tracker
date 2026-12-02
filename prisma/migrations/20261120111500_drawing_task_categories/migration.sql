-- AlterTable: 技术设计任务新增任务类型、外购件专业、技术组与采购计划关联
ALTER TABLE `drawing_task`
  ADD COLUMN `taskType` ENUM('DRAWING', 'PURCHASE_OUTSOURCE', 'PURCHASE_RAW') NOT NULL DEFAULT 'DRAWING',
  ADD COLUMN `subType` ENUM('HYDRAULIC', 'ELECTRICAL', 'MECHANICAL') NULL,
  ADD COLUMN `techGroup` ENUM('CRANE', 'VEHICLE', 'MOLD', 'NEW_PRODUCT') NULL,
  ADD COLUMN `purchasePlanId` VARCHAR(191) NULL;

-- CreateIndex
CREATE UNIQUE INDEX `drawing_task_purchasePlanId_key` ON `drawing_task`(`purchasePlanId`);
CREATE INDEX `drawing_task_taskType_idx` ON `drawing_task`(`taskType`);
CREATE INDEX `drawing_task_techGroup_idx` ON `drawing_task`(`techGroup`);

-- AddForeignKey
ALTER TABLE `drawing_task`
  ADD CONSTRAINT `drawing_task_purchasePlanId_fkey`
  FOREIGN KEY (`purchasePlanId`) REFERENCES `purchase_plan`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

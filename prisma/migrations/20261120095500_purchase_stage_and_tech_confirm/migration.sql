-- AlterTable: 采购执行阶段与技术协议反挂确认
ALTER TABLE `purchase_line`
  ADD COLUMN `stage` ENUM(
    'PLAN_RECEIVED',
    'CONTRACT_REVIEW',
    'TECH_ALIGNMENT',
    'CONTRACT_SIGNED',
    'PREPAYMENT',
    'PRODUCTION',
    'DELIVERY_PAYMENT',
    'SHIPPED',
    'ARRIVED_UNINSPECTED',
    'ARRIVED_INSPECTING',
    'QUALIFIED_STORED',
    'UNQUALIFIED_REWORK'
  ) NOT NULL DEFAULT 'PLAN_RECEIVED',
  ADD COLUMN `techOwnerId` VARCHAR(64) NULL,
  ADD COLUMN `techConfirmedBy` VARCHAR(64) NULL,
  ADD COLUMN `techConfirmedAt` DATETIME(3) NULL,
  ADD COLUMN `techConfirmNote` VARCHAR(500) NULL;

-- 历史已到货记录回填为「合格入库」
UPDATE `purchase_line` SET `stage` = 'QUALIFIED_STORED' WHERE `status` = 'ARRIVED';

-- CreateIndex
CREATE INDEX `purchase_line_stage_idx` ON `purchase_line`(`stage`);

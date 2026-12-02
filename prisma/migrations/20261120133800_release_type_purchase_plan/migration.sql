-- AlterTable: 发放单类型新增「采购计划」
ALTER TABLE `doc_release`
  MODIFY COLUMN `type` ENUM('DRAWING', 'CHANGE', 'PURCHASE_PLAN', 'PROCESS') NOT NULL;

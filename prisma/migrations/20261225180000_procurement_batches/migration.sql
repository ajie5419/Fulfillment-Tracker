ALTER TABLE project_unit ADD COLUMN planBatch INT NULL;
ALTER TABLE purchase_plan ADD COLUMN revision INT NOT NULL DEFAULT 0;
UPDATE purchase_plan SET revision = 1 WHERE issuedAt IS NOT NULL;
ALTER TABLE purchase_plan_item ADD COLUMN planBatch INT NULL, ADD COLUMN standard VARCHAR(191), ADD COLUMN grade VARCHAR(191), ADD COLUMN material VARCHAR(191), ADD COLUMN brand VARCHAR(191);
ALTER TABLE purchase_line ADD COLUMN planBatch INT NULL;

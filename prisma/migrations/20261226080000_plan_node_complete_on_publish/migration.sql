ALTER TABLE `plan_template_node` ADD COLUMN `completeOnPublish` BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE `plan_node` ADD COLUMN `completeOnPublish` BOOLEAN NOT NULL DEFAULT false;

-- One-time compatibility backfill. Runtime completion uses the explicit flag only.
UPDATE `plan_template_node`
SET `completeOnPublish` = true
WHERE `dept` = 'PROJECT' AND `name` = '开工通知';

UPDATE `plan_node`
SET `completeOnPublish` = true
WHERE `dept` = 'PROJECT' AND `name` = '开工通知';

-- Already-published plans whose kickoff node is still open settle automatically on upgrade.
UPDATE `plan_node` n
JOIN `work_order_plan` p ON p.`workOrderNumber` = n.`workOrderNumber`
LEFT JOIN (
  SELECT DISTINCT `parentId`
  FROM `plan_node`
  WHERE `parentId` IS NOT NULL
) parents ON parents.`parentId` = n.`id`
SET n.`confirmStatus` = 'CONFIRMED',
    n.`confirmedBy` = COALESCE(n.`confirmedBy`, p.`publishedBy`),
    n.`confirmedAt` = COALESCE(n.`confirmedAt`, p.`publishedAt`, NOW()),
    n.`rejectReason` = NULL,
    n.`actualDate` = COALESCE(n.`actualDate`, CAST(DATE(DATE_ADD(COALESCE(p.`publishedAt`, NOW()), INTERVAL 8 HOUR)) AS DATETIME(3))),
    n.`manualDoneBy` = COALESCE(n.`manualDoneBy`, p.`publishedBy`),
    n.`manualDoneAt` = COALESCE(n.`manualDoneAt`, p.`publishedAt`, NOW())
WHERE n.`completeOnPublish` = true
  AND p.`status` = 'PUBLISHED'
  AND parents.`parentId` IS NULL
  AND n.`manualDoneAt` IS NULL;

UPDATE `todo` t
JOIN `plan_node` n ON t.`refType` = 'planNode' AND t.`refId` = n.`id`
JOIN `work_order_plan` p ON p.`workOrderNumber` = n.`workOrderNumber`
SET t.`status` = 'DONE',
    t.`doneAt` = COALESCE(p.`publishedAt`, NOW())
WHERE n.`completeOnPublish` = true
  AND p.`status` = 'PUBLISHED'
  AND t.`action` = 'CONFIRM_PLAN_NODE'
  AND t.`status` = 'OPEN';

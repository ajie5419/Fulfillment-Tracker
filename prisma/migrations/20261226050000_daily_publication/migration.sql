ALTER TABLE payment_receipt ADD COLUMN publishedAt DATETIME(3), ADD COLUMN publishedBy VARCHAR(64), ADD INDEX payment_receipt_paidDate_idx (paidDate);

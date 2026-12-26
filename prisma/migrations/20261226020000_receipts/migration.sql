ALTER TABLE purchase_line ADD COLUMN pickupPriority INT NULL;
ALTER TABLE payment_request ADD COLUMN paidAmount DECIMAL(14,2) NOT NULL DEFAULT 0;
UPDATE payment_request SET paidAmount = amount WHERE status = 'PAID';
CREATE TABLE payment_receipt (
 id VARCHAR(191) NOT NULL PRIMARY KEY, requestId VARCHAR(191) NOT NULL, amount DECIMAL(14,2) NOT NULL,
 paidDate DATETIME(3) NOT NULL, actorId VARCHAR(64) NOT NULL, createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 INDEX payment_receipt_requestId_idx(requestId),
 CONSTRAINT payment_receipt_requestId_fkey FOREIGN KEY (requestId) REFERENCES payment_request(id) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

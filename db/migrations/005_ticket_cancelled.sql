-- an admin can cancel a ticket (the buyer is refunded), which is different from the buyer selling it back
ALTER TABLE tickets DROP CONSTRAINT tickets_status_check;
ALTER TABLE tickets ADD CONSTRAINT tickets_status_check CHECK (status IN ('valid','sold','cancelled'));

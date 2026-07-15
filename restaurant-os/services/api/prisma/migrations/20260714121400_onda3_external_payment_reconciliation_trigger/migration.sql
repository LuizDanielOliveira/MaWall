-- CREATE TRIGGER takes SHARE ROW EXCLUSIVE. Isolate it from the long data-model
-- migration so the hot table lock is held only for this catalog operation.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
CREATE TRIGGER "ExternalPaymentRecord_change_invalidate_reconciliation_trigger"
AFTER UPDATE OR DELETE ON "ExternalPaymentRecord"
FOR EACH ROW EXECUTE FUNCTION invalidate_reconciliation_for_changed_target();
COMMIT;

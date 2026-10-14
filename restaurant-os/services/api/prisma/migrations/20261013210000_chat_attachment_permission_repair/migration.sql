-- Enforce also for legacy writers during rolling deployment and direct inserts.
CREATE FUNCTION ai_chat_attachment_permission_footprint() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "AiChatConversation" SET "requiredPermissions" = array_append("requiredPermissions", 'settings.manage'), "updatedAt" = CURRENT_TIMESTAMP
  WHERE "tenantId" = NEW."tenantId" AND "branchId" = NEW."branchId" AND id = NEW."conversationId"
    AND NOT ('settings.manage' = ANY("requiredPermissions"));
  RETURN NEW;
END;
$$;
CREATE TRIGGER "AiChatAttachment_permission_footprint"
AFTER INSERT ON "AiChatAttachment"
FOR EACH ROW EXECUTE FUNCTION ai_chat_attachment_permission_footprint();

-- Preserve history and shares, but make every subsequent read/share use the
-- document permission. attachmentSequence survives attachment retention.
UPDATE "AiChatConversation" c
SET "requiredPermissions" = array_append(c."requiredPermissions", 'settings.manage')
WHERE NOT ('settings.manage' = ANY(c."requiredPermissions"))
  AND (c."attachmentSequence" > 0
    OR EXISTS (SELECT 1 FROM "AiChatAttachment" a
       WHERE a."tenantId" = c."tenantId" AND a."branchId" = c."branchId" AND a."conversationId" = c.id)
    OR EXISTS (SELECT 1 FROM "AiChatMessage" m
       WHERE m."tenantId" = c."tenantId" AND m."branchId" = c."branchId" AND m."conversationId" = c.id
         AND m.role = 'USER' AND m.metadata ? 'attachmentDigest'));

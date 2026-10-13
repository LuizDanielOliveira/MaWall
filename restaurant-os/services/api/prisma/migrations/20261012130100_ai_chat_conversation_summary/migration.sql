ALTER TABLE "AiChatConversation"
  ADD COLUMN "summary" JSONB,
  ADD COLUMN "summaryThroughMessageId" TEXT,
  ADD COLUMN "summaryUpdatedAt" TIMESTAMP(3);

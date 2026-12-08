-- The AI agents now send each turn's record to the desk themselves (V4), so the
-- AI Cost Collector workflow and its read positions are no longer used.
DROP TABLE IF EXISTS desk.ai_cursors;
COMMENT ON TABLE desk.ai_runs IS 'What each AI reply cost: one row per n8n execution that reached the AI, sent by the agent as the turn ends.';

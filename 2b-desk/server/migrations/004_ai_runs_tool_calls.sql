-- What each tool was asked and, in a few words, what it answered (V5 agents), so
-- the costs page can show why a reply needed the rounds it took.
-- One entry per tool: {tool, input, result, tag}; tag = written in the reply, no extra call.
ALTER TABLE desk.ai_runs ADD COLUMN IF NOT EXISTS tool_calls jsonb NOT NULL DEFAULT '[]';

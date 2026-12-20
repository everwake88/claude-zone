-- =====================================================================
-- Everwake Salary · 005 · the agent's instructions live in the workflow again
--
-- For a while HR could edit the agent's instructions from the dashboard (agent_instructions,
-- word_rules). That page is gone: the instructions are engine/prompts/agent.md, built into the
-- n8n workflow. This removes what that page added, if it is there. 004 must run first (it
-- redefines turn_context without them). Safe to run again.
-- =====================================================================

drop function if exists salary.instructions_text();
drop function if exists salary.default_instructions();
drop table if exists salary.word_rules;
drop table if exists salary.agent_instructions;

-- The reply limit's hand-off note said why the chat reached the team ("The AI
-- answered N times, the reply limit…"). The team reads what the case is instead:
-- chats opened that way keep the customer's last request as their note.
UPDATE desk.conversations c
   SET summary = (
         SELECT 'آخر طلب من العميل: «' || left(btrim(regexp_replace(m.body, '\s+', ' ', 'g')), 140) || '»'
           FROM desk.messages m
          WHERE m.conversation_id = c.id AND m.sender = 'customer'
          ORDER BY m.created_at DESC, m.id DESC
          LIMIT 1)
 WHERE c.summary LIKE 'The AI answered % times, the reply limit%';

UPDATE desk.events
   SET data = data - 'summary'
 WHERE type = 'opened' AND data->>'by' = 'ai_limit';

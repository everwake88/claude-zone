// =====================================================================
// EVERWAKE TRAVEL — Main · NODE: Agent Request
// One round of the agent's tool loop, for OpenAI's Responses API.
// The first round is built from Load Turn Context:
//   developer   the instructions (prompts/agent.md), the same for everyone
//   AGENCY      the agency, what it sells and its rules — the same for all its customers
//   CHAT        the latest messages, one block each (the cache reuses them)
//   NOW         this customer: the trip so far, offers, bookings, team answers
// Each later round carries everything so far: the model's own items (its
// thinking, kept encrypted, and its tool calls) and what the tools answered.
// store: false — nothing is kept at OpenAI between calls.
// =====================================================================
// @include shared/basics.js
// @include shared/cache_layout.js

const j = $input.first().json;

function firstInput() {
  const t = row($('Load Turn Context').first().json);
  const a = obj(t.agency), c = obj(t.customer), team = obj(t.team);
  const line = (label, v) => (Array.isArray(v) ? v.length : v !== undefined && v !== null && v !== '') ? `- ${label}: ${Array.isArray(v) ? v.join(', ') : v}` : null;
  const agency = ['AGENCY',
    line('name', [a.name, a.name_ar].filter(Boolean).join(' / ')),
    line('you', [a.agent_name_ar, a.agent_name].filter(Boolean).join(' / ')),
    line('about', a.about), line('tone they asked for', a.tone), line('kind of agency', a.kind),
    line('places they sell', arr(a.places)), line('types of ready packages', arr(a.package_types)), line('other services on file', arr(a.services)),
    line('languages you may use', arr(a.languages)),
    line('prices are in', a.currency), line('other currencies you can price in', arr(a.currencies).filter(x => x !== a.currency)),
    line('deposit', a.deposit_pct != null ? `${a.deposit_pct}% unless the offer says otherwise` : null),
    line('a booking is confirmed only after', { deposit: 'the suppliers confirm and the deposit is received', full: 'the suppliers confirm and it is paid in full', none: 'the suppliers confirm' }[a.confirm_requires] || a.confirm_requires),
    line('an offer holds its price for', a.quote_valid_hours ? `${a.quote_valid_hours} hours` : null),
    line('office hours', a.hours), line('phone', a.phone), line('emergency phone, for people who are travelling', a.emergency_phone), line('address', a.address), line('website', a.website), line('licence', a.license)
  ].filter(Boolean).join('\n');

  const who = { customer: 'customer', agent: 'you', staff: 'colleague', system: 'automatic message' };
  const chat = arr(t.history).map(m => `[${str(m.at)}] ${who[m.who] || m.who}${m.new ? ' (new)' : ''}: ${str(m.text) || '[empty]'}`);
  chat.unshift('CHAT (oldest first; answer the messages marked (new), together)');

  const now = [`NOW (${str(t.weekday)} ${str(t.now)} at the agency; the chat is on ${str(t.channel)})`];
  const facts = arr(c.facts);
  now.push(`- customer: ${[c.name ? `name ${c.name}` : c.display_name ? `name not given (their display name is "${c.display_name}")` : 'name unknown', c.phone_known ? 'phone on file' : 'no phone on file', c.nationality && `nationality ${c.nationality}`, c.kind === 'vip' && 'VIP', c.kind === 'customer' && 'has booked before'].filter(Boolean).join('; ')}`);
  if (facts.length) now.push(`- known about them: ${facts.join(' | ')}`);
  if (arr(c.past_trips).length) now.push(`- past trips with us: ${arr(c.past_trips).join('; ')}`);
  now.push(`- the trip they are planning: ${t.trip ? JSON.stringify(t.trip) : 'none open'}`);
  if (arr(t.special_noted).length) now.push(`- special requests noted: ${arr(t.special_noted).join('; ')}`);
  if (arr(t.refs).length) now.push(`- options found in this chat (their ref still works in build_offer; never show a ref to the customer):\n  ${arr(t.refs).join('\n  ')}`);
  if (arr(t.offers).length) now.push(`- offers made: ${JSON.stringify(t.offers)}`);
  if (arr(t.bookings).length) now.push(`- their bookings: ${JSON.stringify(t.bookings)}`);
  if (t.payment_methods) now.push(`- how they can pay: ${JSON.stringify(t.payment_methods)}`);
  if (arr(team.answers).length) now.push(`- TEAM ANSWERS to tell the customer now: ${arr(team.answers).map(x => `«${x.question}» → «${x.answer}»`).join('; ')}`);
  if (arr(team.waiting).length) now.push(`- still waiting for the team: ${arr(team.waiting).join('; ')}`);
  if (team.handed_over === 'handoff') now.push('- a colleague has been asked to take this chat and has not joined yet: keep helping with what you can');
  return cachedInput("__AGENT_PROMPT__", agency, chat, now.join('\n'));
}

const loop = j.agent_loop ? obj(j.agent_loop) : { round: 0, repairs: 0, input: firstInput(), tools: [], outputs: [], ai: [] };

return [{
  json: {
    agent_loop: loop,
    asked_at: new Date().toISOString(),
    body: {
      model: '__MODEL__',
      input: arr(loop.input),
      tools: "__AGENT_TOOLS__",
      tool_choice: 'auto',
      parallel_tool_calls: true,
      reasoning: { effort: '__AGENT_EFFORT__' },
      include: ['reasoning.encrypted_content'],
      max_output_tokens: 6000,
      store: false,
      prompt_cache_options: CACHE_OPTIONS,
      prompt_cache_key: 'everwake-travel-' + str(obj($('Read Intake').first().json).agency_id).slice(0, 8)
    }
  }
}];

// The agent's tools. Everything they return comes from the agency's own database: travel.agent_tool.
// Fields are optional (strict: false): the agent sends only what it has, and the database reads it tolerantly.
const S = (description, more = {}) => ({ type: 'string', description, ...more });
const N = (description) => ({ type: 'integer', description });
const L = (description, items = { type: 'string' }) => ({ type: 'array', items, description });
const day = (d) => S(`${d}, as YYYY-MM-DD.`);
const tool = (name, description, properties, required = []) => ({ type: 'function', name, strict: false, description, parameters: { type: 'object', additionalProperties: false, properties, required } });

const DEST = S('The place as the customer said it (Arabic or English): "المالديف", "Antalya".');
const ADULTS = N('Travelers of 12 and over.');
const AGES = L('The age of each child under 12 on the travel date, one number per child. [] when there are none.', { type: 'integer' });
const CURRENCY = S('Three letters, only when they want another currency than the agency\'s.');

export const AGENT_TOOLS = [
  tool('update_trip', 'Save what the customer just told you about themselves or the trip. Call it whenever they give anything new, before you search. Send only the new or changed fields. Returns still_unknown (what is missing for a good offer) and whether the agency sells that destination.', {
    customer_name: S('Their name, as they gave it.'), phone: S('A phone number they gave.'), email: S('An email they gave.'), nationality: S('Their nationality, if they said it.'),
    language: S('The language they write in.', { enum: ['ar', 'en'] }),
    destination: DEST, origin: S('The city they travel from.'), start_date: day('The first day of the trip'), date_note: S('How they put the date when it is not exact: "after Eid", "flexible in February".'),
    nights: N('How many nights.'), adults: ADULTS, child_ages: AGES, children_without_age: N('Children they mentioned without saying their ages (0 once you know them all).'), rooms: N('How many rooms, if they said.'),
    budget: { type: 'number', description: 'Their budget as a number.' }, budget_currency: S('Three letters: EGP, USD, SAR…'), budget_scope: S('What the budget covers.', { enum: ['total', 'person', 'night'] }),
    trip_type: S('The kind of trip.', { enum: ['honeymoon', 'family', 'luxury', 'budget', 'adventure', 'umrah', 'hajj', 'religious', 'business', 'weekend', 'group', 'leisure'] }),
    meal_plan: S('RO room only, BB breakfast, HB half board, FB full board, AI all inclusive.', { enum: ['RO', 'BB', 'HB', 'FB', 'AI'] }), min_stars: N('The lowest hotel class they accept.'),
    needs: L('What the trip must have, in one or two English words each: private_beach, pool, wheelchair, near_haram, halal, kids_club, no_stops.'), occasion: S('Anniversary, birthday, graduation…'), notes: S('Anything else about the trip worth keeping.'),
    about_customer: L('Lasting things about the person that help on this and later trips.', { type: 'object', additionalProperties: false, required: ['key', 'value', 'stated'], properties: { key: S('Short English name: seat_preference, food_allergy, travels_with.'), value: S('The fact.'), stated: { type: 'boolean', description: 'true when they said it, false when you are guessing.' } } }),
    signals: L('What their messages show now.', { type: 'string', enum: ['ready_to_book', 'price_sensitive', 'comparing', 'unhappy', 'needs_human'] }),
    another_trip: { type: 'boolean', description: 'true when this is a second, separate trip.' } }),

  tool('search_packages', 'The agency\'s ready trips: honeymoon and family packages, Umrah and Hajj programmes, group departures. Start here for Umrah and Hajj, and whenever they want everything arranged. Totals are for the whole party. Each option has a ref for build_offer.', {
    destination: DEST, type: S('The kind of package.', { enum: ['honeymoon', 'family', 'luxury', 'budget', 'adventure', 'umrah', 'hajj', 'religious', 'business', 'weekend', 'group', 'leisure'] }),
    start_date: day('When they want to leave (departures within ten days either side are found)'), month: S('A whole month instead of a day, as YYYY-MM.'), nights: N('Preferred number of nights.'), adults: ADULTS, child_ages: AGES,
    sharing: S('Umrah and group trips: how they share rooms.', { enum: ['single', 'double', 'triple', 'quad', 'quint'] }), rooms: N('Rooms, if they said.'), origin: S('The city they fly from.'),
    max_total: { type: 'number', description: 'Budget for the whole party.' }, currency: CURRENCY, text: S('Words to look for in the package.') }, ['adults']),

  tool('search_hotels', 'Hotels with rooms and exact prices for their dates and party, cheapest first. Totals are for the whole stay and party. to_confirm means the team has to check the room with the hotel. Each option has a ref for build_offer.', {
    destination: DEST, check_in: day('Arrival'), nights: N('How many nights.'), adults: ADULTS, child_ages: AGES, rooms: N('Rooms, only if they said how many.'),
    meal_plan: S('Only if they asked for one.', { enum: ['RO', 'BB', 'HB', 'FB', 'AI'] }), min_stars: N('Only if they asked.'), max_total: { type: 'number', description: 'The most the whole stay may cost.' }, max_per_night: { type: 'number', description: 'The most a night may cost.' },
    features: L('What they asked for: private_beach, pool, spa, wheelchair, near_haram, kids_club, adults_only. A hotel that has nothing on file about one says so in not_on_file.'), name: S('A hotel they named.'), currency: CURRENCY }, ['destination', 'check_in', 'nights', 'adults']),

  tool('search_flights', 'Flight fares on file, outbound and return. Prices are for everyone together. When there is nothing that day it says which days there are.', {
    origin: S('City or airport code they fly from.'), destination: S('City or airport code they fly to.'), date: day('Outbound'), return_date: day('Return'), flex_days: N('Days either side they accept.'),
    adults: ADULTS, child_ages: AGES, max_stops: N('0 for direct only.'), cabin: S('Only if they asked.', { enum: ['economy', 'premium', 'business', 'first'] }), currency: CURRENCY, sort: S('What matters to them.', { enum: ['cheapest', 'fastest'] }) }, ['origin', 'destination', 'date', 'adults']),

  tool('search_services', 'Everything else the agency sells: airport transfers, tours and activities, dining, visas, insurance, extras such as flowers or a photographer. Give a date to be able to add one to an offer.', {
    kind: S('One kind only.', { enum: ['transfer', 'activity', 'meal', 'visa', 'insurance', 'extra'] }), destination: DEST, date: day('The day it is for'), adults: ADULTS, child_ages: AGES, qty: N('How many, for things sold by the piece.'), days: N('How many days, for things sold by the day.'),
    features: L('What they asked for: vegetarian, gluten_free, wheelchair, child_seat, private.'), text: S('Words to look for: "yacht", "airport", "visa".'), currency: CURRENCY }, ['adults']),

  tool('build_offer', 'Put chosen options together into one priced offer the customer can open: a page with every item, the exact total, the deposit and the validity. Use it to give any combined total, and whenever they are interested in something specific. The prices are frozen from that moment. Returns the offer number, total and link.', {
    options: L('The refs the total includes, e.g. ["H3","F1","F4","S2"]. All for the same travelers.'), extras: L('Refs the customer may add on the page if they like; not in the total.'), title: S('A short title in the customer\'s language: "شهر عسل في المالديف".'), currency: CURRENCY,
    itinerary: L('Day by day, when you have proposed one.', { type: 'object', additionalProperties: false, required: ['day', 'title'], properties: { day: N('1, 2, 3…'), title: S('In the customer\'s language.'), text: S('One or two sentences.') } }), replaces: S('The number of the offer this one replaces, when you are changing one.') }, ['options']),

  tool('ask_better_price', 'When they ask for a lower price on an offer and nothing cheaper suits them. It answers what can be done and applies it to the offer. You cannot decide a discount yourself.', {
    offer: S('The offer number, Q-….'), customer_wants_total: { type: 'number', description: 'The total they asked for, if they named one.' }, reason: S('Why they ask, in a few words.') }, ['offer', 'reason']),

  tool('book_offer', 'Turn an offer into a booking request, only after the customer clearly agreed to that offer and its total. The team then checks it with the suppliers: the booking is requested, not confirmed.', {
    offer: S('The offer number, Q-….'), customer_said_yes: { type: 'boolean', description: 'true only when they clearly agreed to this offer in this chat.' },
    travelers: L('The travelers whose names you have.', { type: 'object', additionalProperties: false, required: ['full_name', 'kind'], properties: { full_name: S('As in the passport.'), kind: S('', { enum: ['adult', 'child', 'infant'] }), gender: S('Only when known.', { enum: ['male', 'female'] }), birth_date: day('Only when known') } }) }, ['offer', 'customer_said_yes']),

  tool('note_special_request', 'Record a wish that somebody has to arrange: room decoration, connecting rooms, a wheelchair, a food allergy, an early check-in. It is noted, not promised, until the supplier agrees.', {
    category: S('', { enum: ['honeymoon', 'anniversary', 'family', 'accessibility', 'dietary', 'medical', 'luxury', 'religious', 'business', 'personal'] }), request: S('What they want, precisely, with dates and people.'), budget: { type: 'number', description: 'If they gave one for it.' }, currency: CURRENCY, booking: S('The booking number it belongs to, if they have one.') }, ['category', 'request']),

  tool('send_photos', 'Send up to three pictures of an option in this chat, right after your reply.', { ref: S('The option\'s ref, e.g. H3.') }, ['ref']),
  tool('search_knowledge', 'The agency\'s own policies, visa notes, FAQs and destination guides. Look here before answering about visas, cancellation, payment, luggage, documents, rules or how the agency works.', { question: S('The question in a few key words, in the language it was asked.') }, ['question']),
  tool('ask_team', 'Ask a colleague something you cannot find: a hotel not on file, a special rate, an unusual route. Their answer comes back to this chat later and you continue then.', { question: S('One clear question with every detail they need: dates, people, what the customer wants.') }, ['question']),
  tool('handoff', 'Bring a person into the chat: the customer asks for one, is upset, has a complaint, an emergency during a trip, a refund or a cancellation, or needs something you may not decide.', { reason: S('What happened and what they need, in one or two sentences for the colleague.'), urgent: { type: 'boolean', description: 'true for an emergency or an angry customer.' } }, ['reason'])
];

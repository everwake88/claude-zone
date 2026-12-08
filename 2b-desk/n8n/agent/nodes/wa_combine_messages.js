// =====================================================================
// NODE: Combine customer messages (WhatsApp)
// The burst's text with each photo or voice note replaced by what it said,
// and the paid calls that read them (for the AI costs page).
// =====================================================================
const batch = $('Postgres: Claim Batch').first().json;
const all = $input.all().map((i) => i.json);
const descriptions = new Map(all.map((x) => [x.marker, x.description]));
const merged = String(batch.merged_text || '').replace(/\[\[2BMEDIA:(image|audio):([^\]\s]+)\]\]/g,
  (token) => descriptions.get(token) || '[Attachment unavailable]');
const media_calls = all.map((x) => x.ai_call).filter((c) => c && typeof c === 'object');
return [{ json: { ...batch, merged_text: merged, media_calls } }];

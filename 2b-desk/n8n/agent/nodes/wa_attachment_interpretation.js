// =====================================================================
// NODE: Attachment interpretation (WhatsApp)
// What a photo or voice note said, for the agent; plus the call's exact
// usage (tokens for a photo; seconds for a voice note on whisper-1, tokens on
// gpt-4o-mini-transcribe) for the AI costs page. CONFIG.voice_model (V6) names
// the voice model the Transcribe node calls; without it, whisper-1.
// =====================================================================
const current = $input.first().json;
const task = current.marker && current.message_id ? current : $('Read attachments in order').first(1, $runIndex).json;
if (!task.message_id || !task.marker) throw new Error('Missing attachment identity at iteration ' + $runIndex);
const res = $input.first().json;
const audio = task.kind === 'audio';
const text = audio ? res.text : res.choices?.[0]?.message?.content;
const label = audio ? 'Voice note' : 'Photo';
let ai_call = null;
if (res && (res.usage || res.text != null || res.choices || res.error)) {
  const prep = (() => { try { return $('Prepare Media').first(0, $runIndex).json; } catch (e) { return {}; } })();
  const voice = (typeof CONFIG !== 'undefined' && str(obj(CONFIG).voice_model)) || 'whisper-1';
  const model = audio ? voice : obj(prep.vision_body).model || 'gpt-6-luna';
  ai_call = aiCall(audio ? 'Transcribe Voice Note (OpenAI)' : 'Look At Photo (OpenAI)', model, openaiAnswer(res), null);
}
return [{ json: {
  marker: task.marker,
  description: text ? '[' + label + ': ' + text + ']' : '[' + label + ' could not be understood. Ask the customer to resend it if needed.]',
  ai_call,
} }];

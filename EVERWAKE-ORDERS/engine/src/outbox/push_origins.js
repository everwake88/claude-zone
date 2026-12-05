// =====================================================================
// EVERWAKE — Outbox · NODE: One Item Per Push Sender
// The QR waiting page's "ring my phone" pushes are sent by the dashboard
// (it holds the push keys). A push the dashboard did not send itself — the
// reminder a minute after "ready", a status set from the driver app or by
// the agent — is due in everwake.push_queue; housekeeping lists the
// dashboards that have one due, and each is woken: POST <origin>/api/push/run.
// =====================================================================
// @include shared/basics.js

const r = obj($input.first().json).r;
const res = typeof r === 'string' ? obj(parseJson(r, {})) : obj(r);
const origins = arr(res.push_origins).map(str).filter(o => /^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(o));
return [...new Set(origins)].map(origin => ({ json: { url: origin + '/api/push/run' } }));

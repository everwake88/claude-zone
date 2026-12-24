# Everwake Clinic

Clinic + lab system for Egyptian clinics, sold by Everwake. The promo video's script
(`reference/video-script.md`) is the contract: every sentence must be true of the product.

Read before working: `docs/SPEC.md` (features + product rules), `docs/ARCHITECTURE.md` (stack, data
model, n8n workflows, phases), `docs/SETUP.md` (accounts/keys), `docs/BRAND.md`.

## Non-negotiables

- No e-prescriptions. No audio ever stored. Consultation text/reports readable only by the treating doctor (RLS).
- AI organizes only what was said; never diagnoses or advises. Doctor saves before anything is stored.
- Follow-up date comes only from the doctor.
- Patient-facing copy: warm Egyptian Arabic, no heavy security/surveillance messaging.
- Arabic RTL UI, IBM Plex Sans Arabic, Everwake navy/gold.
- Stack: Next.js on Vercel, Supabase Postgres, n8n for the AI agent and messaging. Secrets never in git.
- External services without keys yet (Meta, STT, n8n) go behind adapters with a mock, so work never blocks.

## Working agreement

- This folder lives in the Everwake monorepo: the root `CLAUDE.md` design-skill rules apply to every screen here.
- Keep this project self-contained in `EVERWAKE-CLINIC/` (its own package.json, Supabase and n8n folders).

- Build phase by phase (ARCHITECTURE.md "Build phases"); each phase ends deployed and demoable on Vercel
  with a short note of what to try.
- Keep migrations in `supabase/migrations/`, workflows exported in `n8n/workflows/`.
- Check Claude model IDs and API features in the official docs when writing AI code.

# AI checklist features: environment variables

Used by the checklist AI routes ported from the web app (`saas_one`). Names only; set the values in
the server environment (Vercel project settings / local `.env`). They are the same names web uses.

| Variable | Used by | Notes |
| --- | --- | --- |
| `engy` | score-photo, test-vision | Primary vision provider key (engy.ai, model `qwen3.8-27b`). Either this or `COUNCIL_API_KEY`. |
| `COUNCIL_API_KEY` | score-photo, test-vision | Alternative name for the engy.ai key (used when `engy` is not set). |
| `COUNCIL_BASE_URL` | score-photo, test-vision | Optional. OpenAI-compatible base URL; defaults to `https://api.engy.ai/v1`. |
| `GROQ_API_KEY` | score-photo, test-vision (fallback), analyze-layout | Groq key. Already required by the ticket classifier. |
| `GROQ_LAYOUT_API_KEY` | same as above | Optional alternative Groq key, used only when `GROQ_API_KEY` is not set. |
| `GROQ_VISION_MODEL` | score-photo, test-vision (fallback) | Optional. Defaults to `qwen/qwen3.6-27b`. |

Behaviour when keys are missing (same as web):

- score-photo / test-vision: engy.ai is tried first, then Groq. With neither key the route returns 503.
- analyze-layout: Groq only (`qwen/qwen3.6-27b`). Without a Groq key it returns 503 "Layout AI service not configured".

Routes:

- `POST /api/checklist/completions/[id]/score-photo` (signed in + property access; skipped in basic mode or when `ai_scoring_enabled` is false)
- `GET|POST /api/checklist/test-vision` (org super admins only)
- `POST /api/checklist/analyze-layout` (signed in + property access)
- Submitting a completion (`PATCH /api/checklist/completions/[id]` with `status: "completed"`) scores unscored photo steps in the background when AI scoring is on.

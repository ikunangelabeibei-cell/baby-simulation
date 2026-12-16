# Baby Sim — Everyday Moments

A Three.js browser prototype for practicing parenting responses in everyday situations.

## Run

Run `python3 -m http.server 8765` from this directory, then open
http://localhost:8765/baby-sim-interactive.html. Three.js loads from jsDelivr, so the
first load requires internet access. Serve the files over HTTP rather than opening
HTML directly from disk.

## Current interactive version

Choose an appearance, name, and one of five age stages:

- Infancy: 0–1 year, trust vs. mistrust.
- Early childhood: 1–3 years, autonomy vs. shame/doubt.
- Play age: 3–6 years, initiative vs. guilt.
- School age: 7–11 years, industry vs. inferiority.
- Adolescence: 12–18 years, identity vs. confusion.

Five separate stages follow the first five Erikson tasks.
The age boundaries are practical prototype conventions, not developmental deadlines.

Five scenario families have age-specific versions and three decisions each. Infancy
has three suitable scenario families, using observable cues and caregiver actions.
Older conversations include school projects, a kitchen accident, presentation worry,
teamwork, privacy, phone agreements, and spending decisions.

Each decision has five responses drawn from the supplied MAPS-based interpretation
framework: supportive and structured, generally adaptive, inconsistent, hostile or
coercive, and high-risk harmful. Before selection, responses show only letters A–E
and words or actions. The ordering changes between decisions.

After responding, open an analysis page to see the response pattern, one possible
inner perspective, seven stage-specific educational factors, a qualitative direction,
an explanation, and a repair suggestion. Some factors are marked “Not shown” when
the moment does not illustrate them. Try another response before proceeding.

Custom responses stay unclassified unless the player explicitly selects an intended
pattern. The prototype does not interpret free text. A self-selected pattern is
clearly marked in the analysis and journal.

Completed sessions, analysis snapshots, and written reflections are saved in this
browser's local storage and can be downloaded as JSON. Previous-version journal
entries remain readable. Start over keeps the journal. Changing browsers, clearing
site data, or changing the server origin changes which journal is available.

## Your own situation (AI practice)

From the scene list, choose **Your own situation** to practice a real moment:

1. **Describe it with the 5Ws, one short step at a time:** who, where and when, what happened (camera-style), the exact moment, why (your best guesses, kept separate from the facts), and your question. Tap-to-add chips speed it up, and an editable example is pre-filled. A gentle check flags judgment words like "lazy" or "always", but never blocks you.
2. **Check the summary.** The AI restates the situation neutrally. It may ask up to two concrete follow-up questions, which you answer right there, so the simulation matches what really happened.
3. **Pick a response.** Five options appear, one per MAPS-based level, shown as shuffled A–E. You can also write your own; the AI then estimates its level and labels it an AI estimate.
4. **Read the analysis.** Every point about your response, every step of the better way, and the answer to your question carries its own research citation inline: author, year, the checked quote or a paraphrase, and a link. The evidence sits next to the explanation, not in a separate section.

The citation cards come only from [`theory-library.js`](theory-library.js), a fixed list of checked sources: Baumrind, Maccoby & Martin, Erikson, Bowlby/Ainsworth, Vygotsky, Wood/Bruner/Ross, Deci & Ryan, Gottman, Bandura, Patterson, Tronick, Gershoff, the AAP, and the original MAPS studies. Gemini may only pick IDs from that list and explain how each applies. Author, year, title, link and any quotation come from the library, never from the model. Quotes appear only where they were checked word for word; otherwise the card shows a paraphrase labelled "Key idea". If the description suggests a child may be in danger, a support panel with hotlines appears.

### Setting up the Gemini key

- **Local (laptop):** `gemini-config.js` holds the key and is gitignored, so it never reaches GitHub. To set it up, copy `gemini-config.example.js` to `gemini-config.js` and paste your key. Then run the usual `python3 -m http.server 8765`.
- **Online (GitHub Pages, works without your laptop):** deploy the free Cloudflare Worker in [`worker/`](worker/README.md). It stores the key as a secret. Put the Worker URL into `geminiProxyUrl` in [`app-config.js`](app-config.js). If that URL is set, the app always uses the proxy.
- **AI model:** the Worker sends requests to **Novita AI, model `qwen/qwen4-35b-a3b`**. It costs about $0.0008 per full session and usually answers in 6–9 s. If Novita fails, the Worker falls back to Gemini (`gemini-3.8-flash`, then `gemini-3.5-flash`). Keys are Worker secrets: `npx wrangler secret put NOVITA_API_KEY` and `GEMINI_API_KEY`. Change the model with `NOVITA_MODEL` in `worker/wrangler.toml`. The app retries a timed-out or overloaded request once.
- A key used directly from the browser is visible in DevTools. Restrict it in Google Cloud Console to the Generative Language API, and set a usage cap.

AI output can be wrong. This mode is educational practice, not professional advice, and one response does not define a parenting style.

## Research and limits

Read [the article review and developmental mapping](research/parenting-development-review.md).
It was prepared before implementing this revision. The app also has a Research &
framework page with links to the reviewed articles.

Original MAPS measures seven parenting-practice dimensions and was studied with
parents of children ages 3–17. The supplied workbook's five levels and proposed
cutoffs are interpretive, not clinical classifications. Infant and younger-toddler
content is an educational adaptation. A single response does not establish a person's
parenting style.

Erikson provides a theoretical lens. The check-in factors and directions are authored
reflection prompts, not validated developmental milestones, MAPS scores, percentages,
or measured changes. The branches and imagined perspectives are fictional examples.
No physical violence is animated. Harmful exemplars are analyzed as safety concerns.

The Three.js character and reaction rig are shared across ages, including the older
scenarios. Dialogue and some props change by age. The demo does not yet simulate
walking, pouring, a second animated person, or physical manipulation of scene objects.

## Files and validation

- `parenting-model.js`: workbook levels, developmental factors, references, age-specific conversations, and explanation helpers.
- `practice.js`: interactive controller, analysis UI, journal, and scene props.
- `baby-sim-interactive.html`: character creator, Three.js room, animation clock, responsive styles.
- `custom-ui.js`, `custom-scenario.js`, `theory-library.js`: Your-own-situation screens, Gemini prompts/validation, and the checked citation library.
- `worker/`: Cloudflare Worker that hides the Gemini key for the online version.
- `research/parenting-development-review.md`: source review, assumptions, mappings, and limits.

Run the content, AI-logic, and proxy checks with:

`node --experimental-default-type=module --test tests/*.test.mjs`

`baby-sim.html` remains the original scripted demo. The Blender folder contains the
offline render pipeline. `baby-sim-timeline.html` and its PDF are the project roadmap.

## Interface

The demo opens directly to the character and a compact scene selector. The room
and conversation controls have separate space on desktop and stack on phones.
The analysis follows the original dialogue and development check-in reference;
Continue and Retry stay accessible. `simulator-ui.css` defines the layout.
A–E keys select the visible choices. Focus moves to each new screen heading, and
reduced-motion preferences disable interface transitions.

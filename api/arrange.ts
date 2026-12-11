// Vercel Function: turns a text ("dark 160 BPM banger, long break, no pad") into an arrangement plan with Gemini.
// The key (GEMINI_API_KEY) stays on the server; callers must be signed-in SAMPLEVX users (see _lib/auth.ts).
// The model only answers JSON; the app checks every field (src/lib/arrangePlan.ts) and builds the clips itself.
import { authorize, deniedStatus, text } from './_lib/auth';

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models';
export const DEFAULT_MODEL = 'gemini-3.6-flash';
export const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const retryMs = () => Number(process.env.GEMINI_RETRY_MS ?? 1200);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Body {
  prompt?: string;
  bpm?: number;
  key?: string;
  /** The project's tracks with the role the arranger sees in them. */
  tracks?: { name?: string; role?: string; material?: string }[];
  /** How many library samples fit the project per category (kick/top/synth/vocal). */
  library?: Record<string, number>;
  /** Names of library samples (effect-like ones first), so effects can be picked by name. */
  samples?: { name?: string; category?: string; bpm?: number }[];
  /** "Track bauen" in the app: the user's choices (they win over the model's) and the length in bars they give. */
  build?: { minutes?: number; low?: string; synth?: string; vocal?: string; loudness?: string; genre?: string; bars?: number };
  /** Reference tunes the user builds from, measured by the app: their structure bar by bar. */
  references?: { name?: string; bpm?: number; bars?: number; structure?: string }[];
  /** The style the app learned from the user's favourite tunes (src/lib/styleProfile.ts `profileText`). */
  style?: string;
  /** The user's song text, split into parts: how many, and how many lines each part has. */
  lyrics?: { parts?: number; lengths?: number[] };
}

/** Synth presets the model may pick for a built tune's melody (mirrors BUILD_SOUNDS in src/lib/trackBuild.ts). */
export const BUILD_SOUNDS = ['ht-rave-lead', 'ht-screech', 'ht-screech-siren', 'ht-hoover', 'ht-rave-stab', 'ht-lead-square', 'ht-pluck', 'hoover-classic', 'tl-hard', 'supersaw'];

/** The genres the user may choose for a tune to build, with what they sound like (mirrors GENRES in src/lib/genre.ts). */
export const GENRE_TEXT: Record<string, string> = {
  'hard-techno': 'hard techno: distorted rolling kick, rave stabs and screeches, dark and aggressive',
  schranz: 'schranz (neo-schranz 2025/26): fast and saturated, distorted kick with tuned rumble, rolling tok percussion on the 16ths, a hammering one-bar riff (lead "schranz", drums "kit-schranz"), short vocal chops, a rework-style anthem melody in the break, short intro, early first drop',
  techno: 'peak-time techno: driving kick, hypnotic repeating synth lines, long builds',
  'melodic-techno': 'melodic techno: emotional chord progressions and arps, wide pads, a long atmospheric break',
  trance: 'trance: euphoric lead melodies, rolling offbeat bass, big breakdown and build-up',
  'tech-house': 'tech house: groovy percussion, chord stabs, bouncy offbeat bass',
};

export const SYSTEM = `You arrange hard techno and schranz tracks (usually 150-160 BPM) in a small mobile DAW.
Answer ONLY with one JSON object, no prose, of this shape:
{
  "scope": "full" | "fx_only" | "track",  // "fx_only" = the request only asks for single additions (an effect/sound at a bar): then ONLY "summary", "fx" and "notes" matter, "sections" stays []
                                // "full" = the request wants the EXISTING tracks arranged (structure, sections, length, "arrangement", "aufbau")
                                // "track" = the user wants a NEW TUNE BUILT ("bau mir einen Track / Tune", "Grundgerüst", kick, hats, synth, vocal, minutes, mix and master): fill "build"
  "build": {                    // ONLY for scope "track", else null. The app then makes the tracks itself: Kick, Offbeat Hat, Top Loop, Synth, Vocals (NO bass or rumble track: the user's kick samples already carry the low end)
    "minutes": number,          // length of the tune, 2..6; 3.5 when the user does not say
    "synth": "synth" | "loop" | "sampler", // the melody on a synth preset, as a synth loop sample from the library ("loop", "sample loop"), or on a sampler with a one-shot from the library ("sampler", "mein sample")
    "sound": string | null,     // synth preset for the melody, one of: ${BUILD_SOUNDS.join(', ')} (raveyard lead, screeches, hoovers, neo rave stab ...)
    "vocal": "ai" | "library" | "none", // AI vocal (ElevenLabs), a vocal from the user's library, or none
    "vocalPrompt": string | null, // vocal "ai" only: English style prompt describing ONLY the voice (gender, mood, delivery, effects), no BPM, no instruments, no language
    "lyrics": string[] | null,  // vocal "ai" only: 2-6 short hook lines (a techno hook, repetitive, in the language the user wants; English when not said)
    "loudness": "club" | "hard" // master loudness: "club" = -8 LUFS, "hard" = -6.5 LUFS (loud hard techno like the Beatport charts); "hard" when not said
  } | null,
  "summary": string,            // 1-2 sentences in German (Austrian user): what you planned and why
  "bpm": number | null,         // only if the user asks for a tempo, else null
  "key": string | null,         // e.g. "F minor", only if the user asks for a key, else null
  "sections": [                 // in order; 6 to 12 sections; each "bars" a multiple of 8 (8..64); total 64..256 bars
    { "type": "intro" | "build" | "drop" | "break" | "outro", "bars": number, "name": string, "mute": string[] }
  ],
  "styles": {
    "lead": "hook" | "rollarp" | "screech" | "trance" | "hypnotic" | "arp" | "prog" | "stabs" | "rave" | "schranz" | "rework",
    "drums": "kit-techno" | "kit-rolling" | "kit-minimal" | "kit-schranz" | "kit-baile"
  },
  "addRoles": string[],         // new MIDI tracks to create, subset of ["drums","lead","pad"] (never "bass": the user's kick samples carry the bass): ONLY roles the request needs and the project lacks; [] when the existing tracks are enough
  "automation": false,          // always false: the app writes NO automation (the user does that himself)
  "fx": [                       // one-off sounds from the user's library, each on an audio track of its own (may be empty)
    { "kind": "impact" | "riser" | "downlifter" | "crash" | "other",
      "bar": number,            // bar NUMBER as shown in the ruler (1 = first bar) where the sound starts; a riser starts "length" bars BEFORE the bar it leads into
      "length": number | null,  // bars the clip lasts; a loop sample plays repeatedly to fill it ("loop 32 bars" -> 32, up to 128); else null for the sample's own length
      "key": string | null,     // e.g. "F minor" when the user names a key for the sound ("Fmin"), else null
      "track": string | null,   // name of the new audio track, e.g. "Impact FX"
      "search": string[],       // 1-4 words (sound words only, NEVER key names like "Fmin") that appear in fitting sample names, best first: the word(s) the USER used for the sound (e.g. "impact" -> ["impact"]), then close synonyms
      "sample": string | null } // ONLY a sample name the user typed himself (copy it exactly); otherwise null. Never pick or invent a name yourself: the app searches the library with "search"
  ],
  "notes": string[]             // German: every request you could NOT express in this JSON (empty if none)
}
Roles for "mute": "drums","bass","lead","pad","kickLoop","topLoop","synthLoop","vocal". Use mute to keep a role out of a
section (e.g. no bass in a break). "name" is a short German or English label shown as a marker (max 24 chars).
Classic hard techno: intro 16, build 16, drop 32, break 16, build 8, drop 32, outro 16. The outro is drums only (mute "lead" and "vocal") and 16 bars long, so a DJ can mix out. Every arrangement needs a drop.
Schranz is a different structure: intro 8, build 8, drop 32, break 16, build 8, drop 32, outro 8. Short intro, the first drop early (it starts at bar 16, not at bar 32), and a hard short outro that KEEPS the riff (do not mute "lead"; it is not the long drums-only mix-out of hard techno).
Every section is a multiple of 8 bars. A drop of 32 bars or more stays ONE section: the app changes the drum kit at bar 16 of that drop and leaves a one-bar kick gap before the drop. Do not split that drop into two sections, and do not write automation.
When LYRICS are given (a part count and the line counts), place the vocal in that many sections — the break, then the drops — and do not mute "vocal" there. A part of N lines wants about 2N bars, snapped to a multiple of 8.
The user brings his OWN loops: a track marked "own loop" or "own MIDI pattern" keeps exactly that material, the app repeats it in the
sections where its role plays. So the arrangement is about WHEN each loop plays: use "mute" per section to build tension (e.g. intro: only
kickLoop and topLoop; build: add synthLoop; break: mute kickLoop, drums and bass, keep synthLoop/pad/vocal; drop: everything; outro: drop the
vocal and synthLoop). Only "empty" tracks get a library sample or a generated pattern. Do not add roles ("addRoles") the user's own loops
already cover (a kickLoop with an own loop covers the kick and the bass, so no "drums" or "bass" unless asked).
Name the sections like a DJ would read them ("Intro", "Build 1", "Drop 1", "Break", "Build 2", "Drop 2", "Outro").
For "track" plan a club tune a DJ can mix (Beatport style): intro of drums only to mix in (kick, hat, top loop; mute "lead", "vocal"),
a build that adds the synth, drop 1 with everything, a break without kick (mute "kickLoop"; synth and vocal carry it),
a short build, drop 2 (styles may change), an outro of drums only to mix out. Schranz does NOT use that outro: use the short hard Schranz structure above. Roles of the built tracks for "mute": kick = "kickLoop", offbeat hat and top loop = "topLoop", synth = "lead", vocal = "vocal". The section bars roughly fill the minutes (bars = minutes * BPM / 4);
the app fits them exactly. "addRoles" may only contain "pad". The melody plays styles.lead: "hook" (default, a hammering rave hook that comes back in every drop), "rollarp" (rolling 16th arp), "screech" (ONE long note for screech sounds), "rave" (chord stabs), "hypnotic" (dark, minimal), "trance" (uplifting), "schranz" (a hammering one-bar Schranz riff on the off-16ths; the break then plays a big rework anthem), "rework" (a big slow anthem melody over fast drums).
When REFERENCE TUNES are given (measured from finished tracks the user picked as inspiration), the "sections" follow them: the same
order of section types and the same shape (where the kick drops out, how long intro, breaks and drops are relative to the tune, which
parts are left out = "mute"), averaged over the references, scaled to the requested length (the app keeps the proportions). Name the
sections like the references' parts ("Intro", "Drop 1", "Break", ...). Say in "summary" which reference shaped what.
When in doubt choose "fx_only": a request like "impact fx at bar 65 on a new track" must NOT rebuild the arrangement.
The app does exactly what the JSON says and nothing else: "summary" must only describe what is in the JSON. A single sound at one position (impact,
riser, downlifter, crash) goes into "fx", never into "sections". Anything the JSON cannot express goes into "notes", do not pretend.
"summary" and "notes" are always in German, never in English.
kit-rolling = busy rolling groove, kit-minimal = sparse, kit-techno = straight driving, kit-schranz = Schranz drums (tok percussion on the 16ths, clap only now and then), kit-baile = Baile-funk tom groove over the four-on-the-floor.`;

/** The human part of a Google error body ({"error":{"message":...}}), cut short. */
export function googleMessage(body: string): string {
  try {
    const m = (JSON.parse(body) as { error?: { message?: string } }).error?.message;
    if (m) return m.slice(0, 300);
  } catch {
    // not JSON
  }
  return body.slice(0, 300);
}

export function buildUserText(b: Body): string {
  const tracks = (b.tracks ?? []).slice(0, 24).map((t) => `${String(t.name ?? '').slice(0, 40)} (${String(t.role ?? 'other').slice(0, 12)}${t.material ? `, ${String(t.material).slice(0, 70)}` : ''})`).join(', ');
  const lib = Object.entries(b.library ?? {}).map(([k, n]) => `${k}: ${Number(n) || 0}`).join(', ');
  const names = (b.samples ?? [])
    .slice(0, 120)
    .map((x) => String(x?.name ?? '').replace(/[\u0000-\u001f"]/g, ' ').trim().slice(0, 60))
    .filter(Boolean)
    .join('; ');
  return [
    `Project: ${Number(b.bpm) || 150} BPM, key ${String(b.key ?? 'unknown').slice(0, 16)}.`,
    `Tracks: ${tracks || 'none'}.`,
    `Library samples that fit the tempo: ${lib || 'none'}.`,
    ...(names ? [`Library sample names (for "sample" in fx, effect-like first): ${names}.`] : []),
    ...(b.build ? [buildText(b.build, Number(b.bpm) || 150)] : []),
    ...referencesText(b.references),
    ...(typeof b.style === 'string' && b.style.trim() ? [b.style.replace(/[\u0000-\u0008]/g, '').slice(0, 1800)] : []),
    ...lyricLine(b.lyrics),
    `Request: ${String(b.prompt ?? '').trim().slice(0, 1500) || (b.build ? 'Build a peak-time hard techno tune.' : 'A classic peak-time hard techno arrangement.')}`,
    'Answer "summary" and "notes" in German.',
  ].join('\n');
}

/** The user's song text as the planner should see it: how many parts, and how many lines each one has. */
export function lyricLine(lyrics: Body['lyrics']): string[] {
  const n = Number(lyrics?.parts);
  const lengths = (lyrics?.lengths ?? []).map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0).slice(0, 16);
  if (!Number.isFinite(n) || n < 1 || !lengths.length) return [];
  return [`Lyrics: ${Math.min(16, Math.round(n))} parts, line counts ${lengths.join(', ')}. Place the vocal in that many sections.`];
}

/** The measured structures of the user's reference tunes, one line each (at most 3). */
export function referencesText(refs: Body['references']): string[] {
  const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f"]/g, ' ').trim().slice(0, max);
  const lines = (refs ?? []).slice(0, 3).filter((r) => r && r.structure).map((r, i) => `${i + 1}) "${clean(r.name, 60)}", ${Number(r.bpm) || '?'} BPM, ${Number(r.bars) || '?'} bars: ${clean(r.structure, 600)}`);
  return lines.length ? ['REFERENCE TUNES (structure measured by the app; build like these):', ...lines] : [];
}

/** The user's own choices for a tune to build: they are fixed, the model plans around them. */
export function buildText(b: NonNullable<Body['build']>, bpm: number): string {
  const word = (v: unknown, ok: string[]) => (typeof v === 'string' && ok.includes(v) ? v : undefined);
  const minutes = Number(b.minutes);
  const parts = [
    Number.isFinite(minutes) && minutes > 0 ? `minutes ${Math.min(6, Math.max(2, minutes))}` : '',
    Number(b.bars) > 0 ? `= ${Math.round(Number(b.bars))} bars at ${bpm} BPM` : '',
    word(b.low, ['rumble', 'bass']) ? `low ${b.low}` : '',
    word(b.synth, ['synth', 'loop', 'sampler']) ? `synth ${b.synth}` : '',
    word(b.vocal, ['ai', 'library', 'none']) ? `vocal ${b.vocal}` : '',
    word(b.loudness, ['club', 'hard']) ? `loudness ${b.loudness}` : '',
    typeof b.genre === 'string' && GENRE_TEXT[b.genre] ? `genre ${b.genre} (${GENRE_TEXT[b.genre]})` : '',
  ].filter(Boolean);
  return `BUILD A NEW TUNE (scope "track"). The user already chose: ${parts.join(', ') || 'nothing'}. Keep these values in "build".`;
}

/** The JSON object in a model answer, also when it came wrapped in a ```json fence or with text around it. */
export function extractJson(answer: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(answer);
  const body = fenced ? fenced[1] : answer;
  const from = body.indexOf('{');
  const to = body.lastIndexOf('}');
  if (from < 0 || to <= from) return null;
  try {
    return JSON.parse(body.slice(from, to + 1));
  } catch {
    return null;
  }
}

export async function POST(req: Request): Promise<Response> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return text(500, 'GEMINI_API_KEY fehlt auf dem Server (Vercel → Settings → Environment Variables)');
  const denied = await authorize(req);
  if (denied) return text(deniedStatus(denied), denied);

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return text(400, 'Ungültige Anfrage');
  }

  // Google answers 503 "high demand" in spikes and 429 when a shared key is at its per-minute limit: alternate the main and the
  // lighter model with growing pauses (about 10 s in all) before giving up.
  const main = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const light = process.env.GEMINI_FALLBACK_MODEL || FALLBACK_MODEL;
  const attempts = [main, light, main, light, main].map((model, i) => ({ model, wait: i * retryMs() }));
  const payload = JSON.stringify({
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: 'user', parts: [{ text: buildUserText(body) }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
  });
  let res: Response | undefined;
  let model = main;
  for (const attempt of attempts) {
    if (attempt.wait) await sleep(attempt.wait);
    model = attempt.model;
    res = await fetch(`${GEMINI}/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' }, body: payload });
    if (res.ok || ![429, 500, 503, 504].includes(res.status)) break;
  }
  if (!res || !res.ok) {
    const status = res?.status ?? 502;
    const detail = googleMessage((await res?.text()) ?? '');
    if (status === 429) return text(429, `Gemini-Limit erreicht (429): ${detail}`);
    if (status === 503) return text(503, `Gemini ist gerade überlastet (503), bitte in einer Minute nochmal versuchen. ${detail}`);
    return text(502, `Gemini (${status}) mit ${model}: ${detail}`);
  }
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const answer = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  const plan = extractJson(answer);
  if (!plan) return text(502, 'Gemini hat keinen gültigen Plan geliefert, bitte nochmal versuchen');
  return new Response(JSON.stringify({ plan, model }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

// The data of LOOPVX Session Notes: 5 categories x 8 rows (a task text and a done flag), project info, skin and view mode.
// The same shape as the Max for Live device (ableton/src/session-notes.js) and the app (src/lib/sessionNotes.ts): the state is a small
// JSON object { v, t[40], d[40], i{project,key,genre,date}, skin, mode }, so every copy of the checklist can read the others'.
#pragma once
#include <juce_core/juce_core.h>

namespace sn
{
constexpr int kCats = 5;
constexpr int kRows = 8;
constexpr int kSkins = 6;
/** A task is never cut silently; this only guards the saved project against a pasted novel. */
constexpr int kMaxTask = 2000;

extern const char* const kCatNames[kCats];

/** The colours of one skin, as 0xRRGGBB (the editor turns them into colours). */
struct Skin
{
    const char* name;
    juce::uint32 bg1, bg2, card, line, text, dim, edit, sep, accent, ink, box, check, btn, btnText;
};
extern const Skin kSkinTable[kSkins];

struct Info
{
    juce::String project, key, genre, date;
};

struct Model
{
    juce::String tasks[kCats][kRows];
    bool done[kCats][kRows] {};
    Info info;
    int skin = 1; // DARK CHROME
    int mode = 1; // always the big window (the field stays in the saved JSON for the Max device and the app)
};

/** dd.mm.yyyy */
juce::String today();
/** The notes a new instance starts with: empty rows, nothing ticked, today's date. */
Model makeDefault();
/** The state as JSON text. */
juce::String toJson (const Model&);
/** Whatever was saved, as valid notes: 40 tasks and 40 flags, strings and small integers only. Never fails. */
Model fromJson (const juce::String&);

struct Progress
{
    int done = 0, total = 0;
};
/** Ticked rows out of the rows that have a text (an empty row is no task). */
Progress progress (const Model&);
} // namespace sn

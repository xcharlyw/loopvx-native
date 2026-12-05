#include "Model.h"

namespace sn
{
const char* const kCatNames[kCats] = { "DRUMS", "BASS", "SYNTHS", "VOCALS", "FX" };

const char* const kExamples[kCats][kRows] = {
    { "Kick", "Clap", "Snare", "Closed Hat", "Open Hat", "Percussion", "Ride", "Drum Bus" },
    { "Sub", "Rumble", "Reese", "Mid Bass", "Acid", "Bass Bus", "Sidechain", "Mono Check" },
    { "Lead", "Screech", "Stab", "Pad", "Arp", "Chords", "Pluck", "Synth Bus" },
    { "Lead Vox", "Hook", "Chops", "Adlibs", "Harmony", "Vocal FX", "De-Ess", "Vocal Bus" },
    { "Impact", "Riser", "Downlifter", "Sweep", "Crash", "Noise", "Reverse", "FX Bus" },
};

// LOOPVX lime (#c6ff3d) is the accent of five skins; TITANIUM keeps a cool blue (#5cb8f0, the blue of the synth skin).
//                       name            bg1       bg2       card      line      text      dim       edit      sep       accent    ink       box       check     btn       btnText
const Skin kSkinTable[kSkins] = {
    { "CHROME LIME", 0xe3e6ea, 0x9ba0a9, 0xeceef1, 0x2a2d32, 0x0d0d0f, 0x80848c, 0xf6f7f9, 0x7d828a, 0xc6ff3d, 0x0d0d0f, 0xf6f7f9, 0x0d0d0f, 0x0d0d0f, 0xc6ff3d },
    { "DARK CHROME", 0x44474d, 0x0c0d0f, 0x15161a, 0x7a7e86, 0xe3e6ea, 0x6c7078, 0x202125, 0x4a4d54, 0xc6ff3d, 0x0d0d0f, 0x202125, 0xc6ff3d, 0xc6ff3d, 0x0d0d0f },
    { "BLACKOUT",    0x0b0b0c, 0x040405, 0x101012, 0x4d6a17, 0xffffff, 0x5b5b63, 0x16161a, 0x26262b, 0xc6ff3d, 0x0d0d0f, 0x16161a, 0xc6ff3d, 0xc6ff3d, 0x0d0d0f },
    { "TITANIUM",    0xcdd2da, 0x7b838d, 0xe1e5ea, 0x2b3139, 0x1a1e24, 0x7a828d, 0xf0f2f5, 0x76808b, 0x5cb8f0, 0x0d0d0f, 0xf0f2f5, 0x1a1e24, 0x1a1e24, 0x5cb8f0 },
    { "LIME CYBER",  0x1d3009, 0x050802, 0x0a1105, 0xc6ff3d, 0xe8ffb0, 0x5f7a2a, 0x0f1a08, 0x2f4a12, 0xc6ff3d, 0x0d0d0f, 0x0f1a08, 0xc6ff3d, 0xc6ff3d, 0x0d0d0f },
    { "PURE SILVER", 0xf3f4f6, 0xb9bec5, 0xf8f9fa, 0x1a1a1c, 0x0d0d0f, 0x868a92, 0xffffff, 0xa0a5ad, 0xc6ff3d, 0x0d0d0f, 0xffffff, 0x0d0d0f, 0x0d0d0f, 0xc6ff3d },
};

juce::String today()
{
    return juce::Time::getCurrentTime().formatted ("%d.%m.%Y");
}

Model makeDefault()
{
    Model m;
    for (int c = 0; c < kCats; ++c)
        for (int r = 0; r < kRows; ++r)
            m.tasks[c][r] = kExamples[c][r];
    m.info.date = today();
    return m;
}

juce::String toJson (const Model& m)
{
    juce::Array<juce::var> t, d;
    for (int c = 0; c < kCats; ++c)
    {
        for (int r = 0; r < kRows; ++r)
        {
            t.add (m.tasks[c][r]);
            d.add (m.done[c][r] ? 1 : 0);
        }
    }
    auto* info = new juce::DynamicObject();
    info->setProperty ("project", m.info.project);
    info->setProperty ("key", m.info.key);
    info->setProperty ("genre", m.info.genre);
    info->setProperty ("date", m.info.date);
    auto* root = new juce::DynamicObject();
    root->setProperty ("v", 1);
    root->setProperty ("t", t);
    root->setProperty ("d", d);
    root->setProperty ("i", juce::var (info));
    root->setProperty ("skin", m.skin);
    root->setProperty ("mode", m.mode);
    return juce::JSON::toString (juce::var (root), true);
}

static juce::String text (const juce::var& v, int max)
{
    return v.isString() ? v.toString().substring (0, max) : juce::String();
}

Model fromJson (const juce::String& json)
{
    auto m = makeDefault();
    juce::var root;
    if (json.isEmpty() || ! juce::JSON::parse (json, root).wasOk() || ! root.isObject())
        return m;

    const auto t = root.getProperty ("t", juce::var());
    if (auto* ta = t.getArray(); ta != nullptr && ta->size() == kCats * kRows)
        for (int i = 0; i < kCats * kRows; ++i)
            m.tasks[i / kRows][i % kRows] = text (ta->getReference (i), kMaxTask);

    const auto d = root.getProperty ("d", juce::var());
    if (auto* da = d.getArray(); da != nullptr && da->size() == kCats * kRows)
        for (int i = 0; i < kCats * kRows; ++i)
        {
            const auto& f = da->getReference (i);
            m.done[i / kRows][i % kRows] = f.isBool() ? static_cast<bool> (f) : (f.isInt() || f.isInt64() || f.isDouble()) && static_cast<int> (f) == 1;
        }

    const auto info = root.getProperty ("i", juce::var());
    if (info.isObject())
    {
        m.info.project = text (info.getProperty ("project", juce::var()), 120);
        m.info.key = text (info.getProperty ("key", juce::var()), 40);
        m.info.genre = text (info.getProperty ("genre", juce::var()), 60);
        const auto date = text (info.getProperty ("date", juce::var()), 20);
        if (date.isNotEmpty())
            m.info.date = date;
    }

    const auto skin = root.getProperty ("skin", juce::var());
    if ((skin.isInt() || skin.isDouble()) && static_cast<int> (skin) >= 0 && static_cast<int> (skin) < kSkins)
        m.skin = static_cast<int> (skin);
    const auto mode = root.getProperty ("mode", juce::var());
    m.mode = ((mode.isInt() || mode.isDouble()) && static_cast<int> (mode) == 1) ? 1 : 0;
    return m;
}

Progress progress (const Model& m)
{
    Progress p;
    for (int c = 0; c < kCats; ++c)
    {
        for (int r = 0; r < kRows; ++r)
        {
            if (m.tasks[c][r].trim().isEmpty())
                continue;
            ++p.total;
            if (m.done[c][r])
                ++p.done;
        }
    }
    return p;
}
} // namespace sn

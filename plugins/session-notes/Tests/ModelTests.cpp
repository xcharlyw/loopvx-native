#include "../Source/Model.h"

// The model's behaviour: shape, round trip, repair of damaged state, the date, progress. Mirrors tests/sessionNotes.test.ts and src/lib/sessionNotes.test.ts.
struct ModelTests : public juce::UnitTest
{
    ModelTests() : juce::UnitTest ("Session Notes model", "LOOPVX") {}

    void runTest() override
    {
        beginTest ("five categories of eight rows, empty rows, Dark Chrome, big window, today's date");
        auto m = sn::makeDefault();
        expectEquals (sn::kCats * sn::kRows, 40);
        expectEquals (m.tasks[0][0], juce::String());
        expectEquals (m.tasks[4][7], juce::String());
        expectEquals (m.skin, 1);
        expectEquals (m.mode, 1);
        expectEquals (m.info.date, sn::today());
        expect (m.info.date.length() == 10 && m.info.date[2] == '.' && m.info.date[5] == '.');
        expectEquals (sn::progress (m).total, 0);
        expectEquals (sn::progress (m).done, 0);

        beginTest ("round trip keeps every task, flag, info, skin and mode");
        m.tasks[1][2] = juce::String::fromUTF8 ("Reese 150 Hz, Seitenkette \xc3\xbc" "ber Kick, Mono-Check unter 120 Hz");
        m.tasks[3][7] = "";
        m.tasks[0][0] = "Kick";
        m.tasks[4][7] = "FX Bus";
        m.done[0][0] = true;
        m.done[4][7] = true;
        m.info.project = "Afterglow";
        m.info.key = "F minor";
        m.info.genre = "Hard Techno";
        m.skin = 4;
        const auto back = sn::fromJson (sn::toJson (m));
        for (int c = 0; c < sn::kCats; ++c)
            for (int r = 0; r < sn::kRows; ++r)
            {
                expectEquals (back.tasks[c][r], m.tasks[c][r]);
                expect (back.done[c][r] == m.done[c][r]);
            }
        expectEquals (back.info.project, m.info.project);
        expectEquals (back.info.key, m.info.key);
        expectEquals (back.info.genre, m.info.genre);
        expectEquals (back.info.date, m.info.date);
        expectEquals (back.skin, 4);
        expectEquals (back.mode, 1);
        expectEquals (sn::progress (back).done, 2);
        expectEquals (sn::progress (back).total, 3);

        beginTest ("the state is the same JSON shape as the Max device and the app");
        juce::var parsed;
        expect (juce::JSON::parse (sn::toJson (m), parsed).wasOk());
        expect (parsed.getProperty ("t", {}).getArray()->size() == 40);
        expect (parsed.getProperty ("d", {}).getArray()->size() == 40);
        expect (parsed.getProperty ("i", {}).isObject());
        expect (static_cast<int> (parsed.getProperty ("v", 0)) == 1);

        beginTest ("a long task is kept whole, only 2000 characters are a guard");
        auto longTask = sn::makeDefault();
        longTask.tasks[0][0] = juce::String::repeatedString ("x", 1500);
        expectEquals (sn::fromJson (sn::toJson (longTask)).tasks[0][0].length(), 1500);
        const juce::String huge = "{\"t\":[\"" + juce::String::repeatedString ("y", 5000) + "\"],\"d\":[]}";
        expectEquals (sn::fromJson (huge).tasks[0][0], juce::String()); // wrong length: empty
        juce::Array<juce::var> t;
        for (int i = 0; i < 40; ++i)
            t.add (i == 0 ? juce::String::repeatedString ("y", 5000) : juce::String ("a"));
        auto* o = new juce::DynamicObject();
        o->setProperty ("t", t);
        expectEquals (sn::fromJson (juce::JSON::toString (juce::var (o))).tasks[0][0].length(), sn::kMaxTask);

        beginTest ("damaged or foreign state is repaired, never a crash");
        for (const char* bad : { "", "not json", "[]", "null", "{\"t\":5,\"d\":\"x\",\"skin\":99,\"mode\":\"x\",\"i\":{\"date\":7,\"key\":3}}", "{\"skin\":-1}" })
        {
            const auto r = sn::fromJson (bad);
            expectEquals (r.tasks[0][0], juce::String());
            expectEquals (r.skin, 1);
            expectEquals (r.mode, 1);
            expectEquals (r.info.date, sn::today());
            expectEquals (sn::progress (r).done, 0);
        }
        auto partial = sn::fromJson ("{\"skin\":3,\"mode\":1,\"i\":{\"key\":\"Am\",\"genre\":9}}");
        expectEquals (partial.skin, 3);
        expectEquals (partial.mode, 1);
        expectEquals (partial.info.key, juce::String ("Am"));
        expectEquals (partial.info.genre, juce::String());

        beginTest ("six skins: LOOPVX lime on five, a blue only on Titanium, no purple");
        expectEquals (juce::String (sn::kSkinTable[0].name), juce::String ("CHROME LIME"));
        expectEquals (juce::String (sn::kSkinTable[5].name), juce::String ("PURE SILVER"));
        for (int i = 0; i < sn::kSkins; ++i)
        {
            const auto a = sn::kSkinTable[i].accent;
            const int r = (a >> 16) & 0xff, g = (a >> 8) & 0xff, b = a & 0xff;
            if (i == 3)
                expect (b > r); // Titanium: blue
            else
                expect (a == 0xc6ff3d);
            expect (g > r || i == 3); // never a violet (red and blue above green)
        }
    }
};

static ModelTests modelTests;

int main()
{
    juce::UnitTestRunner runner;
    runner.setAssertOnFailure (false);
    runner.runTestsInCategory ("LOOPVX");
    int failures = 0;
    for (int i = 0; i < runner.getNumResults(); ++i)
        failures += runner.getResult (i)->failures;
    return failures == 0 ? 0 : 1;
}

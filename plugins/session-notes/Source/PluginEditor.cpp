#include "PluginEditor.h"

namespace
{
juce::String U8 (const char* s) { return juce::String::fromUTF8 (s); }

juce::Colour col (juce::uint32 rgb) { return juce::Colour (0xff000000u | rgb); }

juce::Font bold (float size) { return juce::Font (juce::FontOptions (size, juce::Font::bold)); }
juce::Font plain (float size) { return juce::Font (juce::FontOptions (size)); }

// The two layouts in logical units; they match the Max for Live device (346 x 169 strip, 1300 x 540 window).
constexpr int kCompactW = 346, kCompactH = 169, kFullW = 1300, kFullH = 540;

struct Geo
{
    int col0, colStep, colW;
    int rowY0, rowH;
    int boxDx, boxDy, box, editDx, editDy, editW, editH;
    float fieldFont;
};
constexpr Geo kCompact { 4, 68, 66, 20, 15, 1, 3, 9, 12, 1, 53, 13, 8.0f };
constexpr Geo kFull { 26, 252, 240, 140, 37, 14, 10, 16, 38, 7, 190, 22, 12.0f };

const Geo& geo (int mode) { return mode ? kFull : kCompact; }
int colX (int mode, int c) { return geo (mode).col0 + c * geo (mode).colStep; }
int rowY (int mode, int r) { return geo (mode).rowY0 + r * geo (mode).rowH; }
} // namespace

/** A checkbox drawn in the skin's colours (a text field sits next to each). */
struct SessionNotesEditor::Check : public juce::Component
{
    bool on = false;
    juce::Colour box, line, mark;
    std::function<void (bool)> onChange;

    void paint (juce::Graphics& g) override
    {
        auto r = getLocalBounds().toFloat().reduced (0.5f);
        g.setColour (box);
        g.fillRoundedRectangle (r, 2.0f);
        g.setColour (line);
        g.drawRoundedRectangle (r, 2.0f, 1.0f);
        if (on)
        {
            auto m = r.reduced (r.getWidth() * 0.22f);
            g.setColour (mark);
            g.drawLine (m.getX(), m.getY(), m.getRight(), m.getBottom(), 1.6f);
            g.drawLine (m.getX(), m.getBottom(), m.getRight(), m.getY(), 1.6f);
        }
    }

    void mouseUp (const juce::MouseEvent& e) override
    {
        if (getLocalBounds().contains (e.getPosition()))
        {
            on = ! on;
            repaint();
            if (onChange)
                onChange (on);
        }
    }
};

/** Everything inside the window, in logical units (the editor scales it). Draws the design; the children are the widgets. */
struct SessionNotesEditor::Content : public juce::Component
{
    explicit Content (SessionNotesEditor& o) : owner (o)
    {
        for (int i = 0; i < sn::kCats * sn::kRows; ++i)
        {
            const int c = i / sn::kRows, r = i % sn::kRows;
            auto ed = std::make_unique<juce::TextEditor>();
            ed->setMultiLine (false);
            ed->setReturnKeyStartsNewLine (false);
            ed->setScrollbarsShown (false);
            ed->setJustification (juce::Justification::centredLeft);
            ed->setBorder (juce::BorderSize<int> (0, 3, 0, 3));
            ed->setSelectAllWhenFocused (false);
            ed->onTextChange = [this, c, r] { owner.commitTask (c, r); };
            ed->onReturnKey = [e = ed.get()] { e->giveAwayKeyboardFocus(); };
            ed->onEscapeKey = [e = ed.get()] { e->giveAwayKeyboardFocus(); };
            addAndMakeVisible (*ed);
            fields[(size_t) i] = std::move (ed);

            auto ck = std::make_unique<Check>();
            ck->onChange = [this, c, r] (bool v) {
                owner.model.done[c][r] = v;
                owner.processor.update ([c, r, v] (sn::Model& m) { m.done[c][r] = v; });
                owner.applySkin();
                repaint();
            };
            addAndMakeVisible (*ck);
            checks[(size_t) i] = std::move (ck);
        }

        const char* infoNames[4] = { "PROJECT", "KEY", "GENRE", "DATE" };
        for (int f = 0; f < 4; ++f)
        {
            auto ed = std::make_unique<juce::TextEditor>();
            ed->setMultiLine (false);
            ed->setReturnKeyStartsNewLine (false);
            ed->setScrollbarsShown (false);
            ed->setJustification (juce::Justification::centredLeft);
            ed->setBorder (juce::BorderSize<int> (0, 4, 0, 4));
            ed->setTextToShowWhenEmpty (infoNames[f], juce::Colours::grey);
            ed->onTextChange = [this, f] { owner.commitInfo (f); };
            ed->onReturnKey = [e = ed.get()] { e->giveAwayKeyboardFocus(); };
            addChildComponent (*ed);
            infos[(size_t) f] = std::move (ed);
        }

        for (int i = 0; i < sn::kSkins; ++i)
            skinBox.addItem (sn::kSkinTable[i].name, i + 1);
        skinBox.onChange = [this] {
            const int s = skinBox.getSelectedId() - 1;
            if (s < 0 || s == owner.model.skin)
                return;
            owner.model.skin = s;
            owner.processor.update ([s] (sn::Model& m) { m.skin = s; });
            owner.applySkin();
        };
        addChildComponent (skinBox);

        modeButton.onClick = [this] { owner.setMode (owner.model.mode ? 0 : 1, true); };
        addAndMakeVisible (modeButton);
        const char* labels[3] = { "ALLE H\xc3\x84" "KCHEN L\xc3\x96SCHEN", "ALLE AUFGABEN L\xc3\x96SCHEN", "INFOS ZUR\xc3\x9c" "CKSETZEN" };
        for (int k = 0; k < 3; ++k)
        {
            resets[(size_t) k].setButtonText (U8 (labels[k]));
            resets[(size_t) k].onClick = [this, k] { owner.confirmReset (k); };
            addChildComponent (resets[(size_t) k]);
        }
    }

    void paint (juce::Graphics& g) override
    {
        const auto& m = owner.model;
        const auto& sk = sn::kSkinTable[m.skin];
        const bool ex = m.mode == 1;
        g.setGradientFill (juce::ColourGradient (col (sk.bg1), 0.0f, 0.0f, col (sk.bg2), 0.0f, (float) getHeight(), false));
        g.fillAll();

        const auto progress = sn::progress (m);
        const auto progressText = juce::String (progress.done) + " / " + juce::String (progress.total);
        const auto bpm = owner.processor.getBpm();
        const auto bpmText = bpm > 0.0 ? juce::String (juce::roundToInt (bpm * 100.0) / 100.0) : juce::String (juce::CharPointer_UTF8 ("\xe2\x80\x93"));

        auto text = [&g, &sk] (const juce::String& s, juce::Rectangle<int> r, juce::Font f, juce::Justification j) {
            g.setColour (col (sk.text));
            g.setFont (f);
            g.drawText (s, r, j, false);
        };

        for (int c = 0; c < sn::kCats; ++c)
        {
            const int x = colX (m.mode, c);
            const auto& gg = geo (m.mode);
            if (ex)
            {
                g.setColour (col (sk.card));
                g.fillRoundedRectangle ((float) x, 84.0f, (float) gg.colW, 360.0f, 6.0f);
                g.setColour (col (sk.line));
                g.drawRoundedRectangle ((float) x + 0.5f, 84.5f, (float) gg.colW - 1.0f, 359.0f, 6.0f, 1.0f);
                g.setColour (col (sk.accent));
                g.fillRoundedRectangle ((float) x + 12.0f, 96.0f, 26.0f, 26.0f, 4.0f);
                text (sn::kCatNames[c], { x + 48, 98, 170, 24 }, bold (16.0f), juce::Justification::centredLeft);
            }
            else
            {
                text (sn::kCatNames[c], { x + 1, 3, gg.colW - 2, 13 }, bold (9.0f), juce::Justification::centredLeft);
                g.setColour (col (sk.accent));
                g.fillRect (x + 1, 17, gg.colW - 2, 2);
            }
            for (int r = 0; r < sn::kRows; ++r)
            {
                g.setColour (col (sk.sep));
                g.fillRect (x + (ex ? 12 : 1), rowY (m.mode, r) + gg.rowH - 1, gg.colW - (ex ? 24 : 2), 1);
            }
        }

        if (ex)
        {
            text ("LOOPVX", { 30, 14, 200, 24 }, bold (18.0f), juce::Justification::centredLeft);
            text ("VST3 \xc2\xb7 AU PLUGIN", { 30, 40, 200, 14 }, bold (9.0f), juce::Justification::centredLeft);
            text ("SESSION NOTES", { 330, 8, 640, 44 }, bold (32.0f), juce::Justification::centred);
            text (U8 ("PRODUCTION \xc2\xb7 MIX \xc2\xb7 DESIGN"), { 330, 52, 640, 16 }, bold (10.0f), juce::Justification::centred);
            text ("SKIN", { 1010, 12, 170, 12 }, bold (8.0f), juce::Justification::centredLeft);
            g.setColour (col (sk.accent));
            g.fillRect (26, 76, 1248, 3);
            const struct { const char* label; int x, w; } labels[] = { { "PROJECT", 30, 350 }, { "BPM", 400, 80 }, { "KEY", 490, 150 }, { "GENRE", 660, 200 }, { "DATE", 880, 130 }, { "DONE", 1030, 100 } };
            for (const auto& l : labels)
                text (l.label, { l.x, 452, l.w, 12 }, bold (8.0f), juce::Justification::centredLeft);
            text (bpmText, { 400, 468, 80, 20 }, bold (14.0f), juce::Justification::centredLeft);
            text (progressText, { 1030, 468, 100, 20 }, bold (14.0f), juce::Justification::centredLeft);
            text (U8 ("Enter best\xc3\xa4tigt \xc2\xb7 wird mit dem Projekt gespeichert \xc2\xb7 die L\xc3\xb6schen-Kn\xc3\xb6pfe fragen nach"), { 700, 508, 580, 14 }, plain (9.0f), juce::Justification::centredLeft);
        }
        else
        {
            g.setColour (col (sk.accent));
            g.fillRect (4, 143, 338, 1);
            text ("BPM " + bpmText, { 74, 147, 72, 14 }, bold (9.0f), juce::Justification::centredLeft);
            text (progressText, { 150, 147, 56, 14 }, bold (9.0f), juce::Justification::centredLeft);
            text ("LOOPVX SESSION NOTES", { 210, 147, 134, 14 }, bold (8.0f), juce::Justification::centredRight);
        }
    }

    SessionNotesEditor& owner;
    std::array<std::unique_ptr<juce::TextEditor>, sn::kCats * sn::kRows> fields;
    std::array<std::unique_ptr<Check>, sn::kCats * sn::kRows> checks;
    std::array<std::unique_ptr<juce::TextEditor>, 4> infos;
    juce::ComboBox skinBox;
    juce::TextButton modeButton;
    std::array<juce::TextButton, 3> resets;
};

SessionNotesEditor::SessionNotesEditor (SessionNotesProcessor& p)
    : juce::AudioProcessorEditor (&p), processor (p), model (p.getModel())
{
    content = std::make_unique<Content> (*this);
    addAndMakeVisible (*content);
    setConstrainer (&constrainer);
    setResizable (true, true);
    processor.changes.addChangeListener (this);
    setMode (model.mode, true);
}

SessionNotesEditor::~SessionNotesEditor()
{
    processor.changes.removeChangeListener (this);
}

void SessionNotesEditor::resized()
{
    const bool ex = model.mode == 1;
    const int lw = ex ? kFullW : kCompactW, lh = ex ? kFullH : kCompactH;
    const double scale = (double) getWidth() / (double) lw;
    content->setBounds (0, 0, lw, lh);
    content->setTransform (juce::AffineTransform::scale ((float) scale));
    lastScale[(size_t) model.mode] = scale;
}

void SessionNotesEditor::setMode (int mode, bool resizeWindow)
{
    mode = mode ? 1 : 0;
    if (model.mode != mode)
    {
        model.mode = mode;
        processor.update ([mode] (sn::Model& m) { m.mode = mode; });
    }
    const int lw = mode ? kFullW : kCompactW, lh = mode ? kFullH : kCompactH;
    constrainer.setFixedAspectRatio ((double) lw / (double) lh);
    constrainer.setSizeLimits ((int) (lw * 0.5), (int) (lh * 0.5), (int) (lw * 3.0), (int) (lh * 3.0));
    layoutChildren();
    refreshFromModel();
    applySkin();
    if (resizeWindow)
        setSize ((int) (lw * lastScale[(size_t) mode]), (int) (lh * lastScale[(size_t) mode]));
    else
        resized();
    content->repaint();
}

void SessionNotesEditor::layoutChildren()
{
    const int m = model.mode;
    const bool ex = m == 1;
    const auto& g = geo (m);
    for (int c = 0; c < sn::kCats; ++c)
    {
        for (int r = 0; r < sn::kRows; ++r)
        {
            const size_t i = (size_t) (c * sn::kRows + r);
            const int x = colX (m, c), y = rowY (m, r);
            content->fields[i]->setBounds (x + g.editDx, y + g.editDy, g.editW, g.editH);
            content->fields[i]->setFont (plain (g.fieldFont));
            content->checks[i]->setBounds (x + g.boxDx, y + g.boxDy, g.box, g.box);
        }
    }
    const juce::Rectangle<int> infoBounds[4] = { { 30, 466, 350, 22 }, { 490, 466, 150, 22 }, { 660, 466, 200, 22 }, { 880, 466, 130, 22 } };
    for (size_t f = 0; f < 4; ++f)
    {
        content->infos[f]->setBounds (infoBounds[f]);
        content->infos[f]->setFont (plain (11.0f));
        content->infos[f]->setVisible (ex);
    }
    content->skinBox.setBounds (1010, 26, 170, 22);
    content->skinBox.setVisible (ex);
    const juce::Rectangle<int> resetBounds[3] = { { 30, 504, 210, 22 }, { 250, 504, 210, 22 }, { 470, 504, 210, 22 } };
    for (size_t k = 0; k < 3; ++k)
    {
        content->resets[k].setBounds (resetBounds[k]);
        content->resets[k].setVisible (ex);
    }
    content->modeButton.setBounds (ex ? juce::Rectangle<int> (1190, 26, 84, 22) : juce::Rectangle<int> (4, 146, 64, 18));
    content->modeButton.setButtonText (ex ? "KLEIN" : "GROSS");
    content->modeButton.setTooltip (ex ? U8 ("Zur\xc3\xbc" "ck zur kleinen Ansicht") : U8 ("Gro\xc3\x9f" "e Ansicht mit Kopf- und Fu\xc3\x9f" "zeile"));
}

void SessionNotesEditor::refreshFromModel()
{
    const juce::ScopedValueSetter<bool> guard (refreshing, true);
    for (int c = 0; c < sn::kCats; ++c)
    {
        for (int r = 0; r < sn::kRows; ++r)
        {
            const size_t i = (size_t) (c * sn::kRows + r);
            auto& ed = *content->fields[i];
            if (ed.getText() != model.tasks[c][r])
                ed.setText (model.tasks[c][r], false);
            ed.setTooltip (model.tasks[c][r].isEmpty() ? juce::String (sn::kCatNames[c]) + " " + juce::String (r + 1) : model.tasks[c][r]);
            content->checks[i]->on = model.done[c][r];
            content->checks[i]->repaint();
        }
    }
    const juce::String infoText[4] = { model.info.project, model.info.key, model.info.genre, model.info.date };
    for (size_t f = 0; f < 4; ++f)
        if (content->infos[f]->getText() != infoText[f])
            content->infos[f]->setText (infoText[f], false);
    content->skinBox.setSelectedId (model.skin + 1, juce::dontSendNotification);
}

void SessionNotesEditor::applySkin()
{
    const auto& sk = sn::kSkinTable[model.skin];
    for (int c = 0; c < sn::kCats; ++c)
    {
        for (int r = 0; r < sn::kRows; ++r)
        {
            const size_t i = (size_t) (c * sn::kRows + r);
            auto& ed = *content->fields[i];
            const auto text = col (model.done[c][r] ? sk.dim : sk.text); // a done task is dimmed (a text field cannot strike through)
            ed.setColour (juce::TextEditor::backgroundColourId, col (sk.edit));
            ed.setColour (juce::TextEditor::textColourId, text);
            ed.setColour (juce::TextEditor::outlineColourId, juce::Colours::transparentBlack);
            ed.setColour (juce::TextEditor::focusedOutlineColourId, col (sk.accent));
            ed.setColour (juce::TextEditor::highlightColourId, col (sk.accent));
            ed.setColour (juce::TextEditor::highlightedTextColourId, col (sk.ink));
            ed.setColour (juce::CaretComponent::caretColourId, col (sk.text));
            ed.applyColourToAllText (text, true);
            auto& ck = *content->checks[i];
            ck.box = col (sk.box);
            ck.line = col (sk.line);
            ck.mark = col (sk.check);
            ck.repaint();
        }
    }
    for (auto& ed : content->infos)
    {
        ed->setColour (juce::TextEditor::backgroundColourId, col (sk.edit));
        ed->setColour (juce::TextEditor::textColourId, col (sk.text));
        ed->setColour (juce::TextEditor::outlineColourId, juce::Colours::transparentBlack);
        ed->setColour (juce::TextEditor::focusedOutlineColourId, col (sk.accent));
        ed->setColour (juce::TextEditor::highlightColourId, col (sk.accent));
        ed->setColour (juce::TextEditor::highlightedTextColourId, col (sk.ink));
        ed->setColour (juce::CaretComponent::caretColourId, col (sk.text));
        ed->applyColourToAllText (col (sk.text), true);
    }
    auto button = [&sk] (juce::TextButton& b) {
        b.setColour (juce::TextButton::buttonColourId, col (sk.btn));
        b.setColour (juce::TextButton::buttonOnColourId, col (sk.btn));
        b.setColour (juce::TextButton::textColourOffId, col (sk.btnText));
        b.setColour (juce::TextButton::textColourOnId, col (sk.btnText));
    };
    button (content->modeButton);
    for (auto& b : content->resets)
        button (b);
    content->skinBox.setColour (juce::ComboBox::backgroundColourId, col (sk.edit));
    content->skinBox.setColour (juce::ComboBox::textColourId, col (sk.text));
    content->skinBox.setColour (juce::ComboBox::outlineColourId, col (sk.line));
    content->skinBox.setColour (juce::ComboBox::arrowColourId, col (sk.text));
    content->repaint();
}

void SessionNotesEditor::commitTask (int c, int r)
{
    if (refreshing)
        return;
    auto text = content->fields[(size_t) (c * sn::kRows + r)]->getText().substring (0, sn::kMaxTask);
    if (text == model.tasks[c][r])
        return;
    model.tasks[c][r] = text;
    processor.update ([c, r, text] (sn::Model& m) { m.tasks[c][r] = text; }); // saved with every keystroke: nothing is lost if the project is saved while typing
    content->fields[(size_t) (c * sn::kRows + r)]->setTooltip (text.isEmpty() ? juce::String (sn::kCatNames[c]) + " " + juce::String (r + 1) : text);
    content->repaint();
}

void SessionNotesEditor::commitInfo (int field)
{
    if (refreshing)
        return;
    auto text = content->infos[(size_t) field]->getText();
    auto& slot = field == 0 ? model.info.project : field == 1 ? model.info.key : field == 2 ? model.info.genre : model.info.date;
    if (text == slot)
        return;
    slot = text;
    processor.update ([field, text] (sn::Model& m) {
        (field == 0 ? m.info.project : field == 1 ? m.info.key : field == 2 ? m.info.genre : m.info.date) = text;
    });
}

void SessionNotesEditor::confirmReset (int kind)
{
    const char* titles[3] = { "Alle H\xc3\xa4kchen l\xc3\xb6schen?", "Alle Aufgaben l\xc3\xb6schen?", "Projekt-Infos zur\xc3\xbc" "cksetzen?" };
    const char* messages[3] = { "Die Aufgaben bleiben, nur die H\xc3\xa4kchen verschwinden.", "Alle 40 Texte werden geleert. Die H\xc3\xa4kchen bleiben.", "Projekt, Tonart und Genre werden geleert, das Datum ist wieder heute." };
    auto options = juce::MessageBoxOptions::makeOptionsOkCancel (juce::MessageBoxIconType::QuestionIcon, U8 (titles[kind]), U8 (messages[kind]), U8 ("Zur\xc3\xbc" "cksetzen"), "Abbrechen", this);
    juce::AlertWindow::showAsync (options, [safe = juce::Component::SafePointer<SessionNotesEditor> (this), kind] (int result) {
        if (result == 1 && safe != nullptr)
            safe->doReset (kind);
    });
}

void SessionNotesEditor::doReset (int kind)
{
    if (kind == 0)
        for (auto& row : model.done)
            for (auto& d : row)
                d = false;
    else if (kind == 1)
        for (auto& row : model.tasks)
            for (auto& t : row)
                t = juce::String();
    else
    {
        model.info = {};
        model.info.date = sn::today();
    }
    const auto snapshot = model;
    processor.update ([snapshot, kind] (sn::Model& m) {
        if (kind == 0)
            std::memcpy (m.done, snapshot.done, sizeof (m.done));
        else if (kind == 1)
            for (int c = 0; c < sn::kCats; ++c)
                for (int r = 0; r < sn::kRows; ++r)
                    m.tasks[c][r] = snapshot.tasks[c][r];
        else
            m.info = snapshot.info;
    });
    refreshFromModel();
    applySkin();
    content->repaint();
}

void SessionNotesEditor::changeListenerCallback (juce::ChangeBroadcaster*)
{
    // the host's tempo changed or a saved state was restored: the tooltips and texts are only touched where they differ
    const auto restored = processor.getModel();
    const int oldMode = model.mode;
    model = restored;
    if (restored.mode != oldMode)
        setMode (restored.mode, true);
    else
    {
        refreshFromModel();
        applySkin();
    }
    content->repaint();
}

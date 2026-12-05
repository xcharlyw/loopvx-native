#pragma once
#include <array>
#include <juce_audio_processors/juce_audio_processors.h>
#include "PluginProcessor.h"

/**
 * The window: one set of 40 text fields and 40 checkboxes, laid out for two modes of the same notes. KLEIN = the compact strip
 * (all 5 x 8 rows, like the Max for Live device in the chain), GROSS = the full design with header, footer, skin menu and resets.
 * The layout is drawn in logical units (346 x 169 and 1300 x 540) and scaled to the window, which can be resized freely.
 */
class SessionNotesEditor : public juce::AudioProcessorEditor, private juce::ChangeListener
{
public:
    explicit SessionNotesEditor (SessionNotesProcessor&);
    ~SessionNotesEditor() override;

    void resized() override;

private:
    struct Check;
    struct Content;

    void setMode (int mode, bool resizeWindow);
    void layoutChildren();
    void applySkin();
    void refreshFromModel();
    void commitTask (int c, int r);
    void commitInfo (int field);
    void confirmReset (int kind);
    void doReset (int kind);
    void changeListenerCallback (juce::ChangeBroadcaster*) override;

    SessionNotesProcessor& processor;
    sn::Model model; // the editor's copy; every change goes through processor.update as well
    juce::ComponentBoundsConstrainer constrainer;
    juce::TooltipWindow tooltips { this, 500 };
    std::unique_ptr<Content> content;
    std::array<double, 2> lastScale { 2.0, 0.9 };
    bool refreshing = false;

    friend struct Content;
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (SessionNotesEditor)
};

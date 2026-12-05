#pragma once
#include <atomic>
#include <functional>
#include <juce_audio_processors/juce_audio_processors.h>
#include "Model.h"

/**
 * LOOPVX Session Notes: a checklist, not an audio effect. The audio passes through untouched (no processing, no buffers copied),
 * processBlock only reads the host tempo and tells the editor when it changes. The notes live in `model` and are saved with the host's project.
 */
class SessionNotesProcessor : public juce::AudioProcessor, private juce::AsyncUpdater
{
public:
    SessionNotesProcessor();
    ~SessionNotesProcessor() override = default;

    void prepareToPlay (double, int) override {}
    void releaseResources() override {}
    bool isBusesLayoutSupported (const BusesLayout&) const override;
    void processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&) override;
    void processBlock (juce::AudioBuffer<double>&, juce::MidiBuffer&) override;
    bool supportsDoublePrecisionProcessing() const override { return true; }

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }

    const juce::String getName() const override { return "LOOPVX Session Notes"; }
    bool acceptsMidi() const override { return false; }
    bool producesMidi() const override { return false; }
    bool isMidiEffect() const override { return false; }
    double getTailLengthSeconds() const override { return 0.0; }
    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram (int) override {}
    const juce::String getProgramName (int) override { return {}; }
    void changeProgramName (int, const juce::String&) override {}

    void getStateInformation (juce::MemoryBlock&) override;
    void setStateInformation (const void*, int) override;

    /** A copy of the notes (the editor reads through this). */
    sn::Model getModel() const;
    /** Changes the notes (message thread) and tells the host that the project changed. */
    void update (const std::function<void (sn::Model&)>&);
    /** The host's tempo, 0 while the host does not say. */
    double getBpm() const { return bpm.load(); }

    /** Sent when the host's tempo changed or the host restored a saved state. */
    juce::ChangeBroadcaster changes;

private:
    template <typename Sample>
    void readTempo();
    void handleAsyncUpdate() override { changes.sendChangeMessage(); }

    mutable juce::CriticalSection lock;
    sn::Model model;
    std::atomic<double> bpm { 0.0 };

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (SessionNotesProcessor)
};

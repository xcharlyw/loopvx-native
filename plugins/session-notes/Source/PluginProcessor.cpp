#include "PluginProcessor.h"
#include "PluginEditor.h"

SessionNotesProcessor::SessionNotesProcessor()
    : AudioProcessor (BusesProperties()
                          .withInput ("Input", juce::AudioChannelSet::stereo(), true)
                          .withOutput ("Output", juce::AudioChannelSet::stereo(), true)),
      model (sn::makeDefault())
{
}

bool SessionNotesProcessor::isBusesLayoutSupported (const BusesLayout& layouts) const
{
    const auto out = layouts.getMainOutputChannelSet();
    if (out != juce::AudioChannelSet::mono() && out != juce::AudioChannelSet::stereo())
        return false;
    return layouts.getMainInputChannelSet() == out || layouts.getMainInputChannelSet().isDisabled();
}

template <typename Sample>
void SessionNotesProcessor::readTempo()
{
    if (auto* head = getPlayHead())
    {
        if (auto position = head->getPosition())
        {
            if (auto tempo = position->getBpm())
            {
                if (std::abs (*tempo - bpm.load()) > 0.0005)
                {
                    bpm.store (*tempo);
                    triggerAsyncUpdate(); // the editor shows it; nothing happens while the tempo stays
                }
            }
        }
    }
}

void SessionNotesProcessor::processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&)
{
    juce::ScopedNoDenormals noDenormals;
    readTempo<float>(); // the audio is left exactly as it came in
}

void SessionNotesProcessor::processBlock (juce::AudioBuffer<double>&, juce::MidiBuffer&)
{
    juce::ScopedNoDenormals noDenormals;
    readTempo<double>();
}

juce::AudioProcessorEditor* SessionNotesProcessor::createEditor()
{
    return new SessionNotesEditor (*this);
}

sn::Model SessionNotesProcessor::getModel() const
{
    const juce::ScopedLock sl (lock);
    return model;
}

void SessionNotesProcessor::update (const std::function<void (sn::Model&)>& change)
{
    {
        const juce::ScopedLock sl (lock);
        change (model);
    }
    // hosts only mark the project as changed for parameters, unless they are told about other state
    updateHostDisplay (ChangeDetails().withNonParameterStateChanged (true));
}

void SessionNotesProcessor::getStateInformation (juce::MemoryBlock& destData)
{
    const auto json = sn::toJson (getModel());
    destData.append (json.toRawUTF8(), json.getNumBytesAsUTF8());
}

void SessionNotesProcessor::setStateInformation (const void* data, int sizeInBytes)
{
    const auto restored = sn::fromJson (juce::String::fromUTF8 (static_cast<const char*> (data), sizeInBytes));
    {
        const juce::ScopedLock sl (lock);
        model = restored;
    }
    changes.sendChangeMessage();
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter()
{
    return new SessionNotesProcessor();
}

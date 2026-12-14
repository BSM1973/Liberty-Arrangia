#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <atomic>
#include <cstdint>
#include <memory>

namespace arrangia { class HostedInstrumentRack; }

class ArrangiaAudioProcessor final : public juce::AudioProcessor,
                                    private juce::AudioProcessorValueTreeState::Listener
{
public:
    ArrangiaAudioProcessor();
    ~ArrangiaAudioProcessor() override;

    const juce::String getName() const override { return "ARRANGIA"; }
    void prepareToPlay (double sampleRate, int maximumExpectedSamplesPerBlock) override;
    void releaseResources() override;
    void reset() override;
    bool isBusesLayoutSupported (const BusesLayout&) const override;
    void processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&) override;
    using AudioProcessor::processBlock;

    bool acceptsMidi() const override { return true; }
    bool producesMidi() const override { return true; }
    bool isMidiEffect() const override { return false; }
    double getTailLengthSeconds() const override { return 10.0; }
    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram (int) override {}
    const juce::String getProgramName (int) override { return "ARRANGIA session"; }
    void changeProgramName (int, const juce::String&) override {}
    bool hasEditor() const override { return true; }
    juce::AudioProcessorEditor* createEditor() override;
    void getStateInformation (juce::MemoryBlock&) override;
    void setStateInformation (const void*, int sizeInBytes) override;

    // UI/state methods run off the audio thread. The state returned here is the
    // complete JavaScript session, with current native automation overlaid.
    void handleUICommand (const juce::var&);
    juce::var getSessionForUI() const;
    juce::var getTelemetryForUI() const;
    std::uint64_t getStateRevision() const noexcept;
    void setPreviewPlaying (bool);
    bool isPreviewPlaying() const noexcept;
    bool isStandalone() const noexcept;
    arrangia::HostedInstrumentRack& hostedInstruments() noexcept;
    const arrangia::HostedInstrumentRack& hostedInstruments() const noexcept;
    void activateLocalMusician (int musician);

    juce::AudioProcessorValueTreeState parameters;

private:
    void parameterChanged (const juce::String&, float) override;
    class Impl;
    std::atomic<std::uint64_t> stateRevision { 1 };
    std::unique_ptr<Impl> impl;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (ArrangiaAudioProcessor)
};

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter();

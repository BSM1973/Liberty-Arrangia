#include <juce_audio_utils/juce_audio_utils.h>
#include <array>
#include <atomic>
#include <algorithm>

// Test-only instrument. Its deterministic stereo level identifies note/channel
// delivery and sample timing; it is never included in the product archives.
class ArrangiaHostedFixture final : public juce::AudioProcessor,
                                   private juce::AudioProcessorValueTreeState::Listener,
                                   private juce::AsyncUpdater
{
public:
    ArrangiaHostedFixture()
        : AudioProcessor (BusesProperties()
              .withOutput ("Stereo", juce::AudioChannelSet::stereo(), true)
              .withOutput ("Fixed auxiliary", juce::AudioChannelSet::stereo(), true)),
          parameters (*this, nullptr, "FixtureState", layout())
    {
        gain = parameters.getRawParameterValue ("gain");
        latency = parameters.getRawParameterValue ("latency");
        parameters.addParameterListener ("latency", this);
    }

    ~ArrangiaHostedFixture() override
    {
        parameters.removeParameterListener ("latency", this);
        cancelPendingUpdate();
    }

    const juce::String getName() const override { return "ARRANGIA Hosted Fixture"; }
    bool acceptsMidi() const override { return true; }
    bool producesMidi() const override { return true; }
    bool isMidiEffect() const override { return false; }
    double getTailLengthSeconds() const override { return 0; }
    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram (int) override {}
    const juce::String getProgramName (int) override { return "Fixture"; }
    void changeProgramName (int, const juce::String&) override {}

    bool isBusesLayoutSupported (const BusesLayout& buses) const override
    {
        return buses.getMainInputChannelSet().isDisabled()
            && buses.getMainOutputChannelSet() == juce::AudioChannelSet::stereo()
            && buses.outputBuses.size() == 2
            && buses.outputBuses[1] == juce::AudioChannelSet::stereo();
    }

    void prepareToPlay (double, int) override { updateLatency(); reset(); }
    void releaseResources() override { reset(); }
    void reset() override
    {
        velocities.fill (0); keysDown.fill (false); sustain.fill (false);
        delayLeft.fill (0); delayRight.fill (0);
        total = 0; writePosition = 0;
    }

    void processBlock (juce::AudioBuffer<float>& output, juce::MidiBuffer& midi) override
    {
        juce::ScopedNoDenormals noDenormals;
        output.clear();
        // Commercial multi-output instruments can require their auxiliary
        // buses to remain enabled. A stereo-only hosting buffer is invalid.
        if (output.getNumChannels() < 4) return;
        int cursor = 0;
        for (const auto metadata : midi)
        {
            const auto frame = juce::jlimit (cursor, output.getNumSamples(), metadata.samplePosition);
            render (output, cursor, frame);
            applyMidi (metadata.getMessage());
            cursor = frame;
        }
        render (output, cursor, output.getNumSamples());
    }

    bool hasEditor() const override { return true; }
    juce::AudioProcessorEditor* createEditor() override { return new juce::GenericAudioProcessorEditor (*this); }

    void getStateInformation (juce::MemoryBlock& destination) override
    {
        if (auto xml = parameters.copyState().createXml()) copyXmlToBinary (*xml, destination);
    }

    void setStateInformation (const void* data, int bytes) override
    {
        if (auto xml = getXmlFromBinary (data, bytes))
            if (xml->hasTagName (parameters.state.getType())) parameters.replaceState (juce::ValueTree::fromXml (*xml));
        updateLatency();
    }

private:
    static juce::AudioProcessorValueTreeState::ParameterLayout layout()
    {
        juce::AudioProcessorValueTreeState::ParameterLayout result;
        // The short min/max constructor snaps to 0.01. This fixture deliberately
        // keeps the exact CC/127 gain so its stereo PCM can be checked directly.
        result.add (std::make_unique<juce::AudioParameterFloat> (juce::ParameterID { "gain", 1 }, "Gain",
            juce::NormalisableRange<float> { 0.0f, 1.0f }, .25f));
        result.add (std::make_unique<juce::AudioParameterInt> (juce::ParameterID { "latency", 1 }, "Latency", 0, 256, 0));
        return result;
    }

    void parameterChanged (const juce::String&, float) override { triggerAsyncUpdate(); }
    void handleAsyncUpdate() override { updateLatency(); }
    void updateLatency()
    {
        const auto value = juce::jlimit (0, 256, static_cast<int> (latency->load()));
        activeLatency.store (value);
        setLatencySamples (value);
    }

    static float code (int channel, int note)
    {
        return .25f + static_cast<float> (note) / 128.0f + static_cast<float> (channel) / 64.0f;
    }

    void applyMidi (const juce::MidiMessage& message)
    {
        if (message.isNoteOnOrOff())
        {
            const auto channel = message.getChannel();
            const auto note = message.getNoteNumber();
            const auto index = static_cast<std::size_t> ((channel - 1) * 128 + note);
            keysDown[index] = message.isNoteOn();
            const auto replacement = message.isNoteOn() ? message.getFloatVelocity()
                : sustain[static_cast<std::size_t> (channel - 1)] ? velocities[index] : 0.0f;
            total += (replacement - velocities[index]) * code (channel, note);
            velocities[index] = replacement;
        }
        else if (message.isAllNotesOff() || message.isAllSoundOff())
        {
            for (int note = 0; note < 128; ++note)
            {
                const auto index = static_cast<std::size_t> ((message.getChannel() - 1) * 128 + note);
                total -= velocities[index] * code (message.getChannel(), note);
                velocities[index] = 0; keysDown[index] = false;
            }
            if (std::abs (total) < 1.0e-6f) total = 0;
        }
        else if (message.isController() && message.getControllerNumber() == 64)
        {
            const auto channel = message.getChannel();
            sustain[static_cast<std::size_t> (channel - 1)] = message.getControllerValue() >= 64;
            if (message.getControllerValue() < 64)
                for (int note = 0; note < 128; ++note)
                {
                    const auto index = static_cast<std::size_t> ((channel - 1) * 128 + note);
                    if (keysDown[index]) continue;
                    total -= velocities[index] * code (channel, note);
                    velocities[index] = 0;
                }
            if (std::abs (total) < 1.0e-6f) total = 0;
        }
        else if (message.isController() && message.getControllerNumber() == 20)
        {
            auto* p = parameters.getParameter ("gain");
            p->setValueNotifyingHost (static_cast<float> (message.getControllerValue()) / 127.0f);
        }
        else if (message.isController() && message.getControllerNumber() == 21)
        {
            auto* p = parameters.getParameter ("latency");
            p->setValueNotifyingHost (p->convertTo0to1 (static_cast<float> (message.getControllerValue() * 2)));
        }
    }

    void render (juce::AudioBuffer<float>& output, int first, int end)
    {
        if (output.getNumChannels() < 2) return;
        auto* left = output.getWritePointer (0); auto* right = output.getWritePointer (1);
        const auto delay = static_cast<std::size_t> (activeLatency.load());
        for (int frame = first; frame < end; ++frame)
        {
            const auto sample = total * gain->load();
            delayLeft[writePosition] = sample; delayRight[writePosition] = -.5f * sample;
            const auto read = (writePosition + delayLeft.size() - delay) % delayLeft.size();
            left[frame] = delayLeft[read]; right[frame] = delayRight[read];
            // Deliberately different auxiliary content proves that the rack
            // selects the main bus, rather than summing unrelated outputs.
            output.setSample (2, frame, .8125f);
            output.setSample (3, frame, -.3125f);
            writePosition = (writePosition + 1) % delayLeft.size();
        }
    }

    juce::AudioProcessorValueTreeState parameters;
    std::atomic<float>* gain = nullptr;
    std::atomic<float>* latency = nullptr;
    std::atomic<int> activeLatency { 0 };
    std::array<float, 16 * 128> velocities {};
    std::array<bool, 16 * 128> keysDown {};
    std::array<bool, 16> sustain {};
    std::array<float, 257> delayLeft {}, delayRight {};
    std::size_t writePosition = 0;
    float total = 0;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (ArrangiaHostedFixture)
};

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new ArrangiaHostedFixture(); }

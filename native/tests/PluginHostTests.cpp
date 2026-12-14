#include <juce_audio_processors/juce_audio_processors.h>

#include <algorithm>
#include <cmath>
#include <functional>
#include <iostream>
#include <map>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

// This executable deliberately does not link ARRANGIA or its synthesis core.
// Every operation below crosses the VST3 bundle's real controller/processor boundary.
namespace {

constexpr double sampleRate = 48000.0;
constexpr int blockSize = 256;
constexpr const char* musicianIds[] { "drums", "bass", "piano", "guitar", "organ", "lead" };

void require(bool condition, const std::string& message)
{
    if (!condition)
        throw std::runtime_error(message);
}

juce::var object()
{
    return juce::var(new juce::DynamicObject());
}

class TestPlayHead final : public juce::AudioPlayHead {
public:
    bool playing = true;
    double bpm = 128.0;
    double ppq = 0.0;
    juce::int64 samples = 0;

    juce::Optional<PositionInfo> getPosition() const override
    {
        PositionInfo position;
        position.setIsPlaying(playing);
        position.setIsRecording(false);
        position.setBpm(bpm);
        position.setPpqPosition(ppq);
        position.setPpqPositionOfLastBarStart(std::floor(ppq / 4.0) * 4.0);
        position.setTimeInSamples(samples);
        position.setTimeInSeconds(static_cast<double>(samples) / sampleRate);
        position.setTimeSignature(TimeSignature { 4, 4 });
        return position;
    }

    void advance(int frames)
    {
        if (playing) {
            samples += frames;
            ppq += static_cast<double>(frames) * bpm / (60.0 * sampleRate);
        }
    }

    void seek(double value)
    {
        ppq = value;
        samples = static_cast<juce::int64>(std::llround(value * sampleRate * 60.0 / bpm));
    }
};

struct MidiEvent {
    juce::MidiMessage message;
    int frame = 0;
};

struct Signal {
    double peak = 0.0;
    double energy = 0.0;
    std::size_t sampleCount = 0;
    std::vector<MidiEvent> midi;

    double rms() const { return sampleCount == 0 ? 0.0 : std::sqrt(energy / static_cast<double>(sampleCount)); }

    std::size_t noteOns() const
    {
        return static_cast<std::size_t>(std::count_if(midi.begin(), midi.end(), [](const auto& event) {
            return event.message.isNoteOn();
        }));
    }

    std::set<int> pitchClasses() const
    {
        std::set<int> result;
        for (const auto& event : midi)
            if (event.message.isNoteOn())
                result.insert(event.message.getNoteNumber() % 12);
        return result;
    }
};

struct HostedInstance {
    TestPlayHead playHead;
    std::unique_ptr<juce::AudioPluginInstance> plugin;

    HostedInstance(juce::VST3PluginFormat& format, const juce::PluginDescription& description)
    {
        juce::String error;
        plugin = format.createInstanceFromDescription(description, sampleRate, blockSize, error);
        require(plugin != nullptr, "Could not instantiate the built VST3: " + error.toStdString());
        plugin->setPlayHead(&playHead);
    }

    ~HostedInstance()
    {
        if (plugin != nullptr) {
            plugin->releaseResources();
            plugin->setPlayHead(nullptr);
        }
    }

    void prepare()
    {
        plugin->setNonRealtime(true);
        plugin->enableAllBuses();
        plugin->setRateAndBufferSizeDetails(sampleRate, blockSize);
        plugin->prepareToPlay(sampleRate, blockSize);
        require(plugin->getTotalNumInputChannels() == 0, "The VST3 instrument unexpectedly requires an audio input.");
        require(plugin->getTotalNumOutputChannels() == 2, "The VST3 does not expose a stereo audio output.");
        require(plugin->getActiveEditor() == nullptr, "The wrapper test unexpectedly opened an editor.");
    }
};

juce::HostedAudioProcessorParameter& parameter(juce::AudioPluginInstance& plugin, const juce::String& logicalId)
{
    const auto vstId = juce::String(juce::VST3ClientExtensions::convertJuceParameterId(logicalId));
    for (int index = 0; index < plugin.getParameters().size(); ++index)
        if (auto* candidate = plugin.getHostedParameter(index))
            if (candidate->getParameterID() == vstId)
                return *candidate;
    throw std::runtime_error("Missing ARRANGIA VST3 parameter: " + logicalId.toStdString() + " (" + vstId.toStdString() + ")");
}

void setNormalized(juce::AudioPluginInstance& plugin, const juce::String& id, float value)
{
    require(value >= 0.0f && value <= 1.0f, "Test supplied a parameter outside its normalized range.");
    auto& target = parameter(plugin, id);
    target.beginChangeGesture();
    target.setValueNotifyingHost(value);
    target.endChangeGesture();
}

void dryPiano(juce::AudioPluginInstance& plugin, bool both)
{
    setNormalized(plugin, "bandEnabled", 1.0f);
    setNormalized(plugin, "musicians.piano.solo", 1.0f);
    setNormalized(plugin, "musicians.piano.source", both ? 1.0f : 0.0f);
    setNormalized(plugin, "master.compression", 0.0f);
    setNormalized(plugin, "master.saturation", 0.0f);
    setNormalized(plugin, "master.limiter", 0.0f);
    for (const auto* effect : { "effects.reverb", "effects.delay", "effects.chorus" })
        setNormalized(plugin, effect, 0.0f);
    for (const auto* musician : musicianIds) {
        const auto prefix = "musicians." + juce::String(musician);
        setNormalized(plugin, prefix + ".reverb", 0.0f);
        setNormalized(plugin, prefix + ".delay", 0.0f);
    }
}

Signal process(HostedInstance& host, int frameCount)
{
    Signal result;
    juce::AudioBuffer<float> audio(2, blockSize);
    juce::MidiBuffer midi;
    midi.ensureSize(65536);
    for (int offset = 0; offset < frameCount; offset += blockSize) {
        const int frames = std::min(blockSize, frameCount - offset);
        audio.setSize(2, frames, false, false, true);
        audio.clear();
        midi.clear();
        host.plugin->processBlock(audio, midi);
        for (int channel = 0; channel < 2; ++channel)
            for (int index = 0; index < frames; ++index) {
                const double sample = audio.getSample(channel, index);
                require(std::isfinite(sample), "The loaded VST3 produced non-finite audio.");
                result.peak = std::max(result.peak, std::abs(sample));
                result.energy += sample * sample;
                ++result.sampleCount;
            }
        for (const auto metadata : midi) {
            require(metadata.samplePosition >= 0 && metadata.samplePosition < frames,
                    "The VST3 returned a MIDI event outside its audio block.");
            result.midi.push_back({ metadata.getMessage(), offset + metadata.samplePosition });
        }
        host.playHead.advance(frames);
    }
    return result;
}

void requireAudible(const Signal& signal, const char* context)
{
    require(signal.rms() > 0.00001 && signal.peak > 0.0002, std::string(context) + " is silent.");
    require(signal.peak < 1.00001, std::string(context) + " exceeds full scale.");
}

std::vector<juce::String> expectedParameterIds()
{
    std::vector<juce::String> result {
        "bpm", "selectedMusician", "bandEnabled", "sendInternal", "transpose",
        "master.volume", "master.trim", "master.width", "master.tone", "master.compression",
        "master.saturation", "master.limiter", "effects.reverb", "effects.delay",
        "effects.delayTime", "effects.feedback", "effects.chorus"
    };
    for (const auto* musician : musicianIds)
        for (const auto* field : { "tone", "source", "level", "pan", "mute", "solo", "toneAmount",
                                  "attack", "decay", "release", "reverb", "delay", "midiChannel",
                                  "octave", "velocity", "minNote", "maxNote" })
            result.push_back("musicians." + juce::String(musician) + "." + field);
    return result;
}

juce::var checkIdentity(juce::VST3PluginFormat& format, const juce::PluginDescription& description)
{
    HostedInstance host(format, description);
    require(description.name == "ARRANGIA", "The scanned bundle has the wrong product name.");
    require(description.manufacturerName == "Liberty Music Software", "The VST3 manufacturer does not match ARRANGIA.");
    require(description.pluginFormatName == "VST3" && description.isInstrument,
            "The bundle was not discovered as a VST3 instrument.");
    require(host.plugin->getName() == "ARRANGIA", "The instantiated VST3 has the wrong identity.");
    require(host.plugin->acceptsMidi() && host.plugin->producesMidi(), "The VST3 must expose both MIDI input and output.");

    const auto ids = expectedParameterIds();
    require(ids.size() == 119, "The expected native parameter contract is incomplete.");
    std::set<juce::String> found;
    juce::Array<juce::var> exposedIds;
    for (const auto& id : ids) {
        auto& exposed = parameter(*host.plugin, id);
        require(exposed.isAutomatable(), "The VST3 parameter is not automatable: " + id.toStdString());
        require(exposed.getName(128).isNotEmpty(), "The VST3 parameter has no host-visible name: " + id.toStdString());
        require(found.insert(exposed.getParameterID()).second, "Two ARRANGIA parameters share a VST3 identifier.");
        exposedIds.add(id);
    }

    auto metrics = object();
    auto* data = metrics.getDynamicObject();
    data->setProperty("product", description.name);
    data->setProperty("manufacturer", description.manufacturerName);
    data->setProperty("version", description.version);
    data->setProperty("format", description.pluginFormatName);
    data->setProperty("arrangiaParameters", static_cast<int>(ids.size()));
    // JUCE's VST3 controller also exports bypass and MIDI controller parameters.
    data->setProperty("allHostParameters", host.plugin->getParameters().size());
    data->setProperty("verifiedParameterIds", exposedIds);
    return metrics;
}

juce::var checkTransportAndMidi(juce::VST3PluginFormat& format, const juce::PluginDescription& description)
{
    HostedInstance host(format, description);
    dryPiano(*host.plugin, true);
    host.prepare();
    const auto framesPerBeat = sampleRate * 60.0 / host.playHead.bpm;
    const auto first = process(host, static_cast<int>(framesPerBeat * 1.25));
    requireAudible(first, "The loaded VST3 in Both mode");
    require(first.noteOns() >= 6, "Both routing did not return the first two piano chords through the VST3 event output.");
    require(first.pitchClasses() == std::set<int> { 0, 4, 7 }, "Host PPQ zero did not select the C-major bar.");
    int secondOnset = -1;
    std::map<int, int> active;
    for (const auto& event : first.midi) {
        const auto& message = event.message;
        if (message.isNoteOnOrOff())
            require(message.getChannel() == 3, "The VST3 event output lost the configured piano MIDI channel.");
        if (message.isNoteOn()) {
            ++active[message.getNoteNumber()];
            if (secondOnset < 0 && event.frame > blockSize)
                secondOnset = event.frame;
        } else if (message.isNoteOff()) {
            active[message.getNoteNumber()] = std::max(0, active[message.getNoteNumber()] - 1);
        }
    }
    // The score has slight humanization, but the second chord remains at beat one.
    // 128 BPM differs from the stored 116 BPM, exposing a missing host-tempo bridge.
    require(std::abs(static_cast<double>(secondOnset) - framesPerBeat) < 100.0,
            "MIDI onset timing does not follow the host's 128 BPM transport.");
    require(std::any_of(active.begin(), active.end(), [](const auto& note) { return note.second > 0; }),
            "The Stop check requires a chord that is still sounding.");

    host.playHead.playing = false;
    const auto stopped = process(host, blockSize * 4);
    require(stopped.peak < 0.0000001, "Host Stop did not silence the VST3 audio output.");
    require(stopped.noteOns() == 0, "Host Stop generated new MIDI notes.");
    for (const auto& event : stopped.midi) {
        const auto& message = event.message;
        if (message.getChannel() != 3)
            continue;
        if (message.isNoteOff())
            active[message.getNoteNumber()] = std::max(0, active[message.getNoteNumber()] - 1);
        else if (message.isAllNotesOff() || message.isAllSoundOff())
            active.clear();
    }
    for (const auto& note : active)
        require(note.second == 0, "The VST3 left a MIDI note active after host Stop.");

    host.playHead.seek(8.0);
    host.playHead.playing = true;
    const auto seeked = process(host, blockSize * 8);
    requireAudible(seeked, "The VST3 after a PPQ seek and restart");
    require(seeked.pitchClasses() == std::set<int> { 0, 5, 9 }, "A VST3 host seek to PPQ 8 did not select the F-major bar.");
    require(host.plugin->getActiveEditor() == nullptr, "VST3 playback required an open editor.");

    auto metrics = object();
    auto* data = metrics.getDynamicObject();
    data->setProperty("hostBpm", host.playHead.bpm);
    data->setProperty("peak", first.peak);
    data->setProperty("rms", first.rms());
    data->setProperty("noteOns", static_cast<int>(first.noteOns()));
    data->setProperty("secondOnsetFrame", secondOnset);
    data->setProperty("stoppedPeak", stopped.peak);
    data->setProperty("seekPpq", 8.0);
    data->setProperty("seekChord", "F");
    return metrics;
}

juce::var checkAutomation(juce::VST3PluginFormat& format, const juce::PluginDescription& description)
{
    HostedInstance reference(format, description), automated(format, description);
    for (auto* host : { &reference, &automated }) {
        dryPiano(*host->plugin, false);
        setNormalized(*host->plugin, "master.volume", 54.0f / 66.0f); // -6 dB in [-60, 6].
        host->prepare();
        process(*host, 48000);
    }
    setNormalized(*automated.plugin, "master.volume", 42.0f / 66.0f); // -18 dB, after playback started.
    const auto loud = process(reference, 48000);
    const auto quiet = process(automated, 48000);
    requireAudible(loud, "The unautomated VST3 reference");
    requireAudible(quiet, "The automated VST3 instance");
    const double ratio = quiet.rms() / loud.rms();
    const double expected = std::pow(10.0, -12.0 / 20.0);
    require(ratio > expected * 0.8 && ratio < expected * 1.2,
            "A twelve-decibel host automation change did not reach the VST3 audio processor.");
    auto metrics = object();
    metrics.getDynamicObject()->setProperty("measuredRmsRatio", ratio);
    metrics.getDynamicObject()->setProperty("expectedRmsRatio", expected);
    return metrics;
}

juce::var checkStateRoundTrip(juce::VST3PluginFormat& format, const juce::PluginDescription& description)
{
    HostedInstance original(format, description);
    original.playHead.playing = false;
    dryPiano(*original.plugin, true);
    const std::map<juce::String, float> values {
        { "master.volume", 48.5f / 66.0f }, // -11.5 dB.
        { "transpose", 31.0f / 48.0f },    // +7 semitones.
        { "musicians.piano.source", 1.0f },
        { "musicians.guitar.pan", 0.715f }
    };
    for (const auto& item : values)
        setNormalized(*original.plugin, item.first, item.second);
    original.prepare();
    // VST3 parameter changes reach the component at the next process callback.
    process(original, blockSize * 2);
    juce::MemoryBlock state;
    original.plugin->getStateInformation(state);
    require(state.getSize() > 100, "The real VST3 wrapper returned an empty state chunk.");

    HostedInstance restored(format, description);
    restored.plugin->setStateInformation(state.getData(), static_cast<int>(state.getSize()));
    for (const auto& item : values)
        require(std::abs(parameter(*restored.plugin, item.first).getValue() - item.second) < 0.0001f,
                "VST3 state restore lost " + item.first.toStdString());
    restored.prepare();
    const auto signal = process(restored, 12000);
    requireAudible(signal, "The restored VST3 instance");
    require(signal.noteOns() > 0, "The restored VST3 lost Both MIDI routing.");
    require(signal.pitchClasses() == std::set<int> { 2, 7, 11 },
            "The restored VST3 did not render the saved C chord transposed by seven semitones.");
    auto metrics = object();
    metrics.getDynamicObject()->setProperty("stateBytes", static_cast<juce::int64>(state.getSize()));
    metrics.getDynamicObject()->setProperty("restoredRms", signal.rms());
    metrics.getDynamicObject()->setProperty("restoredNoteOns", static_cast<int>(signal.noteOns()));
    metrics.getDynamicObject()->setProperty("newInstance", true);
    return metrics;
}

} // namespace

int main(int argc, char** argv)
{
    juce::ScopedJuceInitialiser_GUI initialiseJuce;
    juce::File pluginFile, outputFile;
    for (int index = 1; index + 1 < argc; ++index) {
        const juce::String argument(argv[index]);
        if (argument == "--plugin")
            pluginFile = juce::File::getCurrentWorkingDirectory().getChildFile(juce::String(argv[++index]));
        else if (argument == "--output")
            outputFile = juce::File::getCurrentWorkingDirectory().getChildFile(juce::String(argv[++index]));
    }
    if (outputFile == juce::File())
        outputFile = juce::File::getCurrentWorkingDirectory().getChildFile("vst3-results.json");
    auto report = object();
    auto* reportData = report.getDynamicObject();
    reportData->setProperty("pluginBundle", pluginFile.getFullPathName());
    reportData->setProperty("host", "JUCE VST3PluginFormat; independent executable, no ARRANGIA linkage");
    reportData->setProperty("sampleRate", sampleRate);
    reportData->setProperty("blockSize", blockSize);
    juce::Array<juce::var> results;
    int failures = 0;
    try {
        require(pluginFile.exists() && pluginFile.hasFileExtension("vst3"),
                "Pass the compiled ARRANGIA.vst3 bundle with --plugin <absolute path>.");
        juce::VST3PluginFormat format;
        juce::OwnedArray<juce::PluginDescription> descriptions;
        format.findAllTypesForFile(descriptions, pluginFile.getFullPathName());
        require(descriptions.size() == 1, "The ARRANGIA VST3 bundle did not expose exactly one audio instrument class.");
        const auto description = *descriptions[0];
        using Check = std::function<juce::var(juce::VST3PluginFormat&, const juce::PluginDescription&)>;
        const std::vector<std::pair<const char*, Check>> checks {
            { "Bundle identity and 119 automatable ARRANGIA parameters", checkIdentity },
            { "Real stereo output, host tempo/PPQ, Both MIDI and Stop", checkTransportAndMidi },
            { "Host automation crosses the VST3 controller/processor boundary", checkAutomation },
            { "VST3 state restores parameters, arrangement and routing into a new instance", checkStateRoundTrip }
        };
        for (const auto& check : checks) {
            auto result = object();
            result.getDynamicObject()->setProperty("name", check.first);
            try {
                result.getDynamicObject()->setProperty("metrics", check.second(format, description));
                result.getDynamicObject()->setProperty("status", "passed");
                std::cout << "PASS " << check.first << std::endl;
            } catch (const std::exception& error) {
                ++failures;
                result.getDynamicObject()->setProperty("status", "failed");
                result.getDynamicObject()->setProperty("error", error.what());
                std::cerr << "FAIL " << check.first << ": " << error.what() << std::endl;
            }
            results.add(result);
        }
    } catch (const std::exception& error) {
        ++failures;
        reportData->setProperty("setupError", error.what());
        std::cerr << "FAIL VST3 host setup: " << error.what() << std::endl;
    }
    reportData->setProperty("checks", results);
    reportData->setProperty("failures", failures);
    reportData->setProperty("status", failures == 0 ? "passed" : "failed");
    const auto directoryResult = outputFile.getParentDirectory().createDirectory();
    if (directoryResult.failed() || !outputFile.replaceWithText(juce::JSON::toString(report, true))) {
        std::cerr << "Could not write VST3 evidence to " << outputFile.getFullPathName() << std::endl;
        return 1;
    }
    std::cout << "VST3 report: " << outputFile.getFullPathName() << std::endl;
    return failures == 0 ? 0 : 1;
}

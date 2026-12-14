#include "PluginProcessor.h"
#include "NativeSession.h"
#include "ArrangiaAssets.h"

#include <algorithm>
#include <cmath>
#include <functional>
#include <iostream>
#include <map>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

constexpr double sampleRate = 48000.0;
constexpr int blockSize = 256;
constexpr const char* musicianIds[] = { "drums", "bass", "piano", "guitar", "organ", "lead" };

void require(bool condition, const std::string& message)
{
    if (!condition)
        throw std::runtime_error(message);
}

class TestPlayHead final : public juce::AudioPlayHead {
public:
    bool playing = true;
    double bpm = 120.0;
    double ppq = 0.0;
    juce::int64 samples = 0;

    juce::Optional<PositionInfo> getPosition() const override
    {
        PositionInfo info;
        info.setIsPlaying(playing);
        info.setIsRecording(false);
        info.setBpm(bpm);
        info.setPpqPosition(ppq);
        info.setPpqPositionOfLastBarStart(std::floor(ppq / 4.0) * 4.0);
        info.setTimeInSamples(samples);
        info.setTimeInSeconds(static_cast<double>(samples) / sampleRate);
        info.setTimeSignature(TimeSignature { 4, 4 });
        return info;
    }

    void advance(int count)
    {
        if (playing) {
            samples += count;
            ppq += static_cast<double>(count) * bpm / (60.0 * sampleRate);
        }
    }

    void seek(double newPpq)
    {
        ppq = newPpq;
        samples = static_cast<juce::int64>(std::llround(ppq * 60.0 * sampleRate / bpm));
    }
};

struct Signal {
    double peak = 0.0;
    double energy = 0.0;
    std::size_t sampleCount = 0;
    std::vector<juce::MidiMessage> midi;
    std::vector<float> pcm;

    double rms() const { return sampleCount == 0 ? 0.0 : std::sqrt(energy / static_cast<double>(sampleCount)); }

    std::set<int> noteOnPitchClasses() const
    {
        std::set<int> result;
        for (const auto& event : midi)
            if (event.isNoteOn())
                result.insert(event.getNoteNumber() % 12);
        return result;
    }

    std::size_t noteOns() const
    {
        return static_cast<std::size_t>(std::count_if(midi.begin(), midi.end(), [](const auto& event) { return event.isNoteOn(); }));
    }
};

void setParameter(ArrangiaAudioProcessor& processor, const juce::String& id, float actualValue)
{
    auto* parameter = processor.parameters.getParameter(id);
    require(parameter != nullptr, "Missing native parameter: " + id.toStdString());
    parameter->setValueNotifyingHost(parameter->convertTo0to1(actualValue));
}

float getParameter(ArrangiaAudioProcessor& processor, const juce::String& id)
{
    const auto* value = processor.parameters.getRawParameterValue(id);
    require(value != nullptr, "Missing native parameter value: " + id.toStdString());
    return value->load();
}

void prepare(ArrangiaAudioProcessor& processor, TestPlayHead& host)
{
    processor.setPlayHead(&host);
    processor.setRateAndBufferSizeDetails(sampleRate, blockSize);
    processor.prepareToPlay(sampleRate, blockSize);
    require(processor.getTotalNumOutputChannels() == 2, "The native instrument must expose a stereo output.");
    require(processor.getActiveEditor() == nullptr, "A processor test unexpectedly opened the editor.");
}

void dryPiano(ArrangiaAudioProcessor& processor, int source = 0)
{
    setParameter(processor, "bandEnabled", 1.0f);
    setParameter(processor, "musicians.piano.solo", 1.0f);
    setParameter(processor, "musicians.piano.source", static_cast<float>(source));
    setParameter(processor, "master.compression", 0.0f);
    setParameter(processor, "master.saturation", 0.0f);
    setParameter(processor, "effects.reverb", 0.0f);
    setParameter(processor, "effects.delay", 0.0f);
    setParameter(processor, "effects.chorus", 0.0f);
    for (const auto* id : musicianIds) {
        setParameter(processor, "musicians." + juce::String(id) + ".reverb", 0.0f);
        setParameter(processor, "musicians." + juce::String(id) + ".delay", 0.0f);
    }
}

Signal process(ArrangiaAudioProcessor& processor, TestPlayHead& host, int frameCount,
               const std::vector<juce::MidiMessage>& input = {}, bool capturePcm = false)
{
    Signal result;
    if (capturePcm)
        result.pcm.reserve(static_cast<std::size_t>(frameCount) * 2);
    int remaining = frameCount;
    juce::AudioBuffer<float> audio(2, blockSize);
    juce::MidiBuffer midi;
    // Model a host that allocates its reusable buffers before processing.
    // The test does not require allocations or message-loop pumping in the audio callback.
    midi.ensureSize(65536);
    while (remaining > 0) {
        const auto count = std::min(remaining, blockSize);
        audio.setSize(2, count, false, false, true);
        audio.clear();
        midi.clear();
        if (remaining == frameCount)
            for (const auto& event : input)
                midi.addEvent(event, 0);
        processor.processBlock(audio, midi);
        for (int channel = 0; channel < audio.getNumChannels(); ++channel) {
            const auto* samples = audio.getReadPointer(channel);
            for (int index = 0; index < count; ++index) {
                const double sample = samples[index];
                require(std::isfinite(sample), "processBlock produced a non-finite audio sample.");
                result.peak = std::max(result.peak, std::abs(sample));
                result.energy += sample * sample;
                ++result.sampleCount;
                if (capturePcm)
                    result.pcm.push_back(samples[index]);
            }
        }
        for (const auto metadata : midi) {
            require(metadata.samplePosition >= 0 && metadata.samplePosition < count, "A generated MIDI event is outside its audio block.");
            result.midi.push_back(metadata.getMessage());
        }
        host.advance(count);
        remaining -= count;
    }
    return result;
}

std::size_t expectedFirstBarPianoNotes()
{
    const auto envelope = juce::JSON::parse(juce::String::fromUTF8(
        ArrangiaAssets::default_session_json, ArrangiaAssets::default_session_jsonSize));
    const auto events = envelope["score"]["bars"][0]["events"];
    require(events.isArray(), "The embedded default session contains no score events.");
    std::size_t expected = 0;
    for (const auto& event : *events.getArray())
        if (static_cast<int>(event["musician"]) == 2)
            ++expected;
    require(expected > 0, "The embedded default score has no piano notes.");
    return expected;
}

void requireAudible(const Signal& signal, const char* context)
{
    require(signal.rms() > 0.00001 && signal.peak > 0.0002, std::string(context) + " is silent.");
    require(signal.peak < 1.00001, std::string(context) + " exceeds full scale.");
}

void checkAudioAndTransport()
{
    ArrangiaAudioProcessor processor;
    TestPlayHead host;
    prepare(processor, host);
    const auto signal = process(processor, host, static_cast<int>(sampleRate * 2.0));
    requireAudible(signal, "The host-driven arrangement");
    require(processor.getActiveEditor() == nullptr, "Audio generation depends on an open editor.");

    host.playing = false;
    const auto stopped = process(processor, host, blockSize * 4);
    require(stopped.peak < 0.0000001, "Host Stop must clear voices and shared effect tails immediately.");

    host.seek(0.0);
    host.playing = true;
    requireAudible(process(processor, host, static_cast<int>(sampleRate / 2.0)), "The restarted transport");
    processor.releaseResources();
    std::cout << "  default peak=" << signal.peak << " rms=" << signal.rms() << '\n';
}

void checkMasterAutomation()
{
    ArrangiaAudioProcessor reference, automated;
    TestPlayHead referenceHost, automatedHost;
    dryPiano(reference);
    dryPiano(automated);
    setParameter(reference, "master.volume", -6.0f);
    setParameter(automated, "master.volume", -6.0f);
    prepare(reference, referenceHost);
    prepare(automated, automatedHost);
    const auto oneBar = static_cast<int>(sampleRate * 2.0);
    process(reference, referenceHost, oneBar);
    process(automated, automatedHost, oneBar);
    // This change is made after playback started, through the host-visible parameter.
    setParameter(automated, "master.volume", -18.0f);
    const auto loud = process(reference, referenceHost, oneBar);
    const auto quiet = process(automated, automatedHost, oneBar);
    requireAudible(loud, "The master reference");
    requireAudible(quiet, "The automated master");
    const auto ratio = quiet.rms() / loud.rms();
    const auto expected = std::pow(10.0, -12.0 / 20.0);
    require(ratio > expected * 0.8 && ratio < expected * 1.2, "The native master does not apply the requested twelve-decibel automation.");
    std::cout << "  master RMS ratio=" << ratio << " expected=" << expected << '\n';
}

void checkMidiRouting()
{
    for (int source = 0; source <= 2; ++source) {
        ArrangiaAudioProcessor processor;
        TestPlayHead host;
        dryPiano(processor, source);
        prepare(processor, host);
        auto signal = process(processor, host, static_cast<int>(sampleRate * 2.0) - 1);
        if (source == 1)
            require(signal.peak < 0.0000001, "External MIDI routing still produces internal audio.");
        else
            requireAudible(signal, source == 0 ? "Internal routing" : "Both routing");

        if (source == 0) {
            require(signal.noteOns() == 0, "Internal-only routing unexpectedly emits generated MIDI.");
        } else {
            require(signal.noteOns() == expectedFirstBarPianoNotes(), "External/Both routing lost or duplicated notes from the embedded score.");
            host.playing = false;
            const auto stop = process(processor, host, blockSize);
            signal.midi.insert(signal.midi.end(), stop.midi.begin(), stop.midi.end());
            std::map<int, int> activeNotes;
            for (const auto& event : signal.midi) {
                if (event.isNoteOnOrOff())
                    require(event.getChannel() == 3, "The piano is not routed to its configured MIDI channel.");
                if (event.isNoteOn())
                    ++activeNotes[event.getNoteNumber()];
                else if (event.isNoteOff())
                    activeNotes[event.getNoteNumber()] = std::max(0, activeNotes[event.getNoteNumber()] - 1);
                else if (event.isAllNotesOff() || event.isAllSoundOff())
                    activeNotes.clear();
            }
            for (const auto& note : activeNotes)
                require(note.second == 0, "Stopping the transport leaves an external MIDI note active.");
        }
    }
}

void checkHostPpqSeek()
{
    ArrangiaAudioProcessor processor;
    TestPlayHead host;
    dryPiano(processor, 1);
    prepare(processor, host);
    const auto firstBar = process(processor, host, static_cast<int>(sampleRate * 0.4));
    require(firstBar.noteOns() > 0, "No piano event at the start of the first bar.");

    // Jump from the C verse into bar 3 (F) instead of advancing the internal clock.
    host.seek(8.0);
    const auto thirdBar = process(processor, host, static_cast<int>(sampleRate * 0.4));
    require(thirdBar.noteOns() > 0, "A host PPQ seek did not schedule the destination bar.");
    require(firstBar.noteOnPitchClasses() != thirdBar.noteOnPitchClasses(), "Seeking from C to F retained the previous bar's harmony.");

    host.seek(0.0);
    const auto returned = process(processor, host, static_cast<int>(sampleRate * 0.4));
    require(returned.noteOnPitchClasses() == firstBar.noteOnPitchClasses(), "Returning the host to PPQ zero did not restore the first bar.");
}

void checkMidiOnlyEditsKeepAudio()
{
    ArrangiaAudioProcessor reference, edited;
    TestPlayHead referenceHost, editedHost;
    dryPiano(reference);
    dryPiano(edited);
    prepare(reference, referenceHost);
    prepare(edited, editedHost);
    process(reference, referenceHost, 4096);
    process(edited, editedHost, 4096);

    // Both changes are MIDI output settings. The internal held piano chord
    // must continue with exactly the same waveform and envelope as the control.
    setParameter(edited, "musicians.piano.midiChannel", 8.0f);
    setParameter(edited, "musicians.piano.octave", 1.0f);
    const auto control = process(reference, referenceHost, 4096, {}, true);
    const auto changed = process(edited, editedHost, 4096, {}, true);
    requireAudible(control, "The held reference piano chord");
    requireAudible(changed, "The piano after MIDI-only edits");
    require(control.pcm.size() == changed.pcm.size(), "The MIDI edit comparison has unequal output lengths.");
    double maximumDifference = 0.0;
    for (std::size_t i = 0; i < control.pcm.size(); ++i)
        maximumDifference = std::max(maximumDifference, std::abs(static_cast<double>(control.pcm[i] - changed.pcm[i])));
    require(maximumDifference <= 0.000001, "Changing only the MIDI channel/octave interrupted or altered the internal audio.");
    std::cout << "  MIDI-only edit maximum PCM difference=" << maximumDifference << '\n';
}

void checkMidiCleanupAfterReprepare()
{
    ArrangiaAudioProcessor processor;
    TestPlayHead host;
    dryPiano(processor, 1);
    prepare(processor, host);
    const auto initial = process(processor, host, static_cast<int>(sampleRate * 0.05));
    std::map<int, int> activeNotes;
    for (const auto& event : initial.midi) {
        if (event.isNoteOn())
            ++activeNotes[event.getNoteNumber()];
        else if (event.isNoteOff())
            activeNotes[event.getNoteNumber()] = std::max(0, activeNotes[event.getNoteNumber()] - 1);
        else if (event.getChannel() == 3 && (event.isAllNotesOff() || event.isAllSoundOff()))
            activeNotes.clear();
    }
    require(std::any_of(activeNotes.begin(), activeNotes.end(), [](const auto& note) { return note.second > 0; }),
            "The reconfiguration check requires external notes that are still sounding.");

    host.playing = false;
    processor.releaseResources();
    processor.prepareToPlay(sampleRate, blockSize);
    const auto cleanup = process(processor, host, blockSize);
    require(cleanup.noteOns() == 0, "Reconfiguration started new notes while the host was stopped.");
    for (const auto& event : cleanup.midi) {
        if (event.getChannel() != 3)
            continue;
        if (event.isNoteOff())
            activeNotes[event.getNoteNumber()] = std::max(0, activeNotes[event.getNoteNumber()] - 1);
        else if (event.isAllNotesOff() || event.isAllSoundOff())
            activeNotes.clear();
    }
    for (const auto& note : activeNotes)
        require(note.second == 0, "releaseResources/prepareToPlay lost the cleanup of an active external MIDI note.");

    host.seek(0.0);
    host.playing = true;
    const auto resumed = process(processor, host, static_cast<int>(sampleRate * 0.05));
    require(resumed.noteOns() > 0, "The reconfigured processor did not resume MIDI scheduling.");

    // AudioUnitReset must work without a transport transition. Audition a MIDI
    // note with the host stopped throughout; Both also exercises voices/FX.
    ArrangiaAudioProcessor resetProcessor;
    TestPlayHead resetHost;
    resetHost.playing = false;
    setParameter(resetProcessor, "musicians.piano.solo", 1.0f);
    setParameter(resetProcessor, "musicians.piano.source", 2.0f);
    prepare(resetProcessor, resetHost);
    const auto beforeReset = process(resetProcessor, resetHost, static_cast<int>(sampleRate * 0.3),
        { juce::MidiMessage::noteOn(1, 60, static_cast<juce::uint8>(100)) });
    requireAudible(beforeReset, "The sounding processor before Reset");
    activeNotes.clear();
    for (const auto& event : beforeReset.midi) {
        if (event.isNoteOn())
            ++activeNotes[event.getNoteNumber()];
        else if (event.isNoteOff())
            activeNotes[event.getNoteNumber()] = std::max(0, activeNotes[event.getNoteNumber()] - 1);
    }
    require(std::any_of(activeNotes.begin(), activeNotes.end(), [](const auto& note) { return note.second > 0; }),
            "The Reset check requires active external MIDI notes.");
    resetProcessor.reset();
    const auto afterReset = process(resetProcessor, resetHost, static_cast<int>(sampleRate * 0.1));
    require(afterReset.noteOns() == 0, "Reset started new notes while the host remained stopped.");
    require(afterReset.peak < 0.0000001, "Reset retained an active voice or effect tail.");
    for (const auto& event : afterReset.midi) {
        if (event.getChannel() != 3)
            continue;
        if (event.isNoteOff())
            activeNotes[event.getNoteNumber()] = std::max(0, activeNotes[event.getNoteNumber()] - 1);
        else if (event.isAllNotesOff() || event.isAllSoundOff())
            activeNotes.clear();
    }
    for (const auto& note : activeNotes)
        require(note.second == 0, "Reset left an external MIDI note sounding.");
    const auto afterNextOnset = process(resetProcessor, resetHost, static_cast<int>(sampleRate * 0.15),
        { juce::MidiMessage::noteOn(1, 64, static_cast<juce::uint8>(100)) });
    requireAudible(afterNextOnset, "The next incoming MIDI note after Reset");
    require(afterNextOnset.noteOns() > 0, "Reset stopped subsequent MIDI audition.");
}

void checkStateRoundTrip()
{
    ArrangiaAudioProcessor original;
    setParameter(original, "master.volume", -11.5f);
    setParameter(original, "transpose", 7.0f);
    setParameter(original, "musicians.piano.source", 2.0f);
    setParameter(original, "musicians.guitar.pan", 0.43f);
    juce::MemoryBlock saved;
    original.getStateInformation(saved);
    require(saved.getSize() > 100, "The saved native state is empty.");

    ArrangiaAudioProcessor restored;
    restored.setStateInformation(saved.getData(), static_cast<int>(saved.getSize()));
    for (const auto* id : { "master.volume", "transpose", "musicians.piano.source", "musicians.guitar.pan" })
        require(std::abs(getParameter(original, id) - getParameter(restored, id)) < 0.0001f, std::string("State restore lost ") + id);
    require(restored.getSessionForUI()["bars"].size() == original.getSessionForUI()["bars"].size(), "State restore lost the arrangement bars.");

    const char invalid[] = "not an ARRANGIA session";
    restored.setStateInformation(invalid, static_cast<int>(sizeof(invalid)));
    require(std::abs(getParameter(restored, "master.volume") + 11.5f) < 0.0001f, "Invalid host state overwrote the current settings.");

    TestPlayHead host;
    prepare(restored, host);
    const auto signal = process(restored, host, static_cast<int>(sampleRate));
    requireAudible(signal, "The restored arrangement");
    require(signal.noteOns() > 0, "State restore lost the Both MIDI routing.");

    auto rangeState = original.getSessionForUI().clone();
    auto* piano = rangeState["musicians"]["piano"].getDynamicObject();
    require(piano != nullptr, "The native session contains no piano state.");
    // This is the canonical snapshot after the UI swaps crossed min/max notes.
    piano->setProperty("minNote", 108);
    piano->setProperty("maxNote", 120);
    auto* payload = new juce::DynamicObject();
    payload->setProperty("path", "musicians.piano.minNote");
    payload->setProperty("value", 108);
    auto* command = new juce::DynamicObject();
    command->setProperty("action", "parameter-change");
    command->setProperty("state", rangeState);
    command->setProperty("payload", juce::var(payload));
    original.handleUICommand(juce::var(command));
    require(getParameter(original, "musicians.piano.minNote") == 108.0f, "The native minimum note disagrees with the canonical UI state.");
    require(getParameter(original, "musicians.piano.maxNote") == 120.0f, "The paired maximum note was lost when the UI swapped the note range.");
}

void checkHostedScoreMeter()
{
    auto score = juce::JSON::parse (juce::String::fromUTF8 (ArrangiaAssets::default_session_json,
        ArrangiaAssets::default_session_jsonSize))["score"].clone();
    juce::String error;
    const auto original = arrangia_native::compileScore (score, error);
    require(original != nullptr, "The embedded native score is invalid.");
    for (const auto& pair : { std::pair<int, int>{4, 4}, {3, 4}, {6, 8}, {7, 8}, {5, 4} })
    {
        auto candidate = score.clone();
        for (auto& bar : *candidate["bars"].getArray())
            bar.getDynamicObject()->setProperty("events", juce::Array<juce::var>());
        auto* signature = new juce::DynamicObject();
        signature->setProperty("numerator", pair.first); signature->setProperty("denominator", pair.second);
        candidate.getDynamicObject()->setProperty("timeSignature", juce::var(signature));
        candidate.getDynamicObject()->setProperty("beatsPerBar", pair.first * 4.0 / pair.second);
        const auto compiled = arrangia_native::compileScore(candidate, error);
        require(compiled && compiled->numerator == pair.first && compiled->denominator == pair.second,
                "A hosted instrument would receive an incorrect time signature.");
        candidate.getDynamicObject()->setProperty("beatsPerBar", 0.25);
        require(!arrangia_native::compileScore(candidate, error), "A meter with an inconsistent bar length was accepted.");
    }
    score.getDynamicObject()->removeProperty("timeSignature");
    const auto legacy = arrangia_native::compileScore(score, error);
    require(legacy && legacy->beatsPerBar == original->beatsPerBar, "Legacy 0.3.1 scores no longer restore.");

    ArrangiaAudioProcessor processor;
    juce::MemoryBlock stateBytes;
    processor.getStateInformation(stateBytes);
    auto xml = juce::AudioProcessor::getXmlFromBinary(stateBytes.getData(), static_cast<int>(stateBytes.getSize()));
    auto tree = juce::ValueTree::fromXml(*xml);
    auto envelope = juce::JSON::parse(tree.getProperty("arrangiaSession").toString());
    envelope["state"].getDynamicObject()->setProperty("meter", "6/8");
    auto legacyScore = envelope["score"];
    legacyScore.getDynamicObject()->removeProperty("timeSignature");
    legacyScore.getDynamicObject()->setProperty("beatsPerBar", 3.0);
    for (auto& bar : *legacyScore["bars"].getArray())
        bar.getDynamicObject()->setProperty("events", juce::Array<juce::var>());
    tree.removeProperty("arrangiaHostedInstruments", nullptr);
    tree.setProperty("arrangiaSession", juce::JSON::toString(envelope, true), nullptr);
    juce::AudioProcessor::copyXmlToBinary(*tree.createXml(), stateBytes);
    processor.setStateInformation(stateBytes.getData(), static_cast<int>(stateBytes.getSize()));
    processor.getStateInformation(stateBytes);
    xml = juce::AudioProcessor::getXmlFromBinary(stateBytes.getData(), static_cast<int>(stateBytes.getSize()));
    tree = juce::ValueTree::fromXml(*xml);
    const auto restoredScore = juce::JSON::parse(tree.getProperty("arrangiaSession").toString())["score"];
    require(static_cast<int>(restoredScore["timeSignature"]["numerator"]) == 6
        && static_cast<int>(restoredScore["timeSignature"]["denominator"]) == 8,
        "A legacy 6/8 session was incorrectly restored as 3/4.");
}

} // namespace

int main()
{
    juce::ScopedJuceInitialiser_GUI initialiseJuce;
    const std::vector<std::pair<const char*, std::function<void()>>> checks {
        { "Host-driven stereo audio, Stop, restart and processing with the editor closed", checkAudioAndTransport },
        { "Master automation changes the actual processBlock output", checkMasterAutomation },
        { "Internal, External and Both audio/MIDI routing with note cleanup", checkMidiRouting },
        { "MIDI-only parameter edits preserve a held internal piano chord", checkMidiOnlyEditsKeepAudio },
        { "Audio reconfiguration and Reset clean up external notes, synth voices and effects", checkMidiCleanupAfterReprepare },
        { "Host PPQ seeks select the correct musical bar", checkHostPpqSeek },
        { "Native state serialization restores parameters, arrangement and routing", checkStateRoundTrip },
        { "Hosted transport preserves compound meter and accepts legacy scores", checkHostedScoreMeter }
    };
    int failures = 0;
    for (const auto& check : checks) {
        try {
            check.second();
            std::cout << "PASS " << check.first << '\n';
        } catch (const std::exception& error) {
            ++failures;
            std::cerr << "FAIL " << check.first << ": " << error.what() << '\n';
        }
    }
    std::cout << "Native processor: " << checks.size() - static_cast<std::size_t>(failures) << '/' << checks.size() << " checks passed\n";
    return failures == 0 ? 0 : 1;
}

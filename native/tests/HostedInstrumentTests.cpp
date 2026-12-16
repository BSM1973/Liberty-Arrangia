#include "PluginProcessor.h"
#include "HostedInstrumentRack.h"
#include <juce_gui_extra/juce_gui_extra.h>
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <functional>
#include <future>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <vector>

namespace {

constexpr double sampleRate = 48000.0;
constexpr int blockSize = 256;
constexpr int piano = 2;
constexpr int gainControllerValue = 82;
constexpr std::array<const char*, 6> musicians { "drums", "bass", "piano", "guitar", "organ", "lead" };

void require (bool condition, const juce::String& message)
{
    if (! condition) throw std::runtime_error (message.toStdString());
}

juce::var object() { return juce::var (new juce::DynamicObject()); }
void put (juce::var& value, const juce::Identifier& key, const juce::var& replacement)
{ value.getDynamicObject()->setProperty (key, replacement); }

juce::var slotState (const arrangia::HostedInstrumentRack& rack, int slot)
{ return rack.getStatusForUI()["slots"][musicians[static_cast<std::size_t> (slot)]]; }

juce::var savedSlot (const juce::var& state, int index)
{
    if (const auto* entries = state["slots"].getArray())
        for (const auto& entry : *entries)
            if (static_cast<int> (entry["slot"]) == index) return entry;
    return {};
}

juce::String catalogueId (const arrangia::HostedInstrumentRack& rack, const juce::String& format)
{
    const auto status = rack.getStatusForUI();
    if (const auto* entries = status["catalog"].getArray())
        for (const auto& entry : *entries)
            if (entry["name"].toString().contains ("ARRANGIA Hosted Fixture") && entry["format"].toString() == format)
                return entry["id"].toString();
    return {};
}

juce::AudioPlayHead::PositionInfo position()
{
    juce::AudioPlayHead::PositionInfo result;
    result.setIsPlaying (true); result.setBpm (123.0); result.setPpqPosition (8.0);
    result.setTimeInSamples (187317); result.setTimeInSeconds (187317.0 / sampleRate);
    result.setTimeSignature (juce::AudioPlayHead::TimeSignature { 4, 4 }); result.setPpqPositionOfLastBarStart (8.0);
    return result;
}

struct Stereo
{
    std::array<float, blockSize> left {}, right {};
};

Stereo readSlot (const arrangia::HostedInstrumentRack& rack, int slot)
{
    Stereo result;
    if (const auto* samples = rack.getReadPointer (slot, 0)) std::copy_n (samples, blockSize, result.left.begin());
    if (const auto* samples = rack.getReadPointer (slot, 1)) std::copy_n (samples, blockSize, result.right.begin());
    return result;
}

double peak (const Stereo& signal)
{
    double result = 0;
    for (std::size_t i = 0; i < signal.left.size(); ++i)
    {
        require (std::isfinite (signal.left[i]) && std::isfinite (signal.right[i]), "The hosted instrument produced non-finite samples.");
        result = std::max ({ result, std::abs (static_cast<double> (signal.left[i])), std::abs (static_cast<double> (signal.right[i])) });
    }
    return result;
}

float expectedSample (int channel, int note, int velocity, float gain)
{
    return (.25f + static_cast<float> (note) / 128.0f + static_cast<float> (channel) / 64.0f)
        * (static_cast<float> (velocity) / 127.0f) * gain;
}

Stereo renderNote (arrangia::HostedInstrumentRack& rack, int slot, int channel = 3, int note = 60,
                   int first = 37, int last = 95, int velocity = 100)
{
    rack.panic();
    rack.beginBlock (blockSize, position());
    require (rack.addMidi (slot, juce::MidiMessage::noteOn (channel, note, static_cast<juce::uint8> (velocity)), first), "The rack rejected an assigned musician's MIDI note-on.");
    require (rack.addMidi (slot, juce::MidiMessage::noteOff (channel, note), last), "The rack rejected an assigned musician's MIDI note-off.");
    // The production processor renders around score events. Test absolute MIDI
    // offsets across several such segments, including a note on a boundary.
    rack.renderSegment (0, first);
    rack.renderSegment (first, 17);
    rack.renderSegment (first + 17, blockSize - first - 17);
    return readSlot (rack, slot);
}

void verifyNote (const Stereo& signal, float value, int first = 37, int last = 95)
{
    require (peak (signal) > .001, "The real hosted instrument was silent.");
    for (int i = 0; i < blockSize; ++i)
    {
        const auto expected = i >= first && i < last ? value : 0.0f;
        require (std::abs (signal.left[static_cast<std::size_t> (i)] - expected) < 1.0e-5f,
                 "The hosted left channel/MIDI offset differs at sample " + juce::String (i)
                 + ": expected " + juce::String (expected, 8) + ", got " + juce::String (signal.left[static_cast<std::size_t> (i)], 8));
        require (std::abs (signal.right[static_cast<std::size_t> (i)] + .5f * expected) < 1.0e-5f,
                 "The hosted right channel lost its distinct stereo content at sample " + juce::String (i)
                 + ": expected " + juce::String (-.5f * expected, 8) + ", got " + juce::String (signal.right[static_cast<std::size_t> (i)], 8));
    }
}

void controller (arrangia::HostedInstrumentRack& rack, int slot, int number, int value)
{
    rack.beginBlock (blockSize, position());
    require (rack.addMidi (slot, juce::MidiMessage::controllerEvent (1, number, value), 0), "The rack rejected a controller event.");
    rack.renderSegment (0, blockSize);
}

void setParameter (ArrangiaAudioProcessor& processor, const juce::String& id, float actual)
{
    auto* parameter = processor.parameters.getParameter (id);
    require (parameter != nullptr, "Missing production parameter: " + id);
    parameter->setValueNotifyingHost (parameter->convertTo0to1 (actual));
}

void prepareProcessor (ArrangiaAudioProcessor& processor)
{
    require (processor.isStandalone(), "The hosting test must run inside its real JUCE application.");
    auto state = processor.getSessionForUI();
    put (state, "selectedMusician", "piano");
    auto command = object(); put (command, "action", "state-patch"); put (command, "state", state);
    processor.handleUICommand (command);
    processor.activateLocalMusician (piano);
    setParameter (processor, "bandEnabled", 1);
    setParameter (processor, "musicians.piano.solo", 1);
    setParameter (processor, "musicians.piano.pan", 0);
    setParameter (processor, "musicians.piano.level", .5f);
    setParameter (processor, "master.volume", -12);
    setParameter (processor, "master.trim", 0);
    setParameter (processor, "master.width", 1);
    setParameter (processor, "master.compression", 0);
    setParameter (processor, "master.saturation", 0);
    setParameter (processor, "effects.reverb", 0);
    setParameter (processor, "effects.delay", 0);
    setParameter (processor, "effects.chorus", 0);
    for (const auto* id : musicians)
    {
        setParameter (processor, "musicians." + juce::String (id) + ".reverb", 0);
        setParameter (processor, "musicians." + juce::String (id) + ".delay", 0);
    }
    processor.setRateAndBufferSizeDetails (sampleRate, blockSize);
    processor.prepareToPlay (sampleRate, blockSize);
}

struct ProcessorSignal
{
    double peak = 0, energy = 0, hostedStereoError = 0, internalStereoError = 0;
    int noteOns = 0;
    juce::var evidence() const
    {
        auto result = object();
        put (result, "peak", peak); put (result, "leftEnergy", energy); put (result, "midiNoteOns", noteOns);
        put (result, "hostedStereoRelativeError", std::sqrt (hostedStereoError / std::max (energy, 1.0e-30)));
        put (result, "internalStereoRelativeError", std::sqrt (internalStereoError / std::max (energy, 1.0e-30)));
        return result;
    }
};

ProcessorSignal renderProcessor (ArrangiaAudioProcessor& processor, int frames = 4096)
{
    ProcessorSignal result;
    juce::AudioBuffer<float> audio (2, blockSize);
    juce::MidiBuffer midi; midi.ensureSize (65536);
    for (int offset = 0; offset < frames; offset += blockSize)
    {
        midi.clear(); audio.clear();
        processor.processBlock (audio, midi);
        for (const auto event : midi) if (event.getMessage().isNoteOn()) ++result.noteOns;
        for (int sample = 0; sample < audio.getNumSamples(); ++sample)
        {
            const double left = audio.getSample (0, sample), right = audio.getSample (1, sample);
            require (std::isfinite (left) && std::isfinite (right), "The production hosted audio is not finite.");
            result.peak = std::max ({ result.peak, std::abs (left), std::abs (right) });
            result.energy += left * left;
            result.hostedStereoError += (right + .5 * left) * (right + .5 * left);
            result.internalStereoError += (right - left) * (right - left);
        }
    }
    return result;
}

void stopProcessor (ArrangiaAudioProcessor& processor)
{
    processor.setPreviewPlaying (false);
    const auto silent = renderProcessor (processor, blockSize);
    require (silent.peak < 1.0e-7, "Stopping ARRANGIA left a hosted note or effect sounding.");
}

juce::var missingState (const juce::var& saved, const juce::File& output)
{
    auto result = juce::JSON::parse (juce::JSON::toString (saved));
    auto entry = savedSlot (result, piano);
    auto xml = juce::parseXML (entry["descriptionXml"].toString());
    require (xml != nullptr, "The fixture description is not valid XML.");
    xml->setAttribute ("file", output.getChildFile ("deliberately-missing-fixture.vst3").getFullPathName());
    put (entry, "descriptionXml", xml->toString());
    return result;
}

} // namespace

// scan/load/editor/state work runs through the actual message loop. No nested
// dispatch loop, mock AudioPluginInstance, or browser emulation is involved.
class ArrangiaHostedTestApplication final : public juce::JUCEApplication,
                                          private juce::Timer
{
public:
    const juce::String getApplicationName() override { return "ARRANGIA hosted instrument tests"; }
    const juce::String getApplicationVersion() override { return JucePlugin_VersionString; }
    bool moreThanOneInstanceAllowed() override { return true; }

    void initialise (const juce::String&) override
    {
        started = juce::Time::getMillisecondCounterHiRes();
        const auto args = getCommandLineParameterArray();
        for (int i = 0; i < args.size(); ++i)
        {
            if (args[i] == "--fixture-vst3" && i + 1 < args.size()) vst3 = juce::File (args[++i]);
            else if (args[i] == "--fixture-au" && i + 1 < args.size()) au = juce::File (args[++i]);
            else if (args[i] == "--output" && i + 1 < args.size()) output = juce::File (args[++i]);
            else { std::cerr << "Usage: ArrangiaHostedInstrumentTests --fixture-vst3 <bundle> [--fixture-au <bundle>] --output <directory>\n"; setApplicationReturnValue (2); quit(); return; }
        }
        try
        {
            require (vst3.isDirectory(), "The actual fixture VST3 bundle is missing.");
            require (output != juce::File(), "An evidence output directory is required.");
            require (output.createDirectory().wasOk(), "Cannot create the hosting evidence directory.");
            report = object(); put (report, "status", "running"); put (report, "version", getApplicationVersion());
            put (report, "platform", juce::SystemStats::getOperatingSystemName());
            put (report, "fixtureVst3", vst3.getFullPathName()); put (report, "fixtureAu", au.getFullPathName());
            put (report, "checks", juce::Array<juce::var>());
            rack = std::make_unique<arrangia::HostedInstrumentRack> (output.getChildFile ("instrument-catalogue.json"));
            rack->prepare (sampleRate, blockSize);
            rack->setLatencyChangedCallback ([this] (int latency) { notifiedLatency = latency; });
            buildPlan();
            log ("Loading real external instruments through the production hosting implementation.");
            startTimer (25);
        }
        catch (const std::exception& error) { fail (juce::String::fromUTF8 (error.what())); }
    }

    void shutdown() override
    {
        stopTimer();
        // Keep the processor alive until an in-flight host save has returned.
        // A genuine lock inversion is still bounded by the CTest process timeout.
        if (workerSave.valid()) workerSave.wait();
        restoredProcessor.reset(); processor.reset(); rack.reset();
    }
    void systemRequestedQuit() override { if (! finished) fail ("The hosting test application was closed prematurely."); else quit(); }

private:
    struct Step
    {
        juce::String name;
        std::function<void()> start;
        std::function<bool()> ready;
        std::function<juce::var()> verify;
    };

    void add (const juce::String& name, std::function<void()> start,
              std::function<bool()> ready, std::function<juce::var()> verify)
    { steps.push_back ({ name, std::move (start), std::move (ready), std::move (verify) }); }

    void buildPlan()
    {
        add ("Scan the built VST3 instrument", [this] { rack->scanFile (vst3); },
             [this] { return ! static_cast<bool> (rack->getStatusForUI()["scanning"]); }, [this]
        {
            vstId = catalogueId (*rack, "VST3");
            require (vstId.isNotEmpty(), "The fixture was not discovered as a VST3 instrument: " + juce::JSON::toString (rack->getStatusForUI()));
            return rack->getStatusForUI()["catalog"];
        });
        add ("Discover instruments recursively from an ordinary vendor folder", [this]
        {
            // The built plug-in is two levels below this ordinary directory.
            // Passing only its .vst3 bundle would miss the Browse-folder bug.
            rack->scanFile (vst3.getParentDirectory().getParentDirectory());
        }, [this] { return ! static_cast<bool> (rack->getStatusForUI()["scanning"]); }, [this]
        {
            const auto status = rack->getStatusForUI();
            require (catalogueId (*rack, "VST3") == vstId, "The folder scan did not discover the nested VST3 bundle.");
            require (status["scan"]["phase"].toString() == "complete"
                     && static_cast<int> (status["scan"]["completed"]) > 0
                     && status["scan"]["completed"] == status["scan"]["total"], "Folder scan progress did not finish coherently.");
            require (static_cast<bool> (status["catalogPersistence"]["saved"]), "The discovered catalogue was not saved atomically.");
            return status["scan"];
        });
        add ("Reopen the discovered catalogue without rescanning or loading an instrument", {}, {}, [this]
        {
            arrangia::HostedInstrumentRack reopened (output.getChildFile ("instrument-catalogue.json"));
            const auto status = reopened.getStatusForUI();
            require (static_cast<bool> (status["catalogPersistence"]["loaded"]), "A new rack did not restore its persistent catalogue.");
            require (! static_cast<bool> (status["scanning"]) && catalogueId (reopened, "VST3") == vstId,
                     "The persistent VST3 catalogue was lost between instances.");
            for (int i = 0; i < 6; ++i) require (! reopened.hasAssignment (i), "Reading a catalogue loaded an instrument without a user action.");
            return status["catalogPersistence"];
        });
        add ("Cancel a queued folder scan without discarding the existing catalogue", [this]
        {
            rack->scanFile (vst3.getParentDirectory().getParentDirectory());
            rack->cancelScan();
        }, {}, [this]
        {
            const auto status = rack->getStatusForUI();
            require (! static_cast<bool> (status["scanning"]) && status["scan"]["phase"].toString() == "cancelled",
                     "The queued scan was not cancelled.");
            require (catalogueId (*rack, "VST3") == vstId, "Cancelling a scan discarded a known instrument.");
            return status["scan"];
        });
        add ("Load a real VST3 into Piano", [this] { rack->load (piano, vstId); },
             [this] { return rack->slotLoaded (piano); }, [this]
        {
            require (rack->hasAssignment (piano), "The loaded instrument has no persistent assignment.");
            require (static_cast<int> (slotState (*rack, piano)["outputs"]) == 4
                     && static_cast<int> (slotState (*rack, piano)["mainOutputChannels"]) == 2,
                     "The real instrument's mandatory auxiliary output bus was not retained.");
            return slotState (*rack, piano);
        });
        add ("Per-musician MIDI offsets and distinct stereo channels", {}, {}, [this]
        {
            const auto audio = renderNote (*rack, piano);
            verifyNote (audio, expectedSample (3, 60, 100, .25f));
            for (int i = 0; i < 6; ++i) if (i != piano) require (peak (readSlot (*rack, i)) == 0, "A piano note leaked into another musician.");
            auto result = object(); put (result, "noteOnSample", 37); put (result, "noteOffSample", 95);
            put (result, "leftPlateau", audio.left[50]); put (result, "rightPlateau", audio.right[50]); return result;
        });
        add ("Report an unreadable plug-in without failing the loaded musician", [this]
        {
            const auto invalid = output.getChildFile ("Unreadable.vst3");
            require (invalid.createDirectory().wasOk(), "Cannot create the unreadable scan candidate.");
            rack->scanFile (invalid);
        }, [this] { return ! static_cast<bool> (rack->getStatusForUI()["scanning"]); }, [this]
        {
            const auto status = rack->getStatusForUI();
            bool reported = false;
            if (const auto* entries = status["diagnostics"].getArray())
                for (const auto& entry : *entries)
                    reported = reported || (entry["code"].toString() == "scan-empty"
                        && entry["path"].toString().endsWith ("Unreadable.vst3"));
            require (reported, "An unreadable native plug-in disappeared without a diagnostic.");
            require (rack->slotLoaded (piano) && slotState (*rack, piano)["error"].toString().isEmpty(),
                     "A rejected scan candidate was reported as a failure of the loaded piano.");
            verifyNote (renderNote (*rack, piano), expectedSample (3, 60, 100, .25f));
            return status["diagnostics"];
        });
        add ("Change and save the actual plug-in parameter state", {}, {}, [this]
        {
            const auto before = savedSlot (rack->getStateForHost(), piano)["stateBase64"].toString();
            controller (*rack, piano, 20, gainControllerValue);
            verifyNote (renderNote (*rack, piano), expectedSample (3, 60, 100, static_cast<float> (gainControllerValue) / 127.0f));
            saved = rack->getStateForHost();
            require (static_cast<bool> (saved["complete"]), "The rack could not save a complete fixture state.");
            savedBase64 = savedSlot (saved, piano)["stateBase64"].toString();
            require (savedBase64.isNotEmpty() && savedBase64 != before, "The instrument's changed state was not captured.");
            generation = rack->getSlotGeneration (piano);
            auto result = object(); put (result, "stateBase64Characters", savedBase64.length()); put (result, "gain", static_cast<double> (gainControllerValue) / 127.0); return result;
        });
        add ("Replace the slot with a fresh instance", [this] { rack->load (piano, vstId); },
             [this] { return rack->slotLoaded (piano) && rack->getSlotGeneration (piano) > generation; }, [this]
        {
            verifyNote (renderNote (*rack, piano), expectedSample (3, 60, 100, .25f));
            generation = rack->getSlotGeneration (piano); return slotState (*rack, piano);
        });
        add ("Recall the exact opaque instrument state", [this] { rack->restoreStateFromHost (saved); },
             [this] { return rack->slotLoaded (piano) && rack->getSlotGeneration (piano) > generation; }, [this]
        {
            require (savedSlot (rack->getStateForHost(), piano)["stateBase64"].toString() == savedBase64, "The restored plug-in state differs from the saved bytes.");
            verifyNote (renderNote (*rack, piano), expectedSample (3, 60, 100, static_cast<float> (gainControllerValue) / 127.0f));
            auto result = object(); put (result, "opaqueStateExact", true); return result;
        });
        add ("Bypass retains the assignment and silences its audio", [this] { rack->setBypassed (piano, true); },
             [this] { return static_cast<bool> (slotState (*rack, piano)["bypassed"]); }, [this]
        {
            require (rack->hasAssignment (piano) && rack->slotLoaded (piano), "Bypass unexpectedly removed the plug-in assignment.");
            require (peak (renderNote (*rack, piano)) == 0, "The bypassed hosted instrument produced audio.");
            rack->setBypassed (piano, false); return slotState (*rack, piano);
        });
        add ("Open the real external instrument editor", [this] { rack->showEditor (piano); },
             [this] { return static_cast<bool> (slotState (*rack, piano)["editorOpen"]); }, [this]
        {
            auto& desktop = juce::Desktop::getInstance();
            juce::Component* window = nullptr;
            for (int i = 0; i < desktop.getNumComponents(); ++i)
                if (auto* candidate = desktop.getComponent (i); candidate->isVisible() && candidate->getName().contains ("ARRANGIA Hosted Fixture")) window = candidate;
            require (window != nullptr && window->getPeer() != nullptr, "The editor flag was set without a visible native plug-in window.");
            auto result = object(); put (result, "width", window->getWidth()); put (result, "height", window->getHeight());
            auto capture = window->createComponentSnapshot (window->getLocalBounds());
            if (capture.isValid())
                if (auto stream = output.getChildFile ("hosted-fixture-editor.png").createOutputStream())
                    put (result, "screenshot", juce::PNGImageFormat().writeImageToStream (capture, *stream) ? "hosted-fixture-editor.png" : "unavailable");
            return result;
        });
        add ("Close the hosted editor without unloading the instrument", [this] { rack->closeEditor (piano); },
             [this] { return ! static_cast<bool> (slotState (*rack, piano)["editorOpen"]); }, [this]
        {
            verifyNote (renderNote (*rack, piano), expectedSample (3, 60, 100, static_cast<float> (gainControllerValue) / 127.0f));
            return slotState (*rack, piano);
        });
        add ("Load an independent second musician", [this] { rack->load (0, vstId); },
             [this] { return rack->slotLoaded (0); }, [this]
        {
            verifyNote (renderNote (*rack, 0, 7, 48), expectedSample (7, 48, 100, .25f));
            require (peak (readSlot (*rack, piano)) == 0, "A second musician's MIDI reached the piano instance.");
            return slotState (*rack, 0);
        });
        add ("Observe a real dynamic plug-in latency change", [this] { controller (*rack, piano, 21, 32); },
             [this] { return rack->getLatencySamples() == 64 && notifiedLatency == 64; }, [this]
        {
            require (static_cast<int> (slotState (*rack, 0)["latencySamples"]) == 0, "One musician's latency state affected another instance.");
            return slotState (*rack, piano);
        });
        add ("Compensate different plug-in latencies sample accurately", {}, {}, [this]
        {
            rack->panic(); rack->beginBlock (blockSize, position());
            for (const int slot : { 0, piano })
            {
                require (rack->addMidi (slot, juce::MidiMessage::noteOn (1, 60, static_cast<juce::uint8> (100)), 10), "Could not enqueue PDC test note.");
                require (rack->addMidi (slot, juce::MidiMessage::noteOff (1, 60), 100), "Could not enqueue PDC test note-off.");
            }
            rack->renderSegment (0, 37); rack->renderSegment (37, blockSize - 37);
            verifyNote (readSlot (*rack, 0), expectedSample (1, 60, 100, .25f), 74, 164);
            verifyNote (readSlot (*rack, piano), expectedSample (1, 60, 100, static_cast<float> (gainControllerValue) / 127.0f), 74, 164);
            auto result = object(); put (result, "reportedLatencySamples", rack->getLatencySamples()); put (result, "alignedNoteOnSample", 74); return result;
        });
        add ("Keep a missing instrument assigned and silent", [this] { rack->restoreStateFromHost (missingState (saved, output)); },
             [this] { return slotState (*rack, piano)["status"].toString() == "missing"; }, [this]
        {
            require (rack->hasAssignment (piano) && ! rack->slotLoaded (piano), "A missing plug-in was silently replaced or forgotten.");
            require (peak (renderNote (*rack, piano)) == 0, "A missing plug-in unexpectedly produced audio.");
            require (savedSlot (rack->getStateForHost(), piano)["stateBase64"].toString() == savedBase64, "A missing instrument lost its saved state.");
            return slotState (*rack, piano);
        });
        add ("Remove the missing assignment explicitly", [this] { rack->remove (piano); },
             [this] { return ! rack->hasAssignment (piano); }, [this]
        {
            require (! rack->slotLoaded (piano), "Removing an assignment left its plug-in loaded.");
            return slotState (*rack, piano);
        });
        if (au != juce::File())
        {
            add ("Discover the built Audio Unit instrument", [this] { require (au.isDirectory(), "The fixture Audio Unit bundle is missing."); rack->scanFile (au); },
                 [this] { return ! static_cast<bool> (rack->getStatusForUI()["scanning"]); }, [this]
            {
                auId = catalogueId (*rack, "AudioUnit");
                require (auId.isNotEmpty(), "The fixture was not discovered as an Audio Unit: " + juce::JSON::toString (rack->getStatusForUI()));
                return rack->getStatusForUI()["catalog"];
            });
            add ("Load and render the real Audio Unit wrapper", [this] { rack->load (piano, auId); },
                 [this] { return rack->slotLoaded (piano); }, [this]
            {
                verifyNote (renderNote (*rack, piano), expectedSample (3, 60, 100, .25f));
                return slotState (*rack, piano);
            });
        }
        add ("Restore the instrument inside the production processor", [this]
        {
            processor = std::make_unique<ArrangiaAudioProcessor>(); prepareProcessor (*processor);
            processor->hostedInstruments().restoreStateFromHost (saved);
        }, [this] { return processor->hostedInstruments().slotLoaded (piano); }, [this]
        {
            processor->setPreviewPlaying (true);
            const auto signal = renderProcessor (*processor);
            require (signal.peak > .005 && signal.energy > .01, "The generated production piano part did not reach the hosted instrument.");
            require (signal.hostedStereoError < signal.energy * .0004, "Production audio does not retain the hosted instrument's distinct stereo channels.");
            stopProcessor (*processor);
            processor->getStateInformation (processorState);
            require (processorState.getSize() > 0, "The production DAW state is empty.");
            return signal.evidence();
        });
        add ("Recall the full DAW state in a new processor instance", [this]
        {
            restoredProcessor = std::make_unique<ArrangiaAudioProcessor>(); prepareProcessor (*restoredProcessor);
            restoredProcessor->setStateInformation (processorState.getData(), static_cast<int> (processorState.getSize()));
        }, [this] { return restoredProcessor->hostedInstruments().slotLoaded (piano); }, [this]
        {
            require (savedSlot (restoredProcessor->hostedInstruments().getStateForHost(), piano)["stateBase64"].toString() == savedBase64,
                     "The production DAW state did not restore the exact hosted instrument state.");
            restoredProcessor->setPreviewPlaying (true);
            const auto signal = renderProcessor (*restoredProcessor);
            require (signal.peak > .005 && signal.hostedStereoError < signal.energy * .0004, "The recalled production hosted instrument does not sound correctly.");
            stopProcessor (*restoredProcessor); return signal.evidence();
        });
        add ("Save the loaded DAW state from a worker while the message thread reads the rack", [this]
        {
            workerSaveSessionName = restoredProcessor->getSessionForUI()["sessionName"].toString();
            workerSavePreviousTrim = static_cast<float> (restoredProcessor->getSessionForUI()["master"]["trim"]);
            workerSaveNewTrim = workerSavePreviousTrim == -1.5f ? -2.0f : -1.5f;
            setParameter (*restoredProcessor, "master.trim", workerSaveNewTrim);
            workerSaveUiReads = 0;
            std::promise<void> entered;
            auto workerEntered = entered.get_future();
            workerSave = std::async (std::launch::async, [this, signal = std::move (entered)] () mutable
            {
                signal.set_value();
                const auto* manager = juce::MessageManager::getInstanceWithoutCreating();
                require (manager != nullptr && ! manager->isThisTheMessageThread()
                         && ! manager->currentThreadHasLockedMessageManager(),
                         "The DAW save must originate from a worker without the message lock.");
                juce::MemoryBlock state;
                restoredProcessor->getStateInformation (state);
                return state;
            });
            // This handshake only waits for worker entry, never for a message-
            // thread operation. Its state capture must finish through the real
            // JUCE event loop after this timer callback returns.
            require (workerEntered.wait_for (std::chrono::seconds (1)) == std::future_status::ready,
                     "The DAW save worker did not start.");
            workerEntered.get();
            require (workerSave.wait_for (std::chrono::milliseconds (0)) != std::future_status::ready,
                     "The worker captured a loaded instrument without dispatching to the message thread.");
            require (slotState (restoredProcessor->hostedInstruments(), piano)["status"].toString() == "ready",
                     "The UI could not read the loaded slot during the worker save.");
            ++workerSaveUiReads;
        }, [this]
        {
            // Continue the same rack reads used by the production editor while
            // its message loop also services the synchronous host save request.
            require (slotState (restoredProcessor->hostedInstruments(), piano)["status"].toString() == "ready",
                     "The worker save changed the loaded instrument's UI state.");
            ++workerSaveUiReads;
            return workerSave.wait_for (std::chrono::milliseconds (0)) == std::future_status::ready;
        }, [this]
        {
            const auto state = workerSave.get();
            require (state.getSize() > 0, "The worker returned an empty DAW state.");
            auto xml = juce::AudioProcessor::getXmlFromBinary (state.getData(), static_cast<int> (state.getSize()));
            require (xml != nullptr, "The worker DAW state is not valid binary XML.");
            const auto tree = juce::ValueTree::fromXml (*xml);
            require (tree.isValid(), "The worker DAW state has no valid parameter tree.");
            const auto arrangement = juce::JSON::parse (tree.getProperty ("arrangiaSession").toString());
            require (arrangement["state"]["sessionName"].toString() == workerSaveSessionName,
                     "The worker save changed or omitted the musical arrangement.");
            require (std::abs (static_cast<float> (arrangement["state"]["master"]["trim"]) - workerSaveNewTrim) < 1.0e-5f,
                     "The worker save returned an older cached snapshot instead of capturing the current parameter.");
            const auto hosted = juce::JSON::parse (tree.getProperty ("arrangiaHostedInstruments").toString());
            require (static_cast<bool> (hosted["complete"])
                     && savedSlot (hosted, piano)["stateBase64"].toString() == savedBase64,
                     "The worker save did not preserve the exact opaque instrument state.");
            require (savedSlot (restoredProcessor->hostedInstruments().getStateForHost(), piano)["stateBase64"].toString() == savedBase64,
                     "The worker save altered the loaded instrument state.");
            require (workerSaveUiReads >= 2, "The message loop did not continue its rack UI reads.");
            setParameter (*restoredProcessor, "master.trim", workerSavePreviousTrim);
            auto result = object(); put (result, "stateBytes", static_cast<juce::int64> (state.getSize()));
            put (result, "messageThreadUiReads", workerSaveUiReads); put (result, "opaqueStateExact", true);
            put (result, "capturedCurrentParameter", true);
            put (result, "elapsedMs", juce::Time::getMillisecondCounterHiRes() - stageStarted); return result;
        });
        add ("Production bypass has no internal sound fallback", [this] { processor->hostedInstruments().setBypassed (piano, true); },
             [this] { return static_cast<bool> (slotState (processor->hostedInstruments(), piano)["bypassed"]); }, [this]
        {
            processor->setPreviewPlaying (true); const auto signal = renderProcessor (*processor);
            require (signal.peak < 1.0e-7, "A bypassed assignment fell back to the internal piano.");
            stopProcessor (*processor); return signal.evidence();
        });
        add ("Overlapping keyboard notes share one hosted note until the final release", {}, {}, [this]
        {
            // Distinct incoming channels have independent bindings, but ARRANGIA
            // routes this musician to one hosted MIDI channel. A redundant ON
            // with a different velocity must not retrigger/replace the first.
            juce::AudioBuffer<float> audio (2, blockSize);
            juce::MidiBuffer midi; midi.ensureSize (65536);
            const auto renderInput = [&] (const juce::MidiMessage& event)
            {
                midi.clear(); midi.addEvent (event, 0); audio.clear();
                restoredProcessor->processBlock (audio, midi);
                double mean = 0;
                for (int i = blockSize - 64; i < blockSize; ++i) mean += audio.getSample (0, i);
                return mean / 64.0;
            };
            const auto first = renderInput (juce::MidiMessage::noteOn (1, 60, static_cast<juce::uint8> (100)));
            const auto overlap = renderInput (juce::MidiMessage::noteOn (2, 60, static_cast<juce::uint8> (40)));
            const auto firstOff = renderInput (juce::MidiMessage::noteOff (1, 60));
            const auto lastOff = renderInput (juce::MidiMessage::noteOff (2, 60));
            require (std::abs (first) > .005, "The keyboard note did not reach the hosted piano.");
            require (std::abs (overlap - first) < 1.0e-5, "An overlapping hosted note was retriggered with the second velocity.");
            require (std::abs (firstOff - first) < 1.0e-5, "The first release cut off the overlapping hosted note.");
            require (std::abs (lastOff) < 1.0e-7, "The final release left a stacked hosted note sounding.");
            auto result = object(); put (result, "first", first); put (result, "overlap", overlap);
            put (result, "firstOff", firstOff); put (result, "lastOff", lastOff); return result;
        });
        add ("Same-offset all-notes-off cancels an already queued hosted note", {}, {}, [this]
        {
            juce::AudioBuffer<float> audio (2, blockSize);
            juce::MidiBuffer midi; midi.ensureSize (65536);
            midi.addEvent (juce::MidiMessage::noteOn (1, 60, static_cast<juce::uint8> (100)), 0);
            midi.addEvent (juce::MidiMessage::allNotesOff (1), 0);
            audio.clear(); restoredProcessor->processBlock (audio, midi);
            require (audio.getMagnitude (0, blockSize) < 1.0e-7f, "A same-offset panic left the earlier hosted note-on queued.");
            auto result = object(); put (result, "peak", audio.getMagnitude (0, blockSize)); return result;
        });
        add ("Sustain release follows the original musician after a selection change", {}, {}, [this]
        {
            juce::AudioBuffer<float> audio (2, blockSize);
            juce::MidiBuffer midi; midi.ensureSize (65536);
            const auto renderInput = [&] (std::initializer_list<juce::MidiMessage> events)
            {
                midi.clear(); for (const auto& event : events) midi.addEvent (event, 0);
                audio.clear(); restoredProcessor->processBlock (audio, midi);
                return audio.getMagnitude (blockSize - 64, 64);
            };
            setParameter (*restoredProcessor, "selectedMusician", 2);
            const auto pressed = renderInput ({ juce::MidiMessage::controllerEvent (1, 64, 127),
                juce::MidiMessage::noteOn (1, 60, static_cast<juce::uint8> (100)) });
            const auto held = renderInput ({ juce::MidiMessage::noteOff (1, 60) });
            require (pressed > .005f && held > .005f, "The real fixture did not sustain the released piano key.");
            setParameter (*restoredProcessor, "selectedMusician", 1);
            const auto released = renderInput ({ juce::MidiMessage::controllerEvent (1, 64, 0) });
            require (released < 1.0e-7f, "Changing musician diverted sustain-off and left the piano sounding.");
            setParameter (*restoredProcessor, "selectedMusician", 2);
            auto result = object(); put (result, "pressedPeak", pressed); put (result, "heldPeak", held);
            put (result, "releasedPeak", released); return result;
        });
        add ("Malformed hosted state cannot partially replace the DAW project", {}, {}, [this]
        {
            auto xml = juce::AudioProcessor::getXmlFromBinary (processorState.getData(), static_cast<int> (processorState.getSize()));
            require (xml != nullptr, "The saved DAW state is not XML.");
            auto tree = juce::ValueTree::fromXml (*xml);
            auto arrangement = juce::JSON::parse (tree.getProperty ("arrangiaSession").toString());
            auto alteredState = arrangement["state"]; put (alteredState, "sessionName", "CORRUPTED STATE MUST NOT APPLY");
            tree.setProperty ("arrangiaSession", juce::JSON::toString (arrangement), nullptr);
            auto instruments = juce::JSON::parse (tree.getProperty ("arrangiaHostedInstruments").toString());
            auto entry = savedSlot (instruments, piano); put (entry, "stateBase64", "!invalid-base64!");
            tree.setProperty ("arrangiaHostedInstruments", juce::JSON::toString (instruments), nullptr);
            juce::MemoryBlock invalid;
            juce::AudioProcessor::copyXmlToBinary (*tree.createXml(), invalid);
            const auto oldName = restoredProcessor->getSessionForUI()["sessionName"].toString();
            const auto oldGeneration = restoredProcessor->hostedInstruments().getSlotGeneration (piano);
            restoredProcessor->setStateInformation (invalid.getData(), static_cast<int> (invalid.getSize()));
            require (restoredProcessor->getSessionForUI()["sessionName"].toString() == oldName,
                     "An invalid plug-in state changed the arrangement before being rejected.");
            require (restoredProcessor->hostedInstruments().getSlotGeneration (piano) == oldGeneration
                     && restoredProcessor->hostedInstruments().slotLoaded (piano),
                     "An invalid plug-in state changed the existing instrument assignment.");
            require (savedSlot (restoredProcessor->hostedInstruments().getStateForHost(), piano)["stateBase64"].toString() == savedBase64,
                     "An invalid plug-in state damaged the previous instrument state.");
            auto result = object(); put (result, "previousSessionName", oldName); put (result, "previousInstrumentPreserved", true); return result;
        });
        add ("Removing the assignment restores the internal piano", [this] { processor->hostedInstruments().remove (piano); },
             [this] { return ! processor->hostedInstruments().hasAssignment (piano); }, [this]
        {
            processor->setPreviewPlaying (true); const auto signal = renderProcessor (*processor);
            require (signal.peak > .005 && signal.energy > .01, "The internal piano did not return after explicit plug-in removal.");
            require (signal.internalStereoError < signal.energy * .0004, "The removed external instrument is still supplying the audio.");
            stopProcessor (*processor); return signal.evidence();
        });
        add ("Production missing instrument remains silent", [this] { processor->hostedInstruments().restoreStateFromHost (missingState (saved, output)); },
             [this] { return slotState (processor->hostedInstruments(), piano)["status"].toString() == "missing"; }, [this]
        {
            processor->setPreviewPlaying (true); const auto signal = renderProcessor (*processor);
            require (signal.peak < 1.0e-7, "A missing production assignment fell back to the internal piano.");
            stopProcessor (*processor); return signal.evidence();
        });
        add ("Production External source still sends DAW MIDI", {}, {}, [this]
        {
            setParameter (*restoredProcessor, "musicians.piano.source", 1);
            restoredProcessor->setPreviewPlaying (true); const auto signal = renderProcessor (*restoredProcessor);
            require (signal.peak < 1.0e-7 && signal.noteOns > 0, "External MIDI routing was consumed by the hosted instrument.");
            stopProcessor (*restoredProcessor); return signal.evidence();
        });
        add ("Production Both source supplies hosted audio and DAW MIDI", {}, {}, [this]
        {
            setParameter (*restoredProcessor, "musicians.piano.source", 2);
            restoredProcessor->setPreviewPlaying (true); const auto signal = renderProcessor (*restoredProcessor);
            require (signal.peak > .005 && signal.noteOns > 0, "Both routing did not produce both hosted audio and external MIDI.");
            require (signal.hostedStereoError < signal.energy * .0004, "Both routing replaced the hosted sound with internal synthesis.");
            stopProcessor (*restoredProcessor); return signal.evidence();
        });
        add ("A pre-hosting DAW project clears an existing instrument rack", [this]
        {
            auto xml = juce::AudioProcessor::getXmlFromBinary (processorState.getData(), static_cast<int> (processorState.getSize()));
            require (xml != nullptr && xml->hasAttribute ("arrangiaHostedInstruments"), "The saved production state does not contain its hosting property.");
            xml->removeAttribute ("arrangiaHostedInstruments");
            juce::MemoryBlock legacy;
            juce::AudioProcessor::copyXmlToBinary (*xml, legacy);
            restoredProcessor->setStateInformation (legacy.getData(), static_cast<int> (legacy.getSize()));
        }, [this] { return ! restoredProcessor->hostedInstruments().hasAssignment (piano); }, [this]
        {
            require (slotState (restoredProcessor->hostedInstruments(), piano)["status"].toString() == "empty", "The old project did not finish clearing its instrument rack.");
            restoredProcessor->setPreviewPlaying (true); const auto signal = renderProcessor (*restoredProcessor);
            require (signal.peak > .005 && signal.internalStereoError < signal.energy * .0004,
                     "A project saved before hosting did not recover its internal piano sound.");
            stopProcessor (*restoredProcessor); return signal.evidence();
        });
    }

    void log (const juce::String& message)
    {
        const auto line = juce::String (static_cast<int> (juce::Time::getMillisecondCounterHiRes() - started)) + " ms | " + message + "\n";
        std::cout << line << std::flush;
        if (output.isDirectory()) output.getChildFile ("hosted.log").appendText (line);
    }
    void writeReport()
    {
        if (! report.isObject() || ! output.isDirectory()) return;
        put (report, "elapsedMs", juce::Time::getMillisecondCounterHiRes() - started);
        if (rack) put (report, "rack", rack->getStatusForUI());
        if (processor) put (report, "processorRack", processor->hostedInstruments().getStatusForUI());
        if (restoredProcessor) put (report, "restoredProcessorRack", restoredProcessor->hostedInstruments().getStatusForUI());
        output.getChildFile ("hosted-results.json").replaceWithText (juce::JSON::toString (report, false));
    }
    void fail (const juce::String& error)
    {
        if (finished) return;
        finished = true; stopTimer();
        if (report.isObject()) { put (report, "status", "failed"); put (report, "error", error); }
        log ("FAIL: " + error); writeReport(); setApplicationReturnValue (1); quit();
    }
    void timerCallback() override
    {
        try
        {
            const auto now = juce::Time::getMillisecondCounterHiRes();
            require (now - started < 210000.0, "The native hosting test exceeded its total timeout.");
            if (current >= steps.size())
            {
                finished = true; stopTimer(); put (report, "status", "passed");
                put (report, "passed", static_cast<int> (steps.size())); writeReport();
                log ("PASS: " + juce::String (static_cast<int> (steps.size())) + " real hosting checks.");
                setApplicationReturnValue (0); quit(); return;
            }
            auto& step = steps[current];
            if (! stepStarted)
            {
                stepStarted = true; stageStarted = now; put (report, "currentCheck", step.name); log (step.name);
                if (step.start) step.start();
                writeReport(); return;
            }
            require (now - stageStarted < 30000.0, "Timed out while waiting for: " + step.name);
            if (step.ready && ! step.ready()) return;
            auto entry = object(); put (entry, "name", step.name); put (entry, "passed", true);
            if (step.verify) put (entry, "evidence", step.verify());
            report.getDynamicObject()->getProperty ("checks").getArray()->add (entry);
            writeReport(); ++current; stepStarted = false;
        }
        catch (const std::exception& error) { fail (juce::String::fromUTF8 (error.what())); }
    }

    juce::File vst3, au, output;
    juce::var report, saved;
    juce::String vstId, auId, savedBase64, workerSaveSessionName;
    std::unique_ptr<arrangia::HostedInstrumentRack> rack;
    std::unique_ptr<ArrangiaAudioProcessor> processor, restoredProcessor;
    juce::MemoryBlock processorState;
    std::future<juce::MemoryBlock> workerSave;
    std::vector<Step> steps;
    std::uint64_t generation = 0;
    std::size_t current = 0;
    int notifiedLatency = 0, workerSaveUiReads = 0;
    float workerSavePreviousTrim = 0, workerSaveNewTrim = 0;
    double started = 0, stageStarted = 0;
    bool stepStarted = false, finished = false;
};

START_JUCE_APPLICATION (ArrangiaHostedTestApplication)

#if JucePlugin_Build_Standalone && JUCE_USE_CUSTOM_PLUGIN_STANDALONE_APP
// This independent test app does not link JUCE's Standalone wrapper, which
// normally supplies main/WinMain for a custom plug-in application.
JUCE_MAIN_FUNCTION_DEFINITION
#endif

#include "PluginProcessor.h"
#include "PluginEditor.h"
#include "HostedInstrumentRack.h"
#include "MessageThreadCapture.h"
#include "NativeSession.h"
#include "core/ArrangiaSynth.h"
#include "ArrangiaAssets.h"
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <stdexcept>
#include <thread>

namespace {

template <typename Item, std::size_t Capacity>
class SpscQueue
{
public:
    bool canPush() const noexcept
    { return next (write.load (std::memory_order_relaxed)) != read.load (std::memory_order_acquire); }
    bool push (Item item) noexcept
    {
        const auto w = write.load (std::memory_order_relaxed);
        const auto following = next (w);
        if (following == read.load (std::memory_order_acquire)) return false;
        items[w] = item;
        write.store (following, std::memory_order_release);
        return true;
    }
    bool pop (Item& item) noexcept
    {
        const auto r = read.load (std::memory_order_relaxed);
        if (r == write.load (std::memory_order_acquire)) return false;
        item = items[r];
        read.store (next (r), std::memory_order_release);
        return true;
    }
private:
    static constexpr std::size_t next (std::size_t i) noexcept { return (i + 1) % Capacity; }
    std::array<Item, Capacity> items {};
    std::atomic<std::size_t> read { 0 }, write { 0 };
};

double positiveModulo (double value, double divisor) noexcept
{
    const auto remainder = std::fmod (value, divisor);
    return remainder < 0.0 ? remainder + divisor : remainder;
}

float readValue (const std::atomic<float>* value) noexcept
{ return value->load (std::memory_order_relaxed); }

bool readBool (const std::atomic<float>* value) noexcept { return readValue (value) > 0.5f; }
int readInt (const std::atomic<float>* value) noexcept { return static_cast<int> (std::lround (readValue (value))); }

constexpr int midiPoolSize = 128;
constexpr int midiBufferBytes = 131072;
constexpr int maxMidiMessages = 8192;
constexpr int maxBlockActions = 8192;

} // namespace

class ArrangiaAudioProcessor::Impl
{
public:
    explicit Impl (ArrangiaAudioProcessor& ownerIn) : owner (ownerIn), standalone (ownerIn.isStandalone())
    {
        cacheParameters();
        for (int i = 0; i < midiPoolSize; ++i)
        {
            midiPool[static_cast<std::size_t> (i)].ensureSize (midiBufferBytes);
            readyMidi.push (i);
        }
        const auto envelope = juce::JSON::parse (juce::String::fromUTF8 (ArrangiaAssets::default_session_json,
                                                                      ArrangiaAssets::default_session_jsonSize));
        juce::String error;
        if (! arrangia_native::validateSession (envelope["state"], session, error))
            throw std::runtime_error (("Invalid embedded ARRANGIA session: " + error).toStdString());
        auto initialScore = arrangia_native::compileScore (envelope["score"], error);
        if (! initialScore) throw std::runtime_error (("Invalid embedded ARRANGIA score: " + error).toStdString());
        scoreJson = envelope["score"].clone();
        currentScore = initialScore.release();
        applyParameters (session, {});
        hosted.setLatencyChangedCallback ([this] (int latency)
        {
            owner.setLatencySamples (latency);
            owner.stateRevision.fetch_add (1, std::memory_order_relaxed);
        });
        hosted.setStateChangedCallback ([this]
        {
            owner.updateHostDisplay (juce::AudioProcessorListener::ChangeDetails{}.withNonParameterStateChanged (true));
        });
        maintenance = std::thread ([this] { maintainResources(); });
    }

    ~Impl()
    {
        hosted.setLatencyChangedCallback ({});
        hosted.setStateChangedCallback ({});
        maintenanceExit.store (true, std::memory_order_release);
        if (maintenance.joinable()) maintenance.join();
        delete pendingScore.exchange (nullptr, std::memory_order_acq_rel);
        delete currentScore;
        arrangia_native::NativeScore* old = nullptr;
        while (retiredScores.pop (old)) delete old;
    }

    struct MusicianRefs
    {
        std::atomic<float>* tone = nullptr; std::atomic<float>* source = nullptr;
        std::atomic<float>* level = nullptr; std::atomic<float>* pan = nullptr;
        std::atomic<float>* mute = nullptr; std::atomic<float>* solo = nullptr;
        std::atomic<float>* toneAmount = nullptr; std::atomic<float>* attack = nullptr;
        std::atomic<float>* decay = nullptr; std::atomic<float>* release = nullptr;
        std::atomic<float>* reverb = nullptr; std::atomic<float>* delay = nullptr;
        std::atomic<float>* channel = nullptr; std::atomic<float>* octave = nullptr;
        std::atomic<float>* velocity = nullptr; std::atomic<float>* minNote = nullptr;
        std::atomic<float>* maxNote = nullptr;
    };

    struct Routing
    {
        bool allowed = true, internal = true, external = false, hosted = false;
        int channel = 1, octave = 0, minNote = 0, maxNote = 127;
        float velocity = 1.0f;
        std::uint64_t pluginGeneration = 0;
    };

    struct NoteBinding
    {
        bool internal = false, external = false, hosted = false;
        std::uint8_t musician = 0, internalNote = 0, externalNote = 0, hostedNote = 0, channel = 0;
    };

    enum class ActionKind : std::uint8_t { scoreOff, inputOff, panic, section, scoreOn, inputOn, inputMidi };
    struct Action
    {
        int offset = 0, identity = 0, order = 0;
        ActionKind kind = ActionKind::scoreOff;
        std::uint8_t musician = 0, note = 0, channel = 0;
        std::uint8_t status = 0, value = 0, bytes = 0;
        float velocity = 0.0f;
    };

    void cacheParameters()
    {
        auto raw = [&] (const juce::String& id)
        {
            auto* p = owner.parameters.getRawParameterValue (id);
            jassert (p != nullptr);
            return p;
        };
        bpmRef = raw ("bpm"); selectedRef = raw ("selectedMusician");
        bandRef = raw ("bandEnabled"); sendRef = raw ("sendInternal"); transposeRef = raw ("transpose");
        volumeRef = raw ("master.volume"); trimRef = raw ("master.trim"); widthRef = raw ("master.width");
        masterToneRef = raw ("master.tone"); compressionRef = raw ("master.compression");
        saturationRef = raw ("master.saturation"); limiterRef = raw ("master.limiter");
        reverbRef = raw ("effects.reverb"); delayRef = raw ("effects.delay"); delayTimeRef = raw ("effects.delayTime");
        feedbackRef = raw ("effects.feedback"); chorusRef = raw ("effects.chorus");
        for (int i = 0; i < arrangia::kMusicianCount; ++i)
        {
            const auto prefix = "musicians." + juce::String (arrangia_native::musicianIds[static_cast<std::size_t> (i)]) + ".";
            auto& m = musicianRefs[static_cast<std::size_t> (i)];
            m.tone = raw (prefix + "tone"); m.source = raw (prefix + "source");
            m.level = raw (prefix + "level"); m.pan = raw (prefix + "pan");
            m.mute = raw (prefix + "mute"); m.solo = raw (prefix + "solo");
            m.toneAmount = raw (prefix + "toneAmount"); m.attack = raw (prefix + "attack");
            m.decay = raw (prefix + "decay"); m.release = raw (prefix + "release");
            m.reverb = raw (prefix + "reverb"); m.delay = raw (prefix + "delay");
            m.channel = raw (prefix + "midiChannel"); m.octave = raw (prefix + "octave");
            m.velocity = raw (prefix + "velocity"); m.minNote = raw (prefix + "minNote"); m.maxNote = raw (prefix + "maxNote");
        }
    }

    void applyParameters (const juce::var& state, const juce::String& onlyPath, const juce::var& patch = {})
    {
        for (const auto& d : arrangia_native::parameterDefinitions())
        {
            if (onlyPath.isNotEmpty() && d.path != onlyPath) continue;
            if (patch.isObject() && arrangia_native::getPath (patch, d.path).isVoid()) continue;
            auto* p = owner.parameters.getParameter (d.path);
            const auto value = arrangia_native::parameterFromState (d, state);
            if (std::abs (readValue (owner.parameters.getRawParameterValue (d.path)) - value) > 0.000001f)
            {
                if (onlyPath.isNotEmpty()) p->beginChangeGesture();
                p->setValueNotifyingHost (p->convertTo0to1 (value));
                if (onlyPath.isNotEmpty()) p->endChangeGesture();
            }
        }
    }

    juce::var sessionForUI() const
    {
        const juce::ScopedLock lock (sessionLock);
        return sessionWithParameters();
    }

    juce::var sessionWithParameters() const
    {
        auto state = session.clone();
        for (const auto& d : arrangia_native::parameterDefinitions())
            arrangia_native::setPath (state, d.path, arrangia_native::parameterToState (d, readValue (owner.parameters.getRawParameterValue (d.path))));
        return state;
    }

    void publish (std::unique_ptr<arrangia_native::NativeScore> next)
    {
        // A superseded, still-pending score was never read by the audio thread.
        delete pendingScore.exchange (next.release(), std::memory_order_acq_rel);
    }

    void handle (const juce::var& command)
    {
        if (! command.isObject()) throw std::invalid_argument ("An ARRANGIA command must be an object.");
        const auto action = command.getProperty ("action", juce::var()).toString();
        if (action == "preview-play") { owner.setPreviewPlaying (true); return; }
        if (action == "preview-stop") { owner.setPreviewPlaying (false); return; }
        if (action == "reset-midi") { panicRequested.store (true, std::memory_order_release); return; }
        if (action == "request-state") return;
        if (! command.hasProperty ("state")) return;
        juce::var nextState;
        juce::String error;
        if (! arrangia_native::validateSession (command["state"], nextState, error))
            throw std::invalid_argument (error.toStdString());
        std::unique_ptr<arrangia_native::NativeScore> nextScore;
        if (command.hasProperty ("score"))
        {
            nextScore = arrangia_native::compileScore (command["score"], error);
            if (! nextScore || nextScore->numBars != nextState["bars"].size())
                throw std::invalid_argument (nextScore ? "The score does not match the arrangement length." : error.toStdString());
        }
        const juce::ScopedLock lock (sessionLock);
        if (action == "parameter-change")
        {
            const auto path = command["payload"]["path"].toString();
            if (path.isNotEmpty())
            {
                for (const auto& definition : arrangia_native::parameterDefinitions())
                    if (definition.path == path && command["payload"].hasProperty ("value"))
                    {
                        arrangia_native::setPath (nextState, path, command["payload"]["value"]);
                        arrangia_native::setPath (nextState, path, arrangia_native::parameterToState (definition,
                            arrangia_native::parameterFromState (definition, nextState)));
                        break;
                    }
                applyParameters (nextState, path);
                // The UI validator swaps a crossed note range. Both bounds
                // then change even though the user edited only one field.
                if (path.endsWith (".minNote")) applyParameters (nextState, path.dropLastCharacters (7) + "maxNote");
                else if (path.endsWith (".maxNote")) applyParameters (nextState, path.dropLastCharacters (7) + "minNote");
            }
        }
        else if (action == "state-patch") applyParameters (nextState, {}, command["payload"]);
        else if (action == "style-change") applyParameters (nextState, "bpm");
        else if (action.isEmpty() || action == "preset-load" || action == "session-restore" || action == "session-reset")
            applyParameters (nextState, {});
        session = std::move (nextState);
        if (nextScore)
        {
            scoreJson = command["score"].clone();
            publish (std::move (nextScore));
        }
        owner.stateRevision.fetch_add (1, std::memory_order_relaxed);
    }

    void maintainResources()
    {
        while (! maintenanceExit.load (std::memory_order_acquire))
        {
            bool didWork = false;
            arrangia_native::NativeScore* old = nullptr;
            while (retiredScores.pop (old)) { delete old; didWork = true; }
            int slot = 0;
            while (returnedMidi.pop (slot))
            {
                auto& buffer = midiPool[static_cast<std::size_t> (slot)];
                buffer.clear();
                buffer.ensureSize (midiBufferBytes);
                const bool queued = readyMidi.push (slot);
                jassert (queued); juce::ignoreUnused (queued);
                didWork = true;
            }
            if (! didWork) std::this_thread::sleep_for (std::chrono::milliseconds (1));
        }
    }

    void prepare (double rate, int blockSize)
    {
        rememberExternalPanic();
        sampleRate = rate > 0.0 ? rate : 44100.0;
        synth.prepare (sampleRate, std::max (1, blockSize));
        hosted.prepare (sampleRate, std::max (1, blockSize));
        owner.setLatencySamples (hosted.getLatencySamples());
        prepared = true;
        expectedValid = false;
        previousPlaying = false;
        routingValid = false;
        previewPpq = 0.0;
        currentMask.fill (true);
        clearBindings();
    }

    void release()
    {
        // releaseResources has no MIDI output buffer. Preserve a panic request
        // until the next processBlock before discarding the active note map.
        rememberExternalPanic();
        synth.reset();
        hosted.release();
        prepared = false;
        previousPlaying = false;
        expectedValid = false;
        clearBindings();
        telePlaying.store (false, std::memory_order_relaxed);
        teleLeft.store (0.0f, std::memory_order_relaxed); teleRight.store (0.0f, std::memory_order_relaxed);
        teleVoices.store (0, std::memory_order_relaxed);
        for (auto& v : teleActivity) v.store (0.0f, std::memory_order_relaxed);
    }

    void beginMidi()
    {
        if (midiSlot < 0) readyMidi.pop (midiSlot);
        outputMidi = midiSlot >= 0 ? &midiPool[static_cast<std::size_t> (midiSlot)] : nullptr;
        if (outputMidi != nullptr) outputMidi->clear();
        midiMessages = 0;
        blockMidiOverflow = false;
    }

    bool emitMidi (int status, int note, int value, int offset, bool emergency = false) noexcept
    {
        const int limit = emergency ? maxMidiMessages : maxMidiMessages - 64;
        if (outputMidi == nullptr || midiMessages >= limit)
        {
            pendingMidiPanic = true;
            blockMidiOverflow = true;
            return false;
        }
        const juce::uint8 bytes[3] { static_cast<juce::uint8> (status), static_cast<juce::uint8> (note), static_cast<juce::uint8> (value) };
        outputMidi->addEvent (bytes, 3, juce::jlimit (0, blockSamples - 1, offset));
        ++midiMessages;
        return true;
    }

    void flushMidiPanic (int offset) noexcept
    {
        if (! pendingMidiPanic || outputMidi == nullptr) return;
        pendingMidiPanic = false;
        for (int channel = 0; channel < 16; ++channel)
        {
            emitMidi (0xb0 | channel, 64, 0, offset, true);
            emitMidi (0xb0 | channel, 123, 0, offset, true);
            emitMidi (0xb0 | channel, 120, 0, offset, true);
        }
    }

    void finishMidi (juce::MidiBuffer& host)
    {
        if (pendingMidiPanic && outputMidi != nullptr) flushMidiPanic (blockSamples - 1);
        host.clear();
        if (outputMidi != nullptr && ! outputMidi->isEmpty())
        {
            // addEvent only touches a preallocated pool buffer. The unknown
            // buffer returned by the host is resized exclusively off-thread.
            outputMidi->swapWith (host);
            const bool queued = returnedMidi.push (midiSlot);
            jassert (queued); juce::ignoreUnused (queued);
            midiSlot = -1;
        }
        outputMidi = nullptr;
        if (blockMidiOverflow) midiOverflows.fetch_add (1, std::memory_order_relaxed);
    }

    void clearBindings() noexcept
    {
        for (auto& b : scoreBindings) b = {};
        for (auto& channel : inputBindings) for (auto& b : channel) b = {};
        for (auto& musician : internalCounts) musician.fill (0);
        for (auto& musician : hostedCounts) musician.fill (0);
        for (auto& channel : pedalRecipients) channel.fill (0);
        for (auto& channel : externalCounts) channel.fill (0);
    }

    void rememberExternalPanic() noexcept
    {
        for (const auto& channel : externalCounts)
            for (const auto count : channel)
                if (count > 0) { pendingMidiPanic = true; return; }
    }

    void panic (int offset) noexcept
    {
        synth.allNotesOff (-1);
        hosted.panic();
        for (int channel = 0; channel < 16; ++channel)
        {
            bool used = false;
            for (int note = 0; note < 128; ++note)
                if (externalCounts[static_cast<std::size_t> (channel)][static_cast<std::size_t> (note)] > 0)
                {
                    emitMidi (0x80 | channel, note, 0, offset);
                    used = true;
                }
            if (used)
            {
                emitMidi (0xb0 | channel, 64, 0, offset);
                emitMidi (0xb0 | channel, 123, 0, offset);
                emitMidi (0xb0 | channel, 120, 0, offset);
            }
        }
        clearBindings();
    }

    bool readParameters()
    {
        routingReleases.fill (0);
        bool anySolo = false;
        for (const auto& m : musicianRefs) anySolo = anySolo || readBool (m.solo);
        const bool band = readBool (bandRef), send = readBool (sendRef);
        const int nextTranspose = readInt (transposeRef);
        const bool globalReset = routingValid && (nextTranspose != transpose || (synthParameters.master.bandEnabled && ! band));
        transpose = nextTranspose;
        auto& master = synthParameters.master;
        master.volume = readValue (volumeRef); master.trim = readValue (trimRef); master.width = readValue (widthRef);
        master.tone = readValue (masterToneRef); master.compression = readValue (compressionRef);
        master.saturation = readValue (saturationRef); master.limiter = readBool (limiterRef); master.bandEnabled = band;
        auto& effects = synthParameters.effects;
        effects.reverb = readValue (reverbRef); effects.delay = readValue (delayRef); effects.delayTime = readValue (delayTimeRef);
        effects.feedback = readValue (feedbackRef); effects.chorus = readValue (chorusRef);
        for (int i = 0; i < arrangia::kMusicianCount; ++i)
        {
            const auto index = static_cast<std::size_t> (i);
            const auto& refs = musicianRefs[index];
            const int source = readInt (refs.source);
            auto& settings = synthParameters.musicians[index];
            settings.level = readValue (refs.level); settings.pan = readValue (refs.pan);
            settings.tone = readInt (refs.tone); settings.toneAmount = readValue (refs.toneAmount);
            settings.attack = readValue (refs.attack); settings.decay = readValue (refs.decay); settings.release = readValue (refs.release);
            settings.reverb = readValue (refs.reverb); settings.delay = readValue (refs.delay);
            Routing next;
            next.allowed = band && settings.level > 0.0f && ! readBool (refs.mute) && (! anySolo || readBool (refs.solo));
            next.hosted = source != 1 && hosted.hasAssignment (i);
            next.internal = source != 1 && ! next.hosted;
            next.external = source != 0 || send;
            next.pluginGeneration = hosted.getSlotGeneration (i);
            next.channel = readInt (refs.channel); next.octave = readInt (refs.octave);
            next.minNote = readInt (refs.minNote); next.maxNote = readInt (refs.maxNote); next.velocity = readValue (refs.velocity);
            if (next.minNote > next.maxNote) std::swap (next.minNote, next.maxNote);
            const auto& previous = routing[index];
            if (routingValid)
            {
                if (previous.allowed && previous.internal && (! next.internal || ! next.allowed)) routingReleases[index] |= 1;
                if (previous.pluginGeneration != next.pluginGeneration) routingReleases[index] |= 5;
                if (previous.allowed && previous.hosted && (! next.hosted || ! next.allowed
                    || next.octave != previous.octave || next.minNote != previous.minNote || next.maxNote != previous.maxNote))
                    routingReleases[index] |= 4;
                if (previous.allowed && previous.external && (! next.external || ! next.allowed || next.channel != previous.channel
                    || next.octave != previous.octave || next.minNote != previous.minNote || next.maxNote != previous.maxNote))
                    routingReleases[index] |= 2;
            }
            routing[index] = next;
        }
        routingValid = true;
        return globalReset;
    }

    void releaseChangedRouting (int offset) noexcept
    {
        bool anyChange = false;
        for (const auto flags : routingReleases) anyChange = anyChange || flags != 0;
        if (! anyChange) return;
        const auto releaseBinding = [&] (NoteBinding& binding)
        {
            const auto flags = routingReleases[static_cast<std::size_t> (binding.musician)];
            if ((flags & 1) != 0) binding.internal = false;
            if ((flags & 4) != 0) binding.hosted = false;
            if ((flags & 2) != 0 && binding.external)
            {
                emitMidi (0x80 | binding.channel, binding.externalNote, 0, offset);
                auto& count = externalCounts[static_cast<std::size_t> (binding.channel)][static_cast<std::size_t> (binding.externalNote)];
                if (count > 0) --count;
                binding.external = false;
            }
        };
        for (auto& binding : scoreBindings) releaseBinding (binding);
        for (auto& channel : inputBindings) for (auto& binding : channel) releaseBinding (binding);
        for (int i = 0; i < arrangia::kMusicianCount; ++i)
        {
            if ((routingReleases[static_cast<std::size_t> (i)] & 1) != 0)
            {
                synth.allNotesOff (i);
                internalCounts[static_cast<std::size_t> (i)].fill (0);
            }
            if ((routingReleases[static_cast<std::size_t> (i)] & 4) != 0)
            {
                hosted.panic (i);
                hostedCounts[static_cast<std::size_t> (i)].fill (0);
            }
        }
        // Shared effect returns keep their natural tails. Changing one part's
        // MIDI destination never resets another part or the internal audio bus.
    }

    void updateSynthParameters() noexcept
    {
        for (int i = 0; i < arrangia::kMusicianCount; ++i)
        {
            const auto index = static_cast<std::size_t> (i);
            synthParameters.musicians[index].enabled = routing[index].allowed
                && (routing[index].internal || routing[index].hosted) && currentMask[index];
        }
        synth.setInternalLatencySamples (hosted.getLatencySamples());
        synth.setParameters (synthParameters);
    }

    void startNote (NoteBinding& binding, int musician, int note, float velocity, int offset) noexcept
    {
        endNote (binding, offset);
        const auto index = static_cast<std::size_t> (musician);
        const auto& route = routing[index];
        if (! route.allowed || ! currentMask[index]) return;
        int pitch = note + (musician == 0 ? 0 : transpose);
        // Preserve the pitch class at the MIDI boundary, matching score.js.
        for (int i = 0; i < 4 && pitch < 0; ++i) pitch += 12;
        for (int i = 0; i < 4 && pitch > 127; ++i) pitch -= 12;
        binding.musician = static_cast<std::uint8_t> (musician);
        if (route.internal && pitch >= 0 && pitch < 128)
        {
            binding.internalNote = static_cast<std::uint8_t> (pitch);
            binding.internal = true;
            ++internalCounts[index][static_cast<std::size_t> (pitch)];
            synth.noteOn (musician, pitch, velocity);
        }
        int externalPitch = pitch + route.octave * 12;
        // Match SMF export: fold into the requested tessitura by octaves, so
        // routing never changes a chord tone merely to satisfy its note range.
        for (int i = 0; i < 32 && externalPitch < route.minNote; ++i) externalPitch += 12;
        for (int i = 0; i < 32 && externalPitch > route.maxNote; ++i) externalPitch -= 12;
        const int externalVelocity = juce::jlimit (0, 127, static_cast<int> (std::lround (velocity * route.velocity * 127.0f)));
        if (route.hosted && externalPitch >= 0 && externalPitch <= 127 && externalPitch >= route.minNote
            && externalPitch <= route.maxNote && externalVelocity > 0)
        {
            // Overlapping score/keyboard notes (or octave-folded notes) share
            // one sounding pitch. Pair the first ON with the final OFF, so a
            // third-party synth cannot accumulate unbalanced stacked voices.
            auto& count = hostedCounts[index][static_cast<std::size_t> (externalPitch)];
            if (count > 0 || hosted.addMidi (musician, juce::MidiMessage::noteOn (1, externalPitch,
                    static_cast<juce::uint8> (externalVelocity)), offset))
            {
                binding.hosted = true;
                binding.hostedNote = static_cast<std::uint8_t> (externalPitch);
                ++count;
            }
        }
        if (route.external && externalPitch >= 0 && externalPitch <= 127 && externalPitch >= route.minNote
            && externalPitch <= route.maxNote && externalVelocity > 0
            && emitMidi (0x90 | (route.channel - 1), externalPitch, externalVelocity, offset))
        {
            binding.external = true;
            binding.externalNote = static_cast<std::uint8_t> (externalPitch);
            binding.channel = static_cast<std::uint8_t> (route.channel - 1);
            ++externalCounts[static_cast<std::size_t> (binding.channel)][static_cast<std::size_t> (externalPitch)];
        }
    }

    void endNote (NoteBinding& binding, int offset) noexcept
    {
        if (binding.internal)
        {
            auto& count = internalCounts[static_cast<std::size_t> (binding.musician)][static_cast<std::size_t> (binding.internalNote)];
            if (count > 0 && --count == 0) synth.noteOff (binding.musician, binding.internalNote);
        }
        if (binding.external)
        {
            emitMidi (0x80 | binding.channel, binding.externalNote, 0, offset);
            auto& count = externalCounts[static_cast<std::size_t> (binding.channel)][static_cast<std::size_t> (binding.externalNote)];
            if (count > 0) --count;
        }
        if (binding.hosted)
        {
            auto& count = hostedCounts[static_cast<std::size_t> (binding.musician)][static_cast<std::size_t> (binding.hostedNote)];
            if (count > 0 && --count == 0)
                hosted.addMidi (binding.musician, juce::MidiMessage::noteOff (1, binding.hostedNote), offset);
        }
        binding = {};
    }

    bool addAction (const Action& action) noexcept
    {
        if (actionCount >= maxBlockActions) { actionOverflow = true; return false; }
        auto& destination = actions[static_cast<std::size_t> (actionCount)];
        destination = action;
        destination.order = actionCount++;
        return true;
    }

    void collectInput (const juce::MidiBuffer& midi) noexcept
    {
        for (const auto metadata : midi)
        {
            if (metadata.numBytes < 2 || metadata.data == nullptr) continue;
            const auto status = metadata.data[0] & 0xf0;
            if (metadata.numBytes < 3 && status != 0xc0 && status != 0xd0) continue;
            Action action;
            action.offset = juce::jlimit (0, blockSamples - 1, metadata.samplePosition);
            action.channel = static_cast<std::uint8_t> (metadata.data[0] & 0x0f);
            action.note = static_cast<std::uint8_t> (metadata.data[1] & 0x7f);
            action.musician = static_cast<std::uint8_t> (juce::jlimit (0, 5, readInt (selectedRef)));
            if (status == 0x90 && metadata.data[2] > 0)
            {
                action.kind = ActionKind::inputOn;
                action.velocity = static_cast<float> (metadata.data[2] & 0x7f) / 127.0f;
            }
            else if (status == 0x80 || status == 0x90) action.kind = ActionKind::inputOff;
            else if (status == 0xb0 && (metadata.data[1] == 120 || metadata.data[1] == 123)) action.kind = ActionKind::panic;
            else if (status == 0xb0 || status == 0xe0 || status == 0xa0 || status == 0xc0 || status == 0xd0)
            {
                action.kind = ActionKind::inputMidi;
                action.status = static_cast<std::uint8_t> (status);
                action.value = metadata.numBytes >= 3 ? static_cast<std::uint8_t> (metadata.data[2] & 0x7f) : 0;
                action.bytes = static_cast<std::uint8_t> (status == 0xc0 || status == 0xd0 ? 2 : 3);
            }
            else continue;
            if (! addAction (action)) break;
        }
    }

    void collectScore (double ppq, double beatsPerSample) noexcept
    {
        if (currentScore == nullptr || currentScore->events.empty()) return;
        const auto& score = *currentScore;
        const double end = ppq + static_cast<double> (blockSamples) * beatsPerSample;
        const auto firstCycle = static_cast<std::int64_t> (std::floor (ppq / score.totalBeats)) - 1;
        const auto lastCycle = static_cast<std::int64_t> (std::floor (end / score.totalBeats));
        // A pathological host block cannot turn processing into an unbounded loop.
        if (lastCycle - firstCycle > 256) { actionOverflow = true; return; }
        for (auto cycle = firstCycle; cycle <= lastCycle; ++cycle)
        {
            const double base = static_cast<double> (cycle) * score.totalBeats;
            auto it = std::lower_bound (score.events.begin(), score.events.end(), ppq - base - 1.0e-9,
                                      [] (const arrangia_native::ScoreEvent& event, double beat) { return event.beat < beat; });
            for (; it != score.events.end(); ++it)
            {
                const double position = base + it->beat;
                if (position >= end - 1.0e-9) break;
                if (position < ppq - 1.0e-9) continue;
                Action action;
                action.offset = juce::jlimit (0, blockSamples - 1, static_cast<int> (std::floor ((position - ppq) / beatsPerSample + 1.0e-7)));
                action.identity = it->noteId; action.musician = it->musician; action.note = it->note;
                action.velocity = it->velocity; action.kind = it->on ? ActionKind::scoreOn : ActionKind::scoreOff;
                if (! addAction (action)) return;
            }
        }
        const auto firstBar = static_cast<std::int64_t> (std::floor (ppq / score.beatsPerBar)) + 1;
        const auto lastBar = static_cast<std::int64_t> (std::floor ((end - 1.0e-9) / score.beatsPerBar));
        if (lastBar - firstBar > 8192) { actionOverflow = true; return; }
        for (auto bar = firstBar; bar <= lastBar; ++bar)
        {
            Action action;
            action.kind = ActionKind::section;
            action.offset = juce::jlimit (0, blockSamples - 1, static_cast<int> (std::floor ((static_cast<double> (bar) * score.beatsPerBar - ppq) / beatsPerSample + 1.0e-7)));
            action.identity = static_cast<int> ((bar % score.numBars + score.numBars) % score.numBars);
            if (! addAction (action)) return;
        }
    }

    void setSection (int barIndex, int offset) noexcept
    {
        if (currentScore == nullptr) return;
        const auto& mask = currentScore->masks[static_cast<std::size_t> (barIndex)];
        if (mask != currentMask)
        {
            panic (offset);
            currentMask = mask;
            updateSynthParameters();
        }
    }

    void execute (const Action& action) noexcept
    {
        switch (action.kind)
        {
            case ActionKind::scoreOff: endNote (scoreBindings[static_cast<std::size_t> (action.identity)], action.offset); break;
            case ActionKind::scoreOn: startNote (scoreBindings[static_cast<std::size_t> (action.identity)], action.musician, action.note, action.velocity, action.offset); break;
            case ActionKind::inputOff: endNote (inputBindings[static_cast<std::size_t> (action.channel)][static_cast<std::size_t> (action.note)], action.offset); break;
            case ActionKind::inputOn: startNote (inputBindings[static_cast<std::size_t> (action.channel)][static_cast<std::size_t> (action.note)], action.musician, action.note, action.velocity, action.offset); break;
            case ActionKind::panic: panic (action.offset); break;
            case ActionKind::section: setSection (action.identity, action.offset); break;
            case ActionKind::inputMidi:
            {
                const auto index = static_cast<std::size_t> (action.musician);
                const auto& route = routing[index];
                const bool selectedReceives = route.allowed && route.hosted && currentMask[index];
                const juce::uint8 bytes[3] { action.status, action.note, action.value };
                const juce::MidiMessage message (bytes, action.bytes);
                const int pedal = action.status != 0xb0 ? -1
                    : action.note == 64 ? 0 : action.note == 66 ? 1 : action.note == 69 ? 2 : -1;
                if (pedal >= 0)
                {
                    auto& recipients = pedalRecipients[static_cast<std::size_t> (action.channel)][static_cast<std::size_t> (pedal)];
                    if (action.value < 64)
                    {
                        // The musician selected now may differ from the one
                        // that received sustain/sostenuto/hold earlier.
                        const auto releaseMask = static_cast<unsigned> (recipients)
                            | (selectedReceives ? 1u << action.musician : 0u);
                        for (int slot = 0; slot < 6; ++slot)
                            if ((releaseMask & (1u << slot)) != 0)
                                hosted.addMidi (slot, message, action.offset);
                        recipients = 0;
                    }
                    else if (selectedReceives && hosted.addMidi (action.musician, message, action.offset))
                        recipients = static_cast<std::uint8_t> (recipients | (1u << action.musician));
                }
                else if (selectedReceives)
                    hosted.addMidi (action.musician, message, action.offset);
                break;
            }
        }
    }

    void process (juce::AudioBuffer<float>& audio, juce::MidiBuffer& midi)
    {
        juce::ScopedNoDenormals noDenormals;
        blockSamples = audio.getNumSamples();
        audio.clear();
        if (! prepared || blockSamples <= 0 || audio.getNumChannels() < 2) { midi.clear(); return; }
        beginMidi();
        flushMidiPanic (0);
        bool scoreChanged = false;
        if (pendingScore.load (std::memory_order_acquire) != nullptr && retiredScores.canPush())
        {
            if (auto* next = pendingScore.exchange (nullptr, std::memory_order_acq_rel))
            {
                auto* old = currentScore; currentScore = next;
                if (old != nullptr) retiredScores.push (old);
                scoreChanged = true;
            }
        }
        const bool globalParameterReset = readParameters();
        double bpm = readValue (bpmRef), ppq = expectedValid ? expectedPpq : 0.0;
        bool playing = false, hostPpq = false;
        juce::AudioPlayHead::PositionInfo hostedPosition;
        if (standalone)
        {
            playing = previewPlaying.load (std::memory_order_acquire);
            if (previewRestart.exchange (false, std::memory_order_acq_rel)) previewPpq = 0.0;
            ppq = previewPpq;
        }
        else if (auto* playHead = owner.getPlayHead())
        {
            if (const auto position = playHead->getPosition())
            {
                hostedPosition = *position;
                playing = position->getIsPlaying();
                if (const auto tempo = position->getBpm())
                    if (std::isfinite (*tempo) && *tempo >= 1.0 && *tempo <= 1000.0) bpm = *tempo;
                if (const auto beat = position->getPpqPosition())
                    if (std::isfinite (*beat) && std::abs (*beat) < 1.0e12) { ppq = *beat; hostPpq = true; }
            }
        }
        hostedPosition.setBpm (bpm);
        hostedPosition.setPpqPosition (ppq);
        hostedPosition.setIsPlaying (playing);
        if (standalone)
        {
            const auto time = ppq * 60.0 / bpm;
            hostedPosition.setTimeInSeconds (time);
            hostedPosition.setTimeInSamples (static_cast<juce::int64> (std::llround (time * sampleRate)));
            const auto beats = currentScore != nullptr ? currentScore->beatsPerBar : 4.0;
            hostedPosition.setTimeSignature (juce::AudioPlayHead::TimeSignature { currentScore != nullptr ? currentScore->numerator : 4,
                                               currentScore != nullptr ? currentScore->denominator : 4 });
            hostedPosition.setPpqPositionOfLastBarStart (std::floor (ppq / beats) * beats);
        }
        hosted.beginBlock (blockSamples, hostedPosition);
        const double beatsPerSample = bpm / (60.0 * sampleRate);
        const bool seek = playing && previousPlaying && expectedValid && hostPpq
                          && std::abs (ppq - expectedPpq) > std::max (0.002, 4.0 * beatsPerSample);
        const bool requested = panicRequested.exchange (false, std::memory_order_acq_rel);
        if (scoreChanged || globalParameterReset || requested || playing != previousPlaying || seek) panic (0);
        else releaseChangedRouting (0);
        if (playing && currentScore != nullptr)
        {
            const auto phase = positiveModulo (ppq, currentScore->totalBeats);
            setSection (juce::jlimit (0, currentScore->numBars - 1, static_cast<int> (phase / currentScore->beatsPerBar)), 0);
        }
        else currentMask.fill (true); // A stopped host can still audition the selected musician from MIDI input.
        updateSynthParameters();
        actionCount = 0; actionOverflow = false;
        collectInput (midi);
        if (playing) collectScore (ppq, beatsPerSample);
        if (actionOverflow)
        {
            panic (0);
            pendingMidiPanic = true;
            actionCount = 0;
            scheduleOverflows.fetch_add (1, std::memory_order_relaxed);
        }
        std::sort (actions.begin(), actions.begin() + actionCount, [] (const Action& a, const Action& b)
        {
            if (a.offset != b.offset) return a.offset < b.offset;
            const auto priority = [] (ActionKind kind)
            { return kind == ActionKind::scoreOff ? 0 : (kind == ActionKind::section ? 1 : (kind == ActionKind::scoreOn ? 2 : 3)); };
            if (priority (a.kind) != priority (b.kind)) return priority (a.kind) < priority (b.kind);
            // Preserve incoming keyboard note-on/off order at identical offsets.
            return a.order < b.order;
        });
        auto* left = audio.getWritePointer (0); auto* right = audio.getWritePointer (1);
        float peakLeft = 0.0f, peakRight = 0.0f;
        double energyLeft = 0.0, energyRight = 0.0;
        bool clipped = false;
        std::array<float, 6> activity {};
        auto renderSegment = [&] (int start, int count)
        {
            if (count <= 0) return;
            hosted.renderSegment (start, count);
            std::array<const float*, 6> externalLeft {}, externalRight {};
            for (int slot = 0; slot < 6; ++slot)
            {
                if (! routing[static_cast<std::size_t> (slot)].hosted) continue;
                externalLeft[static_cast<std::size_t> (slot)] = hosted.getReadPointer (slot, 0, start);
                externalRight[static_cast<std::size_t> (slot)] = hosted.getReadPointer (slot, 1, start);
            }
            synth.renderWithExternal (left + start, right + start, count, externalLeft, externalRight);
            const auto diagnostics = synth.diagnostics();
            peakLeft = std::max (peakLeft, diagnostics.peakLeft); peakRight = std::max (peakRight, diagnostics.peakRight);
            energyLeft += static_cast<double> (diagnostics.rmsLeft) * diagnostics.rmsLeft * count;
            energyRight += static_cast<double> (diagnostics.rmsRight) * diagnostics.rmsRight * count;
            clipped = clipped || diagnostics.clipped;
            for (std::size_t i = 0; i < activity.size(); ++i) activity[i] = std::max (activity[i], diagnostics.activity[i]);
        };
        int cursor = 0;
        for (int i = 0; i < actionCount; ++i)
        {
            const auto& action = actions[static_cast<std::size_t> (i)];
            renderSegment (cursor, action.offset - cursor);
            cursor = action.offset;
            execute (action);
        }
        renderSegment (cursor, blockSamples - cursor);
        finishMidi (midi);
        previousPlaying = playing;
        expectedValid = playing;
        expectedPpq = playing ? ppq + static_cast<double> (blockSamples) * beatsPerSample : ppq;
        if (standalone && playing) previewPpq = expectedPpq;
        telePlaying.store (playing, std::memory_order_relaxed); teleBpm.store (bpm, std::memory_order_relaxed);
        teleLeft.store (peakLeft, std::memory_order_relaxed); teleRight.store (peakRight, std::memory_order_relaxed);
        teleRmsLeft.store (static_cast<float> (std::sqrt (energyLeft / blockSamples)), std::memory_order_relaxed);
        teleRmsRight.store (static_cast<float> (std::sqrt (energyRight / blockSamples)), std::memory_order_relaxed);
        teleClip.store (clipped, std::memory_order_relaxed); teleVoices.store (synth.diagnostics().activeVoices, std::memory_order_relaxed);
        for (std::size_t i = 0; i < activity.size(); ++i) teleActivity[i].store (activity[i], std::memory_order_relaxed);
        if (currentScore != nullptr)
        {
            const double phase = positiveModulo (ppq, currentScore->totalBeats);
            teleBar.store (static_cast<int> (phase / currentScore->beatsPerBar), std::memory_order_relaxed);
            teleStep.store (juce::jlimit (0, 15, static_cast<int> (positiveModulo (phase, currentScore->beatsPerBar) * 16.0 / currentScore->beatsPerBar)), std::memory_order_relaxed);
        }
    }

    ArrangiaAudioProcessor& owner;
    const bool standalone;
    mutable juce::CriticalSection sessionLock;
    juce::CriticalSection hostStateLock;
    juce::MemoryBlock lastCompleteHostState;
    juce::var session, scoreJson;
    std::atomic<arrangia_native::NativeScore*> pendingScore { nullptr };
    arrangia_native::NativeScore* currentScore = nullptr;
    SpscQueue<arrangia_native::NativeScore*, 129> retiredScores;
    std::array<juce::MidiBuffer, midiPoolSize> midiPool;
    SpscQueue<int, midiPoolSize + 1> readyMidi, returnedMidi;
    std::atomic<bool> maintenanceExit { false };
    std::thread maintenance;
    int midiSlot = -1, midiMessages = 0, blockSamples = 0;
    juce::MidiBuffer* outputMidi = nullptr;
    bool pendingMidiPanic = false, blockMidiOverflow = false;
    std::atomic<std::uint64_t> midiOverflows { 0 }, scheduleOverflows { 0 };
    std::array<MusicianRefs, 6> musicianRefs {};
    std::atomic<float>* bpmRef = nullptr; std::atomic<float>* selectedRef = nullptr;
    std::atomic<float>* bandRef = nullptr; std::atomic<float>* sendRef = nullptr; std::atomic<float>* transposeRef = nullptr;
    std::atomic<float>* volumeRef = nullptr; std::atomic<float>* trimRef = nullptr; std::atomic<float>* widthRef = nullptr;
    std::atomic<float>* masterToneRef = nullptr; std::atomic<float>* compressionRef = nullptr;
    std::atomic<float>* saturationRef = nullptr; std::atomic<float>* limiterRef = nullptr;
    std::atomic<float>* reverbRef = nullptr; std::atomic<float>* delayRef = nullptr; std::atomic<float>* delayTimeRef = nullptr;
    std::atomic<float>* feedbackRef = nullptr; std::atomic<float>* chorusRef = nullptr;
    arrangia::Synth synth;
    arrangia::HostedInstrumentRack hosted;
    arrangia::SynthParameters synthParameters;
    std::array<Routing, 6> routing {};
    std::array<std::uint8_t, 6> routingReleases {};
    bool routingValid = false, prepared = false;
    int transpose = 0;
    double sampleRate = 44100.0, previewPpq = 0.0, expectedPpq = 0.0;
    bool expectedValid = false, previousPlaying = false;
    std::atomic<bool> previewPlaying { false }, previewRestart { false }, panicRequested { false };
    std::array<bool, 6> currentMask {{ true, true, true, true, true, true }};
    std::array<NoteBinding, arrangia_native::maxScoreNotes> scoreBindings {};
    std::array<std::array<NoteBinding, 128>, 16> inputBindings {};
    std::array<std::array<std::uint16_t, 128>, 6> internalCounts {};
    std::array<std::array<std::uint16_t, 128>, 6> hostedCounts {};
    std::array<std::array<std::uint8_t, 3>, 16> pedalRecipients {};
    std::array<std::array<std::uint16_t, 128>, 16> externalCounts {};
    std::array<Action, maxBlockActions> actions {};
    int actionCount = 0;
    bool actionOverflow = false;
    std::atomic<bool> telePlaying { false }, teleClip { false };
    std::atomic<double> teleBpm { 116.0 };
    std::atomic<int> teleBar { 0 }, teleStep { 0 }, teleVoices { 0 };
    std::atomic<float> teleLeft { 0.0f }, teleRight { 0.0f }, teleRmsLeft { 0.0f }, teleRmsRight { 0.0f };
    std::array<std::atomic<float>, 6> teleActivity {};
};

ArrangiaAudioProcessor::ArrangiaAudioProcessor()
    : AudioProcessor (BusesProperties().withOutput ("Stereo output", juce::AudioChannelSet::stereo(), true)),
      parameters (*this, nullptr, "ARRANGIA_PARAMETERS", arrangia_native::createParameterLayout()),
      impl (std::make_unique<Impl> (*this))
{
    for (const auto& definition : arrangia_native::parameterDefinitions()) parameters.addParameterListener (definition.path, this);
    juce::MemoryBlock initialSnapshot;
    getStateInformation (initialSnapshot);
}

ArrangiaAudioProcessor::~ArrangiaAudioProcessor()
{
    for (const auto& definition : arrangia_native::parameterDefinitions()) parameters.removeParameterListener (definition.path, this);
    impl.reset();
}

void ArrangiaAudioProcessor::parameterChanged (const juce::String&, float)
{ stateRevision.fetch_add (1, std::memory_order_relaxed); }

void ArrangiaAudioProcessor::prepareToPlay (double rate, int blockSize) { impl->prepare (rate, blockSize); }
void ArrangiaAudioProcessor::releaseResources() { impl->release(); }
void ArrangiaAudioProcessor::reset() { impl->panicRequested.store (true, std::memory_order_release); }
bool ArrangiaAudioProcessor::isBusesLayoutSupported (const BusesLayout& layout) const
{ return layout.getMainOutputChannelSet() == juce::AudioChannelSet::stereo() && layout.getMainInputChannelSet().isDisabled(); }
void ArrangiaAudioProcessor::processBlock (juce::AudioBuffer<float>& audio, juce::MidiBuffer& midi) { impl->process (audio, midi); }
juce::AudioProcessorEditor* ArrangiaAudioProcessor::createEditor() { return new ArrangiaAudioProcessorEditor (*this); }
void ArrangiaAudioProcessor::handleUICommand (const juce::var& command) { impl->handle (command); }
juce::var ArrangiaAudioProcessor::getSessionForUI() const { return impl->sessionForUI(); }
std::uint64_t ArrangiaAudioProcessor::getStateRevision() const noexcept { return stateRevision.load (std::memory_order_relaxed); }
bool ArrangiaAudioProcessor::isStandalone() const noexcept { return juce::JUCEApplicationBase::isStandaloneApp(); }
bool ArrangiaAudioProcessor::isPreviewPlaying() const noexcept { return impl->previewPlaying.load (std::memory_order_acquire); }
arrangia::HostedInstrumentRack& ArrangiaAudioProcessor::hostedInstruments() noexcept { return impl->hosted; }
const arrangia::HostedInstrumentRack& ArrangiaAudioProcessor::hostedInstruments() const noexcept { return impl->hosted; }

void ArrangiaAudioProcessor::activateLocalMusician (int musician)
{
    if (musician < 0 || musician >= arrangia_native::musicianCount) return;
    const auto path = "musicians." + juce::String (arrangia_native::musicianIds[static_cast<std::size_t> (musician)]) + ".source";
    if (auto* parameter = parameters.getParameter (path))
    {
        parameter->beginChangeGesture();
        parameter->setValueNotifyingHost (parameter->convertTo0to1 (0.0f));
        parameter->endChangeGesture();
    }
}

void ArrangiaAudioProcessor::setPreviewPlaying (bool playing)
{
    if (playing && ! impl->standalone) return;
    const bool old = impl->previewPlaying.exchange (playing, std::memory_order_acq_rel);
    if (playing && ! old) impl->previewRestart.store (true, std::memory_order_release);
    if (old != playing || ! playing) impl->panicRequested.store (true, std::memory_order_release);
    stateRevision.fetch_add (1, std::memory_order_relaxed);
}

juce::var ArrangiaAudioProcessor::getTelemetryForUI() const
{
    auto* telemetry = new juce::DynamicObject();
    telemetry->setProperty ("playing", impl->telePlaying.load (std::memory_order_relaxed));
    telemetry->setProperty ("bpm", impl->teleBpm.load (std::memory_order_relaxed));
    telemetry->setProperty ("barIndex", impl->teleBar.load (std::memory_order_relaxed));
    telemetry->setProperty ("step", impl->teleStep.load (std::memory_order_relaxed));
    telemetry->setProperty ("left", impl->teleLeft.load (std::memory_order_relaxed));
    telemetry->setProperty ("right", impl->teleRight.load (std::memory_order_relaxed));
    telemetry->setProperty ("rmsLeft", impl->teleRmsLeft.load (std::memory_order_relaxed));
    telemetry->setProperty ("rmsRight", impl->teleRmsRight.load (std::memory_order_relaxed));
    telemetry->setProperty ("clip", impl->teleClip.load (std::memory_order_relaxed));
    telemetry->setProperty ("activeVoiceCount", impl->teleVoices.load (std::memory_order_relaxed));
    telemetry->setProperty ("midiOverflowCount", static_cast<juce::int64> (impl->midiOverflows.load (std::memory_order_relaxed)));
    telemetry->setProperty ("schedulerOverflowCount", static_cast<juce::int64> (impl->scheduleOverflows.load (std::memory_order_relaxed)));
    auto* activity = new juce::DynamicObject();
    for (std::size_t i = 0; i < arrangia_native::musicianIds.size(); ++i)
        activity->setProperty (arrangia_native::musicianIds[i], impl->teleActivity[i].load (std::memory_order_relaxed));
    telemetry->setProperty ("activity", juce::var (activity));
    return juce::var (telemetry);
}

void ArrangiaAudioProcessor::getStateInformation (juce::MemoryBlock& destination)
{
    // Transfer the entire transaction before hostStateLock: an editor/timer
    // must not wait on a lock held by a worker waiting for the message thread.
    try
    {
        arrangia::captureOnMessageThread ([&]
        {
            const juce::ScopedLock saveLock (impl->hostStateLock);
            const auto hostedState = impl->hosted.getStateForHost();
            if (hostedState.hasProperty ("complete") && ! static_cast<bool> (hostedState["complete"]))
            {
                // AudioProcessor's void state API cannot report a save failure to the
                // DAW. Do not write a partial rack or silently discard its instruments.
                destination = impl->lastCompleteHostState;
                juce::Logger::writeToLog ("ARRANGIA: hosted instrument state could not be saved; the last complete snapshot is retained. "
                                          + hostedState["error"].toString());
                return;
            }
            auto tree = parameters.copyState();
            auto* envelope = new juce::DynamicObject();
            envelope->setProperty ("version", 1);
            {
                const juce::ScopedLock lock (impl->sessionLock);
                envelope->setProperty ("state", impl->sessionWithParameters());
                envelope->setProperty ("score", impl->scoreJson.clone());
            }
            tree.setProperty ("arrangiaSession", juce::JSON::toString (juce::var (envelope), true), nullptr);
            tree.setProperty ("arrangiaHostedInstruments", juce::JSON::toString (hostedState, true), nullptr);
            if (auto xml = tree.createXml()) copyXmlToBinary (*xml, destination);
            impl->lastCompleteHostState = destination;
        });
    }
    catch (const std::exception& error)
    {
        const juce::ScopedLock saveLock (impl->hostStateLock);
        destination = impl->lastCompleteHostState;
        juce::Logger::writeToLog ("ARRANGIA: project state capture failed; the last complete snapshot is retained. "
                                  + juce::String::fromUTF8 (error.what()));
    }
    catch (...)
    {
        const juce::ScopedLock saveLock (impl->hostStateLock);
        destination = impl->lastCompleteHostState;
        juce::Logger::writeToLog ("ARRANGIA: project state capture failed with an unknown exception; "
                                  "the last complete snapshot is retained.");
    }
}

void ArrangiaAudioProcessor::setStateInformation (const void* data, int bytes)
{
    // Six hosted instruments may have substantial state. Arrangement JSON keeps
    // its original 8 MB bound; binary plug-in state never crosses the WebView.
    constexpr int maximumHostStateBytes = 320 * 1024 * 1024;
    if (data == nullptr || bytes <= 0 || bytes > maximumHostStateBytes) return;
    const auto xml = getXmlFromBinary (data, bytes);
    if (xml == nullptr) return;
    const auto tree = juce::ValueTree::fromXml (*xml);
    if (! tree.isValid() || tree.getType() != parameters.state.getType()) return;
    const auto envelope = juce::JSON::parse (tree.getProperty ("arrangiaSession").toString());
    juce::String error;
    juce::var state;
    if (! arrangia_native::validateSession (envelope["state"], state, error)) return;
    auto scoreJson = envelope["score"].clone();
    if (scoreJson.isObject() && ! scoreJson.hasProperty ("timeSignature"))
    {
        // A 0.3.1 session already records the displayed meter even though its
        // score only records quarter-note length: preserve 6/8 versus 3/4.
        const auto parts = juce::StringArray::fromTokens (state["meter"].toString(), "/", "");
        if (parts.size() == 2 && parts[0].isNotEmpty() && parts[1].isNotEmpty()
            && parts[0].containsOnly ("0123456789") && parts[1].containsOnly ("0123456789"))
        {
            const int numerator = parts[0].getIntValue(), denominator = parts[1].getIntValue();
            if (numerator > 0 && numerator <= 64 && (denominator == 2 || denominator == 4 || denominator == 8 || denominator == 16)
                && std::abs (numerator * 4.0 / denominator - static_cast<double> (scoreJson["beatsPerBar"])) < 0.000001)
            {
                auto* signature = new juce::DynamicObject();
                signature->setProperty ("numerator", numerator);
                signature->setProperty ("denominator", denominator);
                scoreJson.getDynamicObject()->setProperty ("timeSignature", juce::var (signature));
            }
        }
    }
    auto score = arrangia_native::compileScore (scoreJson, error);
    if (! score || score->numBars != state["bars"].size()) return;
    auto hostedState = juce::JSON::parse (tree.getProperty ("arrangiaHostedInstruments").toString());
    if (! tree.hasProperty ("arrangiaHostedInstruments"))
    {
        // Projects saved before instrument hosting must also clear any rack
        // already loaded in this processor, restoring their internal sounds.
        auto* emptyRack = new juce::DynamicObject();
        emptyRack->setProperty ("version", 1);
        emptyRack->setProperty ("slots", juce::var (juce::Array<juce::var>()));
        hostedState = juce::var (emptyRack);
    }
    // A concurrent DAW save must see one complete session. Rack validation
    // precedes all parameter/score changes and synchronously reserves slots.
    const juce::ScopedLock saveLock (impl->hostStateLock);
    if (! impl->hosted.restoreStateFromHost (hostedState)) return;
    {
        const juce::ScopedLock lock (impl->sessionLock);
        parameters.replaceState (tree);
        // The full canonical snapshot also protects against missing/obsolete APVTS children.
        impl->applyParameters (state, {});
        impl->session = std::move (state);
        impl->scoreJson = std::move (scoreJson);
        impl->publish (std::move (score));
    }
    impl->lastCompleteHostState.replaceAll (data, static_cast<std::size_t> (bytes));
    impl->panicRequested.store (true, std::memory_order_release);
    stateRevision.fetch_add (1, std::memory_order_relaxed);
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new ArrangiaAudioProcessor(); }

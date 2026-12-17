#include "HostedInstrumentRack.h"
#include "MessageThreadCapture.h"

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <deque>
#include <set>
#include <vector>

namespace arrangia
{
namespace
{
constexpr std::array<const char*, 6> musicianIds { "drums", "bass", "piano", "guitar", "organ", "lead" };
constexpr int midiEventCapacity = 8192;
constexpr int midiStorageBytes = midiEventCapacity * 16 + 4096;
constexpr int stateTextLimit = ((HostedInstrumentRack::maximumStateBytesPerSlot + 2) / 3) * 4 + 128;
constexpr int delayCapacity = HostedInstrumentRack::maximumLatencySamples + 1;
constexpr int maximumHostedChannels = 128;
constexpr int maximumCatalogueEntries = 4096;
constexpr int maximumDiagnostics = 512;
constexpr juce::int64 maximumCatalogueBytes = 8 * 1024 * 1024;

juce::String processArchitecture()
{
   #if defined (__aarch64__) || defined (_M_ARM64)
    return "arm64";
   #elif defined (__x86_64__) || defined (_M_X64)
    return "x86_64";
   #elif defined (__i386__) || defined (_M_IX86)
    return "x86";
   #else
    return juce::SystemStats::getCpuVendor();
   #endif
}

juce::File defaultCatalogueFile()
{
    const auto custom = juce::SystemStats::getEnvironmentVariable ("ARRANGIA_SETTINGS_DIRECTORY", {});
    const auto directory = juce::File::isAbsolutePath (custom) ? juce::File (custom)
        : juce::File::getSpecialLocation (juce::File::userApplicationDataDirectory)
            .getChildFile ("Liberty Music Software/ARRANGIA");
    return directory.getChildFile ("PluginCatalog-" + processArchitecture() + ".json");
}

juce::var object() { return juce::var (new juce::DynamicObject()); }
void put (juce::var& value, const juce::Identifier& key, const juce::var& data)
{
    value.getDynamicObject()->setProperty (key, data);
}
bool validSlot (int slot) noexcept { return slot >= 0 && slot < HostedInstrumentRack::slotCount; }
bool messageThread() noexcept
{
    const auto* manager = juce::MessageManager::getInstanceWithoutCreating();
    return manager != nullptr && manager->isThisTheMessageThread();
}
bool supportedFormat (const juce::String& name)
{
    return name == "VST3"
       #if JUCE_MAC
        || name == "AudioUnit"
       #endif
        ;
}
bool selfIdentifier (const juce::String& identifier)
{
    if (identifier.endsWithIgnoreCase ("aumu,Arng,Lbms"))
        return true;
    return juce::File::isAbsolutePath (identifier)
        && juce::File (identifier).getFileNameWithoutExtension().equalsIgnoreCase ("ARRANGIA");
}
bool selfDescription (const juce::PluginDescription& description)
{
    return description.name.trim().equalsIgnoreCase ("ARRANGIA")
        || description.descriptiveName.trim().equalsIgnoreCase ("ARRANGIA")
        || selfIdentifier (description.fileOrIdentifier);
}

// Every field is atomic because a plug-in editor may also query its playhead.
// Updates happen before each segment; audio never takes a playhead mutex.
class RackPlayHead final : public juce::AudioPlayHead
{
public:
    void update (const PositionInfo& base, int offset, double sampleRate) noexcept
    {
        const auto tempo = base.getBpm().orFallback (120.0);
        const auto advancing = base.getIsPlaying();
        const auto elapsedSamples = advancing ? offset : 0;
        const auto seconds = static_cast<double> (elapsedSamples) / sampleRate;
        bpm.store (std::isfinite (tempo) && tempo > 0.0 ? tempo : 120.0);
        samples.store (base.getTimeInSamples().orFallback (0) + elapsedSamples);
        time.store (base.getTimeInSeconds().orFallback (0.0) + seconds);
        const auto position = base.getPpqPosition().orFallback (0.0) + seconds * bpm.load() / 60.0;
        ppq.store (position);
        const auto signature = base.getTimeSignature().orFallback (TimeSignature { 4, 4 });
        numerator.store (juce::jmax (1, signature.numerator));
        denominator.store (juce::jmax (1, signature.denominator));
        const double beatsPerBar = 4.0 * numerator.load() / denominator.load();
        const auto origin = base.getPpqPositionOfLastBarStart().orFallback (0.0);
        lastBar.store (origin + std::floor ((position - origin) / beatsPerBar) * beatsPerBar);
        playing.store (advancing);
        recording.store (base.getIsRecording());
        looping.store (base.getIsLooping());
        if (const auto points = base.getLoopPoints())
        {
            loopStart.store (points->ppqStart);
            loopEnd.store (points->ppqEnd);
            hasLoop.store (true);
        }
        else
        {
            hasLoop.store (false);
        }
    }

    juce::Optional<PositionInfo> getPosition() const override
    {
        PositionInfo result;
        result.setBpm (bpm.load());
        result.setTimeInSamples (samples.load());
        result.setTimeInSeconds (time.load());
        result.setPpqPosition (ppq.load());
        result.setPpqPositionOfLastBarStart (lastBar.load());
        result.setTimeSignature (TimeSignature { numerator.load(), denominator.load() });
        result.setIsPlaying (playing.load());
        result.setIsRecording (recording.load());
        result.setIsLooping (looping.load());
        if (hasLoop.load())
            result.setLoopPoints (LoopPoints { loopStart.load(), loopEnd.load() });
        return result;
    }

private:
    std::atomic<double> bpm { 120.0 }, time { 0.0 }, ppq { 0.0 }, lastBar { 0.0 }, loopStart { 0.0 }, loopEnd { 0.0 };
    std::atomic<juce::int64> samples { 0 };
    std::atomic<int> numerator { 4 }, denominator { 4 };
    std::atomic<bool> playing { false }, recording { false }, looping { false }, hasLoop { false };
};

class InstrumentWindow final : public juce::DocumentWindow
{
public:
    InstrumentWindow (juce::AudioPluginInstance& owner, juce::AudioProcessorEditor* editor,
                      std::function<void()> onClose)
        : DocumentWindow (owner.getName(), juce::Colour (0xff202226), DocumentWindow::closeButton),
          processor (owner), close (std::move (onClose))
    {
        setUsingNativeTitleBar (true);
        setContentOwned (editor, true);
        setResizable (editor->isResizable(), false);
        centreWithSize (juce::jmax (320, editor->getWidth()), juce::jmax (200, editor->getHeight()));
        setVisible (true);
        toFront (true);
    }

    ~InstrumentWindow() override
    {
        if (auto* editor = dynamic_cast<juce::AudioProcessorEditor*> (getContentComponent()))
            processor.editorBeingDeleted (editor);
        clearContentComponent();
    }

    void closeButtonPressed() override { if (close) close(); }

private:
    juce::AudioPluginInstance& processor;
    std::function<void()> close;
};
} // namespace

struct HostedInstrumentRack::Impl final : juce::Timer, std::enable_shared_from_this<Impl>
{
    struct MidiEvent
    {
        int offset = 0;
        int length = 0;
        std::array<juce::uint8, 3> bytes {};
    };

    struct Slot final : juce::AudioProcessorListener
    {
        explicit Slot (Impl& rack) : owner (rack) {}
        void audioProcessorParameterChanged (juce::AudioProcessor*, int, float) override
        {
            owner.dirtyRequested.store (true, std::memory_order_relaxed);
            owner.revision.fetch_add (1, std::memory_order_relaxed);
        }
        void audioProcessorChanged (juce::AudioProcessor* processor, const ChangeDetails& details) override
        {
            if (details.latencyChanged)
                latency.store (juce::jmax (0, processor->getLatencySamples()), std::memory_order_relaxed);
            if (details.nonParameterStateChanged || details.programChanged || details.parameterInfoChanged)
                owner.dirtyRequested.store (true, std::memory_order_relaxed);
            owner.revision.fetch_add (1, std::memory_order_relaxed);
        }

        Impl& owner;
        mutable juce::CriticalSection lock;
        std::unique_ptr<juce::AudioPluginInstance> instance;
        std::unique_ptr<InstrumentWindow> window;
        juce::PluginDescription description;
        juce::String descriptionXml, error, errorCode, errorDetail;
        juce::MemoryBlock savedState;
        std::atomic<bool> assigned { false }, ready { false }, loading { false }, bypassed { false };
        std::atomic<bool> panicRequested { true }, delayResetRequested { true }, runtimeError { false }, runtimeLayoutChanged { false };
        std::atomic<int> latency { 0 };
        std::atomic<std::uint64_t> generation { 1 };
        juce::String status { "empty" };
        int processingChannels = 2, outputChannels = 2, mainOutputOffset = 0;
        int totalOutputChannels = 2, inputChannels = 0;
        juce::AudioBuffer<float> processing, processView, output;
        juce::MidiBuffer processMidi;
        std::array<MidiEvent, midiEventCapacity> midi {};
        int midiCount = 0, delayCursor = 0;
        bool overflow = false, silentUntilNoteOn = true;
        std::array<std::vector<float>, 2> delay;
    };

    struct ScanItem { juce::AudioPluginFormat* format = nullptr; juce::String identifier; };
    struct RestoreEntry
    {
        bool assigned = false, bypassed = false;
        juce::PluginDescription description;
        juce::String xml;
        juce::MemoryBlock state;
        std::uint64_t generation = 0;
    };

    explicit Impl (const juce::File& requestedCatalogue)
        : catalogueFile (requestedCatalogue == juce::File() ? defaultCatalogueFile() : requestedCatalogue),
          catalogueLock ("LibertyArrangiaCatalogue-" + juce::String::toHexString (catalogueFile.getFullPathName().hashCode64()))
    {
        juce::addDefaultFormatsToManager (formats);
        for (auto& slot : slots)
            slot = std::make_unique<Slot> (*this);
    }

    ~Impl() override
    {
        stopTimer();
        // The owner schedules shutdown on the message thread before releasing
        // its final reference. No plug-in/editor is retired by renderSegment.
        jassert (std::all_of (slots.begin(), slots.end(), [] (const auto& s) { return s->instance == nullptr && s->window == nullptr; }));
    }

    template <typename Function>
    void post (Function function)
    {
        if (shuttingDown.load())
            return;
        if (messageThread())
        {
            function (*this);
            return;
        }
        const auto weak = weak_from_this();
        if (juce::MessageManager::getInstanceWithoutCreating() == nullptr
            || ! juce::MessageManager::callAsync ([weak, function = std::move (function)]() mutable
            {
                if (auto rack = weak.lock(); rack != nullptr && ! rack->shuttingDown.load())
                    function (*rack);
            }))
            setError ("The native message loop is unavailable.");
    }

    void start() { post ([] (Impl& rack) { rack.restoreCatalogue(); rack.startTimerHz (20); }); }

    void setError (const juce::String& message)
    {
        const juce::ScopedLock guard (metadataLock);
        error = message;
        revision.fetch_add (1);
    }

    void addDiagnostic (const juce::String& code, const juce::String& message,
                        const juce::String& path = {}, const juce::String& format = {},
                        const juce::String& name = {}, const juce::String& detail = {})
    {
        auto entry = object();
        put (entry, "code", code); put (entry, "message", message);
        put (entry, "path", path); put (entry, "format", format);
        put (entry, "name", name); put (entry, "detail", detail.substring (0, 4096));
        const juce::ScopedLock guard (metadataLock);
        if (diagnostics.size() >= maximumDiagnostics) diagnostics.remove (0);
        diagnostics.add (entry);
        catalogueDirty = true;
        revision.fetch_add (1);
    }

    bool mergeCatalogue (const juce::var& data, bool restoreMetadata)
    {
        if (! data.isObject() || static_cast<int> (data["version"]) != 1
            || data["architecture"].toString() != processArchitecture())
            return false;
        auto xml = juce::parseXML (data["knownPlugins"].toString());
        if (xml == nullptr || ! xml->hasTagName ("KNOWNPLUGINS")) return false;
        juce::KnownPluginList cached;
        cached.recreateFromXml (*xml);
        for (const auto& description : cached.getTypes())
            if (description.isInstrument && supportedFormat (description.pluginFormatName)
                && ! selfDescription (description) && known.getNumTypes() < maximumCatalogueEntries)
                known.addType (description);
        if (const auto* paths = data["extraSearchPaths"].getArray())
            for (const auto& path : *paths)
                if (path.isString() && juce::File::isAbsolutePath (path.toString())
                    && path.toString().length() < 8192 && extraSearchPaths.size() < 64)
                    extraSearchPaths.addIfNotAlreadyThere (path.toString());
        if (restoreMetadata)
        {
            const juce::ScopedLock guard (metadataLock);
            if (const auto* entries = data["diagnostics"].getArray())
                for (const auto& entry : *entries)
                    if (entry.isObject() && entry["code"].isString() && entry["message"].isString()
                        && diagnostics.size() < maximumDiagnostics)
                        diagnostics.add (entry);
        }
        return true;
    }

    void restoreCatalogue()
    {
        if (! catalogueFile.existsAsFile()) return;
        const bool valid = catalogueFile.getSize() <= maximumCatalogueBytes
            && mergeCatalogue (juce::JSON::parse (catalogueFile.loadFileAsString()), true);
        {
            const juce::ScopedLock guard (metadataLock);
            catalogueLoaded = valid;
            if (! valid) catalogueError = "The saved instrument catalogue could not be read. Scan installed instruments again.";
        }
        known.sort (juce::KnownPluginList::sortAlphabetically, true);
        revision.fetch_add (1);
    }

    void saveCatalogue()
    {
        if (! catalogueDirty || ! catalogueLock.enter (0)) return;
        struct Unlock { juce::InterProcessLock& lock; ~Unlock() { lock.exit(); } } unlock { catalogueLock };
        // A second ARRANGIA instance may have discovered other instruments.
        // Merge under a nonblocking file lock before the atomic replacement.
        if (catalogueFile.existsAsFile() && catalogueFile.getSize() <= maximumCatalogueBytes)
            mergeCatalogue (juce::JSON::parse (catalogueFile.loadFileAsString()), false);
        auto data = object();
        put (data, "version", 1); put (data, "architecture", processArchitecture());
        put (data, "knownPlugins", known.createXml()->toString());
        juce::Array<juce::var> paths;
        for (const auto& path : extraSearchPaths) paths.add (path);
        put (data, "extraSearchPaths", paths);
        {
            const juce::ScopedLock guard (metadataLock);
            put (data, "diagnostics", diagnostics);
        }
        const auto text = juce::JSON::toString (data, false);
        bool success = text.getNumBytesAsUTF8() <= static_cast<std::size_t> (maximumCatalogueBytes)
            && catalogueFile.getParentDirectory().createDirectory().wasOk();
        if (success)
        {
            juce::TemporaryFile temporary (catalogueFile);
            success = temporary.getFile().replaceWithText (text)
                && temporary.overwriteTargetFileWithTemporary();
        }
        {
            const juce::ScopedLock guard (metadataLock);
            catalogueSaved = success;
            catalogueError = success ? juce::String()
                : "The instrument catalogue could not be saved. Check access to the ARRANGIA settings folder.";
        }
        // A write failure is reported once, and retried after the next explicit
        // catalogue change, never continuously on every audio/UI timer tick.
        catalogueDirty = false;
        revision.fetch_add (1);
    }

    void destroyInstance (Slot& slot)
    {
        // Message thread only; lock is held by the caller. The audio callback
        // uses tryEnter and never waits for this editor/instance destruction.
        slot.window.reset();
        if (slot.instance != nullptr)
        {
            slot.instance->removeListener (&slot);
            try { slot.instance->releaseResources(); }
            catch (...) { setError ("An instrument failed while releasing its audio resources."); }
            slot.instance->setPlayHead (nullptr);
            slot.instance.reset();
        }
    }

    void shutdownOnMessageThread()
    {
        stopTimer();
        ++scanGeneration;
        scanItems.clear();
        activeScanItem.reset(); directoryCursor.reset(); discoveryDirectories.clear();
        scanning.store (false);
        saveCatalogue();
        for (auto& item : slots)
        {
            const juce::ScopedLock guard (item->lock);
            destroyInstance (*item);
        }
    }

    void shutdown()
    {
        shuttingDown.store (true);
        for (auto& slot : slots)
        {
            slot->ready.store (false);
            slot->generation.fetch_add (1);
        }
        {
            const juce::ScopedLock guard (callbackLock);
            latencyChanged = {};
            stateChanged = {};
        }
        if (messageThread())
            shutdownOnMessageThread();
        else if (juce::MessageManager::getInstanceWithoutCreating() != nullptr)
        {
            auto keepAlive = shared_from_this();
            juce::MessageManager::callAsync ([keepAlive] { keepAlive->shutdownOnMessageThread(); });
        }
        else
        {
            // A headless owner with no message loop cannot have opened an editor.
            shutdownOnMessageThread();
        }
    }

    void prepare (double rate, int blockSize)
    {
        prepared.store (false);
        rate = std::isfinite (rate) && rate > 0.0 ? rate : 44100.0;
        blockSize = juce::jlimit (1, 262144, blockSize);
        sampleRate.store (rate);
        capacity.store (blockSize);
        for (auto& item : slots)
        {
            auto& slot = *item;
            const juce::ScopedLock guard (slot.lock);
            slot.processing.setSize (juce::jmax (2, slot.processingChannels), blockSize);
            slot.processView.setDataToReferTo (slot.processing.getArrayOfWritePointers(), slot.processingChannels, blockSize);
            slot.output.setSize (2, blockSize);
            slot.processing.clear();
            slot.output.clear();
            slot.processMidi.ensureSize (midiStorageBytes);
            for (auto& channel : slot.delay)
                channel.assign (delayCapacity, 0.0f);
            slot.delayCursor = 0;
            slot.midiCount = 0;
            slot.panicRequested.store (true);
            if (slot.instance != nullptr)
            {
                try
                {
                    slot.instance->releaseResources();
                    slot.instance->setRateAndBufferSizeDetails (rate, blockSize);
                    slot.instance->prepareToPlay (rate, blockSize);
                    slot.latency.store (juce::jmax (0, slot.instance->getLatencySamples()));
                }
                catch (...)
                {
                    failSlot (slot, "The instrument failed while preparing its audio engine.", false);
                }
            }
        }
        prepared.store (true);
    }

    void release()
    {
        prepared.store (false);
        blockValid = false;
        for (auto& item : slots)
        {
            const juce::ScopedLock guard (item->lock);
            item->panicRequested.store (true);
            if (item->instance != nullptr)
                try { item->instance->releaseResources(); }
                catch (...) { failSlot (*item, "The instrument failed while releasing its audio resources.", false); }
        }
    }

    int maximumLatency() const noexcept
    {
        int result = 0;
        for (const auto& slot : slots)
            if (slot->ready.load (std::memory_order_relaxed) && ! slot->bypassed.load (std::memory_order_relaxed))
            {
                const auto latency = slot->latency.load (std::memory_order_relaxed);
                if (latency <= maximumLatencySamples)
                    result = juce::jmax (result, latency);
            }
        return result;
    }

    void beginBlock (int size, const juce::AudioPlayHead::PositionInfo& position) noexcept
    {
        blockSize = size;
        blockPosition = position;
        blockValid = prepared.load() && size > 0 && size <= capacity.load();
        blockLatency = maximumLatency();
        latencySamples.store (blockLatency);
        for (auto& item : slots)
        {
            item->midiCount = 0;
            item->overflow = false;
            if (blockValid)
                item->output.clear (0, size);
        }
    }

    bool addMidi (int index, const juce::MidiMessage& message, int offset) noexcept
    {
        if (! validSlot (index) || ! blockValid || offset < 0 || offset >= blockSize)
            return false;
        auto& slot = *slots[static_cast<std::size_t> (index)];
        const auto length = message.getRawDataSize();
        if (! slot.assigned.load() || length < 1 || length > 3 || slot.overflow)
            return false;
        if (slot.midiCount >= midiEventCapacity)
        {
            slot.overflow = true;
            slot.midiCount = 0;
            slot.panicRequested.store (true);
            droppedMidiEvents.fetch_add (1, std::memory_order_relaxed);
            return false;
        }
        auto& event = slot.midi[static_cast<std::size_t> (slot.midiCount++)];
        event.offset = offset;
        event.length = length;
        std::copy_n (message.getRawData(), length, event.bytes.begin());
        return true;
    }

    static void sendPanic (juce::MidiBuffer& midi)
    {
        for (int channel = 1; channel <= 16; ++channel)
        {
            midi.addEvent (juce::MidiMessage::controllerEvent (channel, 64, 0), 0);
            midi.addEvent (juce::MidiMessage::allSoundOff (channel), 0);
            midi.addEvent (juce::MidiMessage::allNotesOff (channel), 0);
        }
    }

    void renderSegment (int start, int count) noexcept
    {
        if (! blockValid || start < 0 || count <= 0 || start > blockSize - count)
            return;
        playHead.update (blockPosition, start, sampleRate.load());
        for (auto& item : slots)
        {
            auto& slot = *item;
            if (! slot.ready.load() || slot.bypassed.load())
                continue;
            const juce::ScopedTryLock guard (slot.lock);
            if (! guard.isLocked() || slot.instance == nullptr)
            {
                slot.panicRequested.store (true);
                continue;
            }
            const juce::ScopedTryLock pluginGuard (slot.instance->getCallbackLock());
            if (! pluginGuard.isLocked())
            {
                slot.panicRequested.store (true);
                continue;
            }
            // A vendor editor may change its buses after loading. Never pass
            // fewer channel pointers than the native processor now expects.
            if (slot.instance->getTotalNumOutputChannels() > slot.processingChannels
                || slot.instance->getTotalNumInputChannels() > slot.processingChannels
                || slot.instance->getMainBusNumOutputChannels() != slot.outputChannels)
            {
                slot.runtimeLayoutChanged.store (true);
                slot.ready.store (false);
                slot.generation.fetch_add (1);
                continue;
            }
            slot.processMidi.clear();
            const bool reset = slot.panicRequested.exchange (false);
            if (reset)
            {
                slot.silentUntilNoteOn = true;
                slot.delayResetRequested.store (true);
                sendPanic (slot.processMidi);
            }
            if (slot.delayResetRequested.exchange (false))
            {
                for (auto& channel : slot.delay)
                    std::fill (channel.begin(), channel.end(), 0.0f);
                slot.delayCursor = 0;
            }
            if (! slot.overflow)
                for (int eventIndex = 0; eventIndex < slot.midiCount; ++eventIndex)
                {
                    const auto& event = slot.midi[static_cast<std::size_t> (eventIndex)];
                    if (event.offset < start || event.offset >= start + count)
                        continue;
                    slot.processMidi.addEvent (event.bytes.data(), event.length, event.offset - start);
                    if (event.length == 3 && (event.bytes[0] & 0xf0) == 0x90 && event.bytes[2] != 0)
                        slot.silentUntilNoteOn = false;
                }
            slot.processing.clear (start, count);
            // Reuse the channel-pointer table as well as the sample storage.
            // A temporary AudioBuffer would allocate above 31 channels.
            slot.processView.setDataToReferTo (slot.processing.getArrayOfWritePointers(), slot.processingChannels, start, count);
            try
            {
                if (reset)
                    slot.instance->reset();
                slot.instance->processBlock (slot.processView, slot.processMidi);
                slot.latency.store (juce::jmax (0, slot.instance->getLatencySamples()), std::memory_order_relaxed);
            }
            catch (...)
            {
                slot.runtimeError.store (true);
                slot.ready.store (false);
                slot.generation.fetch_add (1);
                continue;
            }
            const auto ownLatency = slot.latency.load();
            if (ownLatency > maximumLatencySamples || slot.silentUntilNoteOn)
                continue;
            const int delaySamples = juce::jlimit (0, maximumLatencySamples, blockLatency - ownLatency);
            const auto* left = slot.processing.getReadPointer (slot.mainOutputOffset, start);
            const auto* right = slot.processing.getReadPointer (slot.mainOutputOffset + (slot.outputChannels == 1 ? 0 : 1), start);
            auto* outLeft = slot.output.getWritePointer (0, start);
            auto* outRight = slot.output.getWritePointer (1, start);
            for (int sample = 0; sample < count; ++sample)
            {
                const std::array<float, 2> input { left[sample], right[sample] };
                const int read = (slot.delayCursor + delayCapacity - delaySamples) % delayCapacity;
                for (std::size_t channel = 0; channel < 2; ++channel)
                {
                    slot.delay[channel][static_cast<std::size_t> (slot.delayCursor)] = std::isfinite (input[channel])
                        ? juce::jlimit (-32.0f, 32.0f, input[channel]) : 0.0f;
                }
                outLeft[sample] = slot.delay[0][static_cast<std::size_t> (read)];
                outRight[sample] = slot.delay[1][static_cast<std::size_t> (read)];
                slot.delayCursor = (slot.delayCursor + 1) % delayCapacity;
            }
        }
    }

    void queueCandidate (juce::AudioPluginFormat* format, const juce::String& identifier)
    {
        const auto key = format->getName() + "|" + identifier;
        if (! scanSeen.insert (key).second) return;
        if (selfIdentifier (identifier))
        {
            addDiagnostic ("self-host", "ARRANGIA cannot host itself.", identifier, format->getName());
            return;
        }
        // AU's registry also enumerates every audio effect. Their type is
        // known without loading them or opening their licensing interfaces.
        if (format->getName() == "AudioUnit" && identifier.startsWith ("AudioUnit:")
            && ! identifier.fromLastOccurrenceOf ("/", false, false).startsWith ("aumu,"))
        {
            addDiagnostic ("not-instrument", "This plug-in is an audio effect, not a MIDI instrument.",
                           identifier, format->getName(), format->getNameOfPluginFromIdentifier (identifier));
            const juce::ScopedLock guard (metadataLock); ++scanRejected;
            return;
        }
        if (scanItems.size() >= maximumCatalogueEntries)
        {
            if (! scanLimitReported)
                addDiagnostic ("scan-limit", "The scan reached the plug-in limit. Choose a smaller folder.", identifier);
            scanLimitReported = true;
            return;
        }
        scanItems.push_back ({ format, identifier });
        const juce::ScopedLock guard (metadataLock);
        scanTotal = static_cast<int> (scanItems.size());
    }

    bool queuePluginFile (const juce::File& file)
    {
        bool recognised = false;
        for (auto* format : formats.getFormats())
            if (supportedFormat (format->getName())
                && (format->getName() != "AudioUnit" || file.hasFileExtension ("component"))
                && format->fileMightContainThisPluginType (file.getFullPathName()))
            {
                queueCandidate (format, file.getFullPathName());
                recognised = true;
            }
        return recognised;
    }

    void queueDirectory (const juce::File& directory)
    {
        const auto target = directory.isSymbolicLink() ? directory.getLinkedTarget() : directory;
        if (! target.isDirectory() || ! visitedDirectories.insert (target.getFullPathName()).second) return;
        if (visitedDirectories.size() > 8192)
        {
            if (! scanLimitReported)
                addDiagnostic ("scan-limit", "The scan reached the folder limit. Choose a smaller folder.", directory.getFullPathName());
            scanLimitReported = true;
            return;
        }
        discoveryDirectories.push_back (target);
    }

    void finishScan (bool cancelled)
    {
        if (scanProcess != nullptr) { scanProcess->kill(); scanProcess.reset(); scanOutput.deleteFile(); }
        scanning.store (false);
        activeScanItem.reset();
        scanBusy = false;
        directoryCursor.reset();
        discoveryDirectories.clear();
        scanItems.clear();
        {
            const juce::ScopedLock guard (metadataLock);
            scanPhase = cancelled ? "cancelled" : "complete";
            currentScanFile.clear();
        }
        known.sort (juce::KnownPluginList::sortAlphabetically, true);
        catalogueDirty = true;
        saveCatalogue();
        revision.fetch_add (1);
    }

    void cancelScan()
    {
        if (! scanning.load()) return;
        ++scanGeneration; // An outstanding native AU creation is discarded on return.
        finishScan (true);
    }

    void scan (const juce::File* selected)
    {
        if (scanning.load())
        {
            setError ("An instrument scan is already running.");
            return;
        }
        ++scanGeneration;
        scanItems.clear(); scanSeen.clear(); visitedDirectories.clear();
        discoveryDirectories.clear(); directoryCursor.reset(); activeScanItem.reset();
        scanPosition = 0; scanBusy = false; scanLimitReported = false;
        {
            const juce::ScopedLock guard (metadataLock);
            error.clear(); diagnostics.clear(); searchPaths.clear(); currentScanFile.clear();
            scanCompleted = scanTotal = scanAccepted = scanRejected = 0;
            scanPhase = "discovering";
        }
        if (selected != nullptr)
        {
            {
                const juce::ScopedLock guard (metadataLock);
                searchPaths.add (selected->getFullPathName());
            }
            if (! selected->exists())
            {
                setError ("The selected plug-in file or folder is missing.");
                addDiagnostic ("missing-file", "The selected plug-in file or folder is missing.", selected->getFullPathName());
                finishScan (false); return;
            }
            if (! queuePluginFile (*selected))
            {
                if (selected->isDirectory())
                {
                    queueDirectory (*selected);
                    extraSearchPaths.addIfNotAlreadyThere (selected->getFullPathName());
                }
                else
                {
                    setError ("Select an installed VST3 or Audio Unit plug-in, or a folder containing them.");
                    addDiagnostic ("unsupported-format", "Select an installed VST3 or Audio Unit plug-in, or a folder containing them.", selected->getFullPathName());
                    finishScan (false); return;
                }
            }
        }
        else
        {
            for (auto* format : formats.getFormats())
            {
                if (! supportedFormat (format->getName())) continue;
                if (format->getName() == "AudioUnit")
                {
                    // This is a registry enumeration, not a synchronous batch
                    // instantiation. The supported AU scope remains AUv2.
                    for (const auto& identifier : format->searchPathsForPlugins ({}, false, false))
                        queueCandidate (format, identifier);
                   #if JUCE_MAC
                    const juce::ScopedLock guard (metadataLock);
                    searchPaths.addIfNotAlreadyThere ("/Library/Audio/Plug-Ins/Components");
                    searchPaths.addIfNotAlreadyThere (juce::File ("~/Library/Audio/Plug-Ins/Components").getFullPathName());
                   #endif
                }
                else
                {
                    const auto locations = format->getDefaultLocationsToSearch();
                    for (int i = 0; i < locations.getNumPaths(); ++i)
                    {
                        queueDirectory (locations[i]);
                        const juce::ScopedLock guard (metadataLock);
                        searchPaths.addIfNotAlreadyThere (locations[i].getFullPathName());
                    }
                }
            }
            for (const auto& path : extraSearchPaths)
            {
                queueDirectory (juce::File (path));
                const juce::ScopedLock guard (metadataLock);
                searchPaths.addIfNotAlreadyThere (path);
            }
        }
        scanning.store (true);
        revision.fetch_add (1);
    }

    void discoverNext()
    {
        const auto deadline = juce::Time::getMillisecondCounterHiRes() + 4.0;
        for (int visited = 0; visited < 96 && juce::Time::getMillisecondCounterHiRes() < deadline; ++visited)
        {
            if (directoryCursor == nullptr)
            {
                if (discoveryDirectories.empty()) break;
                const auto directory = discoveryDirectories.front(); discoveryDirectories.pop_front();
                directoryCursor = std::make_unique<juce::RangedDirectoryIterator>
                    (directory, false, "*", juce::File::findFilesAndDirectories | juce::File::ignoreHiddenFiles);
                const juce::ScopedLock guard (metadataLock);
                currentScanFile = directory.getFullPathName();
            }
            if (*directoryCursor == juce::RangedDirectoryIterator())
            {
                directoryCursor.reset(); continue;
            }
            const auto file = (**directoryCursor).getFile();
            ++(*directoryCursor);
            if (file.hasFileExtension ("appex;app;framework")) continue;
            if (! queuePluginFile (file) && file.isDirectory()) queueDirectory (file);
            // Never descend into a VST3/AU bundle: its internal executables are
            // not separate plug-ins and its resources can contain huge trees.
        }
        revision.fetch_add (1);
    }

    void acceptScanResults (const ScanItem& item, const juce::OwnedArray<juce::PluginDescription>& found,
                            const juce::String& detail = {})
    {
        if (found.isEmpty())
        {
            addDiagnostic ("scan-empty", "The native scan returned no instrument description. Check the plug-in installation and architecture.",
                           item.identifier, item.format->getName(), item.format->getNameOfPluginFromIdentifier (item.identifier), detail);
            const juce::ScopedLock guard (metadataLock); ++scanRejected;
        }
        for (const auto* description : found)
        {
            if (! description->isInstrument || selfDescription (*description))
            {
                addDiagnostic (selfDescription (*description) ? "self-host" : "not-instrument",
                    selfDescription (*description) ? "ARRANGIA cannot host itself." : "This plug-in is an audio effect, not a MIDI instrument.",
                    item.identifier, item.format->getName(), description->name);
                const juce::ScopedLock guard (metadataLock); ++scanRejected;
            }
            else if (known.getNumTypes() < maximumCatalogueEntries
                     || known.getTypeForIdentifierString (description->createIdentifierString()) != nullptr)
            {
                // VST3 moduleinfo may report unknown channel counts as zero.
                // The live MIDI/main bus layout is checked after loading.
                known.addType (*description);
                const juce::ScopedLock guard (metadataLock); ++scanAccepted;
            }
        }
        activeScanItem.reset(); scanBusy = false;
        {
            const juce::ScopedLock guard (metadataLock); ++scanCompleted;
        }
        catalogueDirty = true;
        saveCatalogue();
        scanGuardFile (item).deleteFile();
        revision.fetch_add (1);
    }

    // Persist the candidate before entering third-party code. A surviving
    // marker means the previous scan did not finish (crash or forced quit).
    juce::File scanGuardFile (const ScanItem& item) const
    {
        const auto key = item.format->getName() + "|" + item.identifier;
        return catalogueFile.getSiblingFile (catalogueFile.getFileName() + ".scan-guard")
            .getChildFile (juce::String::toHexString (key.hashCode64()) + ".pending");
    }

    void scanNext()
    {
        if (! scanning.load() || scanBusy) return;
        if (scanProcess != nullptr) { pollScanner(); return; }
        if (directoryCursor != nullptr || ! discoveryDirectories.empty())
        {
            discoverNext(); return;
        }
        if (! activeScanItem.has_value())
        {
            if (scanPosition >= scanItems.size()) { finishScan (false); return; }
            activeScanItem = scanItems[scanPosition++];
            {
                const juce::ScopedLock guard (metadataLock);
                scanPhase = "scanning"; currentScanFile = activeScanItem->identifier;
            }
            // Yield once so the editor can display the actual next plug-in and
            // service Cancel before its native scanner is entered.
            revision.fetch_add (1); return;
        }
        const auto item = *activeScanItem;
        const auto marker = scanGuardFile (item);
        if (marker.existsAsFile())
        {
            addDiagnostic ("scan-quarantined", "Plug-in excluded after an interrupted scan. Remove its scan guard only after updating the plug-in.",
                           item.identifier, item.format->getName());
            activeScanItem.reset();
            { const juce::ScopedLock guard (metadataLock); ++scanCompleted; ++scanRejected; }
            saveCatalogue();
            revision.fetch_add (1);
            return;
        }
        if (! marker.getParentDirectory().createDirectory().wasOk()
            || ! marker.replaceWithText (item.format->getName() + "\n" + item.identifier))
        {
            addDiagnostic ("scan-guard-error", "Cannot save scan protection. Plug-in skipped for safety.",
                           item.identifier, item.format->getName());
            activeScanItem.reset();
            { const juce::ScopedLock guard (metadataLock); ++scanCompleted; ++scanRejected; }
            revision.fetch_add (1);
            return;
        }
        auto executable = juce::File::getSpecialLocation (juce::File::currentExecutableFile)
            .getSiblingFile ("ArrangiaPluginScanner"
#if JUCE_WINDOWS
                             ".exe"
#endif
            );
        scanOutput = juce::File::createTempFile (".xml");
        scanProcess = std::make_unique<juce::ChildProcess>();
        if (! executable.existsAsFile() || ! scanProcess->start (juce::StringArray {
                executable.getFullPathName(), item.format->getName(), item.identifier,
                scanOutput.getFullPathName() }, 0))
        {
            scanProcess.reset(); scanOutput.deleteFile();
            juce::OwnedArray<juce::PluginDescription> empty;
            acceptScanResults (item, empty, "Independent scanner unavailable.");
            return;
        }
        scanStarted = juce::Time::getMillisecondCounter();
    }

    void pollScanner()
    {
        if (scanProcess == nullptr || ! activeScanItem.has_value()) return;
        const bool timeout = juce::Time::getMillisecondCounter() - scanStarted > 30000u;
        if (scanProcess->isRunning() && ! timeout) return;
        if (timeout) scanProcess->kill();
        const auto item = *activeScanItem;
        const auto xml = timeout ? nullptr : juce::parseXML (scanOutput);
        const bool success = ! timeout && scanProcess->getExitCode() == 0
            && xml != nullptr && xml->hasTagName ("SCANRESULT");
        scanProcess.reset(); scanOutput.deleteFile();
        juce::OwnedArray<juce::PluginDescription> found;
        if (success)
        {
            for (auto* child : xml->getChildIterator())
            {
                auto description = std::make_unique<juce::PluginDescription>();
                if (description->loadFromXml (*child)) found.add (description.release());
            }
            acceptScanResults (item, found);
        }
        else
        {
            addDiagnostic ("scan-quarantined", timeout ? "Plug-in scan timed out." : "Independent scanner crashed.",
                           item.identifier, item.format->getName());
            activeScanItem.reset();
            { const juce::ScopedLock guard (metadataLock); ++scanCompleted; ++scanRejected; }
            saveCatalogue();
            revision.fetch_add (1);
        }
    }

    bool configure (juce::AudioPluginInstance& instance, Slot& slot)
    {
        if (! instance.acceptsMidi() || instance.getBusCount (false) < 1)
            return false;
        const auto initial = instance.getBusesLayout();
        const auto acceptLayout = [&]
        {
            const auto main = instance.getMainBusNumOutputChannels();
            const auto channels = juce::jmax (instance.getTotalNumInputChannels(), instance.getTotalNumOutputChannels());
            if (main < 1 || main > 2 || channels < main || channels > maximumHostedChannels)
                return false;
            slot.outputChannels = main;
            slot.processingChannels = channels;
            slot.mainOutputOffset = instance.getChannelIndexInProcessBlockBuffer (false, 0, 0);
            slot.totalOutputChannels = instance.getTotalNumOutputChannels();
            slot.inputChannels = instance.getTotalNumInputChannels();
            return slot.mainOutputOffset >= 0 && slot.mainOutputOffset + main <= channels;
        };
        // Keep a valid native layout, including its enabled auxiliaries. VST3
        // wrappers may accept auxiliary deactivation even when the underlying
        // processor still needs those buses, so a stereo-only request must not
        // take precedence over the instrument's working default layout.
        if (instance.setBusesLayout (initial) && acceptLayout()) return true;
        // Negotiate a mono/stereo main output only when the native layout is
        // unusable. Some samplers reject requests to disable their auxiliaries.
        for (const int outputCount : { 2, 1 })
            for (const int inputCount : { 0, outputCount })
            {
                auto layout = initial;
                for (auto& bus : layout.inputBuses) bus = juce::AudioChannelSet::disabled();
                for (auto& bus : layout.outputBuses) bus = juce::AudioChannelSet::disabled();
                layout.outputBuses.getReference (0) = juce::AudioChannelSet::canonicalChannelSet (outputCount);
                if (! layout.inputBuses.isEmpty() && inputCount != 0)
                    layout.inputBuses.getReference (0) = juce::AudioChannelSet::canonicalChannelSet (inputCount);
                if (instance.setBusesLayout (layout) && acceptLayout()) return true;
            }
        // A plug-in may require auxiliaries yet allow its main bus to change.
        for (const int outputCount : { 2, 1 })
        {
            auto layout = initial;
            layout.outputBuses.getReference (0) = juce::AudioChannelSet::canonicalChannelSet (outputCount);
            if (instance.setBusesLayout (layout) && acceptLayout()) return true;
        }
        return false;
    }

    void failSlot (Slot& slot, const juce::String& message, bool missing,
                   const juce::String& code = "load-failed", const juce::String& detail = {})
    {
        slot.ready.store (false);
        slot.loading.store (false);
        slot.status = missing ? "missing" : "error";
        slot.error = message;
        slot.errorCode = code; slot.errorDetail = detail;
        addDiagnostic (code, message, slot.description.fileOrIdentifier, slot.description.pluginFormatName, slot.description.name, detail);
        slot.latency.store (0);
        slot.generation.fetch_add (1);
        revision.fetch_add (1);
    }

    void startLoad (int index, const juce::PluginDescription& description, const juce::MemoryBlock& state,
                    bool bypass, std::uint64_t reservedGeneration = 0)
    {
        auto& slot = *slots[static_cast<std::size_t> (index)];
        std::uint64_t generation;
        {
            const juce::ScopedLock guard (slot.lock);
            if (reservedGeneration != 0 && slot.generation.load() != reservedGeneration)
                return;
            slot.ready.store (false);
            slot.assigned.store (true);
            slot.loading.store (true);
            slot.bypassed.store (bypass);
            destroyInstance (slot);
            slot.description = description;
            slot.descriptionXml = description.createXml()->toString();
            slot.savedState = state;
            slot.error.clear(); slot.errorCode.clear(); slot.errorDetail.clear();
            slot.status = "loading";
            slot.runtimeError.store (false);
            slot.runtimeLayoutChanged.store (false);
            slot.panicRequested.store (true);
            slot.delayResetRequested.store (true);
            slot.latency.store (0);
            generation = slot.generation.fetch_add (1) + 1;
            if (selfDescription (description))
            {
                failSlot (slot, "ARRANGIA cannot host itself.", false);
                return;
            }
            if (! supportedFormat (description.pluginFormatName) || ! formats.doesPluginStillExist (description))
            {
                failSlot (slot, "This instrument is missing or its plug-in format is unavailable on this system.", true);
                return;
            }
        }
        revision.fetch_add (1);
        const auto weak = weak_from_this();
        formats.createPluginInstanceAsync (description, sampleRate.load(), capacity.load(),
            [weak, index, generation, state] (std::unique_ptr<juce::AudioPluginInstance> instance, const juce::String& reason) mutable
            {
                const auto rack = weak.lock();
                if (rack == nullptr || rack->shuttingDown.load())
                    return;
                auto& target = *rack->slots[static_cast<std::size_t> (index)];
                const juce::ScopedLock guard (target.lock);
                if (target.generation.load() != generation)
                    return;
                if (instance == nullptr)
                {
                    rack->failSlot (target, "The instrument could not be loaded. Check its architecture, installation and licence.", false, "load-failed", reason);
                    return;
                }
                try
                {
                    juce::PluginDescription actual;
                    instance->fillInPluginDescription (actual);
                    if (selfDescription (actual) || ! actual.isInstrument)
                    {
                        rack->failSlot (target, "This plug-in is not an allowed external instrument.", false);
                        return;
                    }
                    if (state.getSize() != 0)
                        instance->setStateInformation (state.getData(), static_cast<int> (state.getSize()));
                    if (! rack->configure (*instance, target))
                    {
                        rack->failSlot (target, "The instrument must accept MIDI and provide a mono or stereo main output.", false, "unsupported-layout",
                            "MIDI input: " + juce::String (instance->acceptsMidi() ? "yes" : "no")
                            + "; main output: " + juce::String (instance->getMainBusNumOutputChannels())
                            + "; total output: " + juce::String (instance->getTotalNumOutputChannels()));
                        return;
                    }
                    target.processing.setSize (juce::jmax (2, target.processingChannels), rack->capacity.load());
                    target.processing.clear();
                    target.processView.setDataToReferTo (target.processing.getArrayOfWritePointers(), target.processingChannels, rack->capacity.load());
                    instance->setPlayHead (&rack->playHead);
                    instance->setRateAndBufferSizeDetails (rack->sampleRate.load(), rack->capacity.load());
                    instance->prepareToPlay (rack->sampleRate.load(), rack->capacity.load());
                    const int latency = juce::jmax (0, instance->getLatencySamples());
                    if (latency > maximumLatencySamples)
                    {
                        instance->releaseResources();
                        rack->failSlot (target, "The instrument latency exceeds the 65536-sample hosting limit.", false);
                        return;
                    }
                    target.latency.store (latency);
                    target.instance = std::move (instance);
                    target.instance->addListener (&target);
                    rack->known.addType (target.description);
                    rack->catalogueDirty = true;
                    target.status = "ready";
                    target.loading.store (false);
                    target.ready.store (true);
                    target.generation.fetch_add (1);
                    rack->revision.fetch_add (1);
                }
                catch (...)
                {
                    rack->failSlot (target, "The instrument failed while restoring or preparing its audio engine.", false);
                }
            });
    }

    void load (int index, const juce::String& id)
    {
        if (auto description = known.getTypeForIdentifierString (id))
        {
            dirtyRequested.store (true);
            startLoad (index, *description, {}, false);
        }
        else
            setError ("Choose an instrument from the scanned catalogue; arbitrary plug-in paths are not accepted.");
    }

    void remove (int index, std::uint64_t reservedGeneration = 0)
    {
        auto& slot = *slots[static_cast<std::size_t> (index)];
        const juce::ScopedLock guard (slot.lock);
        if (reservedGeneration != 0 && slot.generation.load() != reservedGeneration)
            return;
        slot.ready.store (false);
        destroyInstance (slot);
        slot.assigned.store (false);
        slot.loading.store (false);
        slot.bypassed.store (false);
        slot.description = {};
        slot.descriptionXml.clear();
        slot.savedState.reset();
        slot.status = "empty";
        slot.error.clear(); slot.errorCode.clear(); slot.errorDetail.clear();
        slot.latency.store (0);
        slot.panicRequested.store (true);
        slot.delayResetRequested.store (true);
        slot.generation.fetch_add (1);
        revision.fetch_add (1);
    }

    void showEditor (int index)
    {
        auto& slot = *slots[static_cast<std::size_t> (index)];
        const juce::ScopedLock guard (slot.lock);
        if (! slot.ready.load() || slot.instance == nullptr)
            return;
        if (slot.window != nullptr)
        {
            slot.window->setVisible (true);
            slot.window->toFront (true);
            return;
        }
        auto* editor = slot.instance->hasEditor() ? slot.instance->createEditorAndMakeActive() : nullptr;
        if (editor == nullptr)
            editor = new juce::GenericAudioProcessorEditor (*slot.instance);
        const auto weak = weak_from_this();
        slot.window = std::make_unique<InstrumentWindow> (*slot.instance, editor, [weak, index]
        {
            // Never destroy a native plug-in window within its close callback.
            juce::MessageManager::callAsync ([weak, index]
            {
                if (auto rack = weak.lock(); rack != nullptr && ! rack->shuttingDown.load())
                    rack->closeEditor (index);
            });
        });
        revision.fetch_add (1);
    }

    void closeEditor (int index)
    {
        auto& slot = *slots[static_cast<std::size_t> (index)];
        const juce::ScopedLock guard (slot.lock);
        slot.window.reset();
        revision.fetch_add (1);
    }

    juce::var statusForUI() const
    {
        auto result = object();
        juce::Array<juce::var> formatNames, catalogue;
        for (const auto* format : formats.getFormats())
            if (supportedFormat (format->getName())) formatNames.add (format->getName());
        for (const auto& description : known.getTypes())
        {
            auto entry = object();
            put (entry, "id", description.createIdentifierString());
            put (entry, "name", description.name);
            put (entry, "manufacturer", description.manufacturerName);
            put (entry, "format", description.pluginFormatName);
            put (entry, "version", description.version);
            put (entry, "path", description.fileOrIdentifier);
            put (entry, "inputs", description.numInputChannels);
            put (entry, "outputs", description.numOutputChannels);
            catalogue.add (entry);
        }
        put (result, "supported", ! formatNames.isEmpty());
        put (result, "formats", formatNames);
        put (result, "catalog", catalogue);
        put (result, "scanning", scanning.load());
        put (result, "architecture", processArchitecture());
        {
            const juce::ScopedLock guard (metadataLock);
            put (result, "error", error);
            auto progress = object();
            put (progress, "phase", scanPhase); put (progress, "completed", scanCompleted);
            put (progress, "total", scanTotal); put (progress, "currentFile", currentScanFile);
            put (progress, "accepted", scanAccepted); put (progress, "rejected", scanRejected);
            put (result, "scan", progress);
            juce::Array<juce::var> paths;
            for (const auto& path : searchPaths) paths.add (path);
            put (result, "searchPaths", paths); put (result, "diagnostics", diagnostics);
            auto persistence = object();
            put (persistence, "path", catalogueFile.getFullPathName());
            put (persistence, "loaded", catalogueLoaded); put (persistence, "saved", catalogueSaved);
            put (persistence, "error", catalogueError); put (result, "catalogPersistence", persistence);
        }
        auto entries = object();
        for (std::size_t i = 0; i < slots.size(); ++i)
        {
            const auto& slot = *slots[i];
            const juce::ScopedLock guard (slot.lock);
            auto entry = object();
            put (entry, "index", static_cast<int> (i));
            put (entry, "musician", musicianIds[i]);
            put (entry, "status", slot.loading.load() ? "loading" : slot.status);
            put (entry, "pluginId", slot.assigned.load() ? slot.description.createIdentifierString() : juce::String());
            put (entry, "name", slot.description.name);
            put (entry, "format", slot.description.pluginFormatName);
            put (entry, "error", slot.error);
            put (entry, "errorCode", slot.errorCode); put (entry, "errorDetail", slot.errorDetail);
            put (entry, "bypassed", slot.bypassed.load());
            put (entry, "hasAssignment", slot.assigned.load());
            put (entry, "loaded", slot.ready.load());
            put (entry, "hasEditor", slot.ready.load());
            put (entry, "editorOpen", slot.window != nullptr);
            put (entry, "generation", static_cast<juce::int64> (slot.generation.load()));
            put (entry, "latencySamples", slot.latency.load());
            put (entry, "inputs", slot.inputChannels); put (entry, "outputs", slot.totalOutputChannels);
            put (entry, "mainOutputChannels", slot.outputChannels);
            put (entries, musicianIds[i], entry);
        }
        put (result, "slots", entries);
        put (result, "latencySamples", latencySamples.load());
        put (result, "maximumLatencySamples", maximumLatencySamples);
        put (result, "droppedMidiEvents", static_cast<juce::int64> (droppedMidiEvents.load()));
        return result;
    }

    juce::var stateForHost()
    {
        auto result = object();
        juce::Array<juce::var> entries;
        juce::String stateError;
        for (std::size_t i = 0; i < slots.size(); ++i)
        {
            auto& slot = *slots[i];
            const juce::ScopedLock guard (slot.lock);
            if (! slot.assigned.load())
                continue;
            if (slot.instance != nullptr && slot.ready.load())
            {
                try
                {
                    juce::MemoryBlock latest;
                    const juce::ScopedLock pluginGuard (slot.instance->getCallbackLock());
                    slot.instance->getStateInformation (latest);
                    if (latest.getSize() > maximumStateBytesPerSlot)
                        stateError = "An instrument state exceeds 32 MiB. The previous complete project state must be retained.";
                    else
                        slot.savedState = std::move (latest);
                }
                catch (...)
                {
                    stateError = "An instrument could not save its state. The previous complete project state must be retained.";
                }
            }
            auto entry = object();
            put (entry, "slot", static_cast<int> (i));
            put (entry, "descriptionXml", slot.descriptionXml);
            put (entry, "stateBase64", slot.savedState.toBase64Encoding());
            put (entry, "bypassed", slot.bypassed.load());
            entries.add (entry);
        }
        put (result, "version", 1);
        put (result, "slots", entries);
        put (result, "complete", stateError.isEmpty());
        if (stateError.isNotEmpty())
        {
            put (result, "error", stateError);
            setError (stateError);
        }
        return result;
    }

    bool restore (const juce::var& state)
    {
        if (! state.isObject() || ! state["version"].isInt() || static_cast<int> (state["version"]) != 1 || ! state["slots"].isArray()
            || state["slots"].getArray()->size() > slotCount)
        {
            setError ("The hosted-instrument state is invalid.");
            return false;
        }
        auto entries = std::make_shared<std::array<RestoreEntry, slotCount>>();
        for (const auto& saved : *state["slots"].getArray())
        {
            const int index = static_cast<int> (saved["slot"]);
            if (! saved.isObject() || ! saved["slot"].isInt() || ! validSlot (index)
                || (*entries)[static_cast<std::size_t> (index)].assigned)
            {
                setError ("The hosted-instrument state has an invalid or repeated slot.");
                return false;
            }
            auto& entry = (*entries)[static_cast<std::size_t> (index)];
            entry.assigned = true;
            entry.bypassed = static_cast<bool> (saved["bypassed"]);
            entry.xml = saved["descriptionXml"].toString();
            const auto text = saved["stateBase64"].toString();
            if (entry.xml.length() > 16384 || text.length() > stateTextLimit)
            {
                setError ("The hosted-instrument state exceeds the allowed size.");
                return false;
            }
            const auto xml = juce::parseXML (entry.xml);
            if (xml == nullptr || ! entry.description.loadFromXml (*xml)
                || entry.description.name.isEmpty() || entry.description.pluginFormatName.isEmpty()
                || entry.description.fileOrIdentifier.isEmpty())
            {
                setError ("The saved instrument description is invalid.");
                return false;
            }
            if (! entry.state.fromBase64Encoding (text) || entry.state.getSize() > maximumStateBytesPerSlot)
            {
                setError ("The saved instrument state is invalid or exceeds 32 MiB.");
                return false;
            }
        }
        // Publish assignments synchronously, including when a DAW restores on
        // a worker thread. Internal instruments must not sound while loads wait.
        for (std::size_t i = 0; i < slots.size(); ++i)
        {
            auto& slot = *slots[i];
            auto& entry = (*entries)[i];
            const juce::ScopedLock guard (slot.lock);
            slot.assigned.store (entry.assigned);
            slot.ready.store (false);
            slot.loading.store (entry.assigned);
            slot.bypassed.store (entry.bypassed);
            slot.description = entry.description;
            slot.descriptionXml = entry.xml;
            slot.savedState = entry.state;
            slot.error.clear(); slot.errorCode.clear(); slot.errorDetail.clear();
            slot.panicRequested.store (true);
            slot.delayResetRequested.store (true);
            entry.generation = slot.generation.fetch_add (1) + 1;
        }
        revision.fetch_add (1);
        post ([entries] (Impl& rack)
        {
            for (std::size_t i = 0; i < entries->size(); ++i)
            {
                const auto& entry = (*entries)[i];
                if (! entry.assigned)
                    rack.remove (static_cast<int> (i), entry.generation);
                else
                    rack.startLoad (static_cast<int> (i), entry.description, entry.state, entry.bypassed, entry.generation);
            }
        });
        return true;
    }

    void timerCallback() override
    {
        if (shuttingDown.load())
            return;
        scanNext();
        if (! scanning.load()) saveCatalogue();
        for (auto& slot : slots)
        {
            if (slot->runtimeLayoutChanged.exchange (false))
            {
                const juce::ScopedLock guard (slot->lock);
                failSlot (*slot, "The instrument changed its audio buses. Reload it to use the new layout.", false, "layout-changed");
            }
            if (slot->runtimeError.exchange (false))
            {
                const juce::ScopedLock guard (slot->lock);
                failSlot (*slot, "The instrument failed during audio processing.", false);
            }
            if (slot->ready.load() && slot->latency.load() > maximumLatencySamples)
            {
                const juce::ScopedLock guard (slot->lock);
                failSlot (*slot, "The instrument latency exceeds the 65536-sample hosting limit.", false);
                slot->panicRequested.store (true);
            }
        }
        const auto current = maximumLatency();
        latencySamples.store (current);
        const juce::ScopedLock callbackGuard (callbackLock);
        if (current != lastNotifiedLatency)
        {
            lastNotifiedLatency = current;
            revision.fetch_add (1);
            if (latencyChanged && ! shuttingDown.load())
                latencyChanged (current);
        }
        if (stateChanged && dirtyRequested.exchange (false) && ! shuttingDown.load())
            stateChanged();
    }

    juce::File catalogueFile;
    juce::InterProcessLock catalogueLock;
    juce::AudioPluginFormatManager formats;
    juce::KnownPluginList known;
    std::array<std::unique_ptr<Slot>, slotCount> slots;
    std::atomic<std::uint64_t> revision { 1 }, droppedMidiEvents { 0 };
    std::atomic<bool> shuttingDown { false }, prepared { false }, scanning { false };
    std::atomic<bool> dirtyRequested { false };
    std::atomic<double> sampleRate { 44100.0 };
    std::atomic<int> capacity { 512 }, latencySamples { 0 };
    mutable juce::CriticalSection metadataLock;
    juce::String error, catalogueError;
    juce::Array<juce::var> diagnostics;
    juce::StringArray searchPaths, extraSearchPaths;
    bool catalogueDirty = false, catalogueLoaded = false, catalogueSaved = false;
    juce::String scanPhase { "idle" }, currentScanFile;
    int scanCompleted = 0, scanTotal = 0, scanAccepted = 0, scanRejected = 0;
    juce::CriticalSection callbackLock;
    std::function<void (int)> latencyChanged;
    std::function<void()> stateChanged;
    int lastNotifiedLatency = -1;
    std::vector<ScanItem> scanItems;
    std::optional<ScanItem> activeScanItem;
    std::unique_ptr<juce::ChildProcess> scanProcess;
    juce::File scanOutput;
    juce::uint32 scanStarted = 0;
    std::set<juce::String> scanSeen, visitedDirectories;
    std::deque<juce::File> discoveryDirectories;
    std::unique_ptr<juce::RangedDirectoryIterator> directoryCursor;
    std::uint64_t scanGeneration = 0;
    bool scanBusy = false, scanLimitReported = false;
    std::size_t scanPosition = 0;
    RackPlayHead playHead;
    juce::AudioPlayHead::PositionInfo blockPosition;
    int blockSize = 0, blockLatency = 0;
    bool blockValid = false;
};

HostedInstrumentRack::HostedInstrumentRack() : HostedInstrumentRack (juce::File()) {}
HostedInstrumentRack::HostedInstrumentRack (const juce::File& catalogue) : impl (std::make_shared<Impl> (catalogue)) { impl->start(); }
HostedInstrumentRack::~HostedInstrumentRack() { impl->shutdown(); }
void HostedInstrumentRack::prepare (double rate, int blockSize) { impl->prepare (rate, blockSize); }
void HostedInstrumentRack::release() { impl->release(); }
void HostedInstrumentRack::beginBlock (int size, const juce::AudioPlayHead::PositionInfo& position) noexcept { impl->beginBlock (size, position); }
bool HostedInstrumentRack::addMidi (int slot, const juce::MidiMessage& midi, int offset) noexcept { return impl->addMidi (slot, midi, offset); }
void HostedInstrumentRack::renderSegment (int start, int count) noexcept { impl->renderSegment (start, count); }
const float* HostedInstrumentRack::getReadPointer (int slot, int channel, int start) const noexcept
{
    if (! validSlot (slot) || channel < 0 || channel > 1 || ! impl->blockValid || start < 0 || start >= impl->blockSize)
        return nullptr;
    return impl->slots[static_cast<std::size_t> (slot)]->output.getReadPointer (channel, start);
}
void HostedInstrumentRack::panic (int slot) noexcept
{
    for (int i = 0; i < slotCount; ++i)
        if (slot == -1 || slot == i)
        {
            // Earlier events in this block belong to the cancelled bindings.
            // Events added after panic remain in their original sample order.
            impl->slots[static_cast<std::size_t> (i)]->midiCount = 0;
            impl->slots[static_cast<std::size_t> (i)]->panicRequested.store (true);
            impl->slots[static_cast<std::size_t> (i)]->delayResetRequested.store (true);
        }
}
bool HostedInstrumentRack::hasAssignment (int slot) const noexcept { return validSlot (slot) && impl->slots[static_cast<std::size_t> (slot)]->assigned.load(); }
bool HostedInstrumentRack::slotLoaded (int slot) const noexcept { return validSlot (slot) && impl->slots[static_cast<std::size_t> (slot)]->ready.load(); }
std::uint64_t HostedInstrumentRack::getSlotGeneration (int slot) const noexcept { return validSlot (slot) ? impl->slots[static_cast<std::size_t> (slot)]->generation.load() : 0; }
int HostedInstrumentRack::getLatencySamples() const noexcept { return impl->latencySamples.load(); }
void HostedInstrumentRack::setLatencyChangedCallback (std::function<void (int)> callback)
{
    // Clearing is synchronous so an owner can revoke a callback before teardown.
    const juce::ScopedLock guard (impl->callbackLock);
    impl->latencyChanged = std::move (callback);
    impl->lastNotifiedLatency = -1;
}
void HostedInstrumentRack::setStateChangedCallback (std::function<void()> callback)
{
    const juce::ScopedLock guard (impl->callbackLock);
    impl->stateChanged = std::move (callback);
}
void HostedInstrumentRack::scanDefaultLocations() { impl->post ([] (Impl& rack) { rack.scan (nullptr); }); }
void HostedInstrumentRack::scanFile (const juce::File& file) { impl->post ([file] (Impl& rack) { rack.scan (&file); }); }
void HostedInstrumentRack::cancelScan() { impl->post ([] (Impl& rack) { rack.cancelScan(); }); }
void HostedInstrumentRack::load (int slot, const juce::String& id) { if (validSlot (slot)) impl->post ([slot, id] (Impl& rack) { rack.load (slot, id); }); }
void HostedInstrumentRack::remove (int slot)
{
    if (validSlot (slot)) impl->post ([slot] (Impl& rack)
    {
        if (rack.slots[static_cast<std::size_t> (slot)]->assigned.load())
            rack.dirtyRequested.store (true);
        rack.remove (slot);
    });
}
void HostedInstrumentRack::setBypassed (int index, bool bypassed)
{
    if (! validSlot (index)) return;
    impl->post ([index, bypassed] (Impl& rack)
    {
        auto& slot = *rack.slots[static_cast<std::size_t> (index)];
        if (! slot.assigned.load() || slot.bypassed.load() == bypassed)
            return;
        slot.bypassed.store (bypassed);
        slot.panicRequested.store (true);
        slot.delayResetRequested.store (true);
        // A pending load has no active note bindings. Keep its cancellation
        // token valid when the user changes bypass before creation completes.
        if (! slot.loading.load())
            slot.generation.fetch_add (1);
        rack.dirtyRequested.store (true);
        rack.revision.fetch_add (1);
    });
}
void HostedInstrumentRack::showEditor (int slot) { if (validSlot (slot)) impl->post ([slot] (Impl& rack) { rack.showEditor (slot); }); }
void HostedInstrumentRack::closeEditor (int slot) { if (validSlot (slot)) impl->post ([slot] (Impl& rack) { rack.closeEditor (slot); }); }
juce::var HostedInstrumentRack::getStatusForUI() const { return impl->statusForUI(); }
std::uint64_t HostedInstrumentRack::getRevision() const noexcept { return impl->revision.load(); }
juce::var HostedInstrumentRack::getStateForHost() const
{
    return captureOnMessageThread ([this] { return impl->stateForHost(); });
}
bool HostedInstrumentRack::restoreStateFromHost (const juce::var& state) { return impl->restore (state); }

} // namespace arrangia

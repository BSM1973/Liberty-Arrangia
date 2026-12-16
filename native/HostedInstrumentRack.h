#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <cstdint>
#include <functional>
#include <memory>

namespace arrangia
{

/** Six independently hosted instruments. A loaded/missing/bypassed assignment
    replaces that musician's internal instrument; bypass is silence, never a
    fallback. The rack returns stereo audio before ARRANGIA's channel mix/FX.

    prepare/release and state methods are non-realtime. User operations are
    marshalled to JUCE's message thread. beginBlock/addMidi/renderSegment/panic
    are audio-thread methods: rack-owned memory is preallocated, and a slot
    whose control lock is busy produces silence instead of blocking audio.
    Third-party plug-ins remain responsible for their own realtime behaviour.
*/
class HostedInstrumentRack final
{
public:
    static constexpr int slotCount = 6;
    static constexpr int maximumLatencySamples = 65536;
    static constexpr int maximumStateBytesPerSlot = 32 * 1024 * 1024;

    HostedInstrumentRack();
    // Alternate cache location for isolated native tests/hosts. An empty path
    // selects ARRANGIA's per-user, per-architecture catalogue.
    explicit HostedInstrumentRack (const juce::File& catalogueFile);
    ~HostedInstrumentRack();

    void prepare (double sampleRate, int maximumBlockSize);
    void release();

    // Sample offsets are absolute within the current parent block. Segments
    // must be rendered in ascending, non-overlapping order after beginBlock.
    void beginBlock (int numSamples, const juce::AudioPlayHead::PositionInfo&) noexcept;
    bool addMidi (int slot, const juce::MidiMessage&, int sampleOffset) noexcept;
    void renderSegment (int startSample, int numSamples) noexcept;
    const float* getReadPointer (int slot, int channel, int startSample = 0) const noexcept;
    void panic (int slot = -1) noexcept;

    bool hasAssignment (int slot) const noexcept;
    bool slotLoaded (int slot) const noexcept;
    std::uint64_t getSlotGeneration (int slot) const noexcept;
    int getLatencySamples() const noexcept;
    // Both callbacks run on the message thread, including with the editor closed.
    void setLatencyChangedCallback (std::function<void (int)>);
    void setStateChangedCallback (std::function<void()>);

    // Only explicit user actions scan. load() accepts catalogue IDs, never a
    // frontend-provided path. scanFile() is for the native FileChooser result.
    void scanDefaultLocations();
    void scanFile (const juce::File& selectedFile);
    void cancelScan();
    void load (int slot, const juce::String& catalogueId);
    void remove (int slot);
    void setBypassed (int slot, bool bypassed);
    void showEditor (int slot);
    void closeEditor (int slot);

    // UI snapshot: {supported, formats, catalog, slots, scanning, error, ...}.
    // slots is an object keyed drums/bass/piano/guitar/organ/lead. Each has
    // status empty/loading/ready/missing/error, pluginId, name, format,
    // bypassed, error, hasEditor, editorOpen, hasAssignment and latencySamples.
    juce::var getStatusForUI() const;
    std::uint64_t getRevision() const noexcept;

    // Host-only payload, deliberately separate from browser UI JSON:
    // {version:1,slots:[{slot,descriptionXml,stateBase64,bypassed}]}.
    // Snapshot may be requested off the message thread, but never from the
    // realtime callback. Restore posts work to the message thread and retains
    // unavailable assignments/state explicitly; it never substitutes a sound.
    juce::var getStateForHost() const;
    bool restoreStateFromHost (const juce::var&);

private:
    struct Impl;
    std::shared_ptr<Impl> impl;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (HostedInstrumentRack)
};

} // namespace arrangia

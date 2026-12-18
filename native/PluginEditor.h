#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_extra/juce_gui_extra.h>
#include <cstdint>
#include <memory>

class ArrangiaAudioProcessor;

class ArrangiaAudioProcessorEditor final : public juce::AudioProcessorEditor,
                                         private juce::Timer
{
public:
    explicit ArrangiaAudioProcessorEditor (ArrangiaAudioProcessor&);
    ~ArrangiaAudioProcessorEditor() override;
    void paint (juce::Graphics&) override;
    void resized() override;
    bool isEmbeddedPageReady() const noexcept { return pageReady; }

private:
    class EmbeddedBrowser;
    juce::WebBrowserComponent::Options makeBrowserOptions();
    void handleCommand (const juce::var&);
    void sendSession();
    void sendEvent (const juce::Identifier&, const juce::var&);
    void reportError (const juce::String&);
    void exportFile (const juce::var&);
    void importSession();
    void sendPlugins();
    void browsePlugin (int musician);
    void refreshUnavailableLabel();
    juce::String localText (const char* french, const char* english) const;
    void timerCallback() override;

    ArrangiaAudioProcessor& processor;
    juce::String language;
    std::unique_ptr<EmbeddedBrowser> browser;
    std::unique_ptr<juce::FileChooser> fileChooser;
    juce::Label unavailable;
    juce::TextButton fullscreenButton;
    void toggleFullscreen();
    std::uint64_t lastRevision = 0;
    std::uint64_t lastPluginRevision = 0;
    juce::int64 acknowledgedRevision = 0;
    bool pageReady = false;
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (ArrangiaAudioProcessorEditor)
};

#include "PluginEditor.h"
#include "PluginProcessor.h"
#include "ArrangiaAssets.h"
#include <algorithm>
#include <cstring>
#include <exception>
#include <limits>

namespace { constexpr int maximumTransferBytes = 8 * 1024 * 1024; }

class ArrangiaAudioProcessorEditor::EmbeddedBrowser final : public juce::WebBrowserComponent
{
public:
    explicit EmbeddedBrowser (const Options& options) : WebBrowserComponent (options) {}

    bool pageAboutToLoad (const juce::String& url) override
    {
        // The native bridge is exposed exclusively to our embedded application.
        return url == "about:blank" || url.startsWith (getResourceProviderRoot());
    }

    void newWindowAttemptingToLoad (const juce::String&) override {}
};

juce::WebBrowserComponent::Options ArrangiaAudioProcessorEditor::makeBrowserOptions()
{
    auto* info = new juce::DynamicObject();
    info->setProperty ("standalone", processor.isStandalone());
   #ifdef JucePlugin_VersionString
    info->setProperty ("version", JucePlugin_VersionString);
   #else
    info->setProperty ("version", "development");
   #endif
    auto options = juce::WebBrowserComponent::Options()
        .withNativeIntegrationEnabled()
        .withKeepPageLoadedWhenBrowserIsHidden()
        .withInitialisationData ("arrangiaHost", juce::var (info))
        .withEventListener ("arrangia:command", [this] (const juce::var& command) { handleCommand (command); })
        .withResourceProvider ([] (const juce::String& path) -> std::optional<juce::WebBrowserComponent::Resource>
        {
            const auto resource = path.upToFirstOccurrenceOf ("?", false, false);
            if (resource != "/" && resource != "/index.html" && resource.isNotEmpty())
                return std::nullopt;
            std::vector<std::byte> bytes (static_cast<std::size_t> (ArrangiaAssets::ARRANGIA_htmlSize));
            std::memcpy (bytes.data(), ArrangiaAssets::ARRANGIA_html, bytes.size());
            return juce::WebBrowserComponent::Resource { std::move (bytes), "text/html" };
        });
   #if JUCE_WINDOWS
    const auto cache = juce::File::getSpecialLocation (juce::File::userApplicationDataDirectory)
        .getChildFile ("Liberty Music Software").getChildFile ("ARRANGIA").getChildFile ("WebView2");
    cache.createDirectory();
    options = options.withBackend (juce::WebBrowserComponent::Options::Backend::webview2)
        .withWinWebView2Options (juce::WebBrowserComponent::Options::WinWebView2().withUserDataFolder (cache));
   #endif
    return options;
}

ArrangiaAudioProcessorEditor::ArrangiaAudioProcessorEditor (ArrangiaAudioProcessor& owner)
    : AudioProcessorEditor (owner), processor (owner)
{
    setOpaque (true);
    const auto options = makeBrowserOptions();
    if (juce::WebBrowserComponent::areOptionsSupported (options))
    {
        browser = std::make_unique<EmbeddedBrowser> (options);
        addAndMakeVisible (*browser);
        browser->goToURL (juce::WebBrowserComponent::getResourceProviderRoot());
    }
    else
    {
        unavailable.setText ("ARRANGIA\nThe embedded interface could not start.\n"
                             "On Windows, install the Microsoft Edge WebView2 Runtime and reopen the editor.\n"
                             "The native audio processor remains available to the host.", juce::dontSendNotification);
        unavailable.setJustificationType (juce::Justification::centred);
        unavailable.setColour (juce::Label::textColourId, juce::Colour (0xffe6d3bc));
        addAndMakeVisible (unavailable);
    }
    setResizable (true, true);
    setResizeLimits (960, 640, 2560, 1700);
    setSize (1280, 850);
    lastRevision = std::numeric_limits<std::uint64_t>::max();
    startTimerHz (20);
}

ArrangiaAudioProcessorEditor::~ArrangiaAudioProcessorEditor()
{
    stopTimer();
    fileChooser.reset();
    browser.reset();
    // Closing an editor never changes transport or stops the native processor.
}

void ArrangiaAudioProcessorEditor::paint (juce::Graphics& graphics)
{
    graphics.fillAll (juce::Colour (0xff17191d));
}

void ArrangiaAudioProcessorEditor::resized()
{
    if (browser) browser->setBounds (getLocalBounds());
    unavailable.setBounds (getLocalBounds().reduced (28));
}

void ArrangiaAudioProcessorEditor::sendEvent (const juce::Identifier& name, const juce::var& value)
{
    if (browser && pageReady) browser->emitEventIfBrowserIsVisible (name, value);
}

void ArrangiaAudioProcessorEditor::sendSession()
{
    if (! browser || ! browser->isShowing()) return;
    const auto revision = processor.getStateRevision();
    auto* message = new juce::DynamicObject();
    message->setProperty ("state", processor.getSessionForUI());
    message->setProperty ("ack", acknowledgedRevision);
    sendEvent ("arrangia:host-state", juce::var (message));
    lastRevision = revision;
}

void ArrangiaAudioProcessorEditor::reportError (const juce::String& text)
{
    auto* message = new juce::DynamicObject();
    message->setProperty ("message", text);
    sendEvent ("arrangia:host-error", juce::var (message));
}

void ArrangiaAudioProcessorEditor::handleCommand (const juce::var& command)
{
    if (! command.isObject()) return;
    const auto action = command.getProperty ("action", juce::var()).toString();
    try
    {
        if (action == "request-state")
        {
            pageReady = true;
            sendSession();
            sendEvent ("arrangia:telemetry", processor.getTelemetryForUI());
            return;
        }
        if (action == "export-file") { exportFile (command["payload"]); return; }
        if (action == "import-session") { importSession(); return; }
        const auto revision = static_cast<juce::int64> (command.getProperty ("uiRevision", juce::var (0)));
        acknowledgedRevision = std::max (acknowledgedRevision, revision);
        processor.handleUICommand (command);
    }
    catch (const std::exception& error)
    {
        reportError (juce::String::fromUTF8 (error.what()));
        sendSession();
    }
}

void ArrangiaAudioProcessorEditor::timerCallback()
{
    if (! pageReady || ! browser || ! browser->isShowing()) return;
    if (lastRevision != processor.getStateRevision()) sendSession();
    sendEvent ("arrangia:telemetry", processor.getTelemetryForUI());
}

void ArrangiaAudioProcessorEditor::exportFile (const juce::var& payload)
{
    if (fileChooser) { reportError ("Close the current file dialog first."); return; }
    const auto name = juce::File::createLegalFileName (payload.getProperty ("filename", juce::var()).toString());
    const auto encoded = payload.getProperty ("base64", juce::var()).toString();
    if ((name != "ARRANGIA-session.json" && name != "ARRANGIA-arrangement.mid")
        || encoded.length() > ((maximumTransferBytes + 2) / 3) * 4)
    {
        reportError ("The requested export is invalid or too large.");
        return;
    }
    auto bytes = std::make_shared<juce::MemoryBlock>();
    juce::MemoryOutputStream decoded (*bytes, false);
    const auto valid = juce::Base64::convertFromBase64 (decoded, encoded);
    decoded.flush();
    if (! valid || bytes->getSize() == 0 || bytes->getSize() > static_cast<std::size_t> (maximumTransferBytes))
    {
        reportError ("The export contains no valid data.");
        return;
    }
    fileChooser = std::make_unique<juce::FileChooser> ("Save ARRANGIA file",
        juce::File::getSpecialLocation (juce::File::userDocumentsDirectory).getChildFile (name),
        name.endsWith (".mid") ? "*.mid" : "*.json");
    const juce::Component::SafePointer<ArrangiaAudioProcessorEditor> safe (this);
    fileChooser->launchAsync (juce::FileBrowserComponent::saveMode | juce::FileBrowserComponent::canSelectFiles
                             | juce::FileBrowserComponent::warnAboutOverwriting,
        [safe, bytes] (const juce::FileChooser& chooser)
        {
            if (safe == nullptr) return;
            const auto destination = chooser.getResult();
            if (destination != juce::File())
            {
                if (destination.replaceWithData (bytes->getData(), bytes->getSize()))
                    safe->sendEvent ("arrangia:file-saved", juce::var());
                else safe->reportError ("The file could not be saved to that location.");
            }
            juce::MessageManager::callAsync ([safe] { if (safe != nullptr) safe->fileChooser.reset(); });
        });
}

void ArrangiaAudioProcessorEditor::importSession()
{
    if (fileChooser) { reportError ("Close the current file dialog first."); return; }
    fileChooser = std::make_unique<juce::FileChooser> ("Open ARRANGIA session",
        juce::File::getSpecialLocation (juce::File::userDocumentsDirectory), "*.json");
    const juce::Component::SafePointer<ArrangiaAudioProcessorEditor> safe (this);
    fileChooser->launchAsync (juce::FileBrowserComponent::openMode | juce::FileBrowserComponent::canSelectFiles,
        [safe] (const juce::FileChooser& chooser)
        {
            if (safe == nullptr) return;
            const auto file = chooser.getResult();
            if (file != juce::File())
            {
                if (! file.existsAsFile() || file.getSize() > maximumTransferBytes)
                    safe->reportError ("Choose an ARRANGIA session smaller than 8 MB.");
                else
                {
                    auto* payload = new juce::DynamicObject();
                    payload->setProperty ("text", file.loadFileAsString());
                    safe->sendEvent ("arrangia:import-session", juce::var (payload));
                }
            }
            juce::MessageManager::callAsync ([safe] { if (safe != nullptr) safe->fileChooser.reset(); });
        });
}

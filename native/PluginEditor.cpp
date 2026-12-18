#include "PluginEditor.h"
#include "PluginProcessor.h"
#include "HostedInstrumentRack.h"
#include "NativeSession.h"
#include "ArrangiaAssets.h"
#include <algorithm>
#include <cstring>
#include <exception>
#include <limits>
#include <stdexcept>

namespace {
constexpr int maximumTransferBytes = 8 * 1024 * 1024;
juce::File settingsDirectory()
{
    const auto custom = juce::SystemStats::getEnvironmentVariable ("ARRANGIA_SETTINGS_DIRECTORY", {});
    if (juce::File::isAbsolutePath (custom)) return juce::File (custom);
    return juce::File::getSpecialLocation (juce::File::userApplicationDataDirectory)
        .getChildFile ("Liberty Music Software/ARRANGIA");
}
juce::File preferencesFile()
{
    return settingsDirectory().getChildFile ("Preferences.json");
}
juce::String preferredLanguage()
{
    const auto file = preferencesFile();
    if (file.existsAsFile() && file.getSize() <= 8192)
    {
        const auto value = juce::JSON::parse (file.loadFileAsString())["language"].toString();
        if (value == "fr" || value == "en") return value;
    }
    return "fr";
}
bool savePreferredLanguage (const juce::String& language)
{
    const auto file = preferencesFile();
    if (file.getParentDirectory().createDirectory().failed()) return false;
    auto* settings = new juce::DynamicObject();
    settings->setProperty ("version", 1); settings->setProperty ("language", language);
    juce::TemporaryFile temporary (file);
    return temporary.getFile().replaceWithText (juce::JSON::toString (juce::var (settings), false))
        && temporary.overwriteTargetFileWithTemporary();
}
int musicianIndex (const juce::var& payload)
{
    const auto id = payload["musician"].toString();
    for (std::size_t i = 0; i < arrangia_native::musicianIds.size(); ++i)
        if (id == arrangia_native::musicianIds[i]) return static_cast<int> (i);
    throw std::invalid_argument ("Choose a valid ARRANGIA musician.");
}
}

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
    info->setProperty ("pluginHosting", true);
    info->setProperty ("language", language);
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
    const auto cache = settingsDirectory().getChildFile ("WebView2");
    cache.createDirectory();
    options = options.withBackend (juce::WebBrowserComponent::Options::Backend::webview2)
        .withWinWebView2Options (juce::WebBrowserComponent::Options::WinWebView2().withUserDataFolder (cache));
   #endif
    return options;
}

ArrangiaAudioProcessorEditor::ArrangiaAudioProcessorEditor (ArrangiaAudioProcessor& owner)
    : AudioProcessorEditor (owner), processor (owner), language (preferredLanguage())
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
        refreshUnavailableLabel();
        unavailable.setJustificationType (juce::Justification::centred);
        unavailable.setColour (juce::Label::textColourId, juce::Colour (0xffe6d3bc));
        addAndMakeVisible (unavailable);
    }
    if (processor.isStandalone())
    {
        fullscreenButton.setButtonText (localText ("Plein écran", "Full screen"));
        fullscreenButton.setColour (juce::TextButton::buttonColourId, juce::Colour (0xff704a32));
        fullscreenButton.onClick = [this] { toggleFullscreen(); };
        addAndMakeVisible (fullscreenButton);
    }
    setResizable (true, true);
    setResizeLimits (960, 640, 2560, 1700);
    setSize (1280, 850);
    lastRevision = std::numeric_limits<std::uint64_t>::max();
    lastPluginRevision = std::numeric_limits<std::uint64_t>::max();
    startTimerHz (20);
}

ArrangiaAudioProcessorEditor::~ArrangiaAudioProcessorEditor()
{
    stopTimer();
    fileChooser.reset();
    for (int slot = 0; slot < arrangia::HostedInstrumentRack::slotCount; ++slot)
        processor.hostedInstruments().closeEditor (slot);
    browser.reset();
    // Closing an editor never changes transport or stops the native processor.
}

void ArrangiaAudioProcessorEditor::paint (juce::Graphics& graphics)
{
    graphics.fillAll (juce::Colour (0xff17191d));
}

void ArrangiaAudioProcessorEditor::resized()
{
    auto area = getLocalBounds();
    if (processor.isStandalone())
    {
        auto toolbar = area.removeFromTop (30);
        fullscreenButton.setBounds (toolbar.removeFromRight (150).reduced (3));
    }
    if (browser) browser->setBounds (area);
    unavailable.setBounds (area.reduced (28));
}

void ArrangiaAudioProcessorEditor::toggleFullscreen()
{
    if (! processor.isStandalone()) return;
    if (auto* peer = getPeer())
    {
        const bool entering = ! peer->isFullScreen();
        peer->setFullScreen (entering);
        fullscreenButton.setButtonText (entering ? localText ("Quitter le plein écran", "Exit full screen")
                                                : localText ("Plein écran", "Full screen"));
    }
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

juce::String ArrangiaAudioProcessorEditor::localText (const char* french, const char* english) const
{
    return juce::String::fromUTF8 (language == "en" ? english : french);
}

void ArrangiaAudioProcessorEditor::refreshUnavailableLabel()
{
    unavailable.setText (localText (
        u8"ARRANGIA\nL\u2019interface int\u00e9gr\u00e9e n\u2019a pas pu d\u00e9marrer.\nSous Windows, installez Microsoft Edge WebView2 Runtime puis rouvrez l\u2019interface.\nLe processeur audio natif reste disponible dans l\u2019h\u00f4te.",
        "ARRANGIA\nThe embedded interface could not start.\nOn Windows, install the Microsoft Edge WebView2 Runtime and reopen the editor.\nThe native audio processor remains available to the host."), juce::dontSendNotification);
}

void ArrangiaAudioProcessorEditor::sendPlugins()
{
    if (! browser || ! browser->isShowing()) return;
    const auto revision = processor.hostedInstruments().getRevision();
    sendEvent ("arrangia:plugins", processor.hostedInstruments().getStatusForUI());
    lastPluginRevision = revision;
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
            sendPlugins();
            sendEvent ("arrangia:telemetry", processor.getTelemetryForUI());
            return;
        }
        if (action == "export-file") { exportFile (command["payload"]); return; }
        if (action == "import-session") { importSession(); return; }
        if (action == "set-language")
        {
            const auto requested = command["payload"]["language"];
            if (! requested.isString() || (requested.toString() != "fr" && requested.toString() != "en"))
                throw std::invalid_argument ("Choose French or English for the interface.");
            if (! savePreferredLanguage (requested.toString()))
                throw std::runtime_error ("The interface language could not be saved. Check access to the ARRANGIA settings folder.");
            language = requested.toString(); refreshUnavailableLabel();
            return;
        }
        if (action == "host-plugins-refresh") { sendPlugins(); return; }
        if (action == "host-plugins-scan")
        {
            processor.hostedInstruments().scanDefaultLocations();
            sendPlugins();
            return;
        }
        if (action == "host-plugins-cancel")
        {
            processor.hostedInstruments().cancelScan();
            sendPlugins();
            return;
        }
        if (action.startsWith ("host-plugin-"))
        {
            const auto payload = command["payload"];
            const int slot = musicianIndex (payload);
            auto& rack = processor.hostedInstruments();
            if (action == "host-plugin-browse") { browsePlugin (slot); return; }
            if (action == "host-plugin-load")
            {
                const auto id = payload["pluginId"].toString();
                if (id.isEmpty() || id.length() > 4096) throw std::invalid_argument ("Choose an instrument from the plug-in list.");
                rack.load (slot, id);
                processor.activateLocalMusician (slot);
            }
            else if (action == "host-plugin-remove") { rack.remove (slot); processor.activateLocalMusician (slot); }
            else if (action == "host-plugin-editor") rack.showEditor (slot);
            else if (action == "host-plugin-bypass")
            {
                if (! payload["bypassed"].isBool()) throw std::invalid_argument ("Invalid plug-in bypass value.");
                rack.setBypassed (slot, static_cast<bool> (payload["bypassed"]));
            }
            else throw std::invalid_argument ("Unknown hosted instrument command.");
            sendPlugins();
            sendSession();
            return;
        }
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
    if (lastPluginRevision != processor.hostedInstruments().getRevision()) sendPlugins();
    sendEvent ("arrangia:telemetry", processor.getTelemetryForUI());
}

void ArrangiaAudioProcessorEditor::browsePlugin (int musician)
{
    juce::ignoreUnused (musician); // The open UI chooser retains its selected musician.
    if (fileChooser) { reportError ("Close the current file dialog first."); return; }
   #if JUCE_MAC
    const auto location = juce::File ("/Library/Audio/Plug-Ins/VST3");
    const juce::String filter = "*.vst3;*.component";
   #else
    const auto location = juce::File::getSpecialLocation (juce::File::globalApplicationsDirectory).getChildFile ("Common Files/VST3");
    const juce::String filter = "*.vst3";
   #endif
    fileChooser = std::make_unique<juce::FileChooser> (localText (
        "Choisir un instrument VST3/AU ou un dossier de plug-ins",
        "Choose a VST3/AU instrument or a plug-in folder"), location, filter);
    const juce::Component::SafePointer<ArrangiaAudioProcessorEditor> safe (this);
    fileChooser->launchAsync (juce::FileBrowserComponent::openMode | juce::FileBrowserComponent::canSelectFiles
                             | juce::FileBrowserComponent::canSelectDirectories,
        [safe] (const juce::FileChooser& chooser)
        {
            if (safe == nullptr) return;
            const auto file = chooser.getResult();
            if (file != juce::File())
            {
                try { safe->processor.hostedInstruments().scanFile (file); }
                catch (const std::exception& error) { safe->reportError (juce::String::fromUTF8 (error.what())); }
            }
            safe->sendPlugins();
            juce::MessageManager::callAsync ([safe] { if (safe != nullptr) safe->fileChooser.reset(); });
        });
}

void ArrangiaAudioProcessorEditor::exportFile (const juce::var& payload)
{
    if (fileChooser) { reportError ("Close the current file dialog first."); return; }
    const auto name = juce::File::createLegalFileName (payload.getProperty ("filename", juce::var()).toString());
    const auto encoded = payload.getProperty ("base64", juce::var()).toString();
    if ((name != "ARRANGIA-session.json" && name != "ARRANGIA-arrangement.mid" && name != "ARRANGIA-plugin-diagnostic.json")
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
    fileChooser = std::make_unique<juce::FileChooser> (localText ("Enregistrer le fichier ARRANGIA", "Save ARRANGIA file"),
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
    fileChooser = std::make_unique<juce::FileChooser> (localText ("Ouvrir une session ARRANGIA", "Open ARRANGIA session"),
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

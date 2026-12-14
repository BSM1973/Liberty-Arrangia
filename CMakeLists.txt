cmake_minimum_required(VERSION 3.22)

project(ARRANGIA VERSION 0.3.1 LANGUAGES C CXX)

include(CTest)
option(ARRANGIA_CORE_ONLY "Build the portable synth and its tests without JUCE" OFF)
set(ARRANGIA_JUCE_SOURCE_DIR "" CACHE PATH "An existing checkout of the pinned JUCE revision")
set(ARRANGIA_JUCE_REVISION "e929d107f59a7d14d826236bbe66fcc4ee46fdc8")

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

add_library(ArrangiaSynth STATIC
    native/core/ArrangiaSynth.cpp
    native/core/ArrangiaSynth.h)
target_include_directories(ArrangiaSynth PUBLIC native/core)
target_compile_features(ArrangiaSynth PUBLIC cxx_std_17)
set_target_properties(ArrangiaSynth PROPERTIES POSITION_INDEPENDENT_CODE ON)

if(BUILD_TESTING)
    add_executable(ArrangiaSynthTests native/tests/SynthTests.cpp)
    target_link_libraries(ArrangiaSynthTests PRIVATE ArrangiaSynth)
    add_test(NAME ArrangiaSynthTests COMMAND ArrangiaSynthTests)
    set_tests_properties(ArrangiaSynthTests PROPERTIES TIMEOUT 90)
endif()

if(ARRANGIA_CORE_ONLY)
    message(STATUS "ARRANGIA: portable synthesis core only; JUCE and UI assets are not required")
    return()
endif()

if(NOT APPLE AND NOT WIN32)
    message(FATAL_ERROR
        "The native editor targets macOS and Windows. Use -DARRANGIA_CORE_ONLY=ON "
        "to compile and test the portable synthesis core on this system.")
endif()

foreach(asset dist/ARRANGIA.html native/generated/default_session.json)
    if(NOT EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/${asset}")
        message(FATAL_ERROR "Missing ${asset}. Run npm run native:prepare before configuring CMake.")
    endif()
endforeach()

if(ARRANGIA_JUCE_SOURCE_DIR)
    if(NOT EXISTS "${ARRANGIA_JUCE_SOURCE_DIR}/CMakeLists.txt")
        message(FATAL_ERROR "ARRANGIA_JUCE_SOURCE_DIR must point to a JUCE source checkout.")
    endif()
    find_package(Git QUIET)
    if(Git_FOUND AND EXISTS "${ARRANGIA_JUCE_SOURCE_DIR}/.git")
        execute_process(COMMAND "${GIT_EXECUTABLE}" -C "${ARRANGIA_JUCE_SOURCE_DIR}" rev-parse HEAD
            OUTPUT_VARIABLE juce_checkout_revision OUTPUT_STRIP_TRAILING_WHITESPACE
            RESULT_VARIABLE juce_revision_result)
        if(NOT juce_revision_result EQUAL 0 OR NOT juce_checkout_revision STREQUAL ARRANGIA_JUCE_REVISION)
            message(FATAL_ERROR "Use the pinned JUCE revision ${ARRANGIA_JUCE_REVISION}; found ${juce_checkout_revision}.")
        endif()
    endif()
    add_subdirectory("${ARRANGIA_JUCE_SOURCE_DIR}" "${CMAKE_BINARY_DIR}/JUCE" EXCLUDE_FROM_ALL)
else()
    include(FetchContent)
    FetchContent_Declare(JUCE
        GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
        GIT_TAG ${ARRANGIA_JUCE_REVISION}
        GIT_PROGRESS TRUE)
    FetchContent_MakeAvailable(JUCE)
endif()

set(arrangia_formats VST3 Standalone)
set(arrangia_needs_webview2 FALSE)
if(APPLE)
    list(PREPEND arrangia_formats AU)
endif()
if(WIN32)
    set(arrangia_needs_webview2 TRUE)
endif()

juce_add_binary_data(ArrangiaEmbeddedAssets
    HEADER_NAME ArrangiaAssets.h
    NAMESPACE ArrangiaAssets
    SOURCES
        dist/ARRANGIA.html
        native/generated/default_session.json)
set_target_properties(ArrangiaEmbeddedAssets PROPERTIES POSITION_INDEPENDENT_CODE ON)

juce_add_plugin(ARRANGIA
    VERSION ${PROJECT_VERSION}
    COMPANY_NAME "Liberty Music Software"
    BUNDLE_ID "com.libertymusicsoftware.arrangia"
    PLUGIN_MANUFACTURER_CODE Lbms
    PLUGIN_CODE Arng
    PRODUCT_NAME "ARRANGIA"
    DESCRIPTION "ARRANGIA intelligent virtual band"
    IS_SYNTH TRUE
    NEEDS_MIDI_INPUT TRUE
    NEEDS_MIDI_OUTPUT TRUE
    IS_MIDI_EFFECT FALSE
    EDITOR_WANTS_KEYBOARD_FOCUS TRUE
    COPY_PLUGIN_AFTER_BUILD FALSE
    NEEDS_WEB_BROWSER TRUE
    NEEDS_WEBVIEW2 ${arrangia_needs_webview2}
    NEEDS_CURL FALSE
    FORMATS ${arrangia_formats}
    VST3_CATEGORIES Instrument Synth)

target_sources(ARRANGIA PRIVATE
    native/PluginProcessor.cpp
    native/PluginProcessor.h
    native/NativeSession.cpp
    native/NativeSession.h
    native/PluginEditor.cpp
    native/PluginEditor.h)
target_include_directories(ARRANGIA PUBLIC native)
target_compile_definitions(ARRANGIA PUBLIC
    JUCE_WEB_BROWSER=1
    JUCE_USE_CURL=0
    JUCE_VST3_CAN_REPLACE_VST2=0
    $<$<PLATFORM_ID:Windows>:JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING=1>)
target_link_libraries(ARRANGIA
    PRIVATE
        ArrangiaSynth
        ArrangiaEmbeddedAssets
        juce::juce_audio_utils
        juce::juce_gui_extra
    PUBLIC
        juce::juce_recommended_config_flags
        juce::juce_recommended_warning_flags)

if(BUILD_TESTING)
    # Link the same shared processor implementation as the plugin wrappers.
    # No editor or audio device is opened by this console test executable.
    add_executable(ArrangiaProcessorTests native/tests/ProcessorTests.cpp)
    target_include_directories(ArrangiaProcessorTests PRIVATE "${JUCE_MODULES_DIR}")
    target_compile_definitions(ArrangiaProcessorTests PRIVATE
        JUCE_GLOBAL_MODULE_SETTINGS_INCLUDED=1
        JucePlugin_Build_Standalone=0)
    target_link_libraries(ArrangiaProcessorTests PRIVATE ARRANGIA ArrangiaEmbeddedAssets)
    add_test(NAME ArrangiaProcessorTests COMMAND ArrangiaProcessorTests)
    set_tests_properties(ArrangiaProcessorTests PROPERTIES TIMEOUT 90)

    # Compile a separate JUCE host. Linking ARRANGIA here would only test its
    # shared implementation again, rather than loading the packaged VST3.
    juce_add_console_app(ArrangiaPluginHostTests
        PRODUCT_NAME "ArrangiaPluginHostTests"
        COMPANY_NAME "Liberty Music Software"
        NEEDS_CURL FALSE
        NEEDS_WEB_BROWSER FALSE)
    target_sources(ArrangiaPluginHostTests PRIVATE native/tests/PluginHostTests.cpp)
    target_compile_definitions(ArrangiaPluginHostTests PRIVATE
        JUCE_PLUGINHOST_VST3=1
        JUCE_PLUGINHOST_VST=0
        JUCE_PLUGINHOST_AU=0
        JUCE_WEB_BROWSER=0
        JUCE_USE_CURL=0)
    target_link_libraries(ArrangiaPluginHostTests PRIVATE
        juce::juce_audio_processors
        juce::juce_recommended_config_flags
        juce::juce_recommended_warning_flags)
    add_dependencies(ArrangiaPluginHostTests ARRANGIA_VST3)
    add_test(NAME ArrangiaPluginHostTests COMMAND ArrangiaPluginHostTests
        --plugin "$<GENEX_EVAL:$<TARGET_PROPERTY:ARRANGIA_VST3,JUCE_PLUGIN_ARTEFACT_FILE>>"
        --output "${CMAKE_BINARY_DIR}/vst3-results.json")
    set_tests_properties(ArrangiaPluginHostTests PROPERTIES TIMEOUT 120)

    # A real native application supplies the event loop and desktop window that
    # WKWebView/WebView2 require. Reuse the production editor and JUCE modules.
    juce_add_gui_app(ArrangiaEditorTests
        PRODUCT_NAME "ArrangiaEditorTests"
        COMPANY_NAME "Liberty Music Software"
        BUNDLE_ID "com.libertymusicsoftware.arrangia.editor-tests"
        NEEDS_WEB_BROWSER TRUE
        NEEDS_WEBVIEW2 ${arrangia_needs_webview2}
        NEEDS_CURL FALSE)
    target_sources(ArrangiaEditorTests PRIVATE native/tests/EditorTests.cpp)
    target_include_directories(ArrangiaEditorTests PRIVATE "${JUCE_MODULES_DIR}")
    # ARRANGIA exports JUCE_STANDALONE_APPLICATION=JucePlugin_Build_Standalone.
    # Avoid a second spelling of that macro from juce_add_gui_app.
    get_target_property(arrangia_editor_test_definitions ArrangiaEditorTests COMPILE_DEFINITIONS)
    list(REMOVE_ITEM arrangia_editor_test_definitions JUCE_STANDALONE_APPLICATION=1)
    set_property(TARGET ArrangiaEditorTests PROPERTY COMPILE_DEFINITIONS "${arrangia_editor_test_definitions}")
    target_compile_definitions(ArrangiaEditorTests PRIVATE
        JUCE_GLOBAL_MODULE_SETTINGS_INCLUDED=1
        JucePlugin_Build_Standalone=1
        JUCE_USE_CUSTOM_PLUGIN_STANDALONE_APP=1)
    target_link_libraries(ArrangiaEditorTests PRIVATE ARRANGIA ArrangiaEmbeddedAssets)
    add_test(NAME ArrangiaEditorTests COMMAND ArrangiaEditorTests
        --output "${CMAKE_BINARY_DIR}/editor-evidence")
    set_tests_properties(ArrangiaEditorTests PROPERTIES TIMEOUT 210 RUN_SERIAL TRUE)
endif()

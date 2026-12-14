#pragma once

#include <juce_events/juce_events.h>
#include <exception>
#include <optional>
#include <stdexcept>
#include <type_traits>
#include <utility>

namespace arrangia
{
// Invoke before taking any host/session/slot locks. Hosted VST3 state methods
// need the message thread, and JUCE may acquire its message lock internally.
template <typename Capture>
auto captureOnMessageThread (Capture&& capture) -> std::invoke_result_t<Capture&>
{
    using Result = std::invoke_result_t<Capture&>;
    static_assert (! std::is_reference_v<Result>, "State captures must return a value or void");

    auto* manager = juce::MessageManager::getInstanceWithoutCreating();
    // Initial empty snapshots must not create a message loop. A caller that
    // already owns the message lock cannot wait for the suspended thread.
    if (manager == nullptr || manager->isThisTheMessageThread()
        || manager->currentThreadHasLockedMessageManager())
        return capture();

    using StoredResult = std::conditional_t<std::is_void_v<Result>, bool, Result>;
    struct Invocation
    {
        Capture& capture;
        std::optional<StoredResult> result;
        std::exception_ptr error;
    } invocation { capture, {}, {} };

    const auto callback = [] (void* context) -> void*
    {
        auto& call = *static_cast<Invocation*> (context);
        try
        {
            if constexpr (std::is_void_v<Result>)
            {
                call.capture();
                call.result.emplace (true);
            }
            else
            {
                call.result.emplace (call.capture());
            }
        }
        catch (...)
        {
            // Never unwind through the native message dispatcher. Re-throw on
            // the synchronous caller after JUCE signals callback completion.
            call.error = std::current_exception();
        }
        return context;
    };

    if (manager->callFunctionOnMessageThread (callback, &invocation) != &invocation)
        throw std::runtime_error ("ARRANGIA could not dispatch the state capture to the native message thread.");
    if (invocation.error != nullptr)
        std::rethrow_exception (invocation.error);
    if constexpr (! std::is_void_v<Result>)
        return std::move (invocation.result.value());
}
} // namespace arrangia

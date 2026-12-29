cmake_minimum_required(VERSION 3.20)
project(CaihengGeometry LANGUAGES CXX)

find_package(Threads REQUIRED)
find_package(OpenCASCADE 7.9.3 EXACT CONFIG REQUIRED COMPONENTS
    FoundationClasses ModelingData ModelingAlgorithms Visualization ApplicationFramework DataExchange)
if(NOT OpenCASCADE_BUILD_SHARED_LIBS)
    message(FATAL_ERROR "Use a shared Open CASCADE Technology 7.9.3 SDK")
endif()

add_executable(chstep reader.cpp)
add_executable(chverify verify.cpp)
foreach(tool IN ITEMS chstep chverify)
    target_compile_features(${tool} PRIVATE cxx_std_17)
    target_link_libraries(${tool} PRIVATE Threads::Threads TKDESTEP TKMesh TKXCAF TKShHealing)
    if(WIN32)
        target_compile_definitions(${tool} PRIVATE _WIN32_WINNT=0x0A00 NOMINMAX _USE_MATH_DEFINES UNICODE _UNICODE)
    endif()
    if(MSVC)
        target_compile_options(${tool} PRIVATE /utf-8 /bigobj)
    endif()
endforeach()
target_link_libraries(chverify PRIVATE TKBO)

# Keep the SDK installed on this machine. On Windows, make its DLLs visible
# to the local helpers without changing either process or system PATH.
if(WIN32)
    if(CMAKE_VERSION VERSION_LESS 3.21)
        message(FATAL_ERROR "Windows needs CMake 3.21+ for TARGET_RUNTIME_DLLS")
    endif()
    add_custom_target(copy_runtime ALL
        COMMAND ${CMAKE_COMMAND} -E copy_if_different $<TARGET_RUNTIME_DLLS:chverify> $<TARGET_FILE_DIR:chverify>
        COMMAND_EXPAND_LISTS VERBATIM)
    add_dependencies(copy_runtime chstep chverify)
endif()

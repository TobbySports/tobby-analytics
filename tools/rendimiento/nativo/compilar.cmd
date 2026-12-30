@echo off
setlocal
rem Ejecutar desde una consola x64 de Visual Studio, dentro del directorio de salida.
rem Primer argumento: ruta a amf/public/include del SDK de AMD.
if not exist "%~1\core\Factory.h" exit /b 2
fxc /nologo /O3 /T vs_5_0 /E vs /Fh vs.h /Vn g_vs "%~dp0dibujo.hlsl" >nul || exit /b 1
fxc /nologo /O3 /T ps_5_0 /E psY /Fh psY.h /Vn g_psY "%~dp0dibujo.hlsl" >nul || exit /b 1
fxc /nologo /O3 /T ps_5_0 /E psUV /Fh psUV.h /Vn g_psUV "%~dp0dibujo.hlsl" >nul || exit /b 1
cl /nologo /EHsc /MD /O2 /std:c++17 /I"%~1" /I. /c "%~dp0amf.cpp" /Foamf.obj || exit /b 1
rustc --edition 2021 -O "%~dp0main.rs" -C link-arg=amf.obj -l d3d11 -l user32 -l ole32 -o compositor.exe
exit /b %errorlevel%

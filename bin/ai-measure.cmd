@echo off
rem The flag of the virtual file system: node:vfs of Node.js is experimental, and Node.js
rem gives the module only with the flag. The scripts of the house turn it on, so the
rem programs of Code Mode may use the VFS.
rem
rem The flag is unknown to the Node.js older than 26.4, and there it is a fatal error.
rem So the version is asked first, and the flag is put only where it is known.
setlocal
rem The temp of the house: the RAM disk, when the machine has one. The disk of the
rem system is not touched, so a run does not spoil the SSD.
if exist R:\Temp\ (
  set TEMP=R:\Temp
  set TMP=R:\Temp
)
set "NODE_EXE="
for %%I in (node.exe) do set "NODE_EXE=%%~$PATH:I"
if not defined NODE_EXE (
  echo ai-measure: node.exe not found on PATH 1>&2
  exit /b 9009
)
set "VFS_FLAG="
for /f "usebackq delims=" %%V in (`node -p "process.versions.node.split('.').slice(0,2).map(Number).join('.')"`) do set "NODE_VERSION=%%V"
for /f "tokens=1,2 delims=." %%A in ("%NODE_VERSION%") do (
  if %%A GTR 26 set "VFS_FLAG=--experimental-vfs"
  if %%A EQU 26 if %%B GEQ 4 set "VFS_FLAG=--experimental-vfs"
)
if defined VFS_FLAG (
  if defined NODE_OPTIONS (
    set "NODE_OPTIONS=%NODE_OPTIONS% %VFS_FLAG%"
  ) else (
    set "NODE_OPTIONS=%VFS_FLAG%"
  )
)
rem The flag must reach the process of Node.js, and endlocal kills everything that was
rem declared inside it. So endlocal is at the end, and the run is inside.
"%NODE_EXE%" "%~dp0ai-measure.js" %*
set "CODE=%ERRORLEVEL%"
endlocal & exit /b %CODE%

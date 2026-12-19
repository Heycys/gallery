# Gallery desktop installer's own steps (docs/desktop.md "The installer").
# electron-builder includes this file (nsis.include in electron-builder.yml) into the installer and into the uninstaller, and calls the
# macros below at its hooks; each is written to work in both, so only plain instructions and LogicLib are used (no un. functions).
#
#   customCheckAppRunning   (installer, before files are unpacked; uninstaller, before they are deleted) replaces electron-builder's
#                           "end Gallery.exe": what runs from the install folder is ended gently (nsis/gallery-installer.ps1 Stop:
#                           the window asked to close, the service stopped with `gallery stop`, the rest ended), never the
#                           npm package's service or any other program
#   customInstall           the commands folder (resources\bin) added to the user's PATH; Gallery made a candidate in the system's
#                           lists of programs for the file types of main/file-types.json (gallery-installer.ps1 AssocAdd: never
#                           a file type's default program)
#   customUnInstall         the login item (HKCU Run HeycysGallery) taken away by `gallery startup unregister`, which removes it
#                           only when it runs this install; the commands folder taken out of the PATH; Gallery's own registrations
#                           of the file types taken away, and nothing else, not those that run another install of Gallery that is
#                           still there (gallery-installer.ps1 AssocRemove)
#
# Switches of the installer and uninstaller, besides electron-builder's (/S, /D=):
#   /NOPATH       the PATH is neither added to nor taken from
#   /NOSHORTCUTS  no desktop and Start menu shortcut is made, none is removed (they are made, and removed, in a temporary place)
#   /NOASSOC      the file types are neither registered nor unregistered (an update with it leaves the last registration as it was)
# and the environment variables the tests use (nothing sets them for a person):
#   GALLERY_INSTALLER_LOG      a file the installer appends what it did to
#   GALLERY_INSTALLER_ENV_KEY  an HKCU subkey used in place of "Environment" for the PATH
#   GALLERY_INSTALLER_CLASSES_KEY  an HKCU subkey used in place of "Software" for the file types' registrations (its Classes,
#                              HeycysGallery and RegisteredApplications); with it, the system is not told that they changed
#   GALLERY_AUTOSTART_NAME     not read here: the `gallery startup unregister` that customUnInstall runs inherits it and takes the login
#                              item of that name (GalleryTest-…) in place of HeycysGallery (src/shared/startup.mjs)
# A silent update (an installer over an installed Gallery, which runs the old uninstaller with --updated) leaves the login item, the
# PATH and the file types' registrations as they are: the new files take the old ones' places, and the new installer's AssocAdd points
# the registrations at them (setting values, never deleting a key: the program the person chose for a file type stays chosen).

!define GALLERY_NSIS_DIR "${__FILEDIR__}"

# One line to the file GALLERY_INSTALLER_LOG names, when it is set.
!macro galleryLog TEXT
  Push $R8
  Push $R9
  ReadEnvStr $R9 GALLERY_INSTALLER_LOG
  ${If} $R9 != ""
    ClearErrors
    FileOpen $R8 "$R9" a
    ${IfNot} ${Errors}
      FileSeek $R8 0 END
      FileWrite $R8 "${TEXT}$\r$\n"
      FileClose $R8
    ${EndIf}
    ClearErrors
  ${EndIf}
  Pop $R9
  Pop $R8
!macroend

# The helper script and the list of file types in $PLUGINSDIR: the installer carries them, the uninstaller finds them in the install it
# removes (resources\installer, electron-builder.yml's extraResources), before its files are deleted.
!macro galleryHelper
  InitPluginsDir
  !ifndef BUILD_UNINSTALLER
    File "/oname=$PLUGINSDIR\gallery-installer.ps1" "${GALLERY_NSIS_DIR}\gallery-installer.ps1"
    File "/oname=$PLUGINSDIR\file-types.json" "${GALLERY_NSIS_DIR}\..\main\file-types.json"
  !else
    ${If} ${FileExists} "$INSTDIR\resources\installer\gallery-installer.ps1"
      CopyFiles /SILENT "$INSTDIR\resources\installer\gallery-installer.ps1" "$PLUGINSDIR\gallery-installer.ps1"
    ${EndIf}
    ${If} ${FileExists} "$INSTDIR\resources\installer\file-types.json"
      CopyFiles /SILENT "$INSTDIR\resources\installer\file-types.json" "$PLUGINSDIR\file-types.json"
    ${EndIf}
  !endif
!macroend

# The system told that file types' registrations changed (SHCNE_ASSOCCHANGED, SHCNF_FLUSH), unless a test keeps them in a key of its own.
!macro galleryAssocChanged
  ReadEnvStr $R9 GALLERY_INSTALLER_CLASSES_KEY
  ${If} $R9 == ""
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
  ${EndIf}
!macroend

# Runs the helper's ACTION, hidden: $0 gets its exit code ("error" or "timeout" when it could not run), $1 what it printed.
!macro galleryHelperRun ACTION
  System::Call 'kernel32::GetCurrentProcessId() i .r9'
  ${If} ${FileExists} "$PLUGINSDIR\gallery-installer.ps1"
    nsExec::ExecToStack /TIMEOUT=120000 '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\gallery-installer.ps1" -Action ${ACTION} -SelfPid $9'
    Pop $0
    Pop $1
  ${Else}
    StrCpy $0 "error"
    StrCpy $1 "the helper script is not there"
  ${EndIf}
  !insertmacro galleryLog "${ACTION}: exit $0, $1"
!macroend

!macro customCheckAppRunning
  !insertmacro galleryHelper
  !ifndef BUILD_UNINSTALLER
    # /NOSHORTCUTS: the shortcuts electron-builder makes next are made in the installer's temporary folder instead.
    ${StdUtils.TestParameter} $R9 "NOSHORTCUTS"
    ${If} $R9 == "true"
      StrCpy $newStartMenuLink "$PLUGINSDIR\Gallery-start-menu.lnk"
      StrCpy $newDesktopLink "$PLUGINSDIR\Gallery-desktop.lnk"
    ${EndIf}
  !endif
  System::Call 'kernel32::SetEnvironmentVariableW(w "GALLERY_INSTDIR", w "$INSTDIR")'
  !insertmacro galleryHelperRun "Find"
  ${If} $0 == 1
    # Something of Gallery runs from this folder. A person is asked first (as electron-builder asks); a silent run, and an update, go on.
    ${IfNot} ${Silent}
    ${AndIfNot} ${isUpdated}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK galleryStopRunning_go
      Quit
      galleryStopRunning_go:
    ${EndIf}
    DetailPrint "$(appClosing)"
    StrCpy $R7 0
    ${Do}
      IntOp $R7 $R7 + 1
      !insertmacro galleryHelperRun "Stop"
      ${If} $0 == 0
        ${ExitDo}
      ${EndIf}
      # Still running: a person may close it and try again; a silent run says so and stops.
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY galleryStopRunning_again
      SetErrorLevel 2
      Quit
      galleryStopRunning_again:
    ${Loop}
  ${EndIf}
!macroend

!macro customInstall
  !insertmacro galleryHelper
  ${StdUtils.TestParameter} $R9 "NOPATH"
  ${If} $R9 != "true"
    System::Call 'kernel32::SetEnvironmentVariableW(w "GALLERY_BIN_DIR", w "$INSTDIR\resources\bin")'
    !insertmacro galleryHelperRun "PathAdd"
    # The programs already open hear of the change (unless a test keeps it out of the real PATH).
    ReadEnvStr $R9 GALLERY_INSTALLER_ENV_KEY
    ${If} $R9 == ""
      System::Call 'user32::SendMessageTimeoutW(i 0xffff, i 0x1a, i 0, w "Environment", i 2, i 5000, *i .r0)'
    ${EndIf}
  ${EndIf}
  # The file types: Gallery a candidate in the system's Open with lists and Default apps settings, never a default program. An update
  # runs this too, over the last registration: the command and the icons then point at the new files.
  ${StdUtils.TestParameter} $R9 "NOASSOC"
  ${If} $R9 != "true"
    System::Call 'kernel32::SetEnvironmentVariableW(w "GALLERY_EXE", w "$INSTDIR\${APP_EXECUTABLE_FILENAME}")'
    System::Call 'kernel32::SetEnvironmentVariableW(w "GALLERY_ASSOC_TYPES", w "$PLUGINSDIR\file-types.json")'
    # The names written in the installer's language: 2052 is zh_CN (installerLanguages in electron-builder.yml), else English.
    ${If} $LANGUAGE == 2052
      System::Call 'kernel32::SetEnvironmentVariableW(w "GALLERY_INSTALLER_LANG", w "zh")'
    ${Else}
      System::Call 'kernel32::SetEnvironmentVariableW(w "GALLERY_INSTALLER_LANG", w "en")'
    ${EndIf}
    !insertmacro galleryHelperRun "AssocAdd"
    !insertmacro galleryAssocChanged
  ${EndIf}
!macroend

!macro customUnInstall
  !ifdef BUILD_UNINSTALLER
    !insertmacro galleryHelper
    ${StdUtils.TestParameter} $R9 "NOSHORTCUTS"
    ${If} $R9 == "true"
      StrCpy $oldStartMenuLink "$PLUGINSDIR\Gallery-start-menu.lnk"
      StrCpy $oldDesktopLink "$PLUGINSDIR\Gallery-desktop.lnk"
    ${EndIf}
    ${IfNot} ${isUpdated}
      # The login item: taken away by the app's own command, which reads what the item runs and removes it only when that is this
      # install (the npm package's, or another folder's, is not touched). Before the files go, because the command is one of them.
      ${If} ${FileExists} "$INSTDIR\resources\node\node.exe"
      ${AndIf} ${FileExists} "$INSTDIR\resources\gallery\bin\gallery.mjs"
        nsExec::ExecToStack /TIMEOUT=60000 '"$INSTDIR\resources\node\node.exe" "$INSTDIR\resources\gallery\bin\gallery.mjs" startup unregister'
        Pop $0
        Pop $1
        !insertmacro galleryLog "startup unregister: exit $0, $1"
      ${EndIf}
      ${StdUtils.TestParameter} $R9 "NOPATH"
      ${If} $R9 != "true"
        System::Call 'kernel32::SetEnvironmentVariableW(w "GALLERY_BIN_DIR", w "$INSTDIR\resources\bin")'
        !insertmacro galleryHelperRun "PathRemove"
        ReadEnvStr $R9 GALLERY_INSTALLER_ENV_KEY
        ${If} $R9 == ""
          System::Call 'user32::SendMessageTimeoutW(i 0xffff, i 0x1a, i 0, w "Environment", i 2, i 5000, *i .r0)'
        ${EndIf}
      ${EndIf}
      # The file types: what AssocAdd registered, and only that (the record it kept and the list, the identifiers of Gallery's own name;
      # another program's values, and an extension's default program unless it names one of Gallery's identifiers, are left).
      ${StdUtils.TestParameter} $R9 "NOASSOC"
      ${If} $R9 != "true"
        System::Call 'kernel32::SetEnvironmentVariableW(w "GALLERY_EXE", w "$INSTDIR\${APP_EXECUTABLE_FILENAME}")'
        ${If} ${FileExists} "$PLUGINSDIR\file-types.json"
          System::Call 'kernel32::SetEnvironmentVariableW(w "GALLERY_ASSOC_TYPES", w "$PLUGINSDIR\file-types.json")'
        ${Else}
          System::Call 'kernel32::SetEnvironmentVariableW(w "GALLERY_ASSOC_TYPES", w "")'
        ${EndIf}
        !insertmacro galleryHelperRun "AssocRemove"
        !insertmacro galleryAssocChanged
      ${EndIf}
    ${EndIf}
  !endif
!macroend

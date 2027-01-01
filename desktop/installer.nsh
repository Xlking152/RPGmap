; UserData is outside $INSTDIR and must never be passed to RemoveFiles or RMDir.
!include "TextFunc.nsh"
!include "StrFunc.nsh"

!ifndef RPGMAP_PROFILE
  !define RPGMAP_PROFILE "RPGmap"
!endif

; Previous uninstallers only handle PROGRAM-FILES.txt. Before an in-place
; upgrade, recover the one known old loose archive, never a whole directory.
; Hashes are the official 3.1/3.2 SHA256SUMS and deterministic exports from
; the tagged 3.3.0 to 3.6.1 sources. Leave all unknown bytes in place.
!macro rpgmapPreserveLegacyMap recoveryRoot
  StrCpy $0 "$INSTDIR\resources\Lanzhou-1.1.5.rpgmap"
  IfFileExists "$0" 0 rpgmap_legacy_done
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR") i.r1'
  IntOp $1 $1 & 0x400
  StrCmp $1 0 0 rpgmap_legacy_done
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\resources") i.r1'
  IntOp $1 $1 & 0x400
  StrCmp $1 0 0 rpgmap_legacy_done
  System::Call 'kernel32::GetFileAttributesW(w r0) i.r1'
  IntOp $1 $1 & 0x410
  StrCmp $1 0 0 rpgmap_legacy_done
  ${StdUtils.HashFile} $1 "SHA2-256" "$0"
  StrCmp $1 "fff8e0f59867c9afebb41a8d002bb4ab14697ec8a36bd49fd2a910cb94c02097" rpgmap_legacy_known
  StrCmp $1 "eb1fa1697c1b8b7b9577f5f7402f7506c781fe03122270f07dcea361b08792e0" rpgmap_legacy_known
  StrCmp $1 "21bbd4d64246a8ca6e1f3046792544f66d9d93b633250db2752cc8cb3696f482" rpgmap_legacy_known
  StrCmp $1 "59108411f0a3860e4c00df90b43d35f691e3a9b5e2b78602fde9906c8ab46c15" rpgmap_legacy_known
  StrCmp $1 "3019e92da8dd65014f07846bcaf42155318a5ffb3b3d22c055d200165e91a7e8" rpgmap_legacy_known
  StrCmp $1 "868f51481f9431db052b8be603ee3d8b02c4dbdda7ff23f98f98cfd1a24b6a33" rpgmap_legacy_known
  StrCmp $1 "f7f4e89147332ddb45220c04743e5a94de00af0695dbfc8cf5898998dc34ce5d" rpgmap_legacy_known
  StrCmp $1 "3fb6bf5a8ef141eff3bd3d5a072c90d55450ac7217082d9d6470178aa5531901" rpgmap_legacy_known
  StrCmp $1 "d114a923a049346d65a86f4023b5a2f5b2f89352eab6fe7e5d232a548c41a3c1" 0 rpgmap_legacy_done
  rpgmap_legacy_known:
    CreateDirectory "${recoveryRoot}"
    System::Call 'kernel32::GetFileAttributesW(w "${recoveryRoot}") i.r2'
    IntOp $2 $2 & 0x400
    StrCmp $2 0 0 rpgmap_legacy_failed
    System::Call 'kernel32::GetTickCount() i.r2'
    StrCpy $3 "${recoveryRoot}\LegacyMap-${VERSION}-$2"
    System::Call 'kernel32::CreateDirectoryW(w r3, p 0) i.r2'
    StrCmp $2 1 0 rpgmap_legacy_failed
    ClearErrors
    FileOpen $4 "$3\ORIGIN.txt" w
    IfErrors rpgmap_legacy_failed
    FileWriteUTF16LE /BOM $4 "$0$\r$\nSHA256 $1$\r$\n"
    FileClose $4
    IfErrors rpgmap_legacy_failed
    ; COPY_ALLOWED | WRITE_THROUGH permits another drive, never replacement.
    StrCpy $4 "$3\Lanzhou-1.1.5.rpgmap"
    System::Call 'kernel32::MoveFileExW(w r0, w r4, i 10) i.r2'
    StrCmp $2 1 0 rpgmap_legacy_failed
    ${StdUtils.HashFile} $2 "SHA2-256" "$4"
    StrCmp $1 $2 rpgmap_legacy_done
  rpgmap_legacy_failed:
    Abort "RPGmap could not preserve a legacy archive in ProgramRecovery. Check the installation and recovery directories before retrying."
  rpgmap_legacy_done:
!macroend

!macro customCheckAppRunning
  !ifndef BUILD_UNINSTALLER
    !if "${RPGMAP_PROFILE}" == "RPGmap"
      IfFileExists "$INSTDIR\RPGmapDev.exe" 0 +2
        Abort "Select a stable installation directory outside RPGmapDev."
    !endif
  !endif
  ; Request shutdown through Electron's single-instance channel. Never kill the
  ; runtime: persistence must finish before either replacement or uninstall.
  ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R8
  ${If} $R8 == 0
    IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 rpgmap_close_failed
    nsExec::Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --rpgmap-exit-existing'
    Pop $R9
    StrCpy $R9 0
    rpgmap_wait_close:
      Sleep 250
      ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R8
      StrCmp $R8 0 0 rpgmap_close_complete
      IntOp $R9 $R9 + 1
      IntCmp $R9 120 rpgmap_close_failed rpgmap_wait_close rpgmap_close_failed
    rpgmap_close_failed:
      MessageBox MB_OK|MB_ICONEXCLAMATION "RPGmap has not finished saving. Close RPGmap normally, then run this installer again." /SD IDOK
      Abort "RPGmap is still running. Program files have not been replaced."
    rpgmap_close_complete:
  ${EndIf}
  !if "${RPGMAP_PROFILE}" == "RPGmap"
  !ifndef BUILD_UNINSTALLER
    ReadRegStr $R8 HKCU "Software\${APP_GUID}" "InstallLocation"
    ${If} $R8 == $INSTDIR
    ${AndIf} ${FileExists} "$INSTDIR\resources\PROGRAM-FILES.txt"
    ${AndIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      !insertmacro rpgmapPreserveLegacyMap "$LOCALAPPDATA\RPGmap\ProgramRecovery"
    ${EndIf}
  !endif
  !endif
!macroend
!ifdef BUILD_UNINSTALLER
  ${UnStrStr}
  Var /GLOBAL rpgmapRecoveryDir
!endif
; electron-builder multiUser.nsh uses the registered directory, then applies /D= last.
; Do not reset $INSTDIR in customInit.

!macro customUnInstall
  ; Preserve %LOCALAPPDATA%\RPGmap\UserData, packages, worlds, uploads and backups.
!macroend

; Delete only files installed by this program. Unrelated files and directories
; added under the installation directory are preserved. During an upgrade,
; retain a previous-program copy outside UserData for explicit recovery.
!macro customRemoveFiles
  IfFileExists "$INSTDIR\resources\PROGRAM-FILES.txt" 0 rpgmap_manifest_missing
  ClearErrors
  FileOpen $R0 "$INSTDIR\resources\PROGRAM-FILES.txt" r
  IfErrors rpgmap_preserve_failed
  StrCpy $R5 "delete"
  ${If} ${isUpdated}
    StrCpy $R5 "copy"
    ${GetTime} "" "L" $0 $1 $2 $3 $4 $5 $6
    StrCpy $rpgmapRecoveryDir "$LOCALAPPDATA\${RPGMAP_PROFILE}\ProgramRecovery\${VERSION}-$2$1$0-$4$5$6"
    ClearErrors
    CreateDirectory "$rpgmapRecoveryDir"
    CopyFiles /SILENT "$INSTDIR\resources\PROGRAM-FILES.txt" "$rpgmapRecoveryDir\PROGRAM-FILES.txt"
    IfErrors rpgmap_preserve_failed
    FileOpen $R4 "$rpgmapRecoveryDir\INSTALL-DIRECTORY.txt" w
    IfErrors rpgmap_preserve_failed
    FileWrite $R4 "$INSTDIR$\r$\n"
    FileClose $R4
    IfErrors rpgmap_preserve_failed
  ${EndIf}
  rpgmap_manifest_loop:
    ClearErrors
    FileRead $R0 $R1
    IfErrors rpgmap_manifest_done
    ${TrimNewLines} $R1 $R1
    StrCmp $R1 "" rpgmap_manifest_loop
    StrCmp $R1 "resources\PROGRAM-FILES.txt" rpgmap_manifest_loop
    GetFullPathName $R2 "$INSTDIR\$R1"
    ${UnStrStr} $R3 "$R2" "$INSTDIR\"
    StrCmp $R3 $R2 0 rpgmap_manifest_loop
    ${If} $R5 == "copy"
      ${GetParent} "$rpgmapRecoveryDir\$R1" $R3
      CreateDirectory "$R3"
      ClearErrors
      CopyFiles /SILENT "$R2" "$rpgmapRecoveryDir\$R1"
      ${If} ${Errors}
        FileClose $R0
        Abort "Cannot preserve the previous RPGmap program: $R2"
      ${EndIf}
    ${Else}
      ; A freshly extracted executable can be briefly locked on Windows.
      ; Never discard the manifest or registration while it is still present.
      StrCpy $R6 0
      rpgmap_delete_retry:
        ClearErrors
        Delete "$R2"
        IfFileExists "$R2" 0 rpgmap_manifest_loop
        IntOp $R6 $R6 + 1
        IntCmp $R6 40 rpgmap_delete_failed 0 rpgmap_delete_failed
        Sleep 250
        Goto rpgmap_delete_retry
      rpgmap_delete_failed:
        FileClose $R0
        Abort "RPGmap could not remove a program file. Close applications using $R2 and retry."
    ${EndIf}
    Goto rpgmap_manifest_loop
  rpgmap_manifest_done:
    ${If} $R5 == "copy"
      StrCpy $R5 "delete"
      FileSeek $R0 0 SET
      Goto rpgmap_manifest_loop
    ${EndIf}
    FileClose $R0
    Delete "$INSTDIR\resources\PROGRAM-FILES.txt"
    Delete "$INSTDIR\${UNINSTALL_FILENAME}"
    RMDir "$INSTDIR\resources\app\assets"
    RMDir "$INSTDIR\resources\app"
    RMDir "$INSTDIR\resources\bundled-maps"
    RMDir "$INSTDIR\resources\bundled-rules"
    RMDir "$INSTDIR\resources\bundled-compendium\pf1e"
    RMDir "$INSTDIR\resources\bundled-compendium\infinite-horror"
    RMDir "$INSTDIR\resources\bundled-compendium"
    RMDir "$INSTDIR\resources\mcp\src"
    RMDir "$INSTDIR\resources\mcp"
    RMDir "$INSTDIR\resources\server"
    RMDir "$INSTDIR\resources"
    RMDir "$INSTDIR\locales"
    RMDir "$INSTDIR"
    Goto rpgmap_remove_done
  rpgmap_preserve_failed:
    FileClose $R0
    Abort "Cannot read or preserve the previous RPGmap program. Existing program files have not been removed."
  rpgmap_manifest_missing:
    ; No old manifest means no broad deletion. A pre-v3 installation is not
    ; silently treated as disposable program state.
    DetailPrint "RPGmap program manifest missing; existing files preserved."
  rpgmap_remove_done:
!macroend

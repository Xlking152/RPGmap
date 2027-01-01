!define RPGMAP_PROFILE "RPGmapDev"
  ; Never take a stable /D= target or migrate its loose map on a dev upgrade.
!macro customInit
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\RPGmapDev"
    IfFileExists "$INSTDIR\RPGmap.exe" 0 +2
      Abort "RPGmapDev cannot replace a stable installation."
    System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR") i.r1'
    StrCmp $1 -1 +4
    IntOp $1 $1 & 0x400
    StrCmp $1 0 +2
      Abort "RPGmapDev cannot install through a directory link."
!macroend
!include "${BUILD_RESOURCES_DIR}\installer.nsh"
